import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import { t, type LineKey } from "../i18n/i18n.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { videoIdFrom, type VideoInfo } from "../songs/youtube.js";
import { playOf, type LinkMeta, type SoundPlay, type SoundSource, type Sounds } from "./sounds.js";

/**
 * Media share (owner, 6 Dec 2026): a viewer sends a YouTube link with the "Share a video" reward or in a KICKs or
 * donation message. CamelBot checks it (YouTube knows it, it may play on other sites, not live, not age-restricted, no
 * banned word in the title) and it waits under "Waiting for you" on the Videos screen. Approve puts it in the line with
 * the sounds and videos (it plays full screen through the alerts page, up to share.maxSeconds from where the link
 * starts); Reject gives channel points back, while KICKs and donations stay thanked and are marked not played.
 *
 * Kick clips are not taken: Kick's official API has no clips and Kick documents no clip player (checked 6 Dec 2026).
 */

export type ShareFail = "noLink" | "kick" | "notFound" | "unplayable" | "embed" | "live" | "age" | "unsafe" | "full" | "error";
export type ShareResult = { ok: true; play: SoundPlay } | { ok: false; code: ShareFail };

/** Why a link was turned away, in chat. */
export function shareFailText(code: ShareFail): string {
  return t(`share.fail.${code}` satisfies LineKey);
}

/** The same, for the Donations screen. */
export const SHARE_FAIL_EN: Record<ShareFail, string> = {
  noLink: "no YouTube link",
  kick: "Kick clips cannot play (Kick's API has none)",
  notFound: "YouTube does not know that video",
  unplayable: "YouTube says it cannot play",
  embed: "its owner allows it only on YouTube",
  live: "a live stream",
  age: "age-restricted",
  unsafe: "a banned word in its title",
  full: "too many waiting for you",
  error: "YouTube did not answer",
};

/** "90", "90s", "1m30s", "1h2m3s" → seconds. */
function seconds(t: string): number {
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(t);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

/** A Kick clip link (kick.com/<channel>/clips/<id> or ?clip=<id>). */
export const KICK_CLIP = /kick\.com\/[^\s/?#]+(?:\/clips?\/|\?(?:[^\s#]*&)?clip=)/i;

/** The first YouTube link in a text and where it starts (t=, start=), or null. */
export function shareLink(text: string): { site: "youtube"; videoId: string; start: number; raw: string } | null {
  for (const raw of text.match(/(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\/\S+/gi) ?? []) {
    const videoId = videoIdFrom(raw);
    if (!videoId) continue;
    const t = /[?&#](?:t|start)=([0-9hms]+)/i.exec(raw)?.[1];
    return { site: "youtube", videoId, start: t ? seconds(t) : 0, raw };
  }
  return null;
}

export class MediaShare {
  constructor(
    private readonly d: {
      db: Database;
      settings: SettingsStore;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      sounds: Pick<Sounds, "enqueue" | "playerConnected">;
      youtube: { info: (id: string) => Promise<VideoInfo | null> };
      /** True when the text contains a banned word (Moderation screen). */
      banned: (text: string) => boolean;
      /** A paid share the King turned down: points back (false when Kick refused); KICKs and donations marked not played. */
      reject: (ref: string, detail: string) => Promise<boolean>;
      say: (text: string) => Promise<void>;
      onChange?: () => void;
    },
  ) {}

  /** Checks a viewer's link and puts it under "Waiting for you". */
  async submit(x: { text: string; username: string; source: SoundSource; ref?: string | null; paid?: string }): Promise<ShareResult> {
    const link = shareLink(x.text);
    if (!link) return { ok: false, code: KICK_CLIP.test(x.text) ? "kick" : "noLink" };
    const s = this.d.settings.get().share;
    if (this.waiting().length >= s.maxWaiting) return { ok: false, code: "full" };
    let info: VideoInfo | null;
    try {
      info = await this.d.youtube.info(link.videoId);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "media share: YouTube did not answer");
      return { ok: false, code: "error" };
    }
    if (!info) return { ok: false, code: "notFound" };
    if (info.live) return { ok: false, code: "live" };
    if (!info.playable || !info.seconds) return { ok: false, code: "unplayable" };
    if (!info.embeddable) return { ok: false, code: "embed" };
    if (!info.familySafe) return { ok: false, code: "age" };
    if (this.d.banned(info.title)) return { ok: false, code: "unsafe" };
    // A start past the end plays from the beginning; the play is at most maxSeconds.
    const start = link.start > 0 && link.start < info.seconds - 1 ? link.start : 0;
    const length = Math.max(1, Math.min(s.maxSeconds, info.seconds - start));
    const meta: LinkMeta = { site: "youtube", videoId: info.id, channel: info.author, views: info.views ?? null, full: info.seconds, paid: x.paid ?? "", aspect: info.aspect ?? null };
    const res = this.d.db
      .prepare("INSERT INTO sound_plays (kind, sound_id, name, username, source, ref, at, status, detail, start_s, length_s, meta) VALUES ('link', NULL, ?, ?, ?, ?, ?, 'waiting', '', ?, ?, ?)")
      .run(info.title.slice(0, 200), x.username, x.source, x.ref ?? null, this.d.now(), start, length, JSON.stringify(meta));
    const play = playOf(this.d.db.prepare("SELECT * FROM sound_plays WHERE id = ?").get(Number(res.lastInsertRowid)) as Record<string, unknown>);
    this.d.activity.add("order", `${x.username} shared a video: “${play.name.slice(0, 80)}” (waiting for you on the Videos screen)`);
    this.d.onChange?.();
    return { ok: true, play };
  }

  /** Links waiting for the King, oldest first. */
  waiting(): SoundPlay[] {
    return (this.d.db.prepare("SELECT * FROM sound_plays WHERE kind = 'link' AND status = 'waiting' ORDER BY id").all() as Array<Record<string, unknown>>).map(playOf);
  }

  /** The King's Approve: the link goes in line. Not while the alerts page is closed (it would only fail). */
  approve(playId: number): number {
    if (!this.d.sounds.playerConnected()) throw new Error("The alerts page is not open in OBS, so it could not play. Fix it in OBS first; the video keeps waiting.");
    const position = this.d.sounds.enqueue(playId);
    this.d.activity.add("order", "Shared video approved (Videos screen)");
    return position;
  }

  /** The King's Reject: points back; KICKs and donations stay thanked and are marked not played. */
  reject(playId: number): void {
    const row = this.d.db.prepare("SELECT * FROM sound_plays WHERE id = ? AND status = 'waiting'").get(playId) as Record<string, unknown> | undefined;
    if (!row) throw new Error("It is no longer waiting.");
    const play = playOf(row);
    this.d.db.prepare("UPDATE sound_plays SET status = 'rejected', detail = 'you rejected it' WHERE id = ?").run(playId);
    void this.giveBack(play).catch((err: Error) => this.d.log.warn({ err: err.message }, "rejected video: the viewer was not told"));
    this.d.activity.add("order", `Shared video from ${play.username} rejected (Videos screen)`);
    this.d.onChange?.();
  }

  /** The points go back first; the viewer hears what really happened to them. */
  private async giveBack(play: SoundPlay): Promise<void> {
    const back = play.ref ? await this.d.reject(play.ref, "you rejected it: not played") : true;
    if (play.source === "points") await this.d.say(t(back ? "share.notPlayed" : "share.notPlayedNoPoints", { user: play.username }));
  }
}
