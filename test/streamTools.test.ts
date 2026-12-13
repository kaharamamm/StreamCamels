import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { closestScene, moveFields, StreamEffects, type Effect } from "../src/obs/effects.js";
import { readTransform } from "../src/obs/layout.js";
import type { ObsSnapshot } from "../src/obs/obs.js";
import { EventLog } from "../src/core/events.js";
import { GoalBar } from "../src/overlays/goal.js";
import { SceneInfo, type SceneState } from "../src/overlays/scenes.js";
import { OUTRO_MS, SceneSwitch } from "../src/overlays/sceneSwitch.js";
import { SettingsStore } from "../src/settings/settings.js";
import { clockOf, Markers } from "../src/stream/markers.js";
import { API, FakeFetch, chatMessage, json, testConfig } from "./helpers.js";

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness(rng = () => 0) {
  const fake = new FakeFetch()
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false, rng });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  let n = 0;
  const chat = (content: string, senderId: number, senderName: string, badges: string[] = []) => bot.handleChat(chatMessage({ content, message_id: `c${++n}`, senderId, senderName, badges }));
  return { bot, fake, posts, chat };
}

describe("giveaways", () => {
  it("opens from chat, takes each !join once, draws fairly with extra entries for subs, and draws again", async () => {
    // rng 0.6 of 4 entries (ali 1, sub veli 2, ayse 1) lands in veli's two.
    const { bot, posts, chat } = harness(() => 0.6);
    bot.settings.update("giveaway", { subTickets: 2 });
    await chat("!giveaway Steam kartı", 1001, "mcvckaharamamm", ["broadcaster"]);
    expect(posts().at(-1)).toMatch(/Steam kartı/);
    await chat("!join", 2001, "ali");
    await chat("!katıl", 2002, "veli", ["subscriber"]);
    await chat("!join", 2002, "veli", ["subscriber"]);
    await chat("!join", 2003, "ayse");
    // A viewer cannot draw.
    await chat("!giveaway draw", 2001, "ali");
    expect(bot.giveaways.state().open).toMatchObject({ entries: 3 });

    await chat("!giveaway draw", 1001, "mcvckaharamamm", ["broadcaster"]);
    expect(posts().at(-1)).toMatch(/@veli/);
    expect(bot.giveaways.state()).toMatchObject({ open: null, last: { winner: "veli", entries: 3, canRedraw: true } });

    await bot.giveaways.redraw();
    expect(posts().at(-1)).not.toMatch(/@veli/);
    expect(bot.giveaways.state().recent[0]?.winner).not.toBe("veli");
    // Entries after the draw count for nothing.
    await chat("!join", 2004, "mehmet");
    expect(bot.giveaways.state().open).toBeNull();
  });

  it("leaves today's winner out of the next one, and says so when nobody entered", async () => {
    const { bot, posts } = harness(() => 0);
    await bot.giveaways.start("Birinci");
    bot.giveaways.enter(chatMessage({ senderId: 2001, senderName: "ali" }).sender);
    await bot.giveaways.draw();
    await bot.giveaways.start("İkinci");
    bot.giveaways.enter(chatMessage({ senderId: 2001, senderName: "ali" }).sender);
    bot.giveaways.enter(chatMessage({ senderId: 2002, senderName: "veli" }).sender);
    await bot.giveaways.draw();
    expect(bot.giveaways.state().last?.winner).toBe("veli");

    // Drawing again keeps the same rule: veli does not answer, and ali (today's winner) is not picked while ayse is there.
    await bot.giveaways.start("Dördüncü");
    for (const [id, name] of [[2001, "ali"], [2003, "ayse"], [2004, "can"]] as const) bot.giveaways.enter(chatMessage({ senderId: id, senderName: name }).sender);
    await bot.giveaways.draw();
    expect(bot.giveaways.state().last?.winner).toBe("ayse");
    await bot.giveaways.redraw();
    expect(bot.giveaways.state().last?.winner).toBe("can");

    await bot.giveaways.start("Üçüncü");
    await bot.giveaways.draw();
    expect(posts().at(-1)).toMatch(/kimse katılmadı/);
    expect(await bot.giveaways.start("")).toMatch(/ödül/);
  });

  it("follows the streamer's orders: start with a timer, draw, cancel", async () => {
    const { bot } = harness();
    expect(await bot.executor.run([{ type: "giveaway", target: "start", text: "Oyun anahtarı", minutes: 5, options: null }])).toEqual([]);
    expect(bot.giveaways.state().open).toMatchObject({ prize: "Oyun anahtarı", endsAt: expect.any(Number) });
    await bot.executor.run([{ type: "giveaway", target: "cancel", text: null, minutes: null, options: null }]);
    expect(bot.giveaways.state().open).toBeNull();
  });
});

describe("stream markers", () => {
  it("keeps a moment with its time into the stream, refuses while offline, and adds a chapter while recording", async () => {
    const db = openDatabase(":memory:");
    let now = 10_000_000;
    const live = { isLive: true, startedAt: now - 3_723_000 as number | undefined };
    let recording = false;
    const chapters: string[] = [];
    const m = new Markers({ db, now: () => now, live: () => live, recording: () => recording, chapter: async (name) => void chapters.push(name) });
    expect(await m.add("Rampage", "ali")).toEqual({ ok: true, offset: 3_723_000 });
    expect(clockOf(3_723_000)).toBe("1:02:03");
    expect(clockOf(65_000)).toBe("1:05");
    expect(chapters).toEqual([]);

    live.isLive = false;
    expect(await m.add("x", "ali")).toMatchObject({ ok: false });
    recording = true;
    now += 1000;
    expect(await m.add("", "you")).toEqual({ ok: true, offset: null });
    expect(chapters).toEqual(["İşaret"]);
    const all = m.list(0, now);
    expect(all.map((x) => [x.note, x.streamStart])).toEqual([
      ["Rampage", 10_000_000 - 3_723_000],
      ["", null],
    ]);
    expect(m.remove(all[0]!.id)).toBe(true);
    expect(m.list(0, now)).toHaveLength(1);
  });

  it("answers !mark in chat and shows the stream's markers on Statistics", async () => {
    const { bot, posts, chat } = harness();
    bot.live.startedAt = Date.now() - 90_000;
    await chat("!mark güzel oyun", 1001, "mcvckaharamamm", ["broadcaster"]);
    expect(posts().at(-1)).toMatch(/1:3\d işaretlendi/);
    await chat("!mark spam", 2001, "ali");
    expect(bot.markers.list(0, Date.now() + 1)).toHaveLength(1);
  });
});

describe("goal bar", () => {
  function goal(over: Record<string, unknown> = {}) {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("overlays", { goal: { ...settings.get().overlays.goal, ...over } });
    let now = 1_000_000;
    const live = { isLive: true, startedAt: 500_000 as number | undefined };
    const sent: unknown[] = [];
    const said: string[] = [];
    const kick = { subs: 7 as number | null };
    const bar = new GoalBar({ db, now: () => now, settings, live: () => live, activeSubs: () => kick.subs, send: (s) => sent.push(s), say: async (t) => void said.push(t) });
    const event = (type: string, at: number, amount: number | null = null) => db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, 'x', ?)").run(at, type, amount);
    return { db, settings, bar, live, sent, said, event, kick, tick: (ms = 0) => ((now += ms), bar.tick()) };
  }

  it("waits for Kick's active subs after a start instead of showing 0 and then announcing a goal met long ago", () => {
    const g = goal({ kind: "activeSubs", target: 5 });
    g.kick.subs = null;
    g.tick();
    expect(g.sent).toEqual([]);
    g.kick.subs = 7;
    g.tick(5000);
    expect(g.sent.at(-1)).toMatchObject({ have: 7, reached: true });
    expect(g.said).toEqual([]);
  });

  it("counts this stream's follows, sends only changes, and says it once when the goal is reached", () => {
    const g = goal({ kind: "follows", target: 2 });
    g.event("follow", 400_000); // before the stream
    g.event("follow", 600_000);
    expect(g.tick()).toMatchObject({ have: 1, need: 2, reached: false, title: "Takipçi hedefi" });
    g.tick();
    expect(g.sent).toHaveLength(1);
    g.event("follow", 700_000);
    expect(g.tick()).toMatchObject({ have: 2, reached: true });
    expect(g.said).toEqual(["Hedefe ulaşıldı: Takipçi hedefi! Hepinize teşekkürler, kervan başardı."]);
    expect(g.bar.state().last).toBe("x");
    g.event("follow", 800_000);
    g.tick();
    expect(g.said).toHaveLength(1);
  });

  it("does not announce a goal already met when it is set, and counts subs, KICKs, donations and the hand-set number", () => {
    const g = goal({ kind: "follows", target: 1 });
    g.event("follow", 600_000);
    g.tick();
    expect(g.said).toEqual([]);
    g.event("sub", 600_000);
    g.event("gift", 600_000, 5);
    g.event("kicks", 600_000, 100);
    g.event("donation", 600_000, 12.345);
    const as = (kind: string) => (g.settings.update("overlays", { goal: { ...g.settings.get().overlays.goal, kind } as never }), g.bar.state().have);
    expect([as("subs"), as("kicks"), as("donations"), as("activeSubs")]).toEqual([6, 100, 12.35, 7]);
    g.settings.update("overlays", { goal: { ...g.settings.get().overlays.goal, kind: "manual", manual: 3 } });
    expect(g.bar.state()).toMatchObject({ have: 3, since: null });
    // Offline, a per-stream goal waits for the next stream.
    g.live.isLive = false;
    g.settings.update("overlays", { goal: { ...g.settings.get().overlays.goal, kind: "follows" } });
    expect(g.bar.state()).toMatchObject({ have: 0, since: null });
    g.settings.update("overlays", { goal: { ...g.settings.get().overlays.goal, from: "set", setAt: 550_000 } });
    expect(g.bar.state()).toMatchObject({ have: 1, since: 550_000 });
  });
});

function fakeObs(scene = "Oyun", sleep: (ms: number) => Promise<void> = async () => undefined) {
  const snap = { connected: true, scene, scenes: ["Başlıyor", "Oyun", "BRB Mola"], inputs: [{ name: "Kamera", kind: "dshow_input", label: "" }] } as unknown as ObsSnapshot;
  const calls: string[] = [];
  const transforms: Array<Record<string, number>> = [];
  // Kamera shows in "Oyun" and is hidden in "BRB Mola"; the filter "Bulanık" is already on.
  const places = [
    { scene: "Oyun", id: 4, shown: true },
    { scene: "BRB Mola", id: 7, shown: false },
  ];
  const on = new Set(["Bulanık"]);
  let onAir = true;
  const obs = {
    snapshot: () => snap,
    setScene: async (n: string) => {
      calls.push(`scene ${n}`);
      (snap as { scene: string }).scene = n;
    },
    placesOf: async () => places.map((p) => ({ ...p })),
    setItemEnabled: async (s: string, id: number, shown: boolean) => void calls.push(`${shown ? "show" : "hide"} ${s}#${id}`),
    filterEnabled: async (_s: string, f: string) => on.has(f),
    setFilterEnabled: async (_s: string, f: string, enabled: boolean) => void calls.push(`${f} ${enabled ? "on" : "off"}`),
    itemOnAir: async () => (onAir ? { scene: "Oyun", id: 4, t: readTransform({ positionX: 100, positionY: 50, alignment: 5, scaleX: 0.5, scaleY: 0.5, sourceWidth: 1920, sourceHeight: 1080 }) } : null),
    setItemTransform: async (_s: string, _id: number, f: Record<string, number>) => void transforms.push(f),
  };
  const effects = new StreamEffects({ obs: obs as never, log: silentLogger(), note: () => undefined, sleep });
  return { snap, calls, transforms, effects, offAir: () => (onAir = false) };
}

describe("scenes and reward effects", () => {
  it("finds the scene the streamer means", () => {
    const scenes = ["Başlıyor", "Oyun", "BRB Mola", "Just Chatting"];
    expect(closestScene("oyun", scenes)).toBe("Oyun");
    expect(closestScene("basliyor", scenes)).toBe("Başlıyor");
    expect(closestScene("brb", scenes)).toBe("BRB Mola");
    expect(closestScene("chatting scene", scenes)).toBe("Just Chatting");
    expect(closestScene("dota", scenes)).toBeNull();
  });

  it("switches now, later or back on orders, and calls a waiting switch off", async () => {
    const { bot } = harness();
    const f = fakeObs();
    Object.assign(bot, { effects: f.effects });
    expect(await bot.executor.run([{ type: "obs_scene", target: "brb", text: null, minutes: null, options: null }])).toEqual([]);
    expect(f.calls).toEqual(["scene BRB Mola"]);
    await bot.executor.run([{ type: "obs_scene", target: "geri", text: null, minutes: null, options: null }]);
    expect(f.calls.at(-1)).toBe("scene Oyun");
    vi.useFakeTimers();
    try {
      expect(await bot.executor.run([{ type: "obs_scene", target: "başlıyor", text: null, minutes: 5, options: null }])).toEqual(["5 dakika sonra Başlıyor sahnesine geçiyorum."]);
      expect(f.effects.pending()).toMatchObject({ scene: "Başlıyor" });
      expect((await bot.executor.run([{ type: "obs_scene", target: "iptal", text: null, minutes: null, options: null }]))[0]).toMatch(/iptal/);
      vi.advanceTimersByTime(6 * 60_000);
    } finally {
      vi.useRealTimers();
    }
    expect(f.calls.at(-1)).toBe("scene Oyun");
    expect((await bot.executor.run([{ type: "obs_scene", target: "dota", text: null, minutes: null, options: null }]))[0]).toMatch(/Sahneler: Başlıyor, Oyun, BRB Mola/);
    // A scene whose name starts like "back" or "cancel" is still that scene.
    (f.snap as { scenes: string[] }).scenes.push("Geri Sayım", "İptal Ekranı");
    await bot.executor.run([{ type: "obs_scene", target: "geri sayım", text: null, minutes: null, options: null }]);
    expect(f.calls.at(-1)).toBe("scene Geri Sayım");
    await bot.executor.run([{ type: "obs_scene", target: "iptal ekranı", text: null, minutes: null, options: null }]);
    expect(f.calls.at(-1)).toBe("scene İptal Ekranı");
  });

  it("plays effects one at a time and puts back what it changed", async () => {
    const f = fakeObs();
    const run = (e: Partial<Effect>) => f.effects.run({ kind: "shake", target: "Kamera", filter: "", seconds: 1, ...e }, "ali");
    await Promise.all([run({ kind: "scene", target: "BRB Mola" }), run({ kind: "filter", filter: "Ters renk" }), run({ kind: "source" }), run({ kind: "zoom" })]);
    await f.effects.idle();
    // The source is shown and hidden again only where it was hidden: it stays on in "Oyun".
    expect(f.calls).toEqual(["scene BRB Mola", "scene Oyun", "Ters renk on", "Ters renk off", "show BRB Mola#7", "hide BRB Mola#7"]);
    expect(f.transforms.at(-1)).toEqual({ positionX: 100, positionY: 50, scaleX: 0.5, scaleY: 0.5 });
    await expect(run({ target: "Yok" })).rejects.toThrow(/No source/);
    (f.snap as { connected: boolean }).connected = false;
    await expect(run({})).rejects.toThrow(/not connected/);
  });

  it("refuses an effect that would change nothing or cannot show, so the viewer gets the points back", async () => {
    const f = fakeObs();
    const run = (e: Partial<Effect>) => f.effects.run({ kind: "shake", target: "Kamera", filter: "", seconds: 1, ...e }, "ali");
    await expect(run({ kind: "filter", filter: "Bulanık" })).rejects.toThrow(/already on/);
    await expect(run({ kind: "scene", target: "Oyun" })).rejects.toThrow(/already on air/);
    f.offAir();
    await expect(run({ kind: "shake" })).rejects.toThrow(/not in the scene on air/);
    expect(f.calls).toEqual([]);
  });

  it("puts things back at once when StreamCamels closes in the middle of an effect", async () => {
    // A real wait: the scene stays on "BRB Mola" for 60 s unless the close cuts it short.
    const f = fakeObs("Oyun", (ms) => new Promise((r) => setTimeout(r, ms)));
    const first = f.effects.run({ kind: "scene", target: "BRB Mola", filter: "", seconds: 60 }, "ali");
    const waiting = f.effects.run({ kind: "filter", target: "Kamera", filter: "Ters renk", seconds: 5 }, "veli");
    await first;
    const t0 = Date.now();
    await f.effects.stop();
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(f.calls).toEqual(["scene BRB Mola", "scene Oyun"]);
    await expect(waiting).rejects.toThrow(/closing/);
  });

  it("zooms around the item's own centre, whatever its anchor", () => {
    const t = readTransform({ positionX: 0, positionY: 0, alignment: 5, scaleX: 1, scaleY: 1, sourceWidth: 200, sourceHeight: 100 });
    // Top-left anchor: growing 1.5× around the centre (100, 50) moves the corner to (-50, -25).
    expect(moveFields(t, 0, 0, 1.5)).toEqual({ positionX: -50, positionY: -25, scaleX: 1.5, scaleY: 1.5 });
    const centred = readTransform({ positionX: 960, positionY: 540, alignment: 0, boundsType: "OBS_BOUNDS_SCALE_INNER", boundsWidth: 1920, boundsHeight: 1080 });
    expect(moveFields(centred, 3, -2, 2)).toEqual({ positionX: 963, positionY: 538, boundsWidth: 3840, boundsHeight: 2160 });
  });
});

describe("scene screens", () => {
  it("shows the latest follower and sub, this stream's numbers and one line per supporter, biggest first", () => {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    let now = 10_000_000;
    const events = new EventLog(db, () => now);
    const live = { isLive: false, title: "Immortal yolu", category: "Dota 2", startedAt: null as number | null, peak: 71 };
    const sent: SceneState[] = [];
    const info = new SceneInfo({ db, events, settings, now: () => now, channel: () => "yayinci", live: () => live, send: (s) => sent.push(s) });
    // The last stream started at 5,000,000; a gift before it does not count.
    db.prepare("INSERT INTO stream_events (at, type) VALUES (?, 'live')").run(5_000_000);
    const add = (at: number, e: Parameters<EventLog["add"]>[0]) => ((now = at), events.add(e));
    add(4_000_000, { type: "gift", who: "eski", amount: 50 });
    add(6_000_000, { type: "follow", who: "lunaa" });
    add(6_100_000, { type: "sub", who: "karamel", amount: 1 });
    add(6_200_000, { type: "kicks", who: "selin", amount: 500 });
    add(6_300_000, { type: "gift", who: "burak", amount: 10 });
    add(6_400_000, { type: "donation", who: "mert", amount: 1500, title: "₺1.500", big: true });
    add(6_500_000, { type: "gift", who: "Burak", amount: 2 });
    add(6_600_000, { type: "sub", who: "ece", amount: 6, title: "renewal" });
    add(6_700_000, { type: "raid", who: "ahmet", amount: 48 });
    add(6_800_000, { type: "follow", who: "deniz" });
    const st = info.tick();
    expect(st).toMatchObject({ channel: "kick.com/yayinci", title: "Immortal yolu", live: false, startedAt: null, latestFollower: { who: "deniz" }, latestSub: { who: "ece", months: 6 } });
    expect(st.stream).toMatchObject({ from: 5_000_000, follows: 2, subs: 2, gifted: 12, topGifter: { who: "burak", n: 12 } });
    expect(st.stream.supporters.map((s) => [s.who, s.type, s.title])).toEqual([
      ["burak", "gift", null],
      ["mert", "donation", "₺1.500"],
      ["selin", "kicks", null],
      ["ahmet", "raid", null],
      ["ece", "sub", null],
      ["karamel", "sub", null],
    ]);
    // Only changes go out; a setting changed in the panel is one.
    info.tick();
    expect(sent).toHaveLength(1);
    settings.update("overlays", { scenes: { ...settings.get().overlays.scenes, brbMinutes: 10, nextStream: "Cumartesi 20:00" } });
    expect(info.tick().settings).toMatchObject({ brbMinutes: 10, nextStream: "Cumartesi 20:00" });
    // On air: the numbers are for this stream.
    live.isLive = true;
    live.startedAt = 6_750_000;
    expect(info.tick()).toMatchObject({ live: true, startedAt: 6_750_000, stream: { from: 6_750_000, follows: 1, subs: 0, gifted: 0, topGifter: null } });
  });

  it("switches only when the streamer chose a scene, after the outro, and only while the screen is still on air", () => {
    const settings = new SettingsStore(openDatabase(":memory:"));
    let snap = { scene: "Game", scenes: ["Game", "Starting soon", "Be right back", "Just chatting"] } as unknown as ObsSnapshot;
    const listeners: Array<(s: ObsSnapshot) => void> = [];
    const go = (scene: string) => ((snap = { ...snap, scene }), listeners.forEach((l) => l(snap)));
    const switched: string[] = [];
    const sent: string[] = [];
    const timers: Array<{ fn: () => void; ms: number; off?: boolean }> = [];
    const sw = new SceneSwitch({
      settings,
      obs: { snapshot: () => snap, subscribe: (l) => (listeners.push(l), () => undefined), setScene: async (name) => void switched.push(name) },
      activity: { add: () => ({}) as never },
      send: (event) => sent.push(event),
      setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length - 1),
      clearTimer: (t) => void (timers[t as number]!.off = true),
    });
    const fire = () => {
      const t = timers.filter((x) => !x.off).at(-1)!;
      t.off = true;
      t.fn();
    };
    const live = () => timers.filter((t) => !t.off).length;
    sw.start();
    // The default: no scene chosen, nothing is timed.
    go("Starting soon");
    expect(live()).toBe(0);
    settings.update("overlays", { scenes: { ...settings.get().overlays.scenes, startMinutes: 2, afterStart: "Game" } });
    expect(timers.at(-1)!.ms).toBe(120_000);
    fire();
    expect(sent).toEqual(["sceneOutro"]);
    expect(timers.at(-1)!.ms).toBe(OUTRO_MS);
    fire();
    expect(switched).toEqual(["Game"]);
    // The streamer switched away before it ended: no switch.
    go("Starting soon");
    go("Just chatting");
    expect(live()).toBe(0);
  });
});
