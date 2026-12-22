import type { ActivityLog } from "../core/activity.js";
import type { LiveState } from "../core/liveState.js";
import { atLeast, type Role } from "../core/roles.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import type { BackgroundPick } from "./playlists.js";
import { otherLink, videoIdFrom, type VideoInfo, type YouTube } from "./youtube.js";

/**
 * Song requests: the queue (kept in the database, so a restart keeps it), the checks every request passes, and the
 * state of the player page in OBS (overlay/songs.html), which plays the queue and reports back when a song ends.
 * When nobody requested anything, the King's background playlist plays (source "playlist"): such a song is only in
 * the table while it plays, and a request cuts it off at once (owner, 6 Dec 2026).
 */

export type SongStatus = "queued" | "playing" | "played" | "skipped" | "removed" | "failed";
export type SongSource = "chat" | "reward" | "donation" | "panel" | "order" | "playlist";

export interface Song {
  id: number;
  videoId: string;
  title: string;
  author: string;
  seconds: number;
  userId: number | null;
  username: string;
  source: SongSource;
  redemptionId: string | null;
  requestedAt: number;
  status: SongStatus;
  startedAt: number | null;
  endedAt: number | null;
}

export type RequestFail = "off" | "role" | "offline" | "empty" | "link" | "full" | "perUser" | "notFound" | "unplayable" | "embed" | "live" | "long" | "age" | "unsafe" | "dupe" | "error";
export type RequestResult = { ok: true; song: Song; position: number; waitSeconds: number } | { ok: false; code: RequestFail; reason?: string };

/** What the player page in OBS should be doing. */
export interface PlayerState {
  /** username is the playlist's name for a background song (source "playlist"). */
  current: { id: number; videoId: string; title: string; author: string; username: string; source: SongSource; seconds: number; startAt: number } | null;
  paused: boolean;
  volume: number;
  showCard: boolean;
  /** Requests waiting after the current song. */
  waiting: number;
}

/** Titles that are never played (noise, troll videos, adult content). */
const BLOCKED = /\b(earrape|ear rape|nsfw|porn|onlyfans|xxx|loud warning|10 hours?|10 saat|scream(ing)? compilation|bass ?boosted extreme)\b/i;
/** The player is "in OBS" while it reported within this time. */
const PLAYER_ALIVE_MS = 20_000;
/** A song that stands still this long is given up (long enough for an advert or a slow load before it starts). */
const STILL_MS = 40_000;
/** After two songs in a row never started it is the connection, not the songs: the queue is not used up on it. */
const STILL_OFFLINE_MS = 5 * 60_000;
/** The player reports every 4 seconds; after a longer silence (the page was closed) the count starts again. */
const REPORT_GAP_MS = 15_000;

interface Row {
  id: number;
  video_id: string;
  title: string;
  author: string | null;
  seconds: number;
  user_id: number | null;
  username: string;
  source: SongSource;
  redemption_id: string | null;
  requested_at: number;
  status: SongStatus;
  position: number;
  started_at: number | null;
  ended_at: number | null;
}

const toSong = (r: Row): Song => ({
  id: r.id,
  videoId: r.video_id,
  title: r.title,
  author: r.author ?? "",
  seconds: r.seconds,
  userId: r.user_id,
  username: r.username,
  source: r.source,
  redemptionId: r.redemption_id,
  requestedAt: r.requested_at,
  status: r.status,
  startedAt: r.started_at,
  endedAt: r.ended_at,
});

/** Where background songs come from (the King's playlists). */
export interface BackgroundSource {
  next(): BackgroundPick | null;
  failedVideo(videoId: string): void;
}

export class SongQueue {
  /** Called after any change (the panel's Songs page reloads). */
  onChange: (() => void) | undefined;
  /** The background playlist, played when nobody requested a song. */
  background: BackgroundSource | undefined;
  private paused = false;
  /**
   * What songs wait for: a scene screen's music on air (owner, 13 Dec 2026) or a viewer's shared video with its own
   * sound. While either lasts, the song playing is paused and no new one starts.
   */
  private readonly holds = new Set<"scene" | "video">();
  /** A hold paused the song playing, so it goes on when the last hold ends. */
  private pausedForScene = false;
  private positionSec = 0;
  private playerSeenAt = 0;
  /** Where the playing song stands, and since when. */
  private still: { id: number; at: number; since: number } | undefined;
  /** Songs in a row that never started. */
  private neverStarted = 0;
  /** Notices the player page closing (it stops reporting), so the panel does not keep saying it is open. */
  private readonly watch: NodeJS.Timeout;
  private wasConnected = false;

  constructor(
    private readonly d: {
      db: Database;
      yt: Pick<YouTube, "search" | "info">;
      settings: SettingsStore;
      live: LiveState;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      /** Claude's opinion on whether a song is fine on stream (Settings → Song requests → safety "Claude"). */
      safety?: (title: string, author: string) => Promise<{ safe: boolean; reason: string | null }>;
      /** Tells the player page in OBS what to do. */
      sendState: (state: PlayerState) => void;
      /** A song paid with channel points was dropped before playing: give the points back. */
      refund?: (redemptionId: string) => void;
      /** A song paid with channel points started playing: the points are spent. */
      played?: (redemptionId: string) => void;
    },
  ) {
    this.watch = setInterval(() => {
      if (this.wasConnected && !this.playerConnected()) this.changed();
    }, 5000);
    this.watch.unref();
  }

  stop(): void {
    clearInterval(this.watch);
  }

  private rows(sql: string, ...args: Array<string | number>): Song[] {
    return (this.d.db.prepare(sql).all(...args) as unknown as Row[]).map(toSong);
  }

  current(): Song | null {
    return this.rows("SELECT * FROM songs WHERE status = 'playing' ORDER BY id LIMIT 1")[0] ?? null;
  }

  queue(): Song[] {
    return this.rows("SELECT * FROM songs WHERE status = 'queued' ORDER BY position, id");
  }

  history(limit = 20): Song[] {
    return this.rows("SELECT * FROM songs WHERE status IN ('played', 'skipped', 'removed', 'failed') ORDER BY COALESCE(ended_at, requested_at) DESC LIMIT ?", limit);
  }

  get(id: number): Song | null {
    return this.rows("SELECT * FROM songs WHERE id = ?", id)[0] ?? null;
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Where the playing song is, in seconds (from the player's last report). */
  position(): number {
    return this.positionSec;
  }

  playerConnected(): boolean {
    return this.d.now() - this.playerSeenAt < PLAYER_ALIVE_MS;
  }

  state(): PlayerState {
    const s = this.d.settings.get().songs;
    const c = this.current();
    return {
      current: c ? { id: c.id, videoId: c.videoId, title: c.title, author: c.author, username: c.username, source: c.source, seconds: c.seconds, startAt: Math.floor(this.positionSec) } : null,
      paused: this.paused,
      volume: s.volume,
      showCard: s.showCard,
      waiting: this.queue().length,
    };
  }

  private changed(): void {
    this.wasConnected = this.playerConnected();
    this.d.sendState(this.state());
    this.onChange?.();
  }

  /** Seconds until a new request would start (what is left of the current song plus the queue). */
  waitSeconds(beforeIndex = Infinity): number {
    const c = this.current();
    // A background song stops for the first request, so it does not hold anyone up.
    const left = c && c.source !== "playlist" ? Math.max(0, c.seconds - this.positionSec) : 0;
    return left + this.queue().slice(0, beforeIndex).reduce((a, s) => a + s.seconds, 0);
  }

  /** Checks and queues a request. Moderators, the King and the panel skip the per-person and queue-size limits. */
  async request(r: { query: string; userId: number | null; username: string; role: Role; source: SongSource; redemptionId?: string | null }): Promise<RequestResult> {
    const s = this.d.settings.get().songs;
    // A paid song (donation) is not held back by the queue limits; it still needs requests on and passes every check.
    const privileged = r.source === "panel" || r.source === "order" || r.source === "donation" || atLeast(r.role, "moderator");
    if (r.source === "chat" || r.source === "reward" || r.source === "donation") {
      if (!s.enabled) return { ok: false, code: "off" };
      if (r.source === "chat" && !atLeast(r.role, s.who)) return { ok: false, code: "role" };
      if (s.onlyLive && !this.d.live.isLive && r.role !== "patron") return { ok: false, code: "offline" };
    }
    const query = r.query.replace(/\s+/g, " ").trim();
    if (query.length < 2) return { ok: false, code: "empty" };
    // A search for the text of a playlist or Spotify link would queue some other song.
    if (otherLink(query)) return { ok: false, code: "link" };
    // The limits and the double check run again after the lookups below: two quick requests both wait on YouTube.
    const limits = (): RequestResult | null => {
      const q = this.queue();
      if (!privileged && q.length >= s.queueMax) return { ok: false, code: "full" };
      if (!privileged && r.userId !== null && q.filter((x) => x.userId === r.userId).length >= s.perUser) return { ok: false, code: "perUser" };
      return null;
    };
    const early = limits();
    if (early) return early;

    let info: VideoInfo | null;
    try {
      info = await this.resolve(query, s.maxMinutes * 60);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message, query }, "song lookup failed");
      return { ok: false, code: "error" };
    }
    if (!info) return { ok: false, code: "notFound" };
    if (info.live) return { ok: false, code: "live" };
    if (!info.playable) return { ok: false, code: "unplayable" };
    if (!info.embeddable) return { ok: false, code: "embed" };
    if (!info.familySafe) return { ok: false, code: "age" };
    const longOk = r.source === "panel" || r.source === "order" || r.role === "patron";
    if (!longOk && info.seconds > s.maxMinutes * 60) return { ok: false, code: "long" };
    if (BLOCKED.test(`${info.title} ${info.author}`)) return { ok: false, code: "unsafe" };
    const isDupe = (id: string) => {
      const cur = this.current();
      return (cur?.videoId === id && cur.source !== "playlist") || this.queue().some((q) => q.videoId === id);
    };
    if (isDupe(info.id)) return { ok: false, code: "dupe" };
    if (s.safety === "ai" && this.d.safety) {
      try {
        const v = await this.d.safety(info.title, info.author);
        if (!v.safe) return { ok: false, code: "unsafe", ...(v.reason ? { reason: v.reason } : {}) };
      } catch (err) {
        // The AI being unavailable never blocks music: YouTube's age limit and the word list still applied.
        this.d.log.warn({ err: (err as Error).message }, "song safety check unavailable");
      }
    }

    const late = limits();
    if (late) return late;
    if (isDupe(info.id)) return { ok: false, code: "dupe" };
    const position = (this.d.db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM songs WHERE status = 'queued'").get() as { p: number }).p;
    const res = this.d.db
      .prepare(
        "INSERT INTO songs (video_id, title, author, seconds, user_id, username, source, redemption_id, requested_at, status, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)",
      )
      .run(info.id, info.title.slice(0, 200), info.author.slice(0, 100), info.seconds, r.userId, r.username, r.source, r.redemptionId ?? null, this.d.now(), position);
    const song = this.get(Number(res.lastInsertRowid))!;
    const ahead = this.queue().findIndex((q) => q.id === song.id);
    const waitSeconds = this.waitSeconds(ahead);
    this.d.activity.add("timer", `Song request from ${r.username}: ${song.title} (${Math.round(song.seconds / 60)} min)`);
    // A request cuts the background music off right away (owner); the playlist goes on when the queue is empty.
    const playing = this.current();
    if (playing?.source === "playlist") {
      this.finish(playing.id, "skipped");
      this.positionSec = 0;
    }
    this.advance();
    this.changed();
    const nowPos = this.current()?.id === song.id ? 0 : ahead + 1;
    return { ok: true, song: this.get(song.id)!, position: nowPos, waitSeconds: nowPos === 0 ? 0 : waitSeconds };
  }

  /** A link, or the best search result that is not live and fits the length limit. */
  private async resolve(query: string, maxSeconds: number): Promise<VideoInfo | null> {
    const id = videoIdFrom(query);
    if (id) {
      const info = await this.d.yt.info(id);
      if (info || /youtu/i.test(query)) return info;
    }
    const hits = await this.d.yt.search(query, 6);
    const pick = hits.find((h) => !h.live && h.seconds > 0 && h.seconds <= maxSeconds) ?? hits.find((h) => !h.live) ?? hits[0];
    return pick ? this.d.yt.info(pick.id) : null;
  }

  /** Starts the next song when nothing plays and the player is open in OBS: a request, else the background playlist. */
  private advance(): void {
    if (this.holds.size || this.current() || !this.playerConnected()) return;
    const next = this.queue()[0];
    if (!next) {
      const bg = this.background?.next();
      if (!bg) return;
      const now = this.d.now();
      this.d.db
        .prepare("INSERT INTO songs (video_id, title, author, seconds, user_id, username, source, requested_at, status, position, started_at) VALUES (?, ?, ?, ?, NULL, ?, 'playlist', ?, 'playing', 0, ?)")
        .run(bg.videoId, bg.title, bg.author, bg.seconds, bg.playlist.slice(0, 120), now, now);
      this.positionSec = 0;
      return;
    }
    this.d.db.prepare("UPDATE songs SET status = 'playing', started_at = ? WHERE id = ?").run(this.d.now(), next.id);
    this.positionSec = 0;
    this.d.activity.add("timer", `Now playing: ${next.title} (for ${next.username})`);
  }

  /** Songs whose reward redemption was accepted. */
  private readonly accepted = new Set<number>();

  /**
   * The channel points are taken once the song really plays (the player reports it past 0:00), not when it is picked:
   * a song YouTube refuses gets its points back, and Kick cannot give back points it already took. A song skipped
   * before the player reported counts as played.
   */
  private accept(song: Song): void {
    if (!song.redemptionId || this.accepted.has(song.id)) return;
    this.accepted.add(song.id);
    if (this.accepted.size > 200) this.accepted.delete(this.accepted.values().next().value as number);
    this.d.played?.(song.redemptionId);
  }

  /** The song could not play: the points go back, unless it played before that (they are spent then). */
  private giveBack(song: Song): void {
    if (song.redemptionId && !this.accepted.has(song.id)) this.d.refund?.(song.redemptionId);
  }

  /** True once the player has reported the playing song at the same place for too long (not while it is paused). */
  private standsStill(song: Song, at: number, sinceLastReport: number): boolean {
    const now = this.d.now();
    const s = this.still;
    if (s?.id === song.id && at > Math.max(0, s.at)) this.neverStarted = 0;
    if (s?.id !== song.id || s.at !== at || this.paused || this.holds.size || sinceLastReport > REPORT_GAP_MS) {
      this.still = { id: song.id, at, since: now };
      return false;
    }
    return now - s.since >= (this.neverStarted >= 2 ? STILL_OFFLINE_MS : STILL_MS);
  }

  /** Gives up a song that stands still, so one broken video never stops the music. */
  private giveUp(song: Song): void {
    const started = this.positionSec > 0;
    if (!started) this.neverStarted++;
    this.finish(song.id, started ? "skipped" : "failed");
    this.d.activity.add("error", `${started ? "Song stopped moving, skipped" : "Song did not start, skipped"}: ${song.title}`);
    if (!started) this.giveBack(song);
    this.positionSec = 0;
    this.advance();
    this.changed();
  }

  /** A song is done. A background song leaves no trace (Played lists requests only). */
  private finish(id: number, status: SongStatus): void {
    if (this.get(id)?.source === "playlist") this.d.db.prepare("DELETE FROM songs WHERE id = ?").run(id);
    else this.d.db.prepare("UPDATE songs SET status = ?, ended_at = ? WHERE id = ?").run(status, this.d.now(), id);
  }

  /**
   * The background playlist was started, switched or stopped: a background song playing now gives way (to the new
   * list, or to silence), and the player gets the change.
   */
  backgroundChanged(): void {
    const c = this.current();
    if (c?.source === "playlist") {
      this.finish(c.id, "skipped");
      this.positionSec = 0;
    }
    this.advance();
    this.changed();
  }

  /** Plays an earlier song again: queued as the King's request (no length or per-person limits). */
  async replay(id: number, who: { userId: number | null; username: string }): Promise<RequestResult> {
    const old = this.get(id);
    if (!old) return { ok: false, code: "notFound" };
    return this.request({ query: `https://youtu.be/${old.videoId}`, userId: who.userId, username: who.username, role: "patron", source: "panel" });
  }

  /** Skips the playing song. Returns it, or null when nothing plays. */
  skip(): Song | null {
    const c = this.current();
    if (!c) return null;
    this.accept(c);
    this.finish(c.id, "skipped");
    this.positionSec = 0;
    // A song skipped while paused does not leave the next one paused.
    this.paused = false;
    this.advance();
    this.changed();
    return c;
  }

  pause(): boolean {
    // Already paused for scene music or a video: it now stays paused after that ends too.
    if (this.current() && this.pausedForScene) {
      this.pausedForScene = false;
      this.changed();
      return true;
    }
    if (!this.current() || this.paused) return false;
    this.paused = true;
    this.changed();
    return true;
  }

  resume(): boolean {
    if (!this.paused) return false;
    this.paused = false;
    this.pausedForScene = false;
    this.changed();
    return true;
  }

  isHeld(): boolean {
    return this.holds.size > 0;
  }

  /**
   * A scene screen's music came on air (on) or went off air: the song playing pauses and no new one starts; when the
   * music ends, the song it paused goes on and the queue moves again. A song the streamer paused stays paused.
   */
  hold(on: boolean, why: "scene" | "video" = "scene"): void {
    const was = this.holds.size > 0;
    if (on) this.holds.add(why);
    else this.holds.delete(why);
    // Still held for the other reason, or no change: nothing to do.
    if ((this.holds.size > 0) === was) return;
    if (on) {
      if (this.current() && !this.paused) {
        this.paused = true;
        this.pausedForScene = true;
      }
    } else {
      if (this.pausedForScene) this.paused = false;
      this.pausedForScene = false;
      this.advance();
    }
    this.changed();
  }

  setVolume(volume: number): number {
    const v = Math.min(100, Math.max(0, Math.round(volume)));
    this.d.settings.update("songs", { volume: v });
    this.changed();
    return v;
  }

  /** Takes a queued (or the playing) song out. Channel points are given back for a reward request that never played. */
  remove(id: number): Song | null {
    const song = this.get(id);
    if (!song || (song.status !== "queued" && song.status !== "playing")) return null;
    if (song.status === "playing") return this.skip();
    this.finish(id, "removed");
    if (song.redemptionId) this.d.refund?.(song.redemptionId);
    this.changed();
    return song;
  }

  /** "!şarkımısil": the person's newest queued song. */
  removeLatestOf(userId: number): Song | null {
    const mine = this.queue().filter((q) => q.userId === userId);
    const last = mine[mine.length - 1];
    return last ? this.remove(last.id) : null;
  }

  /** Moves a queued song to a place in the queue (0 = next). */
  move(id: number, to: number): boolean {
    const q = this.queue();
    const from = q.findIndex((s) => s.id === id);
    if (from < 0) return false;
    const [song] = q.splice(from, 1);
    q.splice(Math.min(Math.max(0, to), q.length), 0, song!);
    const set = this.d.db.prepare("UPDATE songs SET position = ? WHERE id = ?");
    q.forEach((s, i) => set.run(i + 1, s.id));
    this.changed();
    return true;
  }

  /** Plays a queued song right away; the one playing now is skipped. */
  playNow(id: number): boolean {
    if (!this.queue().some((s) => s.id === id)) return false;
    this.move(id, 0);
    const c = this.current();
    if (c) {
      this.accept(c);
      this.finish(c.id, "skipped");
    }
    this.positionSec = 0;
    this.paused = false;
    this.advance();
    this.changed();
    return true;
  }

  /** Empties the queue (the playing song keeps playing). Reward requests get their points back. */
  clear(): number {
    const q = this.queue();
    for (const s of q) {
      this.finish(s.id, "removed");
      if (s.redemptionId) this.d.refund?.(s.redemptionId);
    }
    this.changed();
    return q.length;
  }

  /** What the player page in OBS reports. */
  playerEvent(e: { event: "ready" | "progress" | "ended" | "error"; songId?: number | null; at?: number; code?: number }): void {
    const wasConnected = this.playerConnected();
    const sinceLastReport = this.d.now() - this.playerSeenAt;
    this.playerSeenAt = this.d.now();
    const c = this.current();
    const mine = c && e.songId === c.id;
    switch (e.event) {
      case "ready": {
        // The idle player says "ready" every few seconds: only news reaches the panel and the player.
        if (!c) this.advance();
        if (!wasConnected || this.current()?.id !== c?.id) this.changed();
        // The player has nothing loaded while a song should play (its "ended" got lost, say).
        if (c && this.standsStill(c, -1, sinceLastReport)) this.giveUp(c);
        return;
      }
      case "progress":
        if (mine && typeof e.at === "number") this.positionSec = e.at;
        // Still at 0:00 it is only loading, and YouTube may refuse it yet.
        if (mine && this.positionSec > 0) this.accept(c);
        if (!wasConnected) {
          if (!c) this.advance();
          this.changed();
        }
        if (mine && this.standsStill(c, this.positionSec, sinceLastReport)) this.giveUp(c);
        return;
      case "ended":
        if (!mine) return;
        this.accept(c);
        this.finish(c.id, "played");
        this.positionSec = 0;
        this.advance();
        this.changed();
        return;
      case "error":
        if (!mine) return;
        // 101/150: the owner does not allow playing it outside YouTube; 100: removed; 5: cannot play in this player.
        this.finish(c.id, "failed");
        if (c.source === "playlist") this.background?.failedVideo(c.videoId);
        this.d.activity.add("error", `Song could not play (YouTube error ${e.code ?? "?"}): ${c.title}${c.source === "playlist" ? " (playlist, skipped from now on)" : ""}`);
        this.giveBack(c);
        this.positionSec = 0;
        this.advance();
        this.changed();
        return;
    }
  }
}

/** Seconds as "3:05". */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
