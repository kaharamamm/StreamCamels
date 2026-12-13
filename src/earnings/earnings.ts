import type { Database } from "../db/database.js";
import { WORTH_SQL, worthParams } from "../donations/rates.js";
import { zoneOffsetMs } from "../util/time.js";

export type EarningsRange = "stream" | "last" | "7d" | "30d" | "all";
export type EarningsGroup = "hour" | "day" | "week" | "month";

export interface EarningsDeps {
  db: Database;
  now: () => number;
  timezone: () => string;
  /** What a sub and one KICK are worth in dollars (the King's estimate; Kick publishes no KICK rate). */
  rates: () => { subUsd: number; kickUsd: number };
  /** The currency money shows in (bot.currency). */
  currency: () => string;
  /** That currency for a dollar (European Central Bank; 1 for dollars), or null when the rate is not known yet. */
  usdRate: () => Promise<number | null>;
  /** When the live stream started (Kick), or null when offline. */
  liveSince: () => number | null;
  /** Kick rewards the King marked as Blerp's: their redemptions count as Blerp plays. */
  blerpRewards: () => string[];
}

export interface StreamSession {
  start: number;
  end: number;
  live: boolean;
}

/** One thing that earned something: a sub, gifted subs, KICKs or a donation, or a Blerp play (counted only). */
interface Item {
  at: number;
  kind: "sub" | "gift" | "kicks" | "donation" | "blerp";
  who: string | null;
  /** Subs gifted, KICKs, or the donation's worth in the King's currency; 1 for a sub or a Blerp play. */
  amount: number;
  platform?: string;
}

export interface Counts {
  subs: number;
  gifted: number;
  kicks: number;
  kickGifts: number;
  biggestKicks: number;
  donations: number;
  donated: number;
  blerp: number;
}

export interface Money {
  subs: number;
  kicks: number;
  donations: number;
  total: number;
}

export interface Bucket extends Counts {
  start: number;
  /** Minutes live inside this bucket. */
  minutes: number;
  money: Money;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RANGE_DAYS: Record<"7d" | "30d", number> = { "7d": 7, "30d": 30 };

const empty = (): Counts => ({ subs: 0, gifted: 0, kicks: 0, kickGifts: 0, biggestKicks: 0, donations: 0, donated: 0, blerp: 0 });

/**
 * What the channel earned, from what CamelBot saw: Kick's sub, gift and KICKs events, the donations it counted and
 * the plays of Blerp's rewards. Money is in the King's currency: an estimate from his rates for subs and KICKs (in
 * dollars, at the day's rate), and donations at what arrived, before the platform's fee. Kick's payouts page has the
 * real pay.
 */
export class Earnings {
  private offsets = new Map<number, number>();

  constructor(private readonly d: EarningsDeps) {}

  /** Streams from CamelBot's live and offline marks (and Kick's start time for the live one), oldest first. */
  sessions(): StreamSession[] {
    const rows = this.d.db.prepare("SELECT at, type FROM stream_events WHERE type IN ('live', 'offline') ORDER BY at, id").all() as Array<{ at: number; type: string }>;
    const now = this.d.now();
    const out: StreamSession[] = [];
    let open: number | null = null;
    for (const r of rows) {
      if (r.type === "live") {
        if (open !== null) out.push({ start: open, end: this.lastEventBefore(open, r.at), live: false });
        open = r.at;
      } else if (open !== null) {
        out.push({ start: open, end: r.at, live: false });
        open = null;
      }
    }
    const liveAt = this.d.liveSince();
    if (open !== null) {
      // An open stream is the live one; if Kick says offline, CamelBot missed the end: it ends at its last event.
      if (liveAt !== null) out.push({ start: Math.min(open, liveAt), end: now, live: true });
      else out.push({ start: open, end: this.lastEventBefore(open, now), live: false });
    } else if (liveAt !== null) {
      out.push({ start: liveAt, end: now, live: true });
    }
    return out.filter((s) => s.end > s.start);
  }

  /** A range's start and end, the stretch it is compared with, and its stream (for "stream" and "last"). Shared with Statistics. */
  window(range: EarningsRange): { from: number; to: number; prev: { from: number; to: number } | null; session: StreamSession | null; sessions: StreamSession[] } {
    const now = this.d.now();
    const sessions = this.sessions();
    const live = sessions.find((s) => s.live) ?? null;
    const done = sessions.filter((s) => !s.live);

    // The window and the one it is compared with.
    let from: number;
    let to = now;
    let prev: { from: number; to: number } | null = null;
    let session: StreamSession | null = null;
    if (range === "stream" || range === "last") {
      session = range === "stream" ? (live ?? done.at(-1) ?? null) : (live ? done.at(-1) : done.at(-2)) ?? null;
      from = session?.start ?? now;
      to = session?.end ?? now;
      const before = session ? sessions.filter((s) => s.end <= session!.start).at(-1) : undefined;
      // A live stream is compared with the one before at the same point; a finished one with the whole one before.
      if (before) prev = { from: before.start, to: session?.live ? Math.min(before.end, before.start + (to - from)) : before.end };
    } else if (range === "all") {
      from = Math.min(this.firstAt() ?? now, sessions[0]?.start ?? now);
    } else {
      from = now - RANGE_DAYS[range] * DAY;
      prev = { from: from - RANGE_DAYS[range] * DAY, to: from };
    }
    return { from, to, prev, session, sessions };
  }

  /** The full report for the Earnings screen. */
  async report(range: EarningsRange, group?: EarningsGroup): Promise<Record<string, unknown>> {
    const now = this.d.now();
    const usdRate = await this.d.usdRate();
    const currency = this.d.currency();
    const worth = worthParams(currency, usdRate);
    const r = this.d.rates();
    const value = { sub: usdRate === null ? null : r.subUsd * usdRate, kick: usdRate === null ? null : r.kickUsd * usdRate };
    const { from, to, prev, session, sessions } = this.window(range);
    const live = sessions.find((s) => s.live) ?? null;
    const done = sessions.filter((s) => !s.live);

    const items = this.items(Math.min(from, prev?.from ?? from), to, worth);
    const inRange = items.filter((i) => i.at >= from && i.at < to);
    const counts = this.count(inRange);
    const money = this.money(counts, value);
    const minutes = this.minutesLive(sessions, from, to);
    const streams = sessions.filter((s) => s.end > from && s.start < to);
    const prevCounts = prev ? this.count(items.filter((i) => i.at >= prev!.from && i.at < prev!.to)) : null;

    const g: EarningsGroup = group ?? (range === "stream" || range === "last" ? "hour" : range === "all" ? (now - from > 120 * DAY ? "month" : "day") : "day");
    // Best hours need more than one stream: a stream range shows the last 30 days.
    const wide = range === "7d" || range === "30d" || range === "all";
    const heatFrom = wide ? from : now - 30 * DAY;
    const heatItems = wide ? inRange : this.items(heatFrom, now, worth);
    return {
      range,
      group: g,
      from,
      to,
      now,
      rates: { subUsd: r.subUsd, kickUsd: r.kickUsd, usdRate, currency },
      session: session ? { start: session.start, end: session.end, live: session.live } : null,
      totals: { ...counts, money, minutes, streams: streams.length, perHour: minutes >= 15 && money.total !== null ? money.total / (minutes / 60) : null },
      previous: prevCounts ? { ...prevCounts, money: this.money(prevCounts, value) } : null,
      buckets: this.buckets(inRange, sessions, from, to, g, value),
      heat: { from: heatFrom, cells: this.heat(heatItems, sessions, heatFrom, now, value) },
      fans: this.fans(inRange, value),
      byPlatform: this.byPlatform(inRange),
      streams: streams
        .slice()
        .reverse()
        .slice(0, 60)
        .map((s) => {
          const c = this.count(items.filter((i) => i.at >= s.start && i.at < s.end));
          return { start: s.start, end: s.end, live: s.live, minutes: Math.round((s.end - s.start) / 60_000), ...c, money: this.money(c, value) };
        }),
      live: live ? await this.liveBlock(live, done.at(-1) ?? null, value, worth) : null,
    };
  }

  /** The live band: so far, by the hour, and a running total against the last stream. */
  private async liveBlock(live: StreamSession, last: StreamSession | null, value: { sub: number | null; kick: number | null }, worth: [string, number | null]): Promise<Record<string, unknown>> {
    const items = this.items(Math.min(live.start, last?.start ?? live.start), live.end, worth);
    const mine = items.filter((i) => i.at >= live.start);
    const counts = this.count(mine);
    const money = this.money(counts, value);
    const elapsed = live.end - live.start;
    const running = (s: StreamSession, list: Item[]) => {
      const step = 5 * 60_000;
      const pts: Array<[number, number]> = [];
      let sum = 0;
      let i = 0;
      const sorted = list.filter((x) => x.at >= s.start && x.at < s.end).sort((a, b) => a.at - b.at);
      for (let t = s.start; ; t += step) {
        const stop = Math.min(t, s.end);
        while (i < sorted.length && sorted[i]!.at <= stop) sum += this.worth(sorted[i++]!, value) ?? 0;
        pts.push([Math.round((stop - s.start) / 60_000), Math.round(sum)]);
        if (stop >= s.end) break;
      }
      return pts;
    };
    const lastRun = last ? running(last, items) : null;
    const lastAtThisPoint = lastRun ? (lastRun.filter(([m]) => m <= elapsed / 60_000).at(-1)?.[1] ?? 0) : null;
    return {
      start: live.start,
      minutes: Math.round(elapsed / 60_000),
      ...counts,
      money,
      perHour: elapsed >= 15 * 60_000 && money.total !== null ? money.total / (elapsed / HOUR) : null,
      byHour: this.buckets(mine, [live], live.start, live.end, "hour", value),
      running: running(live, items),
      last: last ? { start: last.start, minutes: Math.round((last.end - last.start) / 60_000), running: lastRun, atThisPoint: lastAtThisPoint, total: lastRun?.at(-1)?.[1] ?? 0 } : null,
    };
  }

  /** `worth`: WORTH_SQL's parameters (the King's currency and its dollar rate). */
  private items(from: number, to: number, worth: [string, number | null]): Item[] {
    const out: Item[] = [];
    const events = this.d.db
      .prepare("SELECT at, type, username, amount FROM stream_events WHERE at >= ? AND at < ? AND type IN ('sub', 'gift', 'kicks')")
      .all(from, to) as Array<{ at: number; type: string; username: string | null; amount: number | null }>;
    for (const e of events) {
      const amount = e.type === "sub" ? 1 : Number(e.amount ?? 0);
      if (e.type !== "sub" && !(amount > 0)) continue;
      out.push({ at: e.at, kind: e.type as Item["kind"], who: e.username, amount });
    }
    const dons = this.d.db
      .prepare(`SELECT at, sender, ${WORTH_SQL} AS worth, platform FROM donations WHERE test = 0 AND platform != 'kicks' AND at >= ? AND at < ?`)
      .all(...worth, from, to) as Array<{ at: number; sender: string; worth: number | null; platform: string }>;
    for (const x of dons) out.push({ at: x.at, kind: "donation", who: x.sender, amount: Number(x.worth ?? 0), platform: x.platform });
    const blerp = this.d.blerpRewards();
    if (blerp.length) {
      const marks = blerp.map(() => "?").join(", ");
      const plays = this.d.db
        .prepare(`SELECT at, username FROM redemptions WHERE reward_id IN (${marks}) AND status != 'rejected' AND at >= ? AND at < ?`)
        .all(...blerp, from, to) as Array<{ at: number; username: string }>;
      for (const p of plays) out.push({ at: p.at, kind: "blerp", who: p.username, amount: 1 });
    }
    return out;
  }

  private count(items: Item[]): Counts {
    const c = empty();
    for (const i of items) {
      if (i.kind === "sub") c.subs += 1;
      else if (i.kind === "gift") c.gifted += i.amount;
      else if (i.kind === "kicks") {
        c.kicks += i.amount;
        c.kickGifts += 1;
        c.biggestKicks = Math.max(c.biggestKicks, i.amount);
      } else if (i.kind === "donation") {
        c.donations += 1;
        c.donated += i.amount;
      } else c.blerp += 1;
    }
    c.donated = Math.round(c.donated * 100) / 100;
    return c;
  }

  /** Money for counts, in the King's currency; subs and KICKs count 0 while the dollar rate is unknown. */
  private money(c: Counts, v: { sub: number | null; kick: number | null }): Money {
    const subs = v.sub === null ? 0 : (c.subs + c.gifted) * v.sub;
    const kicks = v.kick === null ? 0 : c.kicks * v.kick;
    const r = (n: number) => Math.round(n * 100) / 100;
    return { subs: r(subs), kicks: r(kicks), donations: r(c.donated), total: r(subs + kicks + c.donated) };
  }

  private worth(i: Item, v: { sub: number | null; kick: number | null }): number | null {
    if (i.kind === "sub") return v.sub;
    if (i.kind === "gift") return v.sub === null ? null : i.amount * v.sub;
    if (i.kind === "kicks") return v.kick === null ? null : i.amount * v.kick;
    if (i.kind === "donation") return i.amount;
    return 0;
  }

  minutesLive(sessions: StreamSession[], from: number, to: number): number {
    let ms = 0;
    for (const s of sessions) ms += Math.max(0, Math.min(s.end, to) - Math.max(s.start, from));
    return Math.round(ms / 60_000);
  }

  /** Local wall-clock time of a moment, as a UTC timestamp (the zone's offset is looked up once per hour). */
  private local(at: number): number {
    const key = Math.floor(at / HOUR);
    let off = this.offsets.get(key);
    if (off === undefined) {
      off = zoneOffsetMs(at, this.d.timezone());
      if (this.offsets.size > 20_000) this.offsets.clear();
      this.offsets.set(key, off);
    }
    return at + off;
  }

  /** The start of the hour, day, week (Monday) or month a moment falls in, in the King's time zone. */
  private bucketStart(at: number, g: EarningsGroup): number {
    const loc = this.local(at);
    const d = new Date(loc);
    let startLocal: number;
    if (g === "hour") startLocal = loc - (loc % HOUR);
    else if (g === "day") startLocal = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    else if (g === "week") startLocal = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    else startLocal = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    return startLocal - (loc - at);
  }

  private nextBucket(start: number, g: EarningsGroup): number {
    if (g === "hour") return start + HOUR;
    // Days, weeks and months step in local time (a clock change makes a day 23 or 25 hours long).
    const loc = this.local(start);
    const d = new Date(loc);
    const nextLocal =
      g === "day"
        ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
        : g === "week"
          ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 7)
          : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    return this.bucketStart(nextLocal - (loc - start) + 2 * HOUR, g);
  }

  private buckets(items: Item[], sessions: StreamSession[], from: number, to: number, g: EarningsGroup, value: { sub: number | null; kick: number | null }): Bucket[] {
    const out: Bucket[] = [];
    if (to <= from) return out;
    const index = new Map<number, Bucket>();
    for (let s = this.bucketStart(from, g), n = 0; s < to && n < 2000; s = this.nextBucket(s, g), n++) {
      const end = this.nextBucket(s, g);
      const b: Bucket = { start: s, minutes: this.minutesLive(sessions, Math.max(s, from), Math.min(end, to)), ...empty(), money: { subs: 0, kicks: 0, donations: 0, total: 0 } };
      out.push(b);
      index.set(s, b);
    }
    const groups = new Map<number, Item[]>();
    for (const i of items) {
      const key = this.bucketStart(i.at, g);
      const list = groups.get(key);
      if (list) list.push(i);
      else groups.set(key, [i]);
    }
    for (const [key, list] of groups) {
      const b = index.get(key);
      if (!b) continue;
      Object.assign(b, this.count(list));
      b.money = this.money(b, value);
    }
    return out;
  }

  /** Average money per hour live, by weekday (0 = Monday) and hour, for the hours that were live at least 15 minutes. */
  private heat(items: Item[], sessions: StreamSession[], from: number, to: number, value: { sub: number | null; kick: number | null }): Array<Array<number | null>> {
    const liveMs = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    const earned = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    const slot = (at: number) => {
      const d = new Date(this.local(at));
      return [(d.getUTCDay() + 6) % 7, d.getUTCHours()] as const;
    };
    for (const s of sessions) {
      const a = Math.max(s.start, from);
      const b = Math.min(s.end, to);
      for (let t = a; t < b; ) {
        const next = Math.min(b, this.bucketStart(t, "hour") + HOUR);
        const [w, h] = slot(t);
        liveMs[w]![h]! += next - t;
        t = next;
      }
    }
    for (const i of items) {
      const [w, h] = slot(i.at);
      earned[w]![h]! += this.worth(i, value) ?? 0;
    }
    return liveMs.map((row, w) => row.map((ms, h) => (ms >= 15 * 60_000 ? Math.round(earned[w]![h]! / (ms / HOUR)) : null)));
  }

  /** Who gave the most, in the King's currency (their own subs, gifted subs, KICKs and donations). */
  private fans(items: Item[], value: { sub: number | null; kick: number | null }): Array<Record<string, unknown>> {
    const by = new Map<string, { name: string; subs: number; gifted: number; kicks: number; donated: number; total: number }>();
    for (const i of items) {
      if (i.kind === "blerp" || !i.who || /^(anonim|anonymous|biri|someone)$/i.test(i.who)) continue;
      const key = i.who.toLowerCase();
      const f = by.get(key) ?? { name: i.who, subs: 0, gifted: 0, kicks: 0, donated: 0, total: 0 };
      if (i.kind === "sub") f.subs += 1;
      else if (i.kind === "gift") f.gifted += i.amount;
      else if (i.kind === "kicks") f.kicks += i.amount;
      else f.donated += i.amount;
      f.total += this.worth(i, value) ?? 0;
      by.set(key, f);
    }
    return [...by.values()]
      .sort((a, b) => b.total - a.total)
      .slice(0, 8)
      .map((f) => ({ ...f, total: Math.round(f.total * 100) / 100, donated: Math.round(f.donated * 100) / 100 }));
  }

  private byPlatform(items: Item[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const i of items) if (i.kind === "donation" && i.platform) out[i.platform] = (out[i.platform] ?? 0) + 1;
    return out;
  }

  private firstAt(): number | null {
    const a = this.d.db.prepare("SELECT MIN(at) AS at FROM stream_events").get() as { at: number | null };
    const b = this.d.db.prepare("SELECT MIN(at) AS at FROM donations WHERE test = 0").get() as { at: number | null };
    const list = [a.at, b.at].filter((x): x is number => typeof x === "number");
    return list.length ? Math.min(...list) : null;
  }

  private lastEventBefore(from: number, to: number): number {
    const r = this.d.db.prepare("SELECT MAX(at) AS at FROM stream_events WHERE at >= ? AND at < ?").get(from, to) as { at: number | null };
    return Math.max(from + 60_000, r.at ?? from);
  }
}
