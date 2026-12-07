import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import { playlistIdFrom, type YouTube } from "./youtube.js";

/**
 * YouTube playlists the King saves as background music (owner, 6 Dec 2026): one plays, in order or shuffled, whenever
 * nobody has requested a song, and loops. A viewer's request cuts in right away; the playlist carries on once the
 * request queue is empty (see SongQueue). YouTube only (Spotify left out by the owner), the first 100 songs of a list.
 */

export interface Playlist {
  id: number;
  listId: string;
  name: string;
  count: number;
  seconds: number;
  addedAt: number;
  refreshedAt: number;
}

export interface PlaylistSong {
  videoId: string;
  title: string;
  author: string;
  seconds: number;
}

/** The next background song, with the playlist's name (shown as who "asked" for it). */
export interface BackgroundPick extends PlaylistSong {
  playlist: string;
}

interface BackgroundState {
  playlistId: number;
  shuffle: boolean;
  /** Song positions in the order they play; made again when the list ends (a new shuffle) or changes. */
  order: number[];
  next: number;
}

const KV = "songs_background";

function makeOrder(n: number, shuffle: boolean): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  if (shuffle)
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
  return order;
}

export class Playlists {
  /** Videos that would not play in OBS this session (not embeddable, removed): skipped from then on. */
  private readonly failed = new Set<string>();

  constructor(private readonly d: { db: Database; yt: Pick<YouTube, "playlist">; activity: ActivityLog; now: () => number }) {}

  list(): Playlist[] {
    const rows = this.d.db
      .prepare(
        "SELECT p.id, p.list_id, p.name, p.added_at, p.refreshed_at, COUNT(s.position) AS count, COALESCE(SUM(s.seconds), 0) AS seconds FROM playlists p LEFT JOIN playlist_songs s ON s.playlist_id = p.id GROUP BY p.id ORDER BY p.added_at",
      )
      .all() as Array<{ id: number; list_id: string; name: string; added_at: number; refreshed_at: number; count: number; seconds: number }>;
    return rows.map((r) => ({ id: r.id, listId: r.list_id, name: r.name, count: r.count, seconds: r.seconds, addedAt: r.added_at, refreshedAt: r.refreshed_at }));
  }

  get(id: number): Playlist | null {
    return this.list().find((p) => p.id === id) ?? null;
  }

  songs(id: number): PlaylistSong[] {
    return (this.d.db.prepare("SELECT video_id, title, author, seconds FROM playlist_songs WHERE playlist_id = ? ORDER BY position").all(id) as Array<{ video_id: string; title: string; author: string; seconds: number }>).map(
      (r) => ({ videoId: r.video_id, title: r.title, author: r.author, seconds: r.seconds }),
    );
  }

  /** Saves a playlist from its link (or reads it again when it is already saved). Throws with a message for the King. */
  async add(link: string): Promise<Playlist> {
    const listId = playlistIdFrom(link);
    if (!listId) throw new Error("That is not a YouTube playlist link (it needs list=… in it).");
    if (/^(RD|LL|WL)/.test(listId)) throw new Error("YouTube mixes and your private lists cannot be read; make a normal public or unlisted playlist.");
    const page = await this.d.yt.playlist(listId);
    if (!page || !page.videos.length) throw new Error("YouTube shows no songs in that playlist (is it private?). Public or unlisted playlists work.");
    const now = this.d.now();
    const old = this.d.db.prepare("SELECT id FROM playlists WHERE list_id = ?").get(listId) as { id: number } | undefined;
    let id = old?.id;
    if (id) this.d.db.prepare("UPDATE playlists SET name = ?, refreshed_at = ? WHERE id = ?").run(page.title.slice(0, 120), now, id);
    else id = Number(this.d.db.prepare("INSERT INTO playlists (list_id, name, added_at, refreshed_at) VALUES (?, ?, ?, ?)").run(listId, page.title.slice(0, 120), now, now).lastInsertRowid);
    this.d.db.prepare("DELETE FROM playlist_songs WHERE playlist_id = ?").run(id);
    const put = this.d.db.prepare("INSERT INTO playlist_songs (playlist_id, position, video_id, title, author, seconds) VALUES (?, ?, ?, ?, ?, ?)");
    page.videos.forEach((v, i) => put.run(id!, i, v.id, v.title.slice(0, 200), v.author.slice(0, 100), v.seconds));
    this.d.activity.add("timer", `Playlist ${old ? "read again" : "saved"}: ${page.title} (${page.videos.length} songs)`);
    return this.get(id)!;
  }

  /** Reads a saved playlist again from YouTube (songs added or removed there). */
  async refresh(id: number): Promise<Playlist> {
    const p = this.get(id);
    if (!p) throw new Error("That playlist is not saved.");
    return this.add(`https://www.youtube.com/playlist?list=${p.listId}`);
  }

  remove(id: number): boolean {
    if (this.load()?.playlistId === id) this.stop();
    this.d.db.prepare("DELETE FROM playlist_songs WHERE playlist_id = ?").run(id);
    return this.d.db.prepare("DELETE FROM playlists WHERE id = ?").run(id).changes > 0;
  }

  private load(): BackgroundState | null {
    const raw = (this.d.db.prepare("SELECT value FROM kv WHERE key = ?").get(KV) as { value: string } | undefined)?.value;
    try {
      return raw ? (JSON.parse(raw) as BackgroundState) : null;
    } catch {
      return null;
    }
  }

  private save(s: BackgroundState | null): void {
    if (!s) this.d.db.prepare("DELETE FROM kv WHERE key = ?").run(KV);
    else this.d.db.prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(KV, JSON.stringify(s), this.d.now());
  }

  /** The playlist playing as background music, or null. */
  background(): { playlistId: number; name: string; shuffle: boolean } | null {
    const s = this.load();
    const p = s ? this.get(s.playlistId) : null;
    return s && p ? { playlistId: p.id, name: p.name, shuffle: s.shuffle } : null;
  }

  /** Makes a saved playlist the background music (from its start, or shuffled). */
  start(id: number, shuffle: boolean): boolean {
    const n = this.songs(id).length;
    if (!n) return false;
    this.save({ playlistId: id, shuffle, order: makeOrder(n, shuffle), next: 0 });
    this.d.activity.add("timer", `Background music: ${this.get(id)?.name}${shuffle ? " (shuffled)" : ""}`);
    return true;
  }

  stop(): void {
    if (!this.load()) return;
    this.save(null);
    this.d.activity.add("timer", "Background music stopped");
  }

  /** Shuffle on or off for the playing playlist; the song after the current one follows the new order. */
  setShuffle(on: boolean): boolean {
    const s = this.load();
    if (!s) return false;
    const n = this.songs(s.playlistId).length;
    this.save({ ...s, shuffle: on, order: makeOrder(n, on), next: 0 });
    return true;
  }

  /** The next background song (looping), or null when no playlist plays. Songs that failed this session are skipped. */
  next(): BackgroundPick | null {
    const s = this.load();
    const p = s ? this.get(s.playlistId) : null;
    if (!s || !p) return null;
    const songs = this.songs(p.id);
    // Twice the length: a new shuffle in the middle may otherwise give up before reaching a song that plays.
    for (let tries = 0; tries < songs.length * 2; tries++) {
      if (s.next >= s.order.length || s.order.length !== songs.length) {
        s.order = makeOrder(songs.length, s.shuffle);
        s.next = 0;
      }
      const song = songs[s.order[s.next++]!];
      if (song && !this.failed.has(song.videoId)) {
        this.save(s);
        return { ...song, playlist: p.name };
      }
    }
    this.save(null);
    this.d.activity.add("error", `Background music stopped: none of the songs in ${p.name} could play in OBS`);
    return null;
  }

  /** A background song would not play in OBS: it is skipped for the rest of this session. */
  failedVideo(videoId: string): void {
    this.failed.add(videoId);
  }
}
