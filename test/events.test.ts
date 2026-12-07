import { describe, expect, it } from "vitest";
import { EventLog } from "../src/core/events.js";
import { openDatabase } from "../src/db/database.js";
import { AlertCenter } from "../src/overlays/alerts.js";

describe("events (the Events screen)", () => {
  it("keeps every kind with its name and message, newest first, and filters them", () => {
    let now = 1_000_000;
    const db = openDatabase(":memory:");
    const log = new EventLog(db, () => now);
    log.add({ type: "follow", who: "ayse_k" });
    now += 1000;
    log.add({ type: "donation", who: "kerem", amount: 150, message: "Kral bu maç rampage gelir", title: "₺150", source: "BynoGame", big: true });
    now += 1000;
    log.add({ type: "kicks", who: "Zengin", amount: 500, message: "helal kralım" });
    now += 1000;
    log.add({ type: "gift", who: "zengin", amount: 5 });

    const all = log.list();
    expect(all.map((e) => e.type)).toEqual(["gift", "kicks", "donation", "follow"]);
    expect(all[2]).toMatchObject({ who: "kerem", amount: 150, message: "Kral bu maç rampage gelir", title: "₺150", source: "BynoGame", big: true, thanked: false });
    expect(log.list({ types: ["donation", "kicks"] }).map((e) => e.who)).toEqual(["Zengin", "kerem"]);
    expect(log.list({ q: "@zeng" }).length).toBe(2);
    expect(log.list({ from: 1_002_000 }).length).toBe(2);
  });

  it("counts a range, marks thanks and ranks who gave the most", () => {
    let now = 5_000;
    const db = openDatabase(":memory:");
    const log = new EventLog(db, () => now++);
    const f = log.add({ type: "follow", who: "a" });
    log.add({ type: "sub", who: "b", amount: 3 });
    log.add({ type: "gift", who: "c", amount: 5 });
    log.add({ type: "kicks", who: "c", amount: 100 });
    log.add({ type: "donation", who: "d", amount: 35 });
    log.add({ type: "donation", who: "C", amount: 10 });

    log.thank(f.id);
    expect(log.summary(0)).toEqual({ follows: 1, subs: 1, gifts: 1, giftedSubs: 5, kicks: 100, kicksGifts: 1, donations: 2, donationWorth: 45, unthanked: 5, total: 6 });
    expect(log.list({ unthanked: true }).some((e) => e.id === f.id)).toBe(false);
    log.thank(f.id, false);
    expect(log.get(f.id)?.thanked).toBe(false);

    // c: ₺10 + 100 KICKs at ₺0.4 + 5 subs at ₺160 = ₺850; d: ₺35.
    const top = log.top(0, Number.MAX_SAFE_INTEGER, { kick: 0.4, sub: 160 });
    expect(top[0]).toMatchObject({ donated: 10, kicks: 100, giftedSubs: 5, worth: 850 });
    expect(top[1]).toMatchObject({ who: "d", worth: 35 });
    // Without a rate it ranks by donations alone.
    expect(log.top(0, Number.MAX_SAFE_INTEGER, null)[0]).toMatchObject({ who: "d", worth: null });
  });

  it("fills itself once from an older install's stream stats and donations, all counted as thanked", () => {
    const db = openDatabase(":memory:");
    const ins = db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, ?, ?)");
    ins.run(100, "follow", "old_follower", null);
    ins.run(200, "sub", "old_sub", 2);
    ins.run(300, "live", null, null);
    ins.run(410, "donation", "kerem", 150);
    db.prepare("INSERT INTO donations (platform, external_id, at, sender, message, amount, currency, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("bynogame", "x1", 400, "kerem", "eski mesaj", 150, "TRY", 0);
    db.prepare("INSERT INTO donations (platform, external_id, at, sender, message, amount, currency, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("kicks", "x2", 500, "tolga", "gg", 100, "KICKS", 0);
    db.prepare("INSERT INTO donations (platform, external_id, at, sender, message, amount, currency, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("camelbot", "t", 600, "Test", "", 5, "USD", 1);

    const log = new EventLog(db, () => 1_000);
    const list = log.list();
    expect(list.map((e) => [e.type, e.who])).toEqual([
      ["kicks", "tolga"],
      ["donation", "kerem"],
      ["sub", "old_sub"],
      ["follow", "old_follower"],
    ]);
    expect(list[1]).toMatchObject({ amount: 150, message: "eski mesaj", title: "₺150", source: "BynoGame" });
    expect(list.every((e) => e.thanked)).toBe(true);

    // Only once: a second start adds nothing.
    new EventLog(db, () => 2_000);
    expect(new EventLog(db).list().length).toBe(4);
  });

  it("replays an alert even when that kind is switched off", () => {
    const settings = { get: () => ({ overlays: { types: { follow: false } } }) } as unknown as ConstructorParameters<typeof AlertCenter>[0];
    const alerts = new AlertCenter(settings, () => 1);
    const seen: string[] = [];
    alerts.subscribe((a) => seen.push(a.who));
    expect(alerts.push({ type: "follow", who: "x", amount: null, message: null, title: null })).toBeUndefined();
    alerts.show({ type: "follow", who: "y", amount: null, message: null, title: null });
    expect(seen).toEqual(["y"]);
  });
});
