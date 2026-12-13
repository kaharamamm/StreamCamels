import type { Plugin } from "../core/commands.js";
import type { Database } from "../db/database.js";
import { t } from "../i18n/i18n.js";

export interface Marker {
  id: number;
  at: number;
  /** The stream it belongs to (null: marked while only recording). */
  streamStart: number | null;
  note: string;
  by: string;
}

export interface MarkerDeps {
  db: Database;
  now: () => number;
  live: () => { isLive: boolean; startedAt: number | undefined };
  /** True while OBS records. */
  recording: () => boolean;
  /** Adds a chapter to OBS's recording (only Hybrid MP4 keeps them; a refusal is ignored). */
  chapter?: (name: string) => Promise<void>;
  onChange?: () => void;
}

/** 1:02:03 or 12:03. */
export function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/**
 * Stream markers (owner, 12 Dec 2026): "camelbot mark that", !mark (mods) or the Stream screen's button keep a moment
 * with its time into the stream, so it can be found in the video later (Statistics lists them, ready to copy as
 * video chapters). While OBS records, the moment also becomes a chapter in the recording.
 */
export class Markers {
  constructor(private readonly d: MarkerDeps) {}

  /** Keeps the moment. Returns its time into the stream, or a problem when nothing is live or recording. */
  async add(note: string, by: string): Promise<{ ok: true; offset: number | null } | { ok: false; problem: string }> {
    const live = this.d.live();
    const recording = this.d.recording();
    if (!live.isLive && !recording) return { ok: false, problem: t("marker.offline") };
    const now = this.d.now();
    const start = live.isLive ? (live.startedAt ?? null) : null;
    const text = note.trim().slice(0, 120);
    this.d.db.prepare("INSERT INTO stream_markers (at, stream_start, note, by) VALUES (?, ?, ?, ?)").run(now, start, text, by.slice(0, 40));
    if (recording && this.d.chapter) await this.d.chapter(text || t("marker.chapter")).catch(() => undefined);
    this.d.onChange?.();
    return { ok: true, offset: start === null ? null : now - start };
  }

  list(from: number, to: number): Marker[] {
    return this.d.db
      .prepare("SELECT id, at, stream_start AS streamStart, note, by FROM stream_markers WHERE at >= ? AND at <= ? ORDER BY at")
      .all(from, to) as unknown as Marker[];
  }

  remove(id: number): boolean {
    const n = Number(this.d.db.prepare("DELETE FROM stream_markers WHERE id = ?").run(id).changes);
    if (n) this.d.onChange?.();
    return n > 0;
  }
}

/** The answer in chat to a marker: its time into the stream, or the problem. */
export function markerReply(res: Awaited<ReturnType<Markers["add"]>>): string {
  if (!res.ok) return res.problem;
  return res.offset === null ? t("marker.addedRecording") : t("marker.added", { time: clockOf(res.offset) });
}

export function markersPlugin(markers: Markers): Plugin {
  return {
    name: "markers",
    commands: [
      {
        name: "isaret",
        en: "mark",
        aliases: ["mark", "marker"],
        description: "Mark this moment of the stream to find it in the video later: !mark what happened (mods)",
        minRole: "moderator",
        cooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(markerReply(await markers.add(ctx.argText, ctx.sender.username)));
        },
      },
    ],
  };
}
