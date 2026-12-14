import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { ActivityLog } from "../src/core/activity.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { readPaidMessage } from "../src/donations/commands.js";
import { SettingsStore } from "../src/settings/settings.js";
import { BLERP_URL } from "../src/panel/sounds.js";
import { KICK_CLIP, shareLink } from "../src/sounds/share.js";
import { Sounds, soundKey } from "../src/sounds/sounds.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();
const local = { host: "localhost:3000", "x-camelbot": "panel" };
const MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x44, 1, 2, 3, 4]).toString("base64");

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) {
    await b.stop();
    rmSync(b.sounds.dir, { recursive: true, force: true });
  }
  bots = [];
  vi.useRealTimers();
});

/** A Sounds on its own (the line and its timers), with a clock the test moves. */
function unit() {
  let t = 1_000_000;
  const db = openDatabase(":memory:");
  const settings = new SettingsStore(db);
  const sent: Array<[string, unknown]> = [];
  const settled: Array<[string, boolean, string]> = [];
  const dir = join(process.cwd(), "data", `test-sounds-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const sounds = new Sounds({
    db,
    settings,
    activity: new ActivityLog(db, () => t),
    log: silentLogger(),
    now: () => t,
    dir,
    send: (event, data) => sent.push([event, data]),
    settle: (ref, ok, detail) => settled.push([ref, ok, detail]),
  });
  const add = (name: string, seconds = 2) => sounds.add({ name, ext: ".mp3", bytes: Buffer.from([1, 2, 3]), seconds });
  const playIds = () => sent.filter(([e]) => e === "sound").map(([, d]) => (d as { playId: number }).playId);
  return { sounds, settings, sent, settled, add, playIds, dir, tick: (ms: number) => (t += ms), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function harness() {
  let t = 1_700_000_000_000;
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }))
    .on("POST", `${API}/channels/rewards/redemptions/`, () => json({ data: [] }))
    .on("POST", `${API}/channels/rewards`, (c) => json({ data: { id: `rw-${Math.random()}`, ...(JSON.parse(c.body) as object) } }))
    .on("PATCH", `${API}/channels/rewards/`, () => json({ data: {} }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false, now: () => t });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  // A lira streamer: the BynoGame donations below are in lira.
  bot.settings.update("bot", { currency: "TRY" });
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  const decided = (what: "accept" | "reject") => fake.callsTo("POST", `${API}/channels/rewards/redemptions/${what}`).flatMap((c) => (JSON.parse(c.body) as { ids: string[] }).ids);
  const inject = (method: "GET" | "POST", url: string, payload?: object) => bot.privateServer.inject({ method, url, headers: local, ...(payload ? { payload } : {}) });
  const upload = (name: string, seconds = 2) => inject("POST", "/api/sounds/upload", { name, fileName: `${name}.mp3`, data: MP3, seconds });
  const kickEvent = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: `${type}-${Math.random()}`, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
  const say = (content: string, user: { id: number; name: string; badges?: string[] } = { id: 2002, name: "ali" }) =>
    bot.handleChat(chatMessage({ content, message_id: `c-${Math.random()}`, senderId: user.id, senderName: user.name, ...(user.badges ? { badges: user.badges } : {}) }));
  /** The alerts page in OBS: open, and plays whatever CamelBot sends. */
  const player = () => bot.sounds.playerEvent({ event: "ready" });
  const play = (event: "started" | "ended" | "error") => bot.sounds.playerEvent({ event, playId: bot.sounds.current()?.id ?? null });
  return { bot, fake, posts, decided, inject, upload, kickEvent, say, player, play, tick: (ms: number) => (t += ms) };
}

describe("CamelBot's sounds", () => {
  it("keeps a library of short named clips: added from the panel, served to OBS, switched off and deleted", async () => {
    const { bot, inject, upload } = harness();
    expect((await upload("Davul")).statusCode).toBe(200);
    expect((await upload("davul")).json()).toEqual({ error: "There is already a sound called “davul”." });
    expect((await upload("Uzun", 14)).json().error).toMatch(/up to 10 seconds/);
    expect((await upload("bad/name")).json().error).toMatch(/letters, numbers and spaces/);
    expect((await inject("POST", "/api/sounds/upload", { name: "Gong", fileName: "gong.exe", data: MP3, seconds: 2 })).statusCode).toBe(400);
    await upload("Korna Sesi", 1.44);

    const page = (await inject("GET", "/api/sounds")).json() as { sounds: Array<{ id: number; name: string; key: string; seconds: number; url: string }> };
    expect(page.sounds.map((s) => [s.name, s.key, s.seconds])).toEqual([
      ["Davul", "davul", 2],
      ["Korna Sesi", "korna sesi", 1.4],
    ]);
    const file = await inject("GET", page.sounds[0]!.url);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("audio/mpeg");
    expect((await inject("GET", "/sound-files/..%2Fcamelbot.db")).statusCode).toBe(404);

    const korna = page.sounds[1]!;
    await inject("POST", `/api/sounds/${korna.id}/enabled`, { on: false });
    expect(bot.sounds.get(korna.id)?.enabled).toBe(false);
    await inject("POST", `/api/sounds/${korna.id}/remove`);
    expect(bot.sounds.list().map((s) => s.name)).toEqual(["Davul"]);
    expect(existsSync(join(bot.sounds.dir, korna.url.split("/").pop()!))).toBe(false);
    // The file's first test starts the panel server cold, which takes over 5 s while every test file runs at once.
  }, 20_000);

  it("finds a sound by name, start of name, or the words a paid message gives it", () => {
    const u = unit();
    try {
      u.add("Davul");
      u.add("Korna Sesi");
      u.add("Kornacı");
      expect(soundKey("  ÇOK Güzel! ")).toBe("cok guzel");
      expect(u.sounds.find("DAVUL")?.name).toBe("Davul");
      expect(u.sounds.find("korna sesi")?.name).toBe("Korna Sesi");
      expect(u.sounds.find("korna")).toBeNull(); // two sounds start that way, and none is "korna"
      expect(u.sounds.find("kornac")?.name).toBe("Kornacı");
      expect(u.sounds.find("davul gg")?.name).toBe("Davul");
      const leading = (arg: string) => u.sounds.leading(arg)?.words ?? (arg ? 1 : null);
      expect(readPaidMessage("helal !efekt korna sesi kralım", { sound: leading })).toEqual({ requests: [{ action: "sound", arg: "korna sesi" }], text: "helal kralım" });
    } finally {
      u.cleanup();
    }
  });

  it("plays one at a time through the alerts page, which says when each starts and ends", () => {
    const u = unit();
    try {
      u.add("Davul", 2);
      u.add("Korna", 1);
      expect(u.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "none" })).toEqual({ ok: false, code: "noPlayer" });
      u.sounds.playerEvent({ event: "ready" });
      const a = u.sounds.request({ text: "davul", username: "ali", source: "points", ref: "r1", limits: "none" });
      const b = u.sounds.request({ text: "korna", username: "veli", source: "kicks", ref: "don:7", limits: "none" });
      expect(a.ok && a.position).toBe(0);
      expect(b.ok && b.position).toBe(1);
      expect(u.sent).toEqual([["sound", expect.objectContaining({ url: expect.stringMatching(/^\/sound-files\/snd-\d+\.mp3$/), volume: 0.7, name: "Davul", who: "ali" })]]);
      expect(u.sounds.queue().map((p) => p.name)).toEqual(["Korna"]);

      const [first] = u.playIds();
      u.sounds.playerEvent({ event: "started", playId: first! });
      u.sounds.playerEvent({ event: "started", playId: first! }); // a second open page: counted once
      expect(u.settled).toEqual([["r1", true, "played Davul"]]);
      expect(u.sounds.list().find((s) => s.name === "Davul")?.plays).toBe(1);
      u.sounds.playerEvent({ event: "ended", playId: first! });
      expect(u.sounds.current()).toBeNull();
      expect(u.sounds.history().map((p) => [p.name, p.status])).toEqual([["Davul", "played"]]);
    } finally {
      u.cleanup();
    }
  });

  it("gives a paid play back when it could not play, was taken out, or the page never started it", () => {
    vi.useFakeTimers();
    const u = unit();
    try {
      u.add("Davul");
      u.sounds.playerEvent({ event: "ready" });
      u.sounds.request({ text: "davul", username: "a", source: "points", ref: "r1", limits: "none" });
      u.sounds.request({ text: "davul", username: "b", source: "points", ref: "r2", limits: "none" });
      u.sounds.request({ text: "davul", username: "c", source: "donation", ref: "don:3", limits: "none" });
      u.sounds.playerEvent({ event: "error", playId: u.playIds()[0]! });
      expect(u.settled).toEqual([["r1", false, "the file could not play"]]);

      vi.advanceTimersByTime(500); // the next one starts after a short gap
      expect(u.sounds.current()?.username).toBe("b");
      expect(u.sounds.removeQueued(u.sounds.queue()[0]!.id)).toBe(true);
      expect(u.settled.at(-1)).toEqual(["don:3", false, "taken out by the King"]);

      vi.advanceTimersByTime(6_000); // b never started
      expect(u.settled.at(-1)).toEqual(["r2", false, "the alerts page in OBS did not play it"]);
      expect(u.sounds.history().map((p) => [p.username, p.status])).toEqual([
        ["c", "removed"],
        ["b", "failed"],
        ["a", "failed"],
      ]);
    } finally {
      u.cleanup();
    }
  });

  it("holds free plays to the cooldowns and the line; mods only to the same-sound wait; paid plays and the King to nothing", () => {
    const u = unit();
    try {
      u.add("Davul");
      u.add("Korna");
      u.sounds.playerEvent({ event: "ready" });
      u.settings.update("sounds", { viewerCooldown: 60, soundCooldown: 20, queueMax: 3 });
      expect(u.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "free" }).ok).toBe(true);
      expect(u.sounds.request({ text: "korna", username: "Ali", source: "chat", limits: "free" })).toEqual({ ok: false, code: "viewerCooldown", waitSeconds: 60 });
      expect(u.sounds.request({ text: "davul", username: "veli", source: "chat", limits: "free" })).toEqual({ ok: false, code: "soundCooldown", waitSeconds: 20 });
      expect(u.sounds.request({ text: "davul", username: "mod", source: "chat", limits: "mod" })).toMatchObject({ ok: false, code: "soundCooldown" });
      expect(u.sounds.request({ text: "korna", username: "mod", source: "chat", limits: "mod" }).ok).toBe(true);
      expect(u.sounds.request({ text: "korna", username: "zengin", source: "kicks", ref: "don:1", limits: "none" }).ok).toBe(true);
      u.tick(61_000);
      u.sounds.playerEvent({ event: "ready" }); // the page says so every 10 s
      // Three in line (one playing, two waiting): free plays are turned away, paid ones still go in.
      expect(u.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "free" })).toEqual({ ok: false, code: "full" });
      expect(u.sounds.request({ text: "davul", username: "zengin", source: "points", ref: "r9", limits: "none" }).ok).toBe(true);
    } finally {
      u.cleanup();
    }
  });

  it("answers !efekt: how to play for viewers, a sub's one free play, everyone when opened, mods always; !efektler lists them", async () => {
    const { bot, posts, upload, kickEvent, say, player, play, tick } = harness();
    await upload("Davul");
    await upload("Korna");
    player();
    await say("!efekt davul");
    expect(posts().at(-1)).toMatch(/Ses çalmak için: abone olunca bir !efekt hakkı\. Liste: !efektler/);
    expect(bot.sounds.current()).toBeNull();

    await kickEvent("channel.subscription.new", { subscriber: { user_id: 2002, username: "ali" }, duration: 1 });
    await say("!efekt yokböyle");
    expect(posts().at(-1)).toMatch(/"yokböyle" diye bir ses yok/);
    await say("!efekt davul");
    expect(bot.sounds.current()).toMatchObject({ name: "Davul", username: "ali", source: "sub" });
    play("ended");
    await say("!efekt korna");
    expect(posts().at(-1)).toMatch(/Ses çalmak için/); // the free play is used up

    await say("!efekt korna", { id: 3003, name: "modcan", badges: ["moderator"] });
    expect(bot.sounds.queue().at(-1) ?? bot.sounds.current()).toMatchObject({ name: "Korna", username: "modcan", source: "chat" });

    bot.settings.update("sounds", { everyone: true });
    await say("!efekt davul", { id: 4004, name: "veli" });
    expect(posts().at(-1)).toMatch(/O ses az önce çaldı, 20 sn sonra./);
    tick(20_000);
    player();
    await say("!efekt davul", { id: 4004, name: "veli" });
    expect([bot.sounds.current(), ...bot.sounds.queue()].some((p) => p?.username === "veli")).toBe(true);

    bot.settings.update("donations", { sound: { enabled: true, min: 30, minKicks: 150 } });
    await say("!efektler", { id: 5005, name: "deniz" });
    expect(posts().at(-1)).toMatch(/Sesler: Davul, Korna\. Çalmak için: !efekt <ad>/);
  });

  it("runs the “Ses çal” reward: on Kick only with a sound, accepted when it starts, points back when it cannot play", async () => {
    const { bot, fake, decided, upload, kickEvent, player, play, posts } = harness();
    bot.settings.update("rewards", { sound: { enabled: true, cost: 300 } });
    await bot.rewards.sync();
    const created = () => fake.callsTo("POST", `${API}/channels/rewards`).filter((c) => !c.url.pathname.includes("redemptions")).map((c) => (JSON.parse(c.body) as { title: string }).title);
    expect(created()).toEqual([]);
    expect(bot.rewards.blocked("sound")).toBe("Needs a sound in the library (Sounds screen)");

    await upload("Davul");
    await bot.rewards.sync();
    expect(created()).toEqual(["Ses çal"]);
    const rewardId = bot.rewards.kickId("sound")!;
    const redeem = (id: string, input: string) =>
      kickEvent("channel.reward.redemption.updated", { id, status: "pending", user_input: input, reward: { id: rewardId, title: "Ses çal", cost: 300 }, redeemer: { user_id: 2002, username: "ali" } });

    await redeem("k1", "davul");
    expect(decided("reject")).toEqual(["k1"]); // the alerts page is not open
    await vi.waitFor(() => expect(posts().at(-1)).toMatch(/Sesler şu an çalamıyor\. Puanın iade edildi\./));

    player();
    await redeem("k2", "davul");
    expect(bot.rewards.recent().find((r) => r.id === "k2")?.queued).toBe(true);
    play("started");
    await vi.waitFor(() => expect(decided("accept")).toEqual(["k2"]));

    await redeem("k3", "yokböyle");
    await vi.waitFor(() => expect(decided("reject")).toEqual(["k1", "k3"]));
  });

  it("plays sounds paid with KICKs or donations that carry !efekt, tracked until they play", async () => {
    const { bot, kickEvent, upload, player, play, inject, tick } = harness();
    await upload("Korna");
    player();
    bot.settings.update("donations", { sound: { enabled: true, min: 30, minKicks: 150 } });
    const actions = () => bot.donations.list(0)[0]!.actions.filter((a) => a.action === "sound").map((a) => [a.status, a.detail]);

    await kickEvent("kicks.gifted", { sender: { username: "zengin", user_id: 7 }, gift: { amount: 100, name: "Hype", message: "gg !efekt korna" } });
    await vi.waitFor(() => expect(actions()).toEqual([["skipped", "under 150 KICKs"]]));

    await kickEvent("kicks.gifted", { sender: { username: "zengin", user_id: 7 }, gift: { amount: 500, name: "Rocket", message: "gg !efekt korna" } });
    await vi.waitFor(() => expect(actions()).toEqual([["waiting", "playing Korna"]]));
    play("started");
    expect(actions()).toEqual([["done", "played Korna"]]);
    play("ended");

    await bot.donations.receive({ platform: "bynogame", externalId: "b1", sender: "Ahmet", message: "al sana !efekt yokböyle", amount: 50, currency: "TRY", test: false });
    expect(actions()).toEqual([["failed", "no such sound"]]);

    // A test plays its sound for real (outside paid tracking).
    await inject("POST", "/api/donations/test", { amount: 50, message: "!efekt korna" });
    await vi.waitFor(() => expect(actions()).toEqual([["test", "playing Korna"]]));
    tick(1000);
    await inject("POST", "/api/donations/test", { amount: 50, message: "!efekt gong" });
    expect(actions()).toEqual([["test", 'would not: no sound "gong"']]);
  });

  it("shows Blerp: its page put in OBS from the link the King pastes, and the plays of the rewards he marked", async () => {
    const { bot, decided, inject, kickEvent } = harness();
    // OBS is off in tests.
    expect((await inject("GET", "/api/sounds/blerp")).json()).toMatchObject({ obs: { connected: false }, rewards: [], plays: [] });
    expect((await inject("POST", "/api/sounds/blerp/obs", { url: "https://blerp.com/x" })).json()).toEqual({ error: "OBS is not connected (Stream screen)." });

    // Only https links on blerp.com (or a subdomain) count as Blerp's.
    for (const ok of ["https://blerp.com/browser-source/abc", "https://www.blerp.com/x?y=1", "https://obs.blerp.com/"]) expect(BLERP_URL.test(ok)).toBe(true);
    for (const bad of ["http://blerp.com/x", "https://blerp.com.evil.io/x", "https://notblerp.com/x", "https://evil.io/?u=https://blerp.com/"]) expect(BLERP_URL.test(bad)).toBe(false);

    const obs = bot.obs;
    const video = { baseWidth: 2560, baseHeight: 1440, outputWidth: 1920, outputHeight: 1080, fpsNum: 60, fpsDen: 1 };
    const snap = { ...obs.snapshot(), connected: true, scene: "Sahne", video, sources: [] as Array<{ name: string }>, inputs: [] as Array<{ name: string; kind: string; label: string }> };
    vi.spyOn(obs, "snapshot").mockImplementation(() => snap as never);
    const find = vi.spyOn(obs, "findBrowsers").mockResolvedValue([]);
    const add = vi.spyOn(obs, "addBrowserOverlay").mockResolvedValue();
    const reload = vi.spyOn(obs, "refreshBrowser").mockResolvedValue();
    const change = vi.spyOn(obs, "setInputSettings").mockResolvedValue();
    expect((await inject("POST", "/api/sounds/blerp/obs", { url: "https://evil.io/x" })).statusCode).toBe(400);
    expect(add).not.toHaveBeenCalled();
    // A new page fills the canvas.
    expect((await inject("POST", "/api/sounds/blerp/obs", { url: " https://blerp.com/browser-source/abc " })).json()).toEqual({ ok: true, did: "added" });
    expect(add).toHaveBeenCalledWith("Blerp", "https://blerp.com/browser-source/abc", 2560, 1440, "fill");
    snap.inputs = [{ name: "Blerp", kind: "browser_source", label: "Browser" }];
    expect((await inject("POST", "/api/sounds/blerp/obs", { url: "https://obs.blerp.com/emote/x", name: "Blerp" })).statusCode).toBe(409);
    expect((await inject("POST", "/api/sounds/blerp/obs", { url: "https://obs.blerp.com/emote/x", name: "Blerp Fullscreen" })).json()).toEqual({ ok: true, did: "added" });

    // One already in OBS: added to this scene, reloaded once here, or given a new link (a mistake fixed from the panel).
    expect((await inject("POST", "/api/sounds/blerp/obs", { source: "Blerp" })).json()).toEqual({ ok: true, did: "added" });
    snap.sources = [{ name: "Blerp" }];
    expect((await inject("POST", "/api/sounds/blerp/obs", { source: "Blerp" })).json()).toEqual({ ok: true, did: "reloaded" });
    expect(reload).toHaveBeenCalledWith("Blerp");
    expect((await inject("POST", "/api/sounds/blerp/obs", { source: "Blerp", url: "https://notblerp.com/x" })).statusCode).toBe(400);
    expect((await inject("POST", "/api/sounds/blerp/obs", { source: "Blerp", url: "https://obs.blerp.com/pwn/new" })).json()).toEqual({ ok: true, did: "changed" });
    expect(change).toHaveBeenCalledWith("Blerp", { url: "https://obs.blerp.com/pwn/new" });
    expect((await inject("POST", "/api/sounds/blerp/obs", { source: "Gone" })).statusCode).toBe(404);

    // Every Blerp page in OBS is listed; the links never reach the panel here.
    find.mockResolvedValue([
      { name: "Blerp", url: "https://obs.blerp.com/pwn/new" },
      { name: "Blerp Fullscreen", url: "https://obs.blerp.com/emote/x" },
    ]);
    const seen = await inject("GET", "/api/sounds/blerp");
    expect(seen.json()).toMatchObject({
      obs: {
        connected: true,
        scene: "Sahne",
        sources: [
          { name: "Blerp", inScene: true },
          { name: "Blerp Fullscreen", inScene: false },
        ],
      },
    });
    expect(seen.body).not.toContain("blerp.com");

    // A Blerp reward's play: kept like every redemption, shown once the King marks the reward as Blerp's.
    await kickEvent("channel.reward.redemption.updated", { id: "b1", status: "pending", user_input: "", reward: { id: "blerp-1", title: "Bonk", cost: 500 }, redeemer: { user_id: 2002, username: "ali" } });
    expect((await inject("GET", "/api/sounds/blerp")).json()).toMatchObject({ plays: [], playsSince: 0 });
    bot.settings.update("sounds", { blerpRewards: ["blerp-1"] });
    expect((await inject("GET", "/api/sounds/blerp")).json()).toMatchObject({ rewards: ["blerp-1"], playsSince: 1, plays: [{ id: "b1", reward: "Bonk", username: "ali", status: "pending" }] });
    // Blerp settles its own redemptions; CamelBot never does.
    expect(decided("accept")).toEqual([]);
    expect(decided("reject")).toEqual([]);
  });

  it("puts CamelBot's alerts page back when another link was pasted into its OBS source", async () => {
    const { bot, inject } = harness();
    const obs = bot.obs;
    const snap = { ...obs.snapshot(), connected: true, scene: "Sahne", inputs: [{ name: "CamelBot alerts", kind: "browser_source", label: "Browser" }] };
    vi.spyOn(obs, "snapshot").mockImplementation(() => snap as never);
    const details = vi.spyOn(obs, "inputDetails").mockResolvedValue({ raw: { url: "https://obs.blerp.com/pwn/x" } } as never);
    const change = vi.spyOn(obs, "setInputSettings").mockResolvedValue();
    const reload = vi.spyOn(obs, "refreshBrowser").mockResolvedValue();
    expect((await inject("POST", "/api/sounds/player/fix")).json()).toEqual({ ok: true, did: "repaired" });
    expect(change).toHaveBeenCalledWith("CamelBot alerts", { url: expect.stringMatching(/^http:\/\/localhost:\d+\/overlay\/alerts\.html$/) });
    expect(reload).toHaveBeenCalledWith("CamelBot alerts");
    // Right link: only reloaded.
    details.mockResolvedValue({ raw: { url: (change.mock.calls[0]![1] as { url: string }).url } } as never);
    expect((await inject("POST", "/api/sounds/player/fix")).json()).toEqual({ ok: true, did: "reloaded" });
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("reads a test donation aloud for real, without thanking or counting it", async () => {
    const { bot, inject } = harness();
    bot.settings.update("donations", { read: { ...bot.settings.get().donations.read, enabled: true, min: 1 } });
    vi.spyOn(bot.voices, "speakingVoice").mockReturnValue({ name: "Derin", voiceId: "v1", lang: "tr" });
    const speak = vi.spyOn(bot.speech, "speak").mockResolvedValue("tts-1.mp3");
    bot.sounds.playerEvent({ event: "ready" }); // the alerts page is open in OBS
    const res = await inject("POST", "/api/donations/test", { amount: 200, message: "Kral bu maç senin" });
    const id = (res.json() as { id: number }).id;
    expect(bot.db.prepare("SELECT amount, message FROM donations WHERE id = ?").get(id)).toEqual({ amount: 200, message: "Kral bu maç senin" });
    await vi.waitFor(() => expect(bot.db.prepare("SELECT status, detail FROM donation_actions WHERE donation_id = ? AND action = 'read'").get(id)).toEqual({ status: "test", detail: "read aloud" }));
    expect(speak).toHaveBeenCalledWith("Kral bu maç senin", "v1", expect.anything());
    expect(bot.db.prepare("SELECT COUNT(*) AS n FROM stream_events WHERE type = 'donation'").get()).toEqual({ n: 0 });
  });

  it("changes BynoGame's alert link from the panel: CamelBot's key and the OBS source both", async () => {
    const { bot, inject } = harness();
    vi.spyOn(bot.bynogame, "start").mockImplementation(() => undefined);
    const obs = bot.obs;
    const base = obs.snapshot();
    vi.spyOn(obs, "snapshot").mockImplementation(() => ({ ...base, connected: true }) as never);
    vi.spyOn(obs, "findBrowser").mockResolvedValue({ name: "Donate", url: "https://donate.bynogame.com/stream/oldkey12345" });
    const change = vi.spyOn(obs, "setInputSettings").mockResolvedValue();
    vi.spyOn(obs, "refreshBrowser").mockResolvedValue();
    expect((await inject("GET", "/api/donations/platform/bynogame/link")).json()).toEqual({ source: "Donate", url: "https://donate.bynogame.com/stream/oldkey12345" });
    expect((await inject("POST", "/api/donations/platform/bynogame/link", { url: "https://evil.io/stream/abc" })).statusCode).toBe(400);
    const res = await inject("POST", "/api/donations/platform/bynogame/link", { url: "https://donate.bynogame.com/stream/newkey67890" });
    expect(res.json()).toMatchObject({ ok: true, inObs: "Donate" });
    expect(change).toHaveBeenCalledWith("Donate", { url: "https://donate.bynogame.com/stream/newkey67890" });
    expect(bot.secrets.get("bynogameKey")).toBe("newkey67890");
  });

  it("hides BynoGame's own alert in OBS and stops its page, so its sound cannot play either", async () => {
    const { bot, inject } = harness();
    vi.spyOn(bot.bynogame, "start").mockImplementation(() => undefined);
    const obs = bot.obs;
    const base = obs.snapshot();
    vi.spyOn(obs, "snapshot").mockImplementation(() => ({ ...base, connected: true }) as never);
    vi.spyOn(obs, "findBrowser").mockResolvedValue({ name: "Donate", url: "https://donate.bynogame.com/stream/oldkey12345" });
    let shown = false;
    let stops = false;
    vi.spyOn(obs, "placesOf").mockImplementation(async () => [{ scene: "Sahne", id: 7, shown }]);
    vi.spyOn(obs, "browserStopsWhenHidden").mockImplementation(async () => stops);
    const hide = vi.spyOn(obs, "setShownEverywhere").mockImplementation(async (_n, s) => ((shown = s), 0));
    const change = vi.spyOn(obs, "setInputSettings").mockImplementation(async (_n, s) => void (stops = s.shutdown === true));
    // Hidden earlier, but OBS keeps the hidden page running: the panel still warns.
    expect((await inject("GET", "/api/donations/platform/bynogame/obs-alert")).json()).toEqual({ obs: true, source: "Donate", shown: false, running: true });
    expect((await inject("POST", "/api/donations/platform/bynogame/obs-alert", { shown: false })).statusCode).toBe(200);
    expect(hide).toHaveBeenCalledWith("Donate", false);
    expect(change).toHaveBeenCalledWith("Donate", { shutdown: true });
    expect((await inject("GET", "/api/donations/platform/bynogame/obs-alert")).json()).toEqual({ obs: true, source: "Donate", shown: false, running: false });
    await inject("POST", "/api/donations/platform/bynogame/obs-alert", { shown: true });
    expect((await inject("GET", "/api/donations/platform/bynogame/obs-alert")).json()).toEqual({ obs: true, source: "Donate", shown: true, running: false });
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("marks plays that were waiting when CamelBot stopped as not played", async () => {
    const { bot, upload, player } = harness();
    await upload("Davul");
    player();
    bot.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "none" });
    bot.sounds.request({ text: "davul", username: "veli", source: "chat", limits: "none" });
    bot.sounds.recover();
    expect(bot.db.prepare("SELECT status, detail FROM sound_plays").all()).toEqual([
      { status: "failed", detail: "CamelBot restarted before it played" },
      { status: "failed", detail: "CamelBot restarted before it played" },
    ]);
  });
});

describe("CamelBot's videos", () => {
  const MP4 = Buffer.from("....ftypisom-fake-video-bytes").toString("base64");

  it("keeps videos in the same library: their own upload, up to 15 s, mp4 or webm, no name shared with a sound, served in parts", async () => {
    const { inject, upload } = harness();
    const video = (name: string, seconds = 11, fileName = `${name}.mp4`) => inject("POST", "/api/videos/upload", { name, fileName, data: MP4, seconds });
    expect((await video("Gol Sevinci")).statusCode).toBe(200);
    expect((await video("Uzun", 16)).json().error).toMatch(/Videos can be up to 15 seconds/);
    expect((await video("Ses", 3, "ses.mp3")).json()).toEqual({ error: "Use an mp4 or webm file." });
    expect((await upload("gol sevinci")).json()).toEqual({ error: "There is already a video called “gol sevinci”." });

    const page = (await inject("GET", "/api/videos")).json() as { videos: Array<{ kind: string; name: string; url: string }>; reward: { title: string }; line: { queueMax: number } };
    expect(page.videos.map((v) => [v.kind, v.name])).toEqual([["video", "Gol Sevinci"]]);
    expect(page.reward.title).toBe("Video oynat");
    expect(page.line.queueMax).toBe(10);
    expect(((await inject("GET", "/api/sounds")).json() as { sounds: unknown[] }).sounds).toEqual([]);

    const size = Buffer.from(MP4, "base64").length;
    const whole = await inject("GET", page.videos[0]!.url);
    expect([whole.statusCode, whole.headers["content-type"], whole.headers["accept-ranges"]]).toEqual([200, "video/mp4", "bytes"]);
    const part = await ranged(page.videos[0]!.url, "bytes=4-7");
    expect([part.statusCode, part.headers["content-range"], part.body]).toEqual([206, `bytes 4-7/${size}`, "ftyp"]);
    expect((await ranged(page.videos[0]!.url, `bytes=${size + 5}-`)).statusCode).toBe(416);
  });

  it("plays a video in the same line as the sounds, one at a time, full screen at the video volume", () => {
    const u = unit();
    try {
      u.add("Davul");
      u.sounds.add({ kind: "video", name: "Deve Dansı", ext: ".mp4", bytes: Buffer.from([1, 2, 3]), seconds: 8 });
      u.sounds.playerEvent({ event: "ready" });
      expect(u.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "none", kind: "video" })).toEqual({ ok: false, code: "unknown" });
      expect(u.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "none" }).ok).toBe(true);
      expect(u.sounds.request({ text: "deve", username: "veli", source: "chat", limits: "none", kind: "video" }).ok).toBe(true);
      expect(u.sent.filter(([e]) => e === "sound")).toHaveLength(1); // the video waits for the sound
      u.sounds.playerEvent({ event: "started", playId: u.playIds()[0]! });
      u.sounds.playerEvent({ event: "ended", playId: u.playIds()[0]! });
      u.tick(1000);
      return vi.waitFor(() => {
        const last = u.sent.filter(([e]) => e === "sound").at(-1)![1];
        expect(last).toMatchObject({ kind: "video", name: "Deve Dansı", who: "veli", volume: 0.6 });
        expect(u.sounds.queue()).toEqual([]);
      });
    } finally {
      u.cleanup();
    }
  });

  it("answers !video and !videolar; a sub's free video only when the King switches it on", async () => {
    const { bot, posts, inject, kickEvent, say, player, play } = harness();
    await inject("POST", "/api/videos/upload", { name: "Gol", fileName: "gol.webm", data: MP4, seconds: 9 });
    player();
    await say("!video gol");
    expect(posts().at(-1)).toMatch(/Videolar şu an yalnız modlar çalabiliyor/);
    await kickEvent("channel.subscription.new", { subscriber: { user_id: 2002, username: "ali" }, duration: 1 });
    expect(bot.sounds.hasGrant(2002, "video")).toBe(false); // off by default
    expect(bot.sounds.hasGrant(2002, "sound")).toBe(false); // no sounds in the library

    bot.settings.update("videos", { subsGrant: true });
    await kickEvent("channel.subscription.new", { subscriber: { user_id: 2002, username: "ali" }, duration: 1 });
    await say("!video yok");
    expect(posts().at(-1)).toMatch(/"yok" diye bir video yok\. Liste: !videolar\./);
    await say("!video gol");
    expect(bot.sounds.current()).toMatchObject({ kind: "video", name: "Gol", username: "ali", source: "sub" });
    play("ended");

    await say("!videolar", { id: 5005, name: "deniz" });
    expect(posts().at(-1)).toMatch(/Videolar: Gol\. Çalmak için: abone olunca bir !video hakkı\./);
  });

  it("runs the “Video oynat” reward and !video in KICKs and donation messages", async () => {
    const { bot, fake, decided, inject, kickEvent, player, play } = harness();
    bot.settings.update("rewards", { video: { enabled: true, cost: 600 } });
    await bot.rewards.sync();
    expect(bot.rewards.blocked("video")).toBe("Needs a video in the library (Videos screen)");
    await inject("POST", "/api/videos/upload", { name: "Gol", fileName: "gol.mp4", data: MP4, seconds: 9 });
    await bot.rewards.sync();
    const created = fake
      .callsTo("POST", `${API}/channels/rewards`)
      .filter((c) => !c.url.pathname.includes("redemptions"))
      .map((c) => (JSON.parse(c.body) as { title: string }).title);
    expect(created).toEqual(["Video oynat"]);

    player();
    const rewardId = bot.rewards.kickId("video")!;
    await kickEvent("channel.reward.redemption.updated", {
      id: "v1",
      status: "pending",
      user_input: "gol",
      reward: { id: rewardId, title: "Video oynat", cost: 600 },
      redeemer: { user_id: 2002, username: "ali" },
    });
    expect(bot.sounds.current()).toMatchObject({ kind: "video", name: "Gol", source: "points" });
    play("started");
    await vi.waitFor(() => expect(decided("accept")).toEqual(["v1"]));
    play("ended");

    bot.settings.update("donations", { video: { enabled: true, min: 50, minKicks: 300 } });
    const actions = () =>
      bot.donations
        .list(0)[0]!
        .actions.filter((a) => a.action === "video")
        .map((a) => [a.status, a.detail]);
    await kickEvent("kicks.gifted", { sender: { username: "zengin", user_id: 7 }, gift: { amount: 500, name: "Rocket", message: "helal !video gol" } });
    await vi.waitFor(() => expect(actions()).toEqual([["waiting", expect.stringMatching(/Gol$/)]]));
    expect(readPaidMessage("helal !video gol", { video: () => 1 }).requests).toEqual([{ action: "video", arg: "gol" }]);
  });
});

describe("Media share", () => {
  const VIDEOS: Record<string, { title: string; author: string; seconds: number; embed?: boolean; views?: number; size?: [number, number] }> = {
    AAAAAAAAAA1: { title: "En iyi 5 Pudge hook'u", author: "DotaTR", seconds: 300, views: 1_200_000, size: [1080, 1920] },
    BBBBBBBBBB2: { title: "Komik anlar", author: "GülmekGaranti", seconds: 42 },
    CCCCCCCCCC3: { title: "Sadece YouTube'da", author: "Kanal", seconds: 30, embed: false },
  };
  /** YouTube's watch page, as CamelBot reads it. */
  const youtube = (fake: FakeFetch) =>
    fake.on("GET", "https://www.youtube.com/watch", (c) => {
      const id = c.url.searchParams.get("v") ?? "";
      const v = VIDEOS[id];
      const p = v
        ? {
            videoDetails: { videoId: id, title: v.title, author: v.author, lengthSeconds: String(v.seconds), viewCount: v.views === undefined ? undefined : String(v.views) },
            playabilityStatus: { status: "OK", playableInEmbed: v.embed ?? true },
            microformat: { playerMicroformatRenderer: { isFamilySafe: true } },
            streamingData: v.size ? { adaptiveFormats: [{ mimeType: "audio/mp4" }, { width: v.size[0], height: v.size[1] }] } : undefined,
          }
        : { playabilityStatus: { status: "ERROR" } };
      return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(p)};var meta = 1;</script>`);
    });
  type Waiting = { id: number; kind: string; name: string; username: string; source: string; start: number; length: number; link: Record<string, unknown> };
  const waiting = async (inject: ReturnType<typeof harness>["inject"]) => ((await inject("GET", "/api/videos")).json() as { waiting: Waiting[] }).waiting;

  it("finds the YouTube link in a message and where it starts, and knows a Kick clip link", () => {
    expect(shareLink("bak https://youtu.be/AAAAAAAAAA1?t=75 efsane")).toEqual({ site: "youtube", videoId: "AAAAAAAAAA1", start: 75, raw: "https://youtu.be/AAAAAAAAAA1?t=75" });
    expect(shareLink("www.youtube.com/watch?v=AAAAAAAAAA1&t=1m30s")?.start).toBe(90);
    expect(shareLink("https://www.youtube.com/watch?v=AAAAAAAAAA1&list=PLx&start_radio=1")?.start).toBe(0);
    expect(shareLink("https://youtube.com/shorts/AAAAAAAAAA1")?.videoId).toBe("AAAAAAAAAA1");
    expect(shareLink("kanalım youtube.com/@deve, selam kral")).toBeNull();
    expect(KICK_CLIP.test("https://kick.com/mcvckaharamamm/clips/clip_01ABC")).toBe(true);
    expect(KICK_CLIP.test("kick.com/mcvckaharamamm?clip=clip_01ABC")).toBe(true);
    expect(KICK_CLIP.test("https://kick.com/mcvckaharamamm")).toBe(false);
  });

  it("runs “Video paylaş”: the link waits for the King; Approve plays it from where it was linked with the song paused, Reject gives the points back", async () => {
    const { bot, fake, decided, inject, kickEvent, posts, player, play } = harness();
    youtube(fake);
    const cues: unknown[] = [];
    const send = bot.overlayHub.send.bind(bot.overlayHub);
    vi.spyOn(bot.overlayHub, "send").mockImplementation((event, data) => (event === "sound" && cues.push(data), send(event, data)));
    bot.settings.update("rewards", { share: { enabled: true, cost: 2000 } });
    await bot.rewards.sync();
    const rewardId = bot.rewards.kickId("share")!;
    expect(rewardId).toBeTruthy();
    const redeem = (id: string, input: string) =>
      kickEvent("channel.reward.redemption.updated", {
        id,
        status: "pending",
        user_input: input,
        reward: { id: rewardId, title: "Video paylaş", cost: 2000 },
        redeemer: { user_id: 2002, username: "pudgeSever" },
      });

    await redeem("s1", "https://youtu.be/AAAAAAAAAA1?t=15");
    await vi.waitFor(() => expect(posts().at(-1)).toMatch(/@pudgeSever videonu aldım; Kral onaylarsa yayında oynar\./));
    const [w] = await waiting(inject);
    expect(w).toMatchObject({ kind: "link", name: "En iyi 5 Pudge hook'u", username: "pudgeSever", source: "points", start: 15, length: 60 });
    expect(w!.link).toEqual({ site: "youtube", videoId: "AAAAAAAAAA1", channel: "DotaTR", views: 1_200_000, full: 300, paid: "2,000 points", aspect: 0.5625 });
    expect(decided("accept")).toEqual([]);

    // The alerts page must be open; until then the link keeps waiting.
    expect((await inject("POST", `/api/share/${w!.id}/approve`)).json().error).toMatch(/alerts page is not open in OBS/);
    expect(await waiting(inject)).toHaveLength(1);

    // A song plays; the shared video pauses it and it goes on after.
    await bot.songs.request({ query: "https://youtu.be/BBBBBBBBBB2", userId: 3003, username: "veli", role: "viewer", source: "chat" });
    bot.songs.playerEvent({ event: "ready" });
    expect(bot.songs.state().paused).toBe(false);
    player();
    expect((await inject("POST", `/api/share/${w!.id}/approve`)).json()).toEqual({ ok: true, position: 0 });
    expect(cues.at(-1)).toMatchObject({ kind: "link", site: "youtube", videoId: "AAAAAAAAAA1", aspect: 0.5625, start: 15, end: 75, volume: 0.6, who: "pudgeSever" });
    expect(bot.songs.state().paused).toBe(true);
    play("started");
    await vi.waitFor(() => expect(decided("accept")).toEqual(["s1"]));
    play("ended");
    expect(bot.songs.state().paused).toBe(false);
    expect(await waiting(inject)).toEqual([]);

    await redeem("s2", "şuna bakın https://www.youtube.com/watch?v=BBBBBBBBBB2");
    await vi.waitFor(async () => expect(await waiting(inject)).toHaveLength(1));
    const [w2] = await waiting(inject);
    expect(w2).toMatchObject({ start: 0, length: 42 });
    expect((await inject("POST", `/api/share/${w2!.id}/reject`)).statusCode).toBe(200);
    await vi.waitFor(() => expect(decided("reject")).toEqual(["s2"]));
    expect(posts().at(-1)).toMatch(/@pudgeSever paylaştığın video bu sefer oynatılmadı; puanın iade edildi\./);
    expect(bot.sounds.history(5)[0]).toMatchObject({ kind: "link", status: "rejected" });
    expect((await inject("POST", `/api/share/${w2!.id}/reject`)).statusCode).toBe(404);

    // Turned away at once, points back, with why.
    await redeem("s3", "https://youtu.be/CCCCCCCCCC3");
    await vi.waitFor(() => expect(posts().at(-1)).toMatch(/başka yerlerde oynatılmasına izin vermiyor\. Puanın iade edildi\./));
    await redeem("s4", "https://kick.com/mcvckaharamamm/clips/clip_01ABC");
    await vi.waitFor(() => expect(posts().at(-1)).toMatch(/Kick klipleri henüz oynatılamıyor; YouTube linki gönder\. Puanın iade edildi\./));
    expect(decided("reject")).toEqual(["s2", "s3", "s4"]);
  });

  it("takes a YouTube link in a KICKs gift or donation message: the rest is read, the video waits, a rejected one is marked not played", async () => {
    const { bot, fake, kickEvent, inject, upload, player } = harness();
    youtube(fake);
    bot.settings.update("donations", { share: { enabled: true, min: 100, minKicks: 500 }, read: { enabled: true, min: 10, minKicks: 100 } });
    const acts = () =>
      bot.donations
        .list(0)[0]!
        .actions.filter((a) => a.action === "share" || a.action === "read")
        .map((a) => [a.action, a.status === "failed" ? "?" : a.status, a.arg]);
    const share = () => bot.donations.list(0)[0]!.actions.find((a) => a.action === "share");

    await kickEvent("kicks.gifted", { sender: { username: "kerem", user_id: 7 }, gift: { amount: 500, name: "Rocket", message: "izle bunu https://youtu.be/BBBBBBBBBB2" } });
    await vi.waitFor(() => expect(share()?.status).toBe("waiting"));
    expect(acts()).toEqual([
      ["read", expect.any(String), "izle bunu"],
      ["share", "waiting", "https://youtu.be/BBBBBBBBBB2"],
    ]);
    expect(share()!.detail).toBe("waiting for you (Videos) · Komik anlar");
    const [w] = await waiting(inject);
    expect(w).toMatchObject({ source: "kicks", link: { paid: "500 KICKs" } });
    await inject("POST", `/api/share/${w!.id}/reject`);
    expect([share()!.status, share()!.detail]).toEqual(["skipped", "you rejected it: not played"]);

    await bot.donations.receive({ platform: "bynogame", externalId: "b1", sender: "Ahmet", message: "https://youtu.be/AAAAAAAAAA1", amount: 50, currency: "TRY", test: false });
    expect([share()!.status, share()!.detail]).toEqual(["skipped", "under ₺100"]);
    await bot.donations.receive({ platform: "bynogame", externalId: "b2", sender: "Ahmet", message: "https://youtu.be/CCCCCCCCCC3", amount: 150, currency: "TRY", test: false });
    expect([share()!.status, share()!.detail]).toEqual(["failed", "its owner allows it only on YouTube"]);

    // A restart: what waits keeps waiting; one approved but not yet played waits for the King again.
    await bot.donations.receive({ platform: "bynogame", externalId: "b3", sender: "Ayşe", message: "https://youtu.be/AAAAAAAAAA1", amount: 150, currency: "TRY", test: false });
    await bot.donations.receive({ platform: "bynogame", externalId: "b4", sender: "Can", message: "https://youtu.be/BBBBBBBBBB2", amount: 150, currency: "TRY", test: false });
    await upload("Davul");
    player();
    bot.sounds.request({ text: "davul", username: "ali", source: "chat", limits: "none" });
    const [a, b] = await waiting(inject);
    expect((await inject("POST", `/api/share/${b!.id}/approve`)).json()).toEqual({ ok: true, position: 1 });
    bot.sounds.recover();
    bot.donations.recover();
    expect((await waiting(inject)).map((x) => x.id)).toEqual([a!.id, b!.id]);
    expect(
      bot.donations
        .list(0)
        .slice(0, 2)
        .map((d) => d.actions.find((x) => x.action === "share")!.status),
    ).toEqual(["waiting", "waiting"]);
  });
});

/** A GET of the latest harness's server with a Range header (the panel asks for videos in parts). */
function ranged(url: string, range: string) {
  return bots.at(-1)!.privateServer.inject({ method: "GET", url, headers: { ...local, range } });
}
