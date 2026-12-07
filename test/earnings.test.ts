import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { Earnings } from "../src/earnings/earnings.js";

const H = 3_600_000;
// Friday 4 Dec 2026, 17:00 UTC = 20:00 in Istanbul.
const T0 = Date.UTC(2026, 11, 4, 17, 0, 0);

/** A lira streamer at 50 lira a dollar unless `currency` / `usdRate` say otherwise. */
function setup(opts: { now: number; liveSince?: number | null; usdRate?: number | null; currency?: string; blerp?: string[] }) {
  const db = openDatabase(":memory:");
  const ev = (at: number, type: string, username: string | null, amount: number | null) =>
    db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, ?, ?)").run(at, type, username, amount);
  // A donation in lira, worth a fiftieth of it in dollars when it arrived.
  const don = (at: number, sender: string, lira: number, platform = "bynogame", test = 0) =>
    db.prepare("INSERT INTO donations (platform, external_id, at, sender, message, amount, currency, value_usd, test) VALUES (?, ?, ?, ?, '', ?, 'TRY', ?, ?)").run(platform, `${at}-${sender}`, at, sender, lira, lira / 50, test);
  const earnings = new Earnings({
    db,
    now: () => opts.now,
    timezone: () => "Europe/Istanbul",
    rates: () => ({ subUsd: 4.74, kickUsd: 0.0095 }),
    currency: () => opts.currency ?? "TRY",
    usdRate: async () => (opts.usdRate === undefined ? 50 : opts.usdRate),
    liveSince: () => opts.liveSince ?? null,
    blerpRewards: () => opts.blerp ?? [],
  });
  return { db, ev, don, earnings };
}

describe("Earnings", () => {
  it("counts a finished stream: subs, gifted subs, KICKs and donations, with money from the rates", async () => {
    const { ev, don, earnings } = setup({ now: T0 + 10 * H });
    ev(T0, "live", null, null);
    ev(T0 + 10 * 60_000, "sub", "deniz", 1);
    ev(T0 + 70 * 60_000, "gift", "zengin", 5);
    ev(T0 + 80 * 60_000, "kicks", "kerem", 1000);
    ev(T0 + 81 * 60_000, "follow", "yeni", null);
    don(T0 + 90 * 60_000, "mert07", 150);
    don(T0 + 95 * 60_000, "Test", 999, "camelbot", 1);
    ev(T0 + 2 * H, "offline", null, null);

    const r = (await earnings.report("stream")) as any;
    expect(r.session).toMatchObject({ start: T0, end: T0 + 2 * H, live: false });
    expect(r.totals).toMatchObject({ subs: 1, gifted: 5, kicks: 1000, kickGifts: 1, donations: 1, donated: 150, minutes: 120, streams: 1 });
    // 6 subs × $4.74 × ₺50 + 1000 × $0.0095 × ₺50 + ₺150
    expect(r.totals.money).toEqual({ subs: 1422, kicks: 475, donations: 150, total: 2047 });
    expect(r.totals.perHour).toBeCloseTo(1023.5);
    expect(r.group).toBe("hour");
    expect(r.buckets.map((b: any) => b.money.total)).toEqual([237 + 0, 1185 + 475 + 150]);
    expect(r.fans[0]).toMatchObject({ name: "zengin", gifted: 5, total: 1185 });
    expect(r.live).toBeNull();
  });

  it("compares a live stream with the last one at the same point and fills the live band", async () => {
    const day = 24 * H;
    const now = T0 + 2 * day + 90 * 60_000;
    const { ev, earnings } = setup({ now, liveSince: T0 + 2 * day });
    ev(T0, "live", null, null);
    ev(T0 + 30 * 60_000, "kicks", "a", 2000);
    ev(T0 + 3 * H, "kicks", "a", 5000);
    ev(T0 + 4 * H, "offline", null, null);
    ev(T0 + 2 * day, "live", null, null);
    ev(T0 + 2 * day + 20 * 60_000, "sub", "b", 1);

    const r = (await earnings.report("stream")) as any;
    expect(r.session.live).toBe(true);
    expect(r.totals.minutes).toBe(90);
    // The last stream at 90 minutes had only its first 2,000 KICKs.
    expect(r.previous.kicks).toBe(2000);
    expect(r.live.money.total).toBe(237);
    expect(r.live.last.atThisPoint).toBe(950);
    expect(r.live.last.total).toBe(950 + 2375);
    expect(r.live.running.at(-1)).toEqual([90, 237]);
    expect(r.live.byHour).toHaveLength(2);

    const last = (await earnings.report("last")) as any;
    expect(last.session).toMatchObject({ start: T0, end: T0 + 4 * H, live: false });
    expect(last.totals.kicks).toBe(7000);
  });

  it("groups 30 days by day, finds the best hours and counts Blerp plays without pricing them", async () => {
    const now = T0 + 5 * H;
    const { db, ev, earnings } = setup({ now, blerp: ["r-blerp"] });
    ev(T0, "live", null, null);
    ev(T0 + 2 * H + 5 * 60_000, "kicks", "a", 4000);
    ev(T0 + 3 * H, "offline", null, null);
    const red = (id: string, at: number, status: string) =>
      db.prepare("INSERT INTO redemptions (id, at, reward_id, reward_title, cost, user_id, username, user_input, status, updated_at) VALUES (?, ?, 'r-blerp', 'Blerp', 100, 1, 'x', '', ?, ?)").run(id, at, status, at);
    red("1", T0 + H, "accepted");
    red("2", T0 + H, "rejected");

    const r = (await earnings.report("30d")) as any;
    expect(r.group).toBe("day");
    expect(r.buckets.length).toBeGreaterThanOrEqual(30);
    expect(r.totals.blerp).toBe(1);
    expect(r.totals.money.total).toBe(1900);
    // Friday (4) at 22:00 Istanbul time earned ₺1,900 in one hour live.
    expect(r.heat.cells[4][22]).toBe(1900);
    expect(r.heat.cells[4][20]).toBe(0);
    expect(r.heat.cells[3][22]).toBeNull();
    expect(r.previous).not.toBeNull();
  });

  it("still counts when the dollar rate is unknown, pricing only donations", async () => {
    const { ev, don, earnings } = setup({ now: T0 + 3 * H, usdRate: null });
    ev(T0, "live", null, null);
    ev(T0 + H, "sub", "a", 1);
    don(T0 + H, "b", 40);
    ev(T0 + 2 * H, "offline", null, null);
    const r = (await earnings.report("stream")) as any;
    expect(r.rates.usdRate).toBeNull();
    expect(r.totals.subs).toBe(1);
    expect(r.totals.money).toEqual({ subs: 0, kicks: 0, donations: 40, total: 40 });
  });

  it("shows a dollar streamer everything in dollars, lira donations at their dollar worth", async () => {
    const { ev, don, earnings } = setup({ now: T0 + 3 * H, usdRate: 1, currency: "USD" });
    ev(T0, "live", null, null);
    ev(T0 + H, "sub", "a", 1);
    ev(T0 + H, "kicks", "k", 100);
    don(T0 + H, "b", 150);
    ev(T0 + 2 * H, "offline", null, null);
    const r = (await earnings.report("stream")) as any;
    expect(r.rates).toMatchObject({ usdRate: 1, currency: "USD" });
    expect(r.totals).toMatchObject({ donated: 3, money: { subs: 4.74, kicks: 0.95, donations: 3, total: 8.69 } });
  });
});
