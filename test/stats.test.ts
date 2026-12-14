import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { Earnings } from "../src/earnings/earnings.js";
import { kvSet } from "../src/db/kv.js";
import { Stats } from "../src/stats/stats.js";

const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 12, 17, 0);

function setup(now: number, liveSince: number | null = null, kick: { subscribers?: boolean | null } = {}) {
  const db = openDatabase(":memory:");
  const ev = (at: number, type: string, amount: number | null = null) => db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, 'x', ?)").run(at, type, amount);
  const watch = (at: number, viewers: number) => db.prepare("INSERT INTO viewer_samples (at, viewers) VALUES (?, ?)").run(at, viewers);
  const chat = (at: number, user: number, bot = 0) => db.prepare("INSERT INTO chat_log (at, user_id, username, content, bot) VALUES (?, ?, ?, 'x', ?)").run(at, user, `u${user}`, bot);
  const person = (id: number, at: number) => db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (?, ?, ?, ?, 1)").run(id, `u${id}`, at, at);
  const earnings = new Earnings({
    db,
    now: () => now,
    timezone: () => "Europe/Istanbul",
    rates: () => ({ subUsd: 1, kickUsd: 1 }),
    currency: () => "USD",
    usdRate: async () => 1,
    liveSince: () => liveSince,
    blerpRewards: () => [],
  });
  const stats = new Stats({ db, now: () => now, earnings, live: () => ({ isLive: liveSince !== null, viewers: 0, peak: 0 }), activeSubs: () => 7, hasSubscribers: () => kick.subscribers ?? null, kickCheckedAt: () => now - MIN });
  return { db, ev, watch, chat, person, report: (r: Parameters<Stats["report"]>[0]) => stats.report(r) as any };
}

describe("Statistics", () => {
  it("gives a stream's average and peak viewers, chat and new people, and compares with the one before", () => {
    const s = setup(T0 + 2 * DAY);
    s.ev(T0, "live");
    s.watch(T0 + MIN, 10);
    s.watch(T0 + 2 * MIN, 20);
    s.ev(T0 + H, "offline");
    const b = T0 + DAY;
    s.ev(b, "live");
    s.watch(b + MIN, 40);
    s.watch(b + 2 * MIN, 41);
    s.chat(b + MIN, 1);
    s.chat(b + MIN, 2);
    s.chat(b + 3 * MIN, 1);
    s.chat(b + 3 * MIN, 99, 1);
    s.person(1, T0);
    s.person(2, b + MIN);
    s.ev(b + 5 * MIN, "follow");
    s.ev(b + 6 * MIN, "sub", 1);
    s.ev(b + 7 * MIN, "gift", 5);
    s.ev(b + 2 * H, "offline");
    const r = s.report("stream");
    expect(r.totals).toEqual({ avg: 40.5, peak: 41, messages: 3, chatters: 2, newChatters: 1, follows: 1, subs: 6, streams: 1, minutes: 120 });
    expect(r.previous).toMatchObject({ avg: 15, peak: 20, messages: 0, minutes: 60 });
    expect(r.timeline.step).toBe(1);
    expect(r.timeline.points).toHaveLength(120);
    expect(r.timeline.points.slice(0, 4).map((p: any) => [p.viewers, p.messages])).toEqual([[null, 0], [40, 2], [41, 0], [null, 1]]);
    expect(r.top.map((p: any) => [p.name, p.messages])).toEqual([["u1", 2], ["u2", 1]]);
    const all = s.report("30d");
    expect(all.streams.map((x: any) => x.avg)).toEqual([40.5, 15]);
    expect(all.timeline).toBeNull();
  });

  it("measures Kick's steps over 30 days, the first one over everything", () => {
    const s = setup(T0 + 40 * DAY);
    s.ev(T0, "live");
    s.watch(T0 + MIN, 500);
    s.ev(T0 + 4 * H, "offline");
    const b = T0 + 39 * DAY;
    s.ev(b, "live");
    s.watch(b + MIN, 60);
    s.ev(b + 16 * H, "offline");
    const { tiers, since } = s.report("7d").kick;
    expect(since).toBeNull();
    expect(tiers[0].goals).toEqual([{ key: "hours", need: 5, have: 20 }]);
    expect(Object.fromEntries(tiers[1].goals.map((g: any) => [g.key, g.have]))).toEqual({ average: 60, hours: 16, chatters: 0, subs: 7 });
    expect(tiers[2].goals.map((g: any) => g.need)).toEqual([75, 30, 250, 25]);
  });

  it("takes an old stream's chat from its recap once its lines are gone, and knows no average for it", () => {
    const s = setup(T0 + 100 * DAY);
    s.ev(T0, "live");
    s.ev(T0 + H, "offline");
    const recap = { startedAt: T0, endedAt: T0 + H, peakViewers: 33, messages: 120, chatters: 14 };
    s.db.prepare("INSERT INTO stream_recaps (started_at, ended_at, stats, line) VALUES (?, ?, ?, '')").run(T0, T0 + H, JSON.stringify(recap));
    s.chat(T0 + 99 * DAY, 1);
    expect(s.report("all").streams[0]).toMatchObject({ avg: null, peak: 33, messages: 120, chatters: 14 });
  });

  it("is empty but whole before the first stream", () => {
    const r = setup(T0).report("30d");
    expect(r.totals).toMatchObject({ avg: null, peak: null, messages: 0, streams: 0 });
    expect(r.kick).toMatchObject({ since: null, empty: true, subsOpen: null, checkedAt: T0 - MIN });
    expect(setup(T0).report("stream").timeline).toBeNull();
  });

  it("counts since its first chat line, before any stream was seen", () => {
    const s = setup(T0 + 5 * DAY);
    s.chat(T0, 1);
    expect(s.report("30d").kick).toMatchObject({ since: T0, empty: false });
  });

  it("knows subs are open when Kick shows subscribers, or when the streamer says so", () => {
    expect(setup(T0, null, { subscribers: true }).report("30d").kick.subsOpen).toBe("kick");
    const s = setup(T0, null, { subscribers: false });
    expect(s.report("30d").kick.subsOpen).toBeNull();
    kvSet(s.db, "kick_subs_open", "1", T0);
    expect(s.report("30d").kick.subsOpen).toBe("you");
  });
});
