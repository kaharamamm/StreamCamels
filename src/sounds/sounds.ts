import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";

/**
 * CamelBot's own sounds (owner, 6 Dec 2026: viewers play sounds through Blerp or through CamelBot, so the channel
 * earns either way). The King uploads short clips on the Sounds screen; viewers play them with channel points, KICKs
 * or a donation with !efekt in the message, a sub's free play, or !efekt when he opens it to everyone. One sound plays
 * at a time, through the alerts page in OBS, which says when each one starts and ends: a paid play is only counted as
 * done once it started, and one that could not play gives the points back (or waits under Needs you on Donations).
 *
 * Videos (owner, 6 Dec 2026) are the same thing on the Videos screen: clips up to 15 s, played full screen by the
 * alerts page with !video, the "Video oynat" reward, or KICKs and donations with !video. They live in this library
 * (kind "video") and wait in the same line, so a sound and a video never play over each other.
 *
 * Media share (share.ts) adds viewers' YouTube links to the same line (kind "link") once the King approves them.
 */

/** A sound (Sounds screen) or a video (Videos screen). */
export type ClipKind = "sound" | "video";
/** What a play is: one of the library's clips, or a viewer's link (media share). */
export type PlayKind = ClipKind | "link";

/** A shared link's details (media share). */
export interface LinkMeta {
  site: "youtube";
  /** The site's id of the video. */
  videoId: string;
  channel: string;
  views: number | null;
  /** The whole video, seconds. */
  full: number;
  /** What the viewer paid, as shown ("2,000 points", "500 KICKs", "₺100"); empty for free ones. */
  paid: string;
  /** Width / height of the picture, so it keeps its shape on stream (null: fill the screen). */
  aspect?: number | null;
}

/** points / kicks / donation are paid; sub is a sub's free play; chat is !efekt (mods, the King, everyone); panel is the King's play button. */
export type SoundSource = "points" | "kicks" | "donation" | "sub" | "chat" | "panel";
/**
 * queued → playing → played | skipped (cut short) | removed (taken out before it played) | failed (could not play).
 * A shared link starts as waiting (for the King) and is queued when he approves it, rejected when he does not.
 */
export type PlayStatus = "waiting" | "queued" | "playing" | "played" | "skipped" | "removed" | "failed" | "rejected";
/** free: every limit; mod: only the same-sound wait; none: paid plays and the King. */
export type PlayLimits = "free" | "mod" | "none";
export type PlayFail = "empty" | "unknown" | "disabled" | "noPlayer" | "full" | "viewerCooldown" | "soundCooldown";

export interface Sound {
  id: number;
  kind: ClipKind;
  name: string;
  key: string;
  file: string;
  url: string;
  seconds: number;
  enabled: boolean;
  plays: number;
  createdAt: number;
}

export interface SoundPlay {
  id: number;
  kind: PlayKind;
  soundId: number | null;
  name: string;
  username: string;
  source: SoundSource;
  ref: string | null;
  at: number;
  status: PlayStatus;
  detail: string;
  /** A shared link: where it starts, how long it plays, and its details. */
  start: number;
  length: number | null;
  link: LinkMeta | null;
}

export type PlayResult = { ok: true; play: SoundPlay; position: number } | { ok: false; code: PlayFail; waitSeconds?: number };

export const SOUND_TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg" };
export const VIDEO_TYPES: Record<string, string> = { ".mp4": "video/mp4", ".webm": "video/webm" };
/** Every file the library serves. */
export const CLIP_TYPES: Record<string, string> = { ...SOUND_TYPES, ...VIDEO_TYPES };
export const MAX_SOUND_SECONDS = 10;
export const MAX_SOUND_BYTES = 4 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 15;
export const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
export const SOUND_FILE = /^(?:snd|vid)-\d+(?:-\d+)?\.(?:mp3|wav|ogg|mp4|webm)$/;
const WORD: Record<PlayKind, { one: string; screen: string }> = {
  sound: { one: "Sound", screen: "Sounds" },
  video: { one: "Video", screen: "Videos" },
  link: { one: "Shared video", screen: "Videos" },
};
const kindOf = (v: unknown): ClipKind => (v === "video" ? "video" : "sound");
/** The alerts page is "in OBS" while it reported within this time (it says "ready" every 10 s). */
const PLAYER_ALIVE_MS = 25_000;
/** A sound the alerts page did not start within this time could not play. */
const START_TIMEOUT_MS = 6_000;
/** A shared YouTube link loads its player first (and YouTube may show an ad): it gets longer to start. */
const LINK_START_TIMEOUT_MS = 30_000;
const GAP_MS = 400;

/** "Davul Sesi!" → "davul sesi": how names are matched (no case, no Turkish letters, no marks). */
export function soundKey(name: string): string {
  return foldTr(name)
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const linkOf = (r: Record<string, unknown>): LinkMeta | null => {
  if (r.kind !== "link") return null;
  try {
    return JSON.parse(String(r.meta ?? "{}")) as LinkMeta;
  } catch {
    return null;
  }
};

export const playOf = (r: Record<string, unknown>): SoundPlay => ({
  id: Number(r.id),
  kind: r.kind === "link" ? "link" : kindOf(r.kind),
  soundId: r.sound_id === null ? null : Number(r.sound_id),
  name: String(r.name),
  username: String(r.username),
  source: r.source as SoundSource,
  ref: r.ref === null ? null : String(r.ref),
  at: Number(r.at),
  status: r.status as PlayStatus,
  detail: String(r.detail),
  start: Number(r.start_s ?? 0),
  length: r.length_s === null || r.length_s === undefined ? null : Number(r.length_s),
  link: linkOf(r),
});

export class Sounds {
  private readonly line: SoundPlay[] = [];
  private playing: { play: SoundPlay; seconds: number; started: boolean; startedAt: number | null; timer: NodeJS.Timeout } | null = null;
  private readonly lastByViewer = new Map<string, number>();
  private readonly lastBySound = new Map<number, number>();
  /** A sub's free play, by "<kind>:<user id>". */
  private readonly grants = new Map<string, { username: string; until: number }>();
  private playerSeenAt = 0;
  private pumpTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly d: {
      db: Database;
      settings: SettingsStore;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      /** Where the sound files live (data/sounds/library). */
      dir: string;
      /** Tells the alerts page in OBS what to play or stop. */
      send: (event: "sound" | "sound-stop", data: unknown) => void;
      /** A paid play (a redemption id, or don:<action id>) played (ok) or could not (points back / Needs you). */
      settle: (ref: string, ok: boolean, detail: string) => void;
      /** Music pauses while a shared video plays (on) and goes on after it (off). */
      duck?: (on: boolean) => void;
      onChange?: () => void;
    },
  ) {}

  /** Where the sound files live. */
  get dir(): string {
    return this.d.dir;
  }

  private sound(r: Record<string, unknown>): Sound {
    return {
      id: Number(r.id),
      kind: kindOf(r.kind),
      name: String(r.name),
      key: String(r.key),
      file: String(r.file),
      url: `/sound-files/${String(r.file)}`,
      seconds: Number(r.seconds),
      enabled: Number(r.enabled) === 1,
      plays: Number(r.plays),
      createdAt: Number(r.created_at),
    };
  }

  /** The sounds or the videos, by name. */
  list(kind: ClipKind = "sound"): Sound[] {
    return (this.d.db.prepare("SELECT * FROM sounds WHERE kind = ? ORDER BY name COLLATE NOCASE").all(kind) as Array<Record<string, unknown>>).map((r) => this.sound(r));
  }

  get(id: number): Sound | null {
    const r = this.d.db.prepare("SELECT * FROM sounds WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? this.sound(r) : null;
  }

  hasEnabled(kind: ClipKind = "sound"): boolean {
    return Boolean(this.d.db.prepare("SELECT 1 FROM sounds WHERE enabled = 1 AND kind = ? LIMIT 1").get(kind));
  }

  /**
   * Adds an uploaded clip. Throws a short message the panel shows. A sound and a video cannot share a name, so a
   * name means one thing in chat and on the screens.
   */
  add(x: { name: string; ext: string; bytes: Buffer; seconds: number; kind?: ClipKind }): Sound {
    const kind = x.kind ?? "sound";
    const video = kind === "video";
    const name = x.name.replace(/\s+/g, " ").trim();
    const key = soundKey(name);
    if (name.length < 2 || name.length > 24 || key.length < 2) throw new Error("Give it a name of 2 to 24 letters.");
    if (!/^[\p{L}\p{N} ]+$/u.test(name)) throw new Error("Use only letters, numbers and spaces in the name (viewers type it).");
    const taken = this.d.db.prepare("SELECT kind FROM sounds WHERE key = ?").get(key) as { kind: string } | undefined;
    if (taken) throw new Error(`There is already a ${kindOf(taken.kind)} called “${name}”.`);
    const ext = x.ext.toLowerCase();
    if (!(video ? VIDEO_TYPES : SOUND_TYPES)[ext]) throw new Error(video ? "Use an mp4 or webm file." : "Use an mp3, wav or ogg file.");
    const maxBytes = video ? MAX_VIDEO_BYTES : MAX_SOUND_BYTES;
    if (!x.bytes.length || x.bytes.length > maxBytes) throw new Error(`The file must be under ${maxBytes / 1024 / 1024} MB.`);
    if (!Number.isFinite(x.seconds) || x.seconds <= 0) throw new Error(video ? "The file could not be read as video." : "The file could not be read as sound.");
    const maxSeconds = video ? MAX_VIDEO_SECONDS : MAX_SOUND_SECONDS;
    if (x.seconds > maxSeconds + 0.4) throw new Error(`${WORD[kind].screen} can be up to ${maxSeconds} seconds; this one is ${Math.round(x.seconds)}.`);
    mkdirSync(this.d.dir, { recursive: true });
    const prefix = video ? "vid" : "snd";
    let file = `${prefix}-${this.d.now()}${ext}`;
    for (let i = 2; existsSync(join(this.d.dir, file)); i++) file = `${prefix}-${this.d.now()}-${i}${ext}`;
    writeFileSync(join(this.d.dir, file), x.bytes);
    const res = this.d.db
      .prepare("INSERT INTO sounds (kind, name, key, file, seconds, enabled, plays, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)")
      .run(kind, name, key, file, Math.round(x.seconds * 10) / 10, this.d.now());
    this.d.activity.add("system", `${WORD[kind].one} “${name}” added (${WORD[kind].screen} screen)`);
    this.d.onChange?.();
    return this.get(Number(res.lastInsertRowid))!;
  }

  setEnabled(id: number, on: boolean): void {
    const res = this.d.db.prepare("UPDATE sounds SET enabled = ? WHERE id = ?").run(on ? 1 : 0, id);
    if (!res.changes) throw new Error("It is no longer there.");
    this.d.onChange?.();
  }

  /** Deletes a sound and its file; plays of it still waiting are taken out (paid ones given back). */
  remove(id: number): void {
    const s = this.get(id);
    if (!s) throw new Error("It is no longer there.");
    for (const p of this.line.filter((q) => q.soundId === id)) this.takeOut(p, "the sound was deleted");
    if (this.playing?.play.soundId === id) this.skip();
    this.d.db.prepare("DELETE FROM sounds WHERE id = ?").run(id);
    if (SOUND_FILE.test(s.file) && existsSync(join(this.d.dir, s.file))) unlinkSync(join(this.d.dir, s.file));
    this.d.activity.add("system", `${WORD[s.kind].one} “${s.name}” deleted (${WORD[s.kind].screen} screen)`);
    this.d.onChange?.();
  }

  /** The sound (or video) a viewer means: the exact name, else the only name that starts with what they typed. */
  find(text: string, kind: ClipKind = "sound"): Sound | null {
    const key = soundKey(text);
    if (!key) return null;
    const all = this.list(kind);
    const exact = all.find((s) => s.key === key);
    if (exact) return exact;
    const starts = all.filter((s) => s.key.startsWith(key));
    return starts.length === 1 ? starts[0]! : (this.leading(text, kind)?.sound ?? null);
  }

  /** The longest name the text starts with, and how many words it took (for !efekt or !video inside a paid message). */
  leading(text: string, kind: ClipKind = "sound"): { sound: Sound; words: number } | null {
    const words = soundKey(text).split(" ").filter(Boolean);
    let best: { sound: Sound; words: number } | null = null;
    for (const s of this.list(kind)) {
      const key = s.key.split(" ");
      if (key.length <= words.length && key.every((k, j) => words[j] === k) && (!best || key.length > best.words)) best = { sound: s, words: key.length };
    }
    return best;
  }

  /** The alerts page in OBS reported lately (it plays the sounds). */
  playerConnected(): boolean {
    return this.d.now() - this.playerSeenAt < PLAYER_ALIVE_MS;
  }

  /** Puts a sound in line. Paid plays and the King pass limits "none"; they are never turned away for cooldowns or a long line. */
  request(x: { text: string; username: string; source: SoundSource; ref?: string | null; limits: PlayLimits; kind?: ClipKind }): PlayResult {
    // The sounds' cooldowns and line length hold for videos too: one line.
    const s = this.d.settings.get().sounds;
    if (!x.text.trim()) return { ok: false, code: "empty" };
    const sound = this.find(x.text, x.kind ?? "sound");
    if (!sound) return { ok: false, code: "unknown" };
    if (!sound.enabled) return { ok: false, code: "disabled" };
    if (!this.playerConnected()) return { ok: false, code: "noPlayer" };
    const now = this.d.now();
    const who = x.username.toLowerCase();
    if (x.limits !== "none") {
      const soundWait = (this.lastBySound.get(sound.id) ?? -Infinity) + s.soundCooldown * 1000 - now;
      if (soundWait > 0) return { ok: false, code: "soundCooldown", waitSeconds: Math.ceil(soundWait / 1000) };
    }
    if (x.limits === "free") {
      const viewerWait = (this.lastByViewer.get(who) ?? -Infinity) + s.viewerCooldown * 1000 - now;
      if (viewerWait > 0) return { ok: false, code: "viewerCooldown", waitSeconds: Math.ceil(viewerWait / 1000) };
      if (this.line.length + (this.playing ? 1 : 0) >= s.queueMax) return { ok: false, code: "full" };
    }
    const res = this.d.db
      .prepare("INSERT INTO sound_plays (kind, sound_id, name, username, source, ref, at, status, detail) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', '')")
      .run(sound.kind, sound.id, sound.name, x.username, x.source, x.ref ?? null, now);
    const play = playOf(this.d.db.prepare("SELECT * FROM sound_plays WHERE id = ?").get(Number(res.lastInsertRowid)) as Record<string, unknown>);
    const position = this.line.length + (this.playing ? 1 : 0);
    this.line.push(play);
    this.lastByViewer.set(who, now);
    this.lastBySound.set(sound.id, now);
    this.pump();
    this.d.onChange?.();
    return { ok: true, play, position };
  }

  /** Starts the next sound when nothing plays. */
  private pump(): void {
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    this.pumpTimer = undefined;
    if (this.playing) return;
    const play = this.line.shift();
    if (!play) return;
    if (play.kind === "link") return this.startLink(play);
    const sound = play.soundId === null ? null : this.get(play.soundId);
    if (!sound) {
      this.close(play, "failed", "the sound was deleted", false);
      return this.pump();
    }
    this.d.db.prepare("UPDATE sound_plays SET status = 'playing' WHERE id = ?").run(play.id);
    const timer = setTimeout(() => this.notStarted(play.id), START_TIMEOUT_MS);
    timer.unref?.();
    this.playing = { play: { ...play, status: "playing" }, seconds: sound.seconds, started: false, startedAt: null, timer };
    const st = this.d.settings.get();
    const volume = (sound.kind === "video" ? st.videos.volume : st.sounds.volume) / 100;
    this.d.send("sound", { playId: play.id, kind: sound.kind, url: sound.url, volume, name: sound.name, who: play.username });
    this.d.onChange?.();
  }

  /** A shared link the King approved: the alerts page plays it full screen from its start, for its length. */
  private startLink(play: SoundPlay): void {
    const link = play.link;
    if (!link || !play.length) {
      this.close(play, "failed", "the link's details are missing", false);
      return this.pump();
    }
    this.d.db.prepare("UPDATE sound_plays SET status = 'playing' WHERE id = ?").run(play.id);
    const timer = setTimeout(() => this.notStarted(play.id), LINK_START_TIMEOUT_MS);
    timer.unref?.();
    this.playing = { play: { ...play, status: "playing" }, seconds: play.length, started: false, startedAt: null, timer };
    this.d.duck?.(true);
    const volume = this.d.settings.get().videos.volume / 100;
    this.d.send("sound", { playId: play.id, kind: "link", site: link.site, videoId: link.videoId, aspect: link.aspect ?? null, start: play.start, end: play.start + play.length, volume, name: play.name, who: play.username });
    this.d.onChange?.();
  }

  /** A shared link the King approved goes in line (no limits: he chose it). Returns its place. */
  enqueue(playId: number): number {
    const row = this.d.db.prepare("SELECT * FROM sound_plays WHERE id = ? AND status = 'waiting'").get(playId) as Record<string, unknown> | undefined;
    if (!row) throw new Error("It is no longer waiting.");
    this.d.db.prepare("UPDATE sound_plays SET status = 'queued' WHERE id = ?").run(playId);
    const play = { ...playOf(row), status: "queued" as const };
    const position = this.line.length + (this.playing ? 1 : 0);
    this.line.push(play);
    this.pump();
    this.d.onChange?.();
    return position;
  }

  /** What the alerts page reports: ready (it is open), started, ended, error. A second open page's reports are ignored. */
  playerEvent(e: { event: "ready" | "started" | "ended" | "error"; playId?: number | null }): void {
    const wasConnected = this.playerConnected();
    this.playerSeenAt = this.d.now();
    if (!wasConnected) this.d.onChange?.();
    const p = this.playing;
    if (e.event === "ready") return;
    if (!p || p.play.id !== e.playId) {
      // It started after it was given up (and given back): it stops again, so it never plays for free over the next one.
      if (e.event === "started" && typeof e.playId === "number") this.d.send("sound-stop", { playId: e.playId });
      return;
    }
    if (e.event === "started") {
      if (p.started) return;
      p.started = true;
      p.startedAt = this.d.now();
      clearTimeout(p.timer);
      // Ends by itself if the page never says "ended".
      p.timer = setTimeout(() => this.end(p.play.id, "played", ""), (p.seconds + 3) * 1000);
      p.timer.unref?.();
      if (p.play.soundId !== null) this.d.db.prepare("UPDATE sounds SET plays = plays + 1 WHERE id = ?").run(p.play.soundId);
      if (p.play.ref) this.d.settle(p.play.ref, true, `played ${p.play.name}`);
      this.d.onChange?.();
    } else if (e.event === "ended") this.end(p.play.id, p.started ? "played" : "failed", p.started ? "" : "it did not start");
    else this.end(p.play.id, p.started ? "played" : "failed", p.started ? "" : "the file could not play");
  }

  /** The page did not start it in time: it is given up, and the page told so, or it could still start later. */
  private notStarted(playId: number): void {
    this.d.send("sound-stop", { playId });
    this.end(playId, "failed", "the alerts page in OBS did not play it");
  }

  private end(playId: number, status: PlayStatus, detail: string): void {
    const p = this.playing;
    if (!p || p.play.id !== playId) return;
    clearTimeout(p.timer);
    this.playing = null;
    if (p.play.kind === "link") this.d.duck?.(false);
    this.close(p.play, status, detail, p.started);
    if (status === "failed") this.d.activity.add("error", `${WORD[p.play.kind].one} “${p.play.name}” for ${p.play.username} did not play: ${detail}`);
    this.pumpTimer = setTimeout(() => this.pump(), GAP_MS);
    this.pumpTimer.unref?.();
    this.d.onChange?.();
  }

  /** Records how a play ended; a paid one that never started is given back (or waits on Donations). */
  private close(play: SoundPlay, status: PlayStatus, detail: string, started: boolean): void {
    this.d.db.prepare("UPDATE sound_plays SET status = ?, detail = ? WHERE id = ?").run(status, detail.slice(0, 120), play.id);
    if (!started && play.ref) this.d.settle(play.ref, false, detail || "the sound did not play");
  }

  private takeOut(play: SoundPlay, why: string): void {
    const i = this.line.findIndex((q) => q.id === play.id);
    if (i < 0) return;
    this.line.splice(i, 1);
    this.close(play, "removed", why, false);
  }

  /** The King's Skip: the sound playing stops and the next one starts. */
  skip(): boolean {
    const p = this.playing;
    if (!p) return false;
    this.d.send("sound-stop", { playId: p.play.id });
    this.end(p.play.id, p.started ? "skipped" : "removed", p.started ? "" : "skipped before it played");
    return true;
  }

  /** Stop all: the sound playing stops and the line is emptied (paid plays given back). */
  stopAll(): number {
    const n = this.line.length + (this.playing ? 1 : 0);
    for (const p of [...this.line]) this.takeOut(p, "taken out (Stop all)");
    this.skip();
    this.d.send("sound-stop", { playId: null });
    if (n) this.d.activity.add("order", `Sounds stopped from the panel (${n})`);
    this.d.onChange?.();
    return n;
  }

  /** Takes one sound out of the line (paid ones given back). */
  removeQueued(playId: number): boolean {
    const p = this.line.find((q) => q.id === playId);
    if (!p) return false;
    this.takeOut(p, "taken out by the King");
    this.d.onChange?.();
    return true;
  }

  current(): (SoundPlay & { started: boolean; startedAt: number | null; seconds: number }) | null {
    return this.playing ? { ...this.playing.play, started: this.playing.started, startedAt: this.playing.startedAt, seconds: this.playing.seconds } : null;
  }

  queue(): SoundPlay[] {
    return this.line.map((p) => ({ ...p }));
  }

  /** Plays that are over, newest first. */
  history(limit = 30): SoundPlay[] {
    return (this.d.db.prepare("SELECT * FROM sound_plays WHERE status NOT IN ('waiting', 'queued', 'playing') ORDER BY id DESC LIMIT ?").all(limit) as Array<Record<string, unknown>>).map(playOf);
  }

  /** Paid plays still waiting, shared links waiting for the King included (the Channel points screen shows them as in line). */
  queuedRefs(): string[] {
    const waiting = (this.d.db.prepare("SELECT ref FROM sound_plays WHERE status = 'waiting' AND ref IS NOT NULL").all() as Array<{ ref: string }>).map((r) => r.ref);
    return [...this.line, ...(this.playing && !this.playing.started ? [this.playing.play] : [])].flatMap((p) => (p.ref ? [p.ref] : [])).concat(waiting);
  }

  /** A new sub or gift: that person may play one sound (and one video, when that is on) for free, for a few minutes. */
  grant(userId: number, username: string): void {
    const st = this.d.settings.get();
    for (const [kind, s] of [
      ["sound", st.sounds],
      ["video", st.videos],
    ] as const)
      if (s.subsGrant && this.hasEnabled(kind)) this.grants.set(`${kind}:${userId}`, { username, until: this.d.now() + s.subGrantMinutes * 60_000 });
  }

  hasGrant(userId: number, kind: ClipKind = "sound"): boolean {
    const g = this.grants.get(`${kind}:${userId}`);
    return Boolean(g && g.until > this.d.now());
  }

  useGrant(userId: number, kind: ClipKind = "sound"): void {
    this.grants.delete(`${kind}:${userId}`);
  }

  /** Plays waiting when CamelBot stopped never happened. */
  recover(): void {
    // A shared link he approved but that had not started waits for him again (approving it again is one click).
    this.d.db.prepare("UPDATE sound_plays SET status = 'waiting' WHERE kind = 'link' AND status = 'queued'").run();
    // Paid plays still in line never started: their points or donation are given back (a playing one may have).
    const unplayed = this.d.db.prepare("SELECT ref FROM sound_plays WHERE status = 'queued' AND ref IS NOT NULL").all() as Array<{ ref: string }>;
    this.d.db.prepare("UPDATE sound_plays SET status = 'failed', detail = 'CamelBot restarted before it played' WHERE status IN ('queued', 'playing')").run();
    for (const { ref } of unplayed) this.d.settle(ref, false, "CamelBot restarted before it played");
  }

  stop(): void {
    if (this.playing) clearTimeout(this.playing.timer);
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
  }
}
