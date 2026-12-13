import type { Database } from "../db/database.js";

export interface ChatEntry {
  id: number;
  at: number;
  messageId: string | null;
  userId: number | null;
  username: string;
  role: string | null;
  content: string;
  /** Written by CamelBot. */
  bot: boolean;
  /** For CamelBot's lines: who it answered. */
  replyTo: string | null;
  /** Why CamelBot spoke and what it cost, or what moderation did ("deleted · link"). */
  tag: string | null;
  warn: boolean;
  deleted: boolean;
}

export type ChatFilter = "all" | "to-bot" | "bot" | "moderation" | "patron";

/** What the panel shows next to one of CamelBot's own lines. */
export interface SayMeta {
  replyTo?: string;
  tag?: string;
  warn?: boolean;
}

interface Row {
  id: number;
  at: number;
  message_id: string | null;
  user_id: number | null;
  username: string;
  role: string | null;
  content: string;
  bot: number;
  reply_to: string | null;
  tag: string | null;
  warn: number;
  deleted: number;
}

const toEntry = (r: Row): ChatEntry => ({
  id: r.id,
  at: r.at,
  messageId: r.message_id,
  userId: r.user_id,
  username: r.username,
  role: r.role,
  content: r.content,
  bot: r.bot === 1,
  replyTo: r.reply_to,
  tag: r.tag,
  warn: r.warn === 1,
  deleted: r.deleted === 1,
});

const KEEP_DAYS = 60;

/** The home channel's chat with CamelBot's own lines and moderation marks, for the panel. */
export class ChatLog {
  private readonly listeners = new Set<(e: ChatEntry, change: "add" | "update") => void>();

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  add(e: Omit<ChatEntry, "id" | "at" | "warn" | "deleted" | "replyTo" | "tag" | "role" | "messageId" | "userId"> & Partial<ChatEntry>): ChatEntry {
    // A line sent from the app is logged at once; Kick sends it back as an event a moment later (or just before).
    if (e.messageId) {
      const known = this.db.prepare("SELECT id FROM chat_log WHERE message_id = ? LIMIT 1").get(e.messageId) as { id: number } | undefined;
      if (known) return this.get(known.id) as ChatEntry;
    }
    const at = e.at ?? this.now();
    const res = this.db
      .prepare(
        "INSERT INTO chat_log (at, message_id, user_id, username, role, content, bot, reply_to, tag, warn, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(at, e.messageId ?? null, e.userId ?? null, e.username, e.role ?? null, e.content.slice(0, 1000), e.bot ? 1 : 0, e.replyTo ?? null, e.tag ?? null, e.warn ? 1 : 0, e.deleted ? 1 : 0);
    const entry = this.get(Number(res.lastInsertRowid)) as ChatEntry;
    for (const l of this.listeners) l(entry, "add");
    return entry;
  }

  /** Marks a viewer's message (moderation, repeat warning). */
  mark(messageId: string, patch: { tag?: string; warn?: boolean; deleted?: boolean }): void {
    const row = this.db.prepare("SELECT id FROM chat_log WHERE message_id = ? ORDER BY id DESC LIMIT 1").get(messageId) as { id: number } | undefined;
    if (!row) return;
    const sets: string[] = [];
    const args: Array<string | number> = [];
    if (patch.tag !== undefined) {
      sets.push("tag = ?");
      args.push(patch.tag);
    }
    if (patch.warn !== undefined) {
      sets.push("warn = ?");
      args.push(patch.warn ? 1 : 0);
    }
    if (patch.deleted !== undefined) {
      sets.push("deleted = ?");
      args.push(patch.deleted ? 1 : 0);
    }
    if (!sets.length) return;
    this.db.prepare(`UPDATE chat_log SET ${sets.join(", ")} WHERE id = ?`).run(...args, row.id);
    const entry = this.get(row.id) as ChatEntry;
    for (const l of this.listeners) l(entry, "update");
  }

  get(id: number): ChatEntry | undefined {
    const row = this.db.prepare("SELECT * FROM chat_log WHERE id = ?").get(id) as Row | undefined;
    return row ? toEntry(row) : undefined;
  }

  /** Newest last (chat order). */
  list(opts: { limit?: number; before?: number; filter?: ChatFilter; q?: string; botName?: string } = {}): ChatEntry[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (opts.before) {
      where.push("id < ?");
      args.push(opts.before);
    }
    switch (opts.filter) {
      case "bot":
        where.push("bot = 1");
        break;
      case "moderation":
        where.push("(warn = 1 OR deleted = 1)");
        break;
      case "patron":
        where.push("role = 'patron'");
        break;
      case "to-bot":
        where.push("(bot = 1 OR (tag IS NOT NULL AND bot = 0) OR LOWER(content) LIKE ?)");
        args.push(`%${(opts.botName ?? "camelbot").toLowerCase()}%`);
        break;
      default:
        break;
    }
    if (opts.q?.trim()) {
      where.push("(username LIKE ? OR content LIKE ?)");
      const like = `%${opts.q.trim()}%`;
      args.push(like, like);
    }
    const sql = `SELECT * FROM chat_log ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
    args.push(Math.min(Math.max(opts.limit ?? 100, 1), 500));
    return (this.db.prepare(sql).all(...args) as unknown as Row[]).map(toEntry).reverse();
  }

  byUser(userId: number, limit = 20): ChatEntry[] {
    const rows = this.db.prepare("SELECT * FROM chat_log WHERE user_id = ? AND bot = 0 ORDER BY id DESC LIMIT ?").all(userId, limit) as unknown as Row[];
    return rows.map(toEntry);
  }

  countSince(at: number): { all: number; bot: number } {
    const row = this.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bot), 0) AS b FROM chat_log WHERE at >= ?").get(at) as { n: number; b: number };
    return { all: row.n, bot: row.b };
  }

  prune(): void {
    this.db.prepare("DELETE FROM chat_log WHERE at < ?").run(this.now() - KEEP_DAYS * 86_400_000);
  }

  subscribe(listener: (e: ChatEntry, change: "add" | "update") => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
