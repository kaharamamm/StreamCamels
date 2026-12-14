import type { Database } from "../db/database.js";
import { PLATFORM_LABEL, type DonationPlatform } from "../donations/types.js";
import { money } from "../util/money.js";

/** What the Events screen lists (owner, 7 Dec 2026): who followed, subbed, gifted, sent KICKs, donated or raided. */
export type EventType = "follow" | "sub" | "gift" | "kicks" | "donation" | "raid";
export const EVENT_TYPES: EventType[] = ["follow", "sub", "gift", "kicks", "donation", "raid"];

export interface StreamEvent {
  id: number;
  at: number;
  type: EventType;
  who: string;
  /** Months (sub), subs given (gift), KICKs, viewers (raid), worth in the King's currency (donation). */
  amount: number | null;
  /** Their message (KICKs, donation), commands taken out. */
  message: string | null;
  /** The donation as it was given ($5, ₺150); "renewal" for a renewed sub. */
  title: string | null;
  /** Where a donation came from (BynoGame, Streamlabs…). */
  source: string | null;
  /** The bigger donation alert. */
  big: boolean;
  /** The King marked it thanked (his own thank-you on stream; CamelBot's chat thanks are separate). */
  thanked: boolean;
}

export interface EventFilter {
  types?: EventType[];
  from?: number;
  to?: number;
  unthanked?: boolean;
  /** Part of a name. */
  q?: string;
  /** Older than this id (paging). */
  before?: number;
  limit?: number;
}

export interface EventSummary {
  follows: number;
  subs: number;
  gifts: number;
  giftedSubs: number;
  kicks: number;
  kicksGifts: number;
  donations: number;
  donationWorth: number;
  unthanked: number;
  total: number;
}

export interface TopSupporter {
  who: string;
  /** Donations in the King's currency. */
  donated: number;
  kicks: number;
  giftedSubs: number;
  /** Everything together in the King's currency (KICKs and gifted subs at the Earnings estimate), null without a rate. */
  worth: number | null;
}

type Row = { id: number; at: number; type: EventType; who: string; amount: number | null; message: string | null; title: string | null; source: string | null; big: number; thanked_at: number | null };

const COLUMNS = "id, at, type, who, amount, message, title, source, big, thanked_at";

/**
 * Every follow, sub, gift, KICKs gift, donation and raid, kept with its name and message, for the Events screen and
 * the Overview card: thanked by the King, played on stream again. Tests are not kept.
 */
export class EventLog {
  private readonly listeners = new Set<(e: StreamEvent) => void>();

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {
    this.backfill();
  }

  add(e: { type: EventType; who: string; amount?: number | null; message?: string | null; title?: string | null; source?: string | null; big?: boolean }): StreamEvent {
    const at = this.now();
    const message = e.message?.trim() ? e.message.trim().slice(0, 500) : null;
    const res = this.db
      .prepare("INSERT INTO events (at, type, who, amount, message, title, source, big) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(at, e.type, e.who.slice(0, 60), e.amount ?? null, message, e.title ?? null, e.source ?? null, e.big ? 1 : 0);
    const event = this.get(Number(res.lastInsertRowid)) as StreamEvent;
    for (const l of this.listeners) l(event);
    return event;
  }

  get(id: number): StreamEvent | undefined {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM events WHERE id = ?`).get(id) as Row | undefined;
    return row ? toEvent(row) : undefined;
  }

  /** Newest first. */
  list(f: EventFilter = {}): StreamEvent[] {
    const { where, args } = whereOf(f);
    if (f.before) {
      where.push("id < ?");
      args.push(f.before);
    }
    const sql = `SELECT ${COLUMNS} FROM events ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
    args.push(Math.min(Math.max(f.limit ?? 50, 1), 200));
    return (this.db.prepare(sql).all(...args) as Row[]).map(toEvent);
  }

  /**
   * The stream's supporters, biggest first whatever their time (gifts, then donations and KICKs, then raids, then
   * subs; by size, then newest): the Ending screen's list stays right on a busy stream.
   */
  supporters(from: number, limit = 300): StreamEvent[] {
    const sql = `SELECT ${COLUMNS} FROM events WHERE at >= ? AND type IN ('gift', 'donation', 'kicks', 'raid', 'sub')
      ORDER BY CASE type WHEN 'gift' THEN 3 WHEN 'donation' THEN 2 WHEN 'kicks' THEN 2 WHEN 'raid' THEN 1 ELSE 0 END DESC, COALESCE(amount, 0) DESC, at DESC LIMIT ?`;
    return (this.db.prepare(sql).all(from, limit) as Row[]).map(toEvent);
  }

  /** Who gifted the most subs since `from`, counted over every gift (not only the top supporters). */
  topGifter(from: number): { who: string; n: number } | null {
    const row = this.db
      .prepare("SELECT MAX(who) AS who, SUM(COALESCE(amount, 1)) AS n FROM events WHERE type = 'gift' AND at >= ? GROUP BY lower(who) ORDER BY n DESC, MAX(at) DESC LIMIT 1")
      .get(from) as { who: string; n: number } | undefined;
    return row ? { who: row.who, n: row.n } : null;
  }

  summary(from: number, to = Infinity): EventSummary {
    const end = Number.isFinite(to) ? to : Number.MAX_SAFE_INTEGER;
    const rows = this.db
      .prepare("SELECT type, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount, SUM(thanked_at IS NULL) AS open FROM events WHERE at >= ? AND at < ? GROUP BY type")
      .all(from, end) as Array<{ type: EventType; n: number; amount: number; open: number }>;
    const by = (t: EventType) => rows.find((r) => r.type === t);
    return {
      follows: by("follow")?.n ?? 0,
      subs: by("sub")?.n ?? 0,
      gifts: by("gift")?.n ?? 0,
      giftedSubs: by("gift")?.amount ?? 0,
      kicks: by("kicks")?.amount ?? 0,
      kicksGifts: by("kicks")?.n ?? 0,
      donations: by("donation")?.n ?? 0,
      donationWorth: by("donation")?.amount ?? 0,
      unthanked: rows.reduce((a, r) => a + r.open, 0),
      total: rows.reduce((a, r) => a + r.n, 0),
    };
  }

  /** Who gave the most between from and to; `value` is a KICK's and a sub's worth in the King's currency. */
  top(from: number, to: number, value: { kick: number; sub: number } | null, limit = 5): TopSupporter[] {
    const rows = this.db
      .prepare(
        `SELECT MAX(who) AS who,
           COALESCE(SUM(CASE WHEN type = 'donation' THEN amount END), 0) AS donated,
           COALESCE(SUM(CASE WHEN type = 'kicks' THEN amount END), 0) AS kicks,
           COALESCE(SUM(CASE WHEN type = 'gift' THEN amount END), 0) AS gifted
         FROM events WHERE at >= ? AND at < ? AND type IN ('donation', 'kicks', 'gift') GROUP BY lower(who)`,
      )
      .all(from, to) as Array<{ who: string; donated: number; kicks: number; gifted: number }>;
    const worth = (r: (typeof rows)[number]) => (value ? r.donated + r.kicks * value.kick + r.gifted * value.sub : null);
    return rows
      .map((r) => ({ who: r.who, donated: r.donated, kicks: r.kicks, giftedSubs: r.gifted, worth: worth(r) }))
      .sort((a, b) => (b.worth ?? b.donated) - (a.worth ?? a.donated) || b.kicks - a.kicks || b.giftedSubs - a.giftedSubs)
      .slice(0, limit);
  }

  /** Marks an event thanked (or not). */
  thank(id: number, thanked = true): StreamEvent | undefined {
    this.db.prepare("UPDATE events SET thanked_at = ? WHERE id = ?").run(thanked ? this.now() : null, id);
    const e = this.get(id);
    if (e) for (const l of this.listeners) l(e);
    return e;
  }

  subscribe(listener: (e: StreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Installs from before the Events screen fill it once from what they kept: follows, subs and gifts from the stream
   * stats, KICKs and donations (with their messages) from the donations list. They count as thanked.
   */
  private backfill(): void {
    const done = this.db.prepare("SELECT value FROM kv WHERE key = 'events_backfilled'").get() as { value: string } | undefined;
    if (done) return;
    this.db.exec("BEGIN");
    try {
      const insert = this.db.prepare("INSERT INTO events (at, type, who, amount, message, title, source, big, thanked_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)");
      const stats = this.db
        .prepare("SELECT at, type, username, amount FROM stream_events WHERE type IN ('follow', 'sub', 'gift') ORDER BY at, id")
        .all() as Array<{ at: number; type: EventType; username: string | null; amount: number | null }>;
      const gifts = this.db
        .prepare("SELECT platform, at, sender, message, amount, currency FROM donations WHERE test = 0 ORDER BY at, id")
        .all() as Array<{ platform: DonationPlatform; at: number; sender: string; message: string; amount: number; currency: string }>;
      const worthOf = this.db.prepare("SELECT amount FROM stream_events WHERE type = 'donation' AND username = ? AND at >= ? AND at < ? ORDER BY at LIMIT 1");
      const all = [
        ...stats.map((s) => ({ at: s.at, type: s.type, who: s.username ?? "Someone", amount: s.amount, message: null as string | null, title: null as string | null, source: null as string | null })),
        ...gifts.map((g) => {
          const kicks = g.platform === "kicks";
          const worth = kicks ? null : ((worthOf.get(g.sender, g.at, g.at + 60_000) as { amount: number | null } | undefined)?.amount ?? null);
          return {
            at: g.at,
            type: (kicks ? "kicks" : "donation") as EventType,
            who: g.sender,
            amount: kicks ? g.amount : worth,
            message: g.message.trim() || null,
            title: kicks ? null : money(g.amount, g.currency),
            source: kicks ? null : (PLATFORM_LABEL[g.platform] ?? g.platform),
          };
        }),
      ].sort((a, b) => a.at - b.at);
      for (const e of all) insert.run(e.at, e.type, e.who, e.amount, e.message, e.title, e.source, e.at);
      this.db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES ('events_backfilled', '1', ?)").run(this.now());
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
}

function whereOf(f: EventFilter): { where: string[]; args: Array<string | number> } {
  const where: string[] = [];
  const args: Array<string | number> = [];
  if (f.types?.length) {
    where.push(`type IN (${f.types.map(() => "?").join(",")})`);
    args.push(...f.types);
  }
  if (f.from !== undefined) {
    where.push("at >= ?");
    args.push(f.from);
  }
  if (f.to !== undefined && Number.isFinite(f.to)) {
    where.push("at < ?");
    args.push(f.to);
  }
  if (f.unthanked) where.push("thanked_at IS NULL");
  if (f.q?.trim()) {
    where.push("lower(who) LIKE ?");
    args.push(`%${f.q.trim().toLowerCase().replace(/^@/, "")}%`);
  }
  return { where, args };
}

function toEvent(r: Row): StreamEvent {
  return { id: r.id, at: r.at, type: r.type, who: r.who, amount: r.amount, message: r.message, title: r.title, source: r.source, big: r.big === 1, thanked: r.thanked_at !== null };
}
