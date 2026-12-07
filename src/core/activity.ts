import type { Database } from "../db/database.js";

export type ActivityKind = "system" | "order" | "ai" | "reply" | "welcome" | "repeat" | "mod" | "kick" | "timer" | "obs" | "dota" | "error";

export interface ActivityEntry {
  id: number;
  at: number;
  kind: ActivityKind;
  text: string;
  /** Label → value, shown when the line is opened in the panel. */
  details?: Record<string, string>;
}

const KEEP_DAYS = 30;

/** Everything CamelBot does, kept for 30 days and streamed live to the panel. */
export class ActivityLog {
  private readonly listeners = new Set<(e: ActivityEntry) => void>();

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  add(kind: ActivityKind, text: string, details?: Record<string, string>): ActivityEntry {
    const at = this.now();
    const res = this.db
      .prepare("INSERT INTO activity (at, kind, text, details) VALUES (?, ?, ?, ?)")
      .run(at, kind, text.slice(0, 500), details ? JSON.stringify(details) : null);
    const entry: ActivityEntry = { id: Number(res.lastInsertRowid), at, kind, text: text.slice(0, 500), ...(details ? { details } : {}) };
    for (const l of this.listeners) l(entry);
    return entry;
  }

  /** Newest first. */
  list(opts: { limit?: number; before?: number; kinds?: ActivityKind[]; q?: string } = {}): ActivityEntry[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (opts.before) {
      where.push("id < ?");
      args.push(opts.before);
    }
    if (opts.kinds?.length) {
      where.push(`kind IN (${opts.kinds.map(() => "?").join(",")})`);
      args.push(...opts.kinds);
    }
    if (opts.q?.trim()) {
      where.push("(text LIKE ? OR details LIKE ?)");
      const like = `%${opts.q.trim()}%`;
      args.push(like, like);
    }
    const sql = `SELECT id, at, kind, text, details FROM activity ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
    args.push(Math.min(Math.max(opts.limit ?? 100, 1), 500));
    const rows = this.db.prepare(sql).all(...args) as Array<{ id: number; at: number; kind: ActivityKind; text: string; details: string | null }>;
    return rows.map((r) => ({ id: r.id, at: r.at, kind: r.kind, text: r.text, ...(r.details ? { details: JSON.parse(r.details) as Record<string, string> } : {}) }));
  }

  prune(): void {
    this.db.prepare("DELETE FROM activity WHERE at < ?").run(this.now() - KEEP_DAYS * 86_400_000);
  }

  subscribe(listener: (e: ActivityEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
