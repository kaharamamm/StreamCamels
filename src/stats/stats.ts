import type { Database } from "../db/database.js";
import { kvGet } from "../db/kv.js";
import type { Earnings, EarningsRange, StreamSession } from "../earnings/earnings.js";
import type { RecapStats } from "../stream/recap.js";

export interface StatsDeps {
  db: Database;
  now: () => number;
  /** Streams and time ranges are the Earnings screen's. */
  earnings: Earnings;
  live: () => { isLive: boolean; viewers: number; peak: number };
  /** Active subs, from Kick's channel info; null when Kick has not answered. */
  activeSubs: () => number | null;
  /** Kick shows subscribers (so subs are open); null when Kick has not answered. */
  hasSubscribers?: () => boolean | null;
  /** When Kick's channel info was last read (0: not yet). */
  kickCheckedAt?: () => number;
}

/** The streamer's own word that Kick opened subscriptions (kv), for a channel nobody has subscribed to yet. */
export const SUBS_OPEN_KEY = "kick_subs_open";

/** What one stream, or a stretch of days, looked like. Average and peak are null where no viewer count was kept. */
export interface Numbers {
  avg: number | null;
  peak: number | null;
  messages: number;
  chatters: number;
  newChatters: number;
  follows: number;
  subs: number;
}

export interface Goal {
  key: "hours" | "average" | "chatters" | "subs";
  need: number;
  /** null: not known yet. */
  have: number | null;
}

export interface Tier {
  id: "streamer" | "verified" | "partner";
  goals: Goal[];
}

/**
 * Kick's own requirements, read on help.kick.com on 12 Dec 2026 (articles 12273402, 7135949 and 8894103; Kick says
 * they can change). Everything but the 5 hours counts over the last 30 days. Followers, 2-step sign-in, VODs and rule
 * breaks are also asked for, but Kick does not give them to apps: the screen names them and links Kick's own page.
 */
export const KICK_TIERS = {
  streamer: { hours: 5 },
  verified: { hours: 15, average: 50, chatters: 100, subs: 10 },
  partner: { hours: 30, average: 75, chatters: 250, subs: 25 },
} as const;

const DAY = 86_400_000;
const GOAL_DAYS = 30;
/** Points in a stream's viewer line: enough for the widest screen. */
const MAX_POINTS = 180;

/** How the streams are doing: viewers, chat and new people, and how far Kick's tick and partner program are. */
export class Stats {
  constructor(private readonly d: StatsDeps) {}

  report(range: EarningsRange): Record<string, unknown> {
    const now = this.d.now();
    const { from, to, prev, session, sessions } = this.d.earnings.window(range);
    const streams = sessions.filter((s) => s.end > from && s.start < to);
    return {
      range,
      now,
      session: session ? { start: session.start, end: session.end, live: session.live } : null,
      totals: { ...this.numbers(from, to, streams, range === "all"), streams: streams.length, minutes: this.d.earnings.minutesLive(sessions, from, to) },
      previous: prev ? { ...this.numbers(prev.from, prev.to, sessions.filter((s) => s.end > prev.from && s.start < prev.to)), minutes: this.d.earnings.minutesLive(sessions, prev.from, prev.to) } : null,
      timeline: session ? this.timeline(session) : null,
      // Stream markers of that stream, with their time into it (src/stream/markers.ts).
      markers: session
        ? (this.d.db.prepare("SELECT id, at, note, by FROM stream_markers WHERE at >= ? AND at <= ? ORDER BY at").all(session.start, session.end) as Array<{ id: number; at: number; note: string; by: string }>).map((m) => ({ ...m, offset: m.at - session.start }))
        : [],
      streams: streams
        .slice()
        .reverse()
        .slice(0, 60)
        .map((s) => ({ start: s.start, end: s.end, live: s.live, minutes: Math.round((s.end - s.start) / 60_000), ...this.numbers(s.start, s.end, [s]) })),
      top: this.top(from, to),
      kick: this.kick(now, sessions),
    };
  }

  /**
   * Counts between two moments. Chat lines are kept 60 days; older streams come from their saved recap, and "all"
   * counts people from the list of everyone who ever chatted.
   */
  private numbers(from: number, to: number, streams: StreamSession[], all = false): Numbers {
    const one = <T>(sql: string, ...args: number[]) => this.d.db.prepare(sql).get(...args) as T;
    const v = one<{ avg: number | null; peak: number | null }>("SELECT AVG(viewers) AS avg, MAX(viewers) AS peak FROM viewer_samples WHERE at >= ? AND at <= ?", from, to);
    const chat = one<{ n: number; people: number }>("SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS people FROM chat_log WHERE bot = 0 AND at >= ? AND at <= ?", from, to);
    const fresh = one<{ n: number }>("SELECT COUNT(*) AS n FROM viewers WHERE first_seen >= ? AND first_seen <= ?", from, to);
    const ev = this.d.db
      .prepare("SELECT type, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM stream_events WHERE at >= ? AND at <= ? AND type IN ('follow', 'sub', 'gift') GROUP BY type")
      .all(from, to) as Array<{ type: string; n: number; amount: number }>;
    const of = (t: string) => ev.find((e) => e.type === t);
    const firstLine = one<{ at: number | null }>("SELECT MIN(at) AS at FROM chat_log").at ?? Infinity;
    const recaps = streams.map((s) => this.recap(s)).filter((r): r is RecapStats => r !== null);
    const pruned = recaps.filter((r) => r.endedAt < firstLine);
    const peaks = [v.peak, ...recaps.map((r) => r.peakViewers || null), streams.some((s) => s.live) ? this.d.live().peak || null : null].filter((n): n is number => n !== null);
    const people = all ? one<{ n: number }>("SELECT COUNT(*) AS n FROM viewers").n : 0;
    return {
      avg: v.avg === null ? null : Math.round(v.avg * 10) / 10,
      peak: peaks.length ? Math.max(...peaks) : null,
      messages: chat.n + pruned.reduce((n, r) => n + r.messages, 0),
      chatters: Math.max(people, chat.people, ...pruned.map((r) => r.chatters)),
      newChatters: fresh.n,
      follows: of("follow")?.n ?? 0,
      subs: (of("sub")?.n ?? 0) + (of("gift")?.amount ?? 0),
    };
  }

  private recap(s: StreamSession): RecapStats | null {
    if (s.live) return null;
    const row = this.d.db.prepare("SELECT stats FROM stream_recaps WHERE started_at >= ? AND started_at < ? ORDER BY id DESC LIMIT 1").get(s.start - 60_000, s.end) as { stats: string } | undefined;
    return row ? (JSON.parse(row.stats) as RecapStats) : null;
  }

  /** One stream over time: average viewers and chat messages per slice of it. */
  private timeline(s: StreamSession): { step: number; points: Array<{ at: number; viewers: number | null; messages: number }> } {
    const minutes = Math.max(1, Math.ceil((s.end - s.start) / 60_000));
    const step = [1, 2, 5, 10, 15, 30, 60].find((m) => minutes / m <= MAX_POINTS) ?? 60;
    const ms = step * 60_000;
    const slices = Math.ceil(minutes / step);
    const bucket = (sql: string) => new Map((this.d.db.prepare(sql).all(s.start, ms, s.start, s.end) as Array<{ i: number; v: number }>).map((r) => [r.i, r.v]));
    const viewers = bucket("SELECT CAST((at - ?) / ? AS INTEGER) AS i, AVG(viewers) AS v FROM viewer_samples WHERE at >= ? AND at <= ? GROUP BY i");
    const chat = bucket("SELECT CAST((at - ?) / ? AS INTEGER) AS i, COUNT(*) AS v FROM chat_log WHERE bot = 0 AND at >= ? AND at <= ? GROUP BY i");
    return {
      step,
      points: Array.from({ length: slices }, (_, i) => {
        const v = viewers.get(i);
        return { at: s.start + i * ms, viewers: v === undefined ? null : Math.round(v), messages: chat.get(i) ?? 0 };
      }),
    };
  }

  private top(from: number, to: number): Array<{ userId: number; name: string; messages: number }> {
    return this.d.db
      .prepare("SELECT user_id AS userId, username AS name, COUNT(*) AS messages FROM chat_log WHERE bot = 0 AND user_id IS NOT NULL AND at >= ? AND at <= ? GROUP BY user_id ORDER BY messages DESC LIMIT 8")
      .all(from, to) as Array<{ userId: number; name: string; messages: number }>;
  }

  /**
   * Kick's three steps against what CamelBot counted. `since` is set while it has counted for less than 30 days (from
   * its first chat line, viewer count or stream, whichever came first); `empty` when it has counted nothing yet.
   * `subsOpen` says how the first step is known done without 5 counted hours: Kick shows subscribers, or the streamer
   * said so.
   */
  private kick(now: number, sessions: StreamSession[]): { tiers: Tier[]; since: number | null; empty: boolean; subsOpen: "kick" | "you" | null; checkedAt: number | null } {
    const from = now - GOAL_DAYS * DAY;
    const n = this.numbers(from, now, []);
    const hours = (minutes: number) => Math.round((minutes / 60) * 10) / 10;
    const month = hours(this.d.earnings.minutesLive(sessions, from, now));
    const subs = this.d.activeSubs();
    const tier = (id: "verified" | "partner"): Tier => {
      const t = KICK_TIERS[id];
      return {
        id,
        goals: [
          { key: "average", need: t.average, have: n.avg },
          { key: "hours", need: t.hours, have: month },
          { key: "chatters", need: t.chatters, have: n.chatters },
          { key: "subs", need: t.subs, have: subs },
        ],
      };
    };
    const firsts = [
      (this.d.db.prepare("SELECT MIN(at) AS at FROM viewer_samples").get() as { at: number | null }).at,
      (this.d.db.prepare("SELECT MIN(at) AS at FROM chat_log WHERE bot = 0").get() as { at: number | null }).at,
      sessions[0]?.start ?? null,
    ].filter((x): x is number => x !== null);
    const first = firsts.length ? Math.min(...firsts) : null;
    const subsOpen = this.d.hasSubscribers?.() ? "kick" : kvGet(this.d.db, SUBS_OPEN_KEY) === "1" ? "you" : null;
    return {
      tiers: [{ id: "streamer", goals: [{ key: "hours", need: KICK_TIERS.streamer.hours, have: hours(this.d.earnings.minutesLive(sessions, 0, now)) }] }, tier("verified"), tier("partner")],
      since: first !== null && first > from ? first : null,
      empty: first === null,
      subsOpen,
      checkedAt: this.d.kickCheckedAt?.() || null,
    };
  }
}
