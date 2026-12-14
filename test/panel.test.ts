import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { ActivityLog } from "../src/core/activity.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { ObsBridge } from "../src/obs/obs.js";
import { SecretStore, SettingsStore } from "../src/settings/settings.js";
import { SecretBox } from "../src/util/secretBox.js";
import { startOfDay } from "../src/util/time.js";
import { parseLog } from "../src/panel/system.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();

class EchoAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  constructor(public next: (req: AiRequest<unknown>) => Partial<BrainOutput> = () => ({})) {}
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    const full: BrainOutput = { reply: "efendim", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null, ...this.next(req as AiRequest<unknown>) };
    return { data: req.schema.parse(full), model: "claude-opus-5-5", usage: { inputTokens: 600, outputTokens: 40, cacheReadTokens: 2800, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness(ai: EchoAi = new EchoAi()) {
  let n = 0;
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `sent-${++n}` } }))
    .on("DELETE", `${API}/chat/`, () => new Response(null, { status: 204 }))
    .on("POST", `${API}/moderation/bans`, () => json({ data: {}, message: "OK" }))
    .on("DELETE", `${API}/moderation/bans`, () => json({ data: {}, message: "OK" }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("PATCH", `${API}/channels`, () => new Response(null, { status: 204 }))
    .on("GET", `${API}/channels`, () =>
      json({ data: [{ broadcaster_user_id: 1001, slug: "mcvckaharamamm", stream_title: "Immortal yolu", category: { id: 9, name: "Dota 2" }, stream: { is_live: true, viewer_count: 48 } }] }),
    );
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  return { bot, fake };
}

const local = { host: "localhost:3000", "x-camelbot": "panel" };

describe("settings", () => {
  it("starts from defaults and seeds, saves changes and rejects nonsense", () => {
    const db = openDatabase(":memory:");
    const s = new SettingsStore(db, { bot: { name: "DeveBot" } });
    expect(s.get().talk.viewers).toBe("live");
    expect(s.get().bot.name).toBe("DeveBot");
    expect(s.get().repeat.steps.map((x) => x.action)).toEqual(["warn", "timeout", "ban"]);
    let heard = "";
    s.onChange((_x, g) => (heard = g));
    s.update("talk", { aiReplies: false });
    expect(heard).toBe("talk");
    expect(new SettingsStore(db).get().talk.aiReplies).toBe(false);
    expect(() => s.update("talk", { followupSeconds: -5 })).toThrow();
  });

  it("keeps keys encrypted and never hands back where they came from wrongly", () => {
    const db = openDatabase(":memory:");
    const secrets = new SecretStore(db, new SecretBox("k".repeat(40)), { obsPassword: "from-env" });
    expect(secrets.get("obsPassword")).toBe("from-env");
    expect(secrets.source("obsPassword")).toBe("env");
    secrets.set("obsPassword", "from-panel");
    expect(secrets.get("obsPassword")).toBe("from-panel");
    expect(secrets.source("obsPassword")).toBe("panel");
    const raw = db.prepare("SELECT sealed FROM secrets").get() as { sealed: string };
    expect(raw.sealed).not.toContain("from-panel");
    secrets.set("obsPassword", null);
    expect(secrets.source("obsPassword")).toBe("env");
  });
});

describe("panel API", () => {
  it("only answers on localhost, and changes need the panel's header", async () => {
    const { bot } = harness();
    expect((await bot.privateServer.inject({ method: "GET", url: "/api/overview", headers: { host: "evil.example:3000" } })).statusCode).toBe(403);
    expect((await bot.privateServer.inject({ method: "POST", url: "/api/chat/say", headers: { host: "localhost:3000" }, payload: { text: "x" } })).statusCode).toBe(403);
    expect((await bot.privateServer.inject({ method: "GET", url: "/api/overview", headers: { host: "127.0.0.1:3000" } })).statusCode).toBe(200);
  });

  it("logs chat, CamelBot's answers with why and cost, and the activity behind them", async () => {
    const { bot } = harness();
    await bot.handleChat(chatMessage({ content: "selam", message_id: "in-1", senderId: 2002, senderName: "kerem" }));
    await bot.handleChat(chatMessage({ content: "camelbot invoker build ne", message_id: "in-2", senderId: 2002, senderName: "kerem" }));
    const res = await bot.privateServer.inject({ method: "GET", url: "/api/overview", headers: local });
    const body = res.json() as {
      chat: Array<{ username: string; bot: boolean; tag: string | null; replyTo: string | null }>;
      activity: Array<{ kind: string; text: string }>;
      ai: { today: { calls: number; usd: number } };
      live: { viewers: number };
    };
    const botLines = body.chat.filter((c) => c.bot);
    expect(botLines.map((c) => c.tag)).toEqual([expect.stringMatching(/^welcome · \$/), expect.stringMatching(/^mention · \$/)]);
    expect(botLines[1]?.replyTo).toBe("kerem");
    expect(body.activity.map((a) => a.kind)).toEqual(expect.arrayContaining(["ai", "reply", "welcome"]));
    expect(body.ai.today.calls).toBe(2);
    expect(body.ai.today.usd).toBeGreaterThan(0);
  });

  it("changes settings from the panel and the brain follows them at once", async () => {
    const { bot } = harness();
    const off = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/talk", headers: local, payload: { aiReplies: false } });
    expect(off.statusCode).toBe(200);
    await bot.handleChat(chatMessage({ content: "!ping", message_id: "in-1", senderId: 2002, senderName: "kerem" }));
    await bot.handleChat(chatMessage({ content: "camelbot naber", message_id: "in-2", senderId: 2002, senderName: "kerem" }));
    expect(bot.chatLog.list().filter((c) => c.bot && c.tag?.startsWith("mention"))).toHaveLength(0);
    const bad = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/talk", headers: local, payload: { viewers: "sometimes" } });
    expect(bad.statusCode).toBe(400);
  });

  it("marks moderated messages in the chat log", async () => {
    const { bot } = harness();
    await bot.handleChat(chatMessage({ content: "!ping", message_id: "in-0", senderId: 2002, senderName: "trolcan" }));
    await bot.handleChat(chatMessage({ content: "bedava skin bit.ly/xyz", message_id: "in-1", senderId: 2002, senderName: "trolcan" }));
    const line = bot.chatLog.list().find((c) => c.messageId === "in-1");
    expect(line).toMatchObject({ deleted: true, warn: true, tag: "deleted · warned · link from a non-sub" });
    expect(bot.activity.list({ kinds: ["mod"] })[0]?.text).toMatch(/trolcan · link/);
  });
});

describe("panel actions", () => {
  it("talks privately: nothing reaches Kick chat unless asked, and destructive orders wait for the OK", async () => {
    const ai = new EchoAi((req) =>
      req.input.includes("banla")
        ? { reply: "Onayınızla, patron.", actions: [{ type: "ban", target: "trol", text: "trollük", minutes: null, options: null }] }
        : { reply: "Sakin patron." },
    );
    const { bot, fake } = harness(ai);
    const talk = async (text: string, post = false) =>
      (await bot.privateServer.inject({ method: "POST", url: "/api/talk", headers: local, payload: { text, post } })).json() as {
        reply: string;
        lines: string[];
        confirm: string | null;
      };
    expect(await talk("chat nasıl")).toEqual({ reply: "Sakin patron.", lines: [], confirm: null });
    expect(fake.callsTo("POST", `${API}/chat`)).toHaveLength(0);

    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (5005, 'trol', 1, 1, 1)").run();
    const res = await talk("trol'ü banla");
    expect(res.confirm).toMatch(/trol/);
    expect(fake.callsTo("POST", `${API}/moderation/bans`)).toHaveLength(0);
    const cancel = await bot.privateServer.inject({ method: "POST", url: "/api/talk/confirm", headers: local, payload: { yes: false } });
    expect((cancel.json() as { lines: string[] }).lines[0]).toMatch(/İptal/);

    await talk("chat nasıl", true);
    expect(fake.callsTo("POST", `${API}/chat`)).toHaveLength(1);
  });

  it("deletes, times out and bans from the chat list and logs it as yours", async () => {
    const { bot, fake } = harness();
    await bot.handleChat(chatMessage({ content: "!ping", message_id: "in-1", senderId: 2002, senderName: "trolcan" }));
    const del = await bot.privateServer.inject({ method: "POST", url: "/api/chat/delete", headers: local, payload: { messageId: "in-1" } });
    expect(del.statusCode).toBe(200);
    expect(fake.callsTo("DELETE", `${API}/chat/`)).toHaveLength(1);
    expect(bot.chatLog.list().find((c) => c.messageId === "in-1")).toMatchObject({ deleted: true, tag: "deleted by you" });

    await bot.privateServer.inject({ method: "POST", url: "/api/mod/timeout", headers: local, payload: { userId: 2002, username: "trolcan", minutes: 10 } });
    await bot.privateServer.inject({ method: "POST", url: "/api/mod/timeout", headers: local, payload: { userId: 2002, username: "trolcan", minutes: null } });
    const bans = fake.callsTo("POST", `${API}/moderation/bans`).map((c) => JSON.parse(c.body) as { duration?: number });
    expect(bans[0]?.duration).toBe(10);
    expect(bans[1]).not.toHaveProperty("duration");
    const self = await bot.privateServer.inject({ method: "POST", url: "/api/mod/timeout", headers: local, payload: { userId: 1001, username: "me", minutes: 10 } });
    expect(self.statusCode).toBe(400);
    const log = bot.db.prepare("SELECT action, by FROM mod_log ORDER BY id").all();
    expect(log).toEqual([
      { action: "delete", by: "you" },
      { action: "timeout 10m", by: "you" },
      { action: "ban", by: "you" },
    ]);
  });

  it("counts this stream's follows, subs and KICKs from Kick's events", async () => {
    const { bot } = harness();
    const event = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: type, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
    await event("channel.followed", { follower: { username: "ali" } });
    await event("channel.subscription.new", { subscriber: { username: "veli" }, duration: 1 });
    await event("channel.subscription.gifts", { gifter: { username: "cömert" }, giftees: [{}, {}, {}] });
    await event("kicks.gifted", { sender: { username: "zengin" }, gift: { amount: 250, name: "Rage Quit" } });
    const s = (await bot.privateServer.inject({ method: "GET", url: "/api/stream/summary", headers: local })).json() as { follows: number; subs: number; giftedSubs: number; kicks: number };
    expect(s).toMatchObject({ follows: 1, subs: 1, giftedSubs: 3, kicks: 250 });
    expect(bot.activity.list({ kinds: ["kick"] }).map((a) => a.text)).toEqual(expect.arrayContaining(["ali followed", "zengin sent 250 KICKs (Rage Quit)"]));
  });

  it("lists every event on Events, thanks it and plays it on stream again", async () => {
    const { bot } = harness();
    const event = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: type, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
    await event("channel.followed", { follower: { username: "ali" } });
    await event("channel.subscription.gifts", { gifter: { username: "cömert" }, giftees: [{}, {}, {}] });
    await event("kicks.gifted", { sender: { username: "zengin" }, gift: { amount: 250, name: "Rage Quit", message: "selam" } });
    const req = (method: "GET" | "POST", url: string, payload?: unknown) =>
      bot.privateServer.inject({ method, url, headers: local, ...(payload ? { payload: payload as Record<string, unknown> } : {}) });
    type Page = { summary: { follows: number; giftedSubs: number; kicks: number; unthanked: number }; events: Array<{ id: number; type: string; who: string; amount: number | null; thanked: boolean }> };
    const page = (await req("GET", "/api/stream-events?range=today")).json() as Page;
    expect(page.events.map((e) => [e.type, e.who, e.amount])).toEqual([
      ["kicks", "zengin", 250],
      ["gift", "cömert", 3],
      ["follow", "ali", null],
    ]);
    expect(page.summary).toMatchObject({ follows: 1, giftedSubs: 3, kicks: 250, unthanked: 3 });
    const only = (await req("GET", "/api/stream-events?range=today&types=follow")).json() as Page;
    expect(only.events.map((e) => e.who)).toEqual(["ali"]);

    const ali = page.events[2]!;
    expect((await req("POST", `/api/stream-events/${ali.id}/thank`, { thanked: true })).statusCode).toBe(200);
    const after = (await req("GET", "/api/stream-events?range=today&unthanked=1")).json() as Page;
    expect(after.events.map((e) => e.who)).toEqual(["zengin", "cömert"]);

    const played: string[] = [];
    bot.alerts.subscribe((a) => played.push(`${a.type}:${a.who}`));
    expect((await req("POST", `/api/stream-events/${page.events[0]!.id}/replay`, {})).statusCode).toBe(200);
    expect(played).toEqual(["kicks:zengin"]);
    expect((await req("POST", "/api/stream-events/99999/replay", {})).statusCode).toBe(404);
  });
});

describe("OBS bridge", () => {
  type Handler = (e: never) => void;
  function fakeObs(bytes: () => number) {
    const handlers = new Map<string, Handler>();
    const calls: Array<{ req: string; data?: unknown }> = [];
    const client = {
      connect: async () => ({ obsWebSocketVersion: "5.6.0", negotiatedRpcVersion: 1 }),
      disconnect: async () => undefined,
      on: (ev: string, h: Handler) => handlers.set(ev, h),
      off: () => undefined,
      call: async (req: string, data?: unknown) => {
        calls.push({ req, data });
        switch (req) {
          case "GetSceneList":
            return { currentProgramSceneName: "Oyun", scenes: [{ sceneName: "Mola", sceneIndex: 0 }, { sceneName: "Oyun", sceneIndex: 1 }] };
          case "GetSceneItemList":
            return { sceneItems: [{ sceneItemId: 1, sourceName: "Dota 2", inputKind: "game_capture", sceneItemEnabled: true, sceneItemIndex: 0 }, { sceneItemId: 2, sourceName: "Webcam", inputKind: "dshow_input", sceneItemEnabled: false, sceneItemIndex: 1 }] };
          case "GetInputList":
            return { inputs: [{ inputName: "Mic", inputKind: "wasapi_input_capture" }, { inputName: "Webcam", inputKind: "dshow_input" }] };
          case "GetInputVolume":
            if ((data as { inputName: string }).inputName !== "Mic") throw new Error("no audio");
            return { inputVolumeDb: -3, inputVolumeMul: 0.7 };
          case "GetInputMute":
            if ((data as { inputName: string }).inputName !== "Mic") throw new Error("no audio");
            return { inputMuted: false };
          case "GetVideoSettings":
            return { outputWidth: 1920, outputHeight: 1080, fpsNumerator: 60, fpsDenominator: 1, baseWidth: 1920, baseHeight: 1080 };
          case "GetProfileParameter":
            return { parameterValue: (data as { parameterName: string }).parameterName === "VBitrate" ? "6000" : (data as { parameterName: string }).parameterName === "Mode" ? "Simple" : "nvenc", defaultParameterValue: null };
          case "GetStreamServiceSettings":
            return { streamServiceType: "rtmp_custom", streamServiceSettings: { server: "rtmps://fa723fc1b171.global-contribute.live-video.net/app", key: "sk_secret" } };
          case "GetStats":
            return { activeFps: 60, cpuUsage: 14.2, memoryUsage: 1900, averageFrameRenderTime: 0.4, renderSkippedFrames: 0, renderTotalFrames: 1000, outputSkippedFrames: 0, outputTotalFrames: 1000 };
          case "GetStreamStatus":
            return { outputActive: true, outputReconnecting: false, outputDuration: 5_712_000, outputCongestion: 0, outputBytes: bytes(), outputSkippedFrames: 12, outputTotalFrames: 342_700 };
          case "GetRecordStatus":
            return { outputActive: false, outputPaused: false, outputDuration: 0 };
          case "GetInputKindList":
            return { inputKinds: ["browser_source", "text_gdiplus_v2", "text_gdiplus_v3", "game_capture"] };
          case "GetSceneTransitionList":
            return { currentSceneTransitionName: "Fade", transitions: [{ transitionName: "Fade" }, { transitionName: "Cut" }] };
          case "GetCurrentSceneTransition":
            return { transitionDuration: 300 };
          case "GetProfileList":
            return { currentProfileName: "Ana", profiles: ["Ana", "Test"] };
          case "GetSceneCollectionList":
            return { currentSceneCollectionName: "Dota", sceneCollections: ["Dota"] };
          case "GetStudioModeEnabled":
            return { studioModeEnabled: false };
          case "GetReplayBufferStatus":
            throw new Error("replay buffer off");
          case "GetVirtualCamStatus":
            return { outputActive: false };
          default:
            return {};
        }
      },
    };
    return { client, calls, handlers };
  }

  it("makes a scene for a scene screen, or adds the page to the scene that is there, at the bottom and filling the canvas", async () => {
    const fake = fakeObs(() => 0);
    const db = openDatabase(":memory:");
    const bridge = new ObsBridge({ settings: new SettingsStore(db), secrets: new SecretStore(db, new SecretBox("k".repeat(40))), activity: new ActivityLog(db), log: silentLogger(), now: () => 1, createClient: () => fake.client as never, pollMs: 60_000 });
    bridge.start();
    await new Promise((r) => setTimeout(r, 20));
    fake.calls.length = 0;
    expect(await bridge.addSceneScreen("Starting soon", "CamelBot starting soon", "http://localhost:3000/overlay/scene.html?s=starting")).toBe(true);
    expect(fake.calls.map((c) => c.req)).toEqual(["CreateScene", "CreateInput", "SetSceneItemTransform", "SetSceneItemIndex"]);
    expect(fake.calls[1]?.data).toMatchObject({ sceneName: "Starting soon", inputName: "CamelBot starting soon", inputKind: "browser_source", inputSettings: { url: "http://localhost:3000/overlay/scene.html?s=starting", width: 1920, height: 1080, reroute_audio: true } });
    expect(fake.calls[3]?.data).toMatchObject({ sceneName: "Starting soon", sceneItemIndex: 0 });
    // A scene that is there gets the page; one already holding it is refused.
    fake.calls.length = 0;
    expect(await bridge.addSceneScreen("Mola", "Mic", "http://x")).toBe(false);
    // Its music goes through OBS, so it is heard only while the scene is on air.
    expect(fake.calls.map((c) => c.req)).toEqual(["GetSceneItemList", "CreateSceneItem", "SetInputSettings", "SetSceneItemTransform", "SetSceneItemIndex"]);
    expect(fake.calls[2]?.data).toMatchObject({ inputName: "Mic", inputSettings: { reroute_audio: true } });
    await expect(bridge.addSceneScreen("Mola", "Webcam", "http://x")).rejects.toThrow(/already in "Mola"/);
    await bridge.stop();
  });

  it("puts the camera frame around the camera (hiding none of it) with the strip under it, fits it again, or puts it at the top left", async () => {
    const fake = fakeObs(() => 0);
    const call = fake.client.call;
    let camera = true;
    let frameInScene = false;
    (fake.client as { call: (req: string, data?: unknown) => Promise<unknown> }).call = async (req, data) => {
      if (req === "GetSceneItemTransform") return { sceneItemTransform: { positionX: 1400, positionY: 700, alignment: 5, scaleX: 0.5, scaleY: 0.5, sourceWidth: 1280, sourceHeight: 720 } };
      if (req === "GetSceneItemList") {
        const items = [{ sceneItemId: 1, sourceName: "Dota 2", inputKind: "game_capture", sceneItemEnabled: true, sceneItemIndex: 0 }];
        if (camera) items.push({ sceneItemId: 2, sourceName: "Webcam", inputKind: "dshow_input", sceneItemEnabled: false, sceneItemIndex: 1 });
        if (frameInScene) items.push({ sceneItemId: 9, sourceName: "CamelBot camera frame", inputKind: "browser_source", sceneItemEnabled: true, sceneItemIndex: 2 });
        return { sceneItems: items };
      }
      return call(req, data);
    };
    const db = openDatabase(":memory:");
    const bridge = new ObsBridge({ settings: new SettingsStore(db), secrets: new SecretStore(db, new SecretBox("k".repeat(40))), activity: new ActivityLog(db), log: silentLogger(), now: () => 1, createClient: () => fake.client as never, pollMs: 60_000 });
    bridge.start();
    await new Promise((r) => setTimeout(r, 20));
    const size = { thickness: 6, shadow: 4 };
    // The camera (hidden for now, still framed): its box on the canvas (1280x720 at half size), the frame 6 px outside
    // it on every side, the 4 px shadow right and down, 64 px for the strip.
    fake.calls.length = 0;
    expect(await bridge.addCameraFrame("CamelBot camera frame", "http://x/overlay/camera.html", size)).toBe("Webcam");
    expect(fake.calls.find((c) => c.req === "CreateInput")?.data).toMatchObject({ inputSettings: { width: 656, height: 440 } });
    expect(fake.calls.find((c) => c.req === "SetSceneItemTransform")?.data).toMatchObject({ sceneItemTransform: { positionX: 1394, positionY: 694, scaleX: 1 } });
    // A thinner frame: fitted again around the camera.
    frameInScene = true;
    fake.calls.length = 0;
    expect(await bridge.fitCameraFrame("CamelBot camera frame", { thickness: 2, shadow: 0 })).toBe("Webcam");
    expect(fake.calls.find((c) => c.req === "SetInputSettings")?.data).toMatchObject({ inputName: "CamelBot camera frame", inputSettings: { width: 644, height: 428 } });
    expect(fake.calls.find((c) => c.req === "SetSceneItemTransform")?.data).toMatchObject({ sceneItemId: 9, sceneItemTransform: { positionX: 1398, positionY: 698 } });
    // No camera in the scene: the top left, and nothing to fit to.
    camera = false;
    frameInScene = false;
    fake.calls.length = 0;
    expect(await bridge.addCameraFrame("CamelBot frame 2", "http://x/overlay/camera.html", size)).toBeNull();
    expect(fake.calls.find((c) => c.req === "SetSceneItemTransform")?.data).toMatchObject({ sceneItemTransform: { positionX: 18, positionY: 18 } });
    expect(await bridge.fitCameraFrame("CamelBot camera frame", size)).toBeNull();
    await bridge.stop();
  });

  it("reads scenes, sources, audio and output, works out the bitrate and never exposes the stream key", async () => {
    let t = 1_000_000;
    let sent = 0;
    const fake = fakeObs(() => sent);
    const db = openDatabase(":memory:");
    const bridge = new ObsBridge({
      settings: new SettingsStore(db),
      secrets: new SecretStore(db, new SecretBox("k".repeat(40))),
      activity: new ActivityLog(db),
      log: silentLogger(),
      now: () => t,
      createClient: () => fake.client as never,
      pollMs: 60_000,
    });
    bridge.start();
    await new Promise((r) => setTimeout(r, 20));
    let s = bridge.snapshot();
    expect(s.connected).toBe(true);
    expect(s.scenes).toEqual(["Oyun", "Mola"]);
    expect(s.sources.map((x) => [x.name, x.enabled])).toEqual([["Webcam", false], ["Dota 2", true]]);
    expect(s.audio.map((a) => a.name)).toEqual(["Mic"]);
    expect(s.output).toMatchObject({ resolution: "1920×1080", fps: "60", bitrate: "6000 kbps", encoder: "nvenc" });
    expect(JSON.stringify(s)).not.toContain("sk_secret");

    t += 2000;
    sent += 1_500_000; // 1.5 MB in 2 s = 6,000 kbps
    await (bridge as unknown as { pollStats(): Promise<void> }).pollStats();
    s = bridge.snapshot();
    expect(s.stream?.kbps).toBe(6000);
    expect(s.stream?.skipped).toBe(12);

    await bridge.setScene("Mola");
    expect(fake.calls.at(-1)).toEqual({ req: "SetCurrentProgramScene", data: { sceneName: "Mola" } });

    // The rest of OBS: outputs, transitions, profiles, what can be added.
    expect(s.transitions).toEqual({ current: "Fade", durationMs: 300, list: ["Fade", "Cut"] });
    expect(s.profiles).toEqual({ current: "Ana", list: ["Ana", "Test"] });
    expect(s.replay.available).toBe(false);
    expect(s.virtualCam).toEqual({ available: true, active: false });
    expect(s.addable.map(([k]) => k)).toEqual(["game_capture", "browser_source", "text_gdiplus_v3"]);
    expect(s.inputs.map((i) => i.name)).toEqual(["Mic", "Webcam"]);

    await bridge.createSource("text_gdiplus", "Başlık", { text: "selam" });
    expect(fake.calls.at(-1)).toMatchObject({ req: "CreateInput", data: { sceneName: "Oyun", inputName: "Başlık", inputKind: "text_gdiplus_v3", inputSettings: { text: "selam" } } });
    await bridge.transformSource(1, "fit");
    expect(fake.calls.at(-1)).toMatchObject({
      req: "SetSceneItemTransform",
      data: { sceneItemId: 1, sceneItemTransform: { boundsType: "OBS_BOUNDS_SCALE_INNER", boundsWidth: 1920, boundsHeight: 1080 } },
    });
    await bridge.moveSource(1, "up");
    expect(fake.calls.at(-1)).toMatchObject({ req: "SetSceneItemIndex", data: { sceneItemId: 1, sceneItemIndex: 1 } });
    // Dragged in the panel: straight to a place, kept inside the list; already there, nothing is sent.
    await bridge.moveSourceTo(1, 99);
    expect(fake.calls.at(-1)).toMatchObject({ req: "SetSceneItemIndex", data: { sceneItemId: 1, sceneItemIndex: 1 } });
    const before = fake.calls.length;
    await bridge.moveSourceTo(1, 0);
    expect(fake.calls.length).toBe(before);
    await expect(bridge.moveSourceTo(1, Number.NaN)).rejects.toThrow(/Where/);
    await expect(bridge.setVideo({ baseWidth: 1920, baseHeight: 1080, outputWidth: 1280, outputHeight: 720, fpsNum: 60, fpsDen: 1 })).rejects.toThrow(/Stop streaming/);
    await bridge.stop();
  });

  it("explains in plain words when OBS is not there", async () => {
    const db = openDatabase(":memory:");
    const bridge = new ObsBridge({
      settings: new SettingsStore(db),
      secrets: new SecretStore(db, new SecretBox("k".repeat(40))),
      activity: new ActivityLog(db),
      log: silentLogger(),
      createClient: () =>
        ({
          connect: async () => {
            throw new Error("connect ECONNREFUSED");
          },
          disconnect: async () => undefined,
          on: () => undefined,
          off: () => undefined,
          call: async () => ({}),
        }) as never,
    });
    bridge.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(bridge.snapshot()).toMatchObject({ connected: false, problem: expect.stringMatching(/not running/) });
    await bridge.stop();
  });

  it("asks OBS nothing about video while it switches profiles (OBS 33 crashes on GetStats then)", async () => {
    const fake = fakeObs(() => 0);
    const db = openDatabase(":memory:");
    const bridge = new ObsBridge({
      settings: new SettingsStore(db),
      secrets: new SecretStore(db, new SecretBox("k".repeat(40))),
      activity: new ActivityLog(db),
      log: silentLogger(),
      createClient: () => fake.client as never,
      pollMs: 60_000,
    });
    bridge.start();
    await new Promise((r) => setTimeout(r, 20));
    const poll = () => (bridge as unknown as { pollStats(): Promise<void> }).pollStats();
    const stats = () => fake.calls.filter((c) => c.req === "GetStats").length;
    const before = stats();
    await bridge.hold(async () => {
      await poll();
      await expect(bridge.screenshot("Oyun")).rejects.toThrow(/switching/);
    }, 0);
    expect(stats()).toBe(before);
    // A switch started in OBS itself pauses it too, until OBS says it is done.
    (fake.handlers.get("CurrentProfileChanging") as () => void)();
    await poll();
    expect(stats()).toBe(before);
    await bridge.stop();
  });
});

describe("AI & usage and Moderation screens", () => {
  it("splits AI cost by token kind and purpose, and switches the model at once", async () => {
    const { bot } = harness();
    await bot.handleChat(chatMessage({ content: "camelbot naber", message_id: "in-1", senderId: 2002, senderName: "kerem" }));
    const u = (await bot.privateServer.inject({ method: "GET", url: "/api/ai/usage?range=today", headers: local })).json() as {
      totals: { calls: number; usd: number; cacheHit: number };
      kinds: { cacheRead: { tokens: number; usd: number }; output: { tokens: number; usd: number } };
      purposes: Array<{ purpose: string; calls: number }>;
      recent: Array<{ who: string; ms: number | null }>;
    };
    expect(u.totals.calls).toBe(1);
    expect(u.kinds.cacheRead.tokens).toBe(2800);
    expect(u.kinds.output.usd).toBeCloseTo((40 * 20) / 1_000_000, 8);
    expect(u.totals.cacheHit).toBeCloseTo(2800 / 3400, 5);
    expect(u.purposes).toEqual([expect.objectContaining({ purpose: "chat", calls: 1 })]);
    expect(u.recent[0]?.who).toBe("kerem");
    expect(typeof u.recent[0]?.ms).toBe("number");

    const res = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/ai", headers: local, payload: { model: "claude-sonnet-5-5", dailyLimitUsd: null } });
    expect(res.statusCode).toBe(200);
    expect(bot.settings.get().ai.model).toBe("claude-sonnet-5-5");
  });

  it("shows who is timed out or banned, unbans, and edits banned words", async () => {
    const { bot, fake } = harness();
    const post = (url: string, payload: unknown) => bot.privateServer.inject({ method: "POST", url, headers: local, payload: payload as Record<string, unknown> });
    await post("/api/mod/timeout", { userId: 2002, username: "trolcan", minutes: 10 });
    await post("/api/mod/timeout", { userId: 3003, username: "kotuniyet", minutes: null });
    const get = async () =>
      (await bot.privateServer.inject({ method: "GET", url: "/api/moderation", headers: local })).json() as {
        timedOut: Array<{ username: string }>;
        banned: Array<{ username: string }>;
        terms: Array<{ term: string }>;
        log: Array<{ action: string; by: string }>;
      };
    let m = await get();
    expect(m.timedOut.map((t) => t.username)).toEqual(["trolcan"]);
    expect(m.banned.map((b) => b.username)).toEqual(["kotuniyet"]);

    expect((await post("/api/mod/unban", { userId: 3003, username: "kotuniyet" })).statusCode).toBe(200);
    expect(fake.callsTo("DELETE", `${API}/moderation/bans`)).toHaveLength(1);
    m = await get();
    expect(m.banned).toEqual([]);
    expect(m.log[0]).toMatchObject({ action: "unban", by: "you" });

    await post("/api/mod/terms", { term: "Kötü Kelime", kind: "slur" });
    expect((await get()).terms.map((t) => t.term)).toContain("kotu kelime");
    await post("/api/mod/terms/remove", { term: "kötü kelime" });
    expect((await get()).terms.map((t) => t.term)).not.toContain("kotu kelime");
  });
});

describe("OBS from the panel", () => {
  it("rejects unknown actions and explains when OBS is not connected; never starts OBS in tests", async () => {
    const { bot } = harness();
    expect((await bot.privateServer.inject({ method: "POST", url: "/api/obs/do/format-disk", headers: local, payload: {} })).statusCode).toBe(404);
    const res = await bot.privateServer.inject({ method: "POST", url: "/api/obs/do/scene", headers: local, payload: { name: "Mola" } });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { error: string }).error).toMatch(/not connected/);
    const launch = await bot.privateServer.inject({ method: "POST", url: "/api/obs/launch", headers: local, payload: {} });
    expect((launch.json() as { result: string }).result).toBe("unsupported");
  });
});

describe("People, Commands, Settings and Overlays pages", () => {
  const post = (bot: CamelBot, url: string, payload: unknown = {}) => bot.privateServer.inject({ method: "POST", url, headers: local, payload: payload as Record<string, unknown> });
  const get = async <T,>(bot: CamelBot, url: string) => (await bot.privateServer.inject({ method: "GET", url, headers: local })).json() as T;

  it("lists people with filters, edits what CamelBot remembers, forgets and forgives", async () => {
    const { bot } = harness();
    await bot.handleChat(chatMessage({ content: "selam", message_id: "p-1", senderId: 2002, senderName: "ali", badges: ["moderator"] }));
    await bot.handleChat(chatMessage({ content: "merhaba", message_id: "p-2", senderId: 3003, senderName: "veli" }));
    type List = { total: number; newToday: number; people: Array<{ username: string; role: string; strikes: number; facts: number }> };
    let list = await get<List>(bot, "/api/people");
    expect(list.total).toBe(2);
    expect(list.newToday).toBe(2);
    expect((await get<List>(bot, "/api/people?filter=staff")).people.map((p) => p.username)).toEqual(["ali"]);
    expect((await get<List>(bot, "/api/people?q=vel")).people.map((p) => p.username)).toEqual(["veli"]);

    expect((await post(bot, "/api/people/3003/profile", { nickname: "Veli abi", facts: ["Dota oynar", "  ", "Ankara'da yaşar"] })).statusCode).toBe(200);
    expect(bot.memory.get(3003)).toMatchObject({ nickname: "Veli abi", facts: ["Dota oynar", "Ankara'da yaşar"], forget: false });
    expect((await get<List>(bot, "/api/people?filter=remembered")).people.map((p) => p.username)).toEqual(["veli"]);

    bot.db.prepare("INSERT INTO mod_strikes (user_id, at, kind) VALUES (3003, ?, 'spam')").run(Date.now());
    list = await get<List>(bot, "/api/people?filter=strikes");
    expect(list.people).toEqual([expect.objectContaining({ username: "veli", strikes: 1 })]);
    const detail = await get<{ profile: { nickname: string }; strikes: unknown[]; recent: Array<{ content: string }> }>(bot, "/api/people/3003");
    expect(detail.profile.nickname).toBe("Veli abi");
    expect(detail.strikes).toHaveLength(1);
    expect(detail.recent.map((c) => c.content)).toEqual(["merhaba"]);
    await post(bot, "/api/people/3003/strikes/clear");
    expect((await get<List>(bot, "/api/people?filter=strikes")).people).toEqual([]);

    await post(bot, "/api/people/3003/forget", { forget: true });
    expect(bot.memory.get(3003)).toMatchObject({ nickname: null, facts: [], forget: true });
    expect((await bot.privateServer.inject({ method: "GET", url: "/api/people/9999", headers: local })).statusCode).toBe(404);
  });

  it("switches built-in commands off and changes who may use them", async () => {
    const { bot, fake } = harness();
    const sent = () => fake.callsTo("POST", `${API}/chat`).length;
    type Data = { builtIn: Array<{ name: string; enabled: boolean; minRole: string; defaultRole: string }> };
    const ping = (await get<Data>(bot, "/api/commands")).builtIn.find((c) => c.name === "ping");
    expect(ping).toMatchObject({ enabled: true, minRole: "viewer" });

    await post(bot, "/api/commands/builtin", { name: "ping", enabled: false });
    let before = sent();
    await bot.handleChat(chatMessage({ content: "!ping", message_id: "c-1", senderId: 2002, senderName: "ali" }));
    expect(sent()).toBe(before);

    await post(bot, "/api/commands/builtin", { name: "ping", enabled: true, minRole: "moderator" });
    expect((await get<Data>(bot, "/api/commands")).builtIn.find((c) => c.name === "ping")).toMatchObject({ enabled: true, minRole: "moderator" });
    before = sent();
    await bot.handleChat(chatMessage({ content: "!ping", message_id: "c-2", senderId: 2002, senderName: "ali" }));
    expect(sent()).toBe(before);
    await bot.handleChat(chatMessage({ content: "!ping", message_id: "c-3", senderId: 4004, senderName: "modcan", badges: ["moderator"] }));
    expect(sent()).toBe(before + 1);

    expect((await post(bot, "/api/commands/builtin", { name: "nope" })).statusCode).toBe(404);
  });

  it("adds, renames and removes custom commands; runs timed messages and polls", async () => {
    const { bot, fake } = harness();
    expect((await post(bot, "/api/commands/custom", { name: "ping", response: "x" })).statusCode).toBe(409);
    expect((await post(bot, "/api/commands/custom", { name: "bad name", response: "x" })).statusCode).toBe(400);
    expect((await post(bot, "/api/commands/custom", { name: "!Discord", response: "discord.gg/camel {user}", minRole: "viewer" })).statusCode).toBe(200);
    await bot.handleChat(chatMessage({ content: "!discord", message_id: "d-1", senderId: 2002, senderName: "ali" }));
    const lastBody = () => JSON.parse(fake.callsTo("POST", `${API}/chat`).at(-1)?.body ?? "{}") as { content: string };
    expect(lastBody().content).toBe("discord.gg/camel ali");
    expect((await post(bot, "/api/commands/custom", { oldName: "discord", name: "dc", response: "discord.gg/camel" })).statusCode).toBe(200);
    expect(bot.customCommands.get("discord")).toBeUndefined();
    expect(bot.customCommands.get("dc")).toMatchObject({ uses: 1, response: "discord.gg/camel" });
    await post(bot, "/api/commands/custom/remove", { name: "dc" });
    expect(bot.customCommands.all()).toEqual([]);

    expect((await post(bot, "/api/timers", { message: "Kurallar: saygı", intervalMinutes: 2 })).statusCode).toBe(400);
    const id = ((await post(bot, "/api/timers", { message: "Kurallar: saygı", intervalMinutes: 15, minChatLines: 3 })).json() as { id: number }).id;
    await post(bot, `/api/timers/${id}`, { enabled: false, intervalMinutes: 30 });
    expect(bot.timers.all()).toEqual([expect.objectContaining({ id, enabled: false, intervalMinutes: 30, minChatLines: 3 })]);
    expect(bot.timers.list()).toEqual([]);
    await post(bot, `/api/timers/${id}/remove`);
    expect(bot.timers.all()).toEqual([]);

    expect((await post(bot, "/api/polls/start", { question: "Hangi hero?", options: ["Pudge"] })).statusCode).toBe(400);
    expect((await post(bot, "/api/polls/start", { question: "Hangi hero?", options: ["Pudge", "Invoker"], minutes: 2 })).statusCode).toBe(200);
    await bot.handleChat(chatMessage({ content: "2", message_id: "v-1", senderId: 2002, senderName: "ali" }));
    const poll = (await get<{ poll: { voters: number; options: Array<{ votes: number }> } }>(bot, "/api/commands")).poll;
    expect(poll.voters).toBe(1);
    expect(poll.options.map((o) => o.votes)).toEqual([0, 1]);
    expect((await post(bot, "/api/polls/end")).statusCode).toBe(200);
    expect(lastBody().content).toMatch(/Kazanan: Invoker/);
    expect((await post(bot, "/api/polls/end")).statusCode).toBe(409);
  });

  it("reports what is running and reads the bot's log", async () => {
    const { bot } = harness();
    const sys = await get<{ version: string; accounts: { streamer: string }; secrets: Record<string, string> }>(bot, "/api/system");
    expect(sys.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(sys.accounts.streamer).toBe("mcvckaharamamm");
    expect(sys.secrets).toEqual({ anthropicApiKey: "none", geminiApiKey: "none", obsPassword: "none", steamApiKey: "none", elevenLabsApiKey: "none", discordBotToken: "none", groqApiKey: "none", kickClientId: "env", kickClientSecret: "env" });
    expect(JSON.stringify(sys)).not.toMatch(/"AT"|"RT"/);
    const lines = parseLog(
      [
        "----- starting CamelBot -----",
        '{"level":30,"time":1700000000000,"pid":1,"hostname":"pc","msg":"listening"}',
        '{"level":50,"time":1700000001000,"err":{"message":"boom"},"msg":"chat failed"}',
        "{broken",
      ].join("\n"),
      10,
    );
    expect(lines.map((l) => [l.level, l.text])).toEqual([
      ["plain", "── CamelBot started ──"],
      ["info", "listening"],
      ["error", "chat failed"],
      ["plain", "{broken"],
    ]);
    expect(lines[2]?.extra).toContain("boom");
  });

  it("plays test and raid alerts, respects switched-off types and checks sound files", async () => {
    const { bot } = harness();
    expect((await post(bot, "/api/overlay/test", { type: "follow" })).statusCode).toBe(200);
    expect((await post(bot, "/api/overlay/test", { type: "dance" })).statusCode).toBe(400);
    expect((await post(bot, "/api/overlay/raid", { who: "@baskayayinci", viewers: 42 })).statusCode).toBe(200);
    expect(bot.alerts.list().map((a) => [a.type, a.who, a.amount])).toEqual([
      ["raid", "baskayayinci", 42],
      ["follow", expect.any(String), null],
    ]);
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { types: { ...bot.settings.get().overlays.types, raid: false } } });
    expect((await post(bot, "/api/overlay/raid", { who: "x" })).statusCode).toBe(409);
    expect((await post(bot, "/api/overlay/sound", { type: "follow", fileName: "virus.exe", data: "AAAA" })).statusCode).toBe(400);
    const urls = await get<{ urls: { alerts: string; chat: string; brb: string } }>(bot, "/api/overlay/alerts");
    expect(urls.urls.alerts).toMatch(/^http:\/\/localhost:\d+\/overlay\/alerts\.html$/);
    expect(urls.urls.brb).toMatch(/\/overlay\/scene\.html\?s=brb$/);
  });

  it("keeps the alerts editor's pictures, videos and sounds, and gives samples for its preview", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sc-media-"));
    try {
      const bot = new CamelBot({ ...testConfig(), dataDir: dir }, { log: silentLogger(), dbFile: ":memory:", aiProviders: [new EchoAi()], chatGapMs: 0, obs: false });
      bots.push(bot);
      const gif = Buffer.from("GIF89a").toString("base64");
      expect((await post(bot, "/api/overlay/media", { fileName: "run.exe", data: gif })).statusCode).toBe(400);
      expect((await post(bot, "/api/overlay/media", { fileName: "coin.gif", data: "" })).statusCode).toBe(400);
      const media = (await post(bot, "/api/overlay/media", { fileName: "Coin.JPEG", data: gif })).json() as { name: string };
      expect(media.name).toMatch(/^media-\d+\.jpg$/);
      const served = await bot.privateServer.inject({ method: "GET", url: `/alert-media/${media.name}` });
      expect([served.statusCode, served.headers["content-type"]]).toEqual([200, "image/jpeg"]);
      expect((await bot.privateServer.inject({ method: "GET", url: "/alert-media/..%2Fcamelbot.db" })).statusCode).toBe(404);

      expect((await post(bot, "/api/overlay/library-sound", { fileName: "a.txt", data: gif })).statusCode).toBe(400);
      const sound = (await post(bot, "/api/overlay/library-sound", { fileName: "ding.mp3", data: gif })).json() as { name: string };
      expect(sound.name).toMatch(/^sound-\d+\.mp3$/);
      expect(await get<{ files: string[] }>(bot, "/api/overlay/sounds")).toEqual({ files: [sound.name] });

      // A design that uses the sound: setting another sound for the alert itself does not delete it.
      const kinds = { follow: [{ sound: sound.name, media: { file: media.name, place: "tile" } }] };
      const design = { id: "own-x", name: "Mine", look: "control-room", alerts: { kinds } };
      const r = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { designs: [design], design: "own-x" } });
      expect(r.statusCode).toBe(200);
      expect(bot.settings.get().overlays.designs[0]?.alerts.kinds.follow?.[0]).toMatchObject({ from: 0, sound: sound.name, media: { file: media.name, place: "tile" } });
      const bad = { ...design, alerts: { kinds: { follow: [{ sound: "../../x.mp3" }] } } };
      expect((await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { designs: [bad] } })).statusCode).toBe(400);

      // The preview's samples: an amount picks the tier, a donation from the big amount is big.
      await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/donations", headers: local, payload: { bigFrom: 100 } });
      expect(await get(bot, "/api/overlay/sample?type=donation&amount=150")).toMatchObject({ type: "donation", amount: 150, big: true, test: true });
      expect(await get(bot, "/api/overlay/sample?type=donation&amount=20")).toMatchObject({ amount: 20, big: false });
      expect(await get(bot, "/api/overlay/sample?type=raid&amount=300")).toMatchObject({ type: "raid", amount: 300 });
      expect((await bot.privateServer.inject({ method: "GET", url: "/api/overlay/sample?type=dance", headers: local })).statusCode).toBe(400);
      expect((await post(bot, "/api/overlay/test", { type: "gift", amount: 25 })).statusCode).toBe(200);
      expect(bot.alerts.list()[0]).toMatchObject({ type: "gift", amount: 25 });

      // Save as file and import: only the streamer's own designs go out; the import is a new design with new files.
      expect((await bot.privateServer.inject({ method: "GET", url: "/api/overlay/design-file?id=streamcamels", headers: local })).statusCode).toBe(404);
      const saved = await bot.privateServer.inject({ method: "GET", url: "/api/overlay/design-file?id=own-x", headers: local });
      expect(saved.headers["content-disposition"]).toContain("Mine.streamcamels");
      const imported = (await post(bot, "/api/overlay/design-file", { text: saved.body })).json() as { id: string; name: string; files: number };
      expect(imported).toMatchObject({ name: "Mine 2", files: 2 });
      const copy = bot.settings.get().overlays.designs.find((x) => x.id === imported.id)!;
      const tierCopy = copy.alerts.kinds.follow?.[0];
      expect(tierCopy?.media?.file).not.toBe(media.name);
      expect(existsSync(join(dir, "alert-media", tierCopy!.media!.file))).toBe(true);
      expect(existsSync(join(dir, "sounds", tierCopy!.sound!))).toBe(true);
      expect(bot.settings.get().overlays.design).toBe("own-x"); // importing does not change the design on stream
      expect((await post(bot, "/api/overlay/design-file", { text: "{}" })).json()).toEqual({ error: "This file is not a StreamCamels design, or it is damaged." });
    } finally {
      for (const b of bots.splice(0)) await b.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("makes alert sounds with the streamer's ElevenLabs key, keeps the last three takes and uses the one picked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sc-sounds-"));
    try {
      let n = 0;
      const fake = new FakeFetch().on("POST", "https://api.elevenlabs.io/v1/sound-generation", () => new Response(new Uint8Array([1, 2, 3, ++n]), { headers: { "character-cost": "18" } }));
      const bot = new CamelBot({ ...testConfig(), dataDir: dir }, { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [new EchoAi()], chatGapMs: 0, obs: false });
      bots.push(bot);
      const body = { type: "kicks", prompt: "Coins dropping on a table", seconds: 1.2 };
      expect((await post(bot, "/api/overlay/sound/make", body)).statusCode).toBe(409); // no key yet
      bot.secrets.set("elevenLabsApiKey", "el-key");
      expect((await post(bot, "/api/overlay/sound/make", { ...body, type: "dance" })).statusCode).toBe(400);
      const takes: string[] = [];
      for (let i = 0; i < 4; i++) {
        const r = (await post(bot, "/api/overlay/sound/make", body)).json() as { name: string; credits: number };
        expect(r.credits).toBe(18);
        takes.push(r.name);
        await new Promise((res) => setTimeout(res, 2));
      }
      const sent = fake.callsTo("POST", "https://api.elevenlabs.io")[0]!;
      expect(sent.headers.get("xi-api-key")).toBe("el-key");
      expect(JSON.parse(sent.body)).toMatchObject({ text: "Coins dropping on a table", duration_seconds: 1.2, model_id: "eleven_text_to_sound_v3" });
      const sounds = join(dir, "sounds");
      expect(readdirSync(sounds).sort()).toEqual(takes.slice(1).sort()); // the oldest take is gone
      expect((await bot.privateServer.inject({ method: "GET", url: `/overlay-sounds/${takes[3]}`, headers: local })).statusCode).toBe(200);
      expect((await post(bot, "/api/overlay/sound/use", { type: "follow", name: takes[3] })).statusCode).toBe(404); // another sound's take
      const used = (await post(bot, "/api/overlay/sound/use", { type: "kicks", name: takes[3] })).json() as { name: string };
      expect(bot.settings.get().overlays.sounds.kicks).toBe(used.name);
      expect(used.name).toMatch(/^kicks-\d+\.mp3$/);
      // The big donation has its own slot; going back to StreamCamels' sound deletes the file.
      expect((await post(bot, "/api/overlay/sound/make", { ...body, type: "donation_big" })).statusCode).toBe(200);
      await post(bot, "/api/overlay/sound/remove", { type: "kicks" });
      expect(bot.settings.get().overlays.sounds.kicks).toBeUndefined();
      expect(existsSync(join(sounds, used.name))).toBe(false);
      fake.on("POST", "https://api.elevenlabs.io/v1/sound-generation", () => new Response("{}", { status: 401 }));
      expect((await post(bot, "/api/overlay/sound/make", body)).json()).toEqual({ error: "ElevenLabs refused the key." });

      // Scene screen music: ElevenLabs' music model, 30 to 120 s, instrumental; kept per screen like the sounds.
      fake.on("POST", "https://api.elevenlabs.io/v1/music", () => new Response(new Uint8Array([9, 9, 9])));
      const song = (await post(bot, "/api/overlay/sound/make", { type: "scene_brb", prompt: "Calm rain ambient", seconds: 600 })).json() as { name: string };
      expect(JSON.parse(fake.callsTo("POST", "https://api.elevenlabs.io/v1/music").at(-1)!.body)).toMatchObject({ prompt: "Calm rain ambient", music_length_ms: 120_000, model_id: "music_v2_5", force_instrumental: true });
      const usedSong = (await post(bot, "/api/overlay/sound/use", { type: "scene_brb", name: song.name })).json() as { name: string };
      expect(bot.settings.get().overlays.sounds.scene_brb).toBe(usedSong.name);
      expect(bot.settings.get().overlays.scenes).toMatchObject({ music: { starting: true, brb: true, ending: true }, musicVolume: 50 });
      // Without OBS the page cannot tell whether it is on air.
      expect((await bot.privateServer.inject({ method: "GET", url: "/api/overlay/scene-on-air?s=brb", headers: local })).json()).toEqual({ onAir: null });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sends the overlays the design in use, with the streamer's own words, and puts the camera frame over the camera", async () => {
    const { bot } = harness();
    const own = { id: "own-1", name: "Mor gece", colors: { accent: "#a970ff" }, alerts: { place: "bottom-right", motion: "pop" }, words: { "overlay.follow.label": "YENİ KERVANCI" } };
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { designs: [own], design: "own-1" } });
    const sent = vi.spyOn(bot.overlayHub, "send");
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { volume: 0.5 } });
    const cfg = sent.mock.calls.find((c) => c[0] === "settings")?.[1] as { design: { id: string; colors: { accent: string; money: string }; alerts: { place: string; size: number } }; designs?: unknown };
    expect(cfg.design).toMatchObject({ id: "own-1", colors: { accent: "#a970ff", money: "#f5b53d" }, alerts: { place: "bottom-right", size: 1 } });
    expect(cfg.designs).toBeUndefined();
    // A design that is gone falls back to StreamCamels' own.
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { designs: [] } });
    expect((sent.mock.calls.filter((c) => c[0] === "settings").at(-1)?.[1] as { design: { id: string } }).design.id).toBe("streamcamels");
    const bad = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { designs: [{ ...own, colors: { accent: "green" } }] } });
    expect(bad.statusCode).toBe(400);
    // The owner's Kaharamamm design lives in his PC's design pack (test/designPack.test.ts); without one it is not
    // there, so picking it draws StreamCamels' own, and a copy asking for its card style or room gets Control Room.
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { design: "kaharamamm" } });
    const kh = sent.mock.calls.filter((c) => c[0] === "settings").at(-1)?.[1] as { design: { id: string; look: string; scene: string }; bigFrom: number; currency: string };
    expect(kh.design).toMatchObject({ id: "streamcamels", look: "control-room", scene: "plain" });
    expect(kh.bigFrom).toBeGreaterThan(0);
    expect(kh.currency).toBe(bot.settings.get().bot.currency);
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/overlays", headers: local, payload: { designs: [{ ...own, look: "kaharamamm", scene: "noir" }], design: "own-1" } });
    expect((sent.mock.calls.filter((c) => c[0] === "settings").at(-1)?.[1] as { design: { look: string; scene: string } }).design).toMatchObject({ look: "control-room", scene: "plain" });
    expect((await get<{ designs: unknown[]; looks: string[]; rooms: string[] }>(bot, "/api/overlay/pack"))).toEqual({ designs: [], looks: ["control-room"], rooms: ["plain"] });
    // Older own designs (saved before the look) keep the Control Room cards.
    expect((sent.mock.calls.find((c) => c[0] === "settings")?.[1] as { design: { look: string } }).design.look).toBe("control-room");

    const cam = vi.spyOn(bot.obs, "addCameraFrame").mockResolvedValue("Kamera");
    expect((await post(bot, "/api/overlay/add-to-obs", { kind: "camera" })).json()).toEqual({ ok: true, camera: "Kamera" });
    // The Control Room look has no shadow of its own: the frame's 6 px only.
    expect(cam).toHaveBeenCalledWith("CamelBot camera frame", expect.stringMatching(/\/overlay\/camera\.html$/), { thickness: 6, shadow: 0 });
    // A new thickness fits the frame in OBS again.
    const fit = vi.spyOn(bot.obs, "fitCameraFrame").mockResolvedValue("Kamera");
    vi.spyOn(bot.obs, "snapshot").mockReturnValue({ ...bot.obs.snapshot(), connected: true, inputs: [{ name: "CamelBot camera frame", kind: "browser_source" }] } as never);
    bot.settings.update("overlays", { camera: { ...bot.settings.get().overlays.camera, thickness: 3 } });
    bot.settings.update("overlays", { shadow: 2 });
    expect(fit.mock.calls.map((c) => c[1])).toEqual([{ thickness: 3, shadow: 0 }, { thickness: 3, shadow: 2 }]);
  });

  it("makes a scene screen's OBS scene and starts the countdowns again from the panel", async () => {
    const { bot } = harness();
    const made = vi.spyOn(bot.obs, "addSceneScreen").mockResolvedValue(true);
    expect((await post(bot, "/api/overlay/add-to-obs", { kind: "brb" })).json()).toEqual({ ok: true, scene: "Be right back" });
    expect(made).toHaveBeenCalledWith("Be right back", "CamelBot be right back", expect.stringMatching(/\/overlay\/scene\.html\?s=brb$/));
    made.mockRejectedValueOnce(new Error('"CamelBot ending" is already in "Ending"'));
    expect((await post(bot, "/api/overlay/add-to-obs", { kind: "ending" })).statusCode).toBe(409);
    const sent = vi.spyOn(bot.overlayHub, "send");
    await post(bot, "/api/overlay/scene-timer", { kind: "starting" });
    await post(bot, "/api/overlay/scene-timer", { kind: "nope" });
    expect(sent.mock.calls.filter((c) => c[0] === "sceneTimer").map((c) => c[1])).toEqual([{ kind: "starting" }, { kind: null }]);
  });
});

describe("wake words", () => {
  it("wakes on its name for anyone, and on the patron's extra words only as set", async () => {
    const { bot } = harness();
    const t = (content: string, role: "viewer" | "patron" = "viewer") => bot.brain.trigger(chatMessage({ content, message_id: `w-${content}` }), role, false);
    expect(t("CamelBot en iyi carry hangisi?")).toBe("mention");
    expect(t("selam @camelbot")).toBe("mention");
    expect(t("camel bot naber")).toBe("mention");
    expect(t("camel en iyi carry hangisi?")).toBeUndefined();

    const res = await bot.privateServer.inject({
      method: "PATCH",
      url: "/api/settings/talk",
      headers: local,
      payload: { wakeWords: [{ word: "Deve", who: "patron", start: true }, { word: "hörgüç", who: "anyone", start: false }] },
    });
    expect(res.statusCode).toBe(200);
    expect(t("deve falconla oynuyorum", "patron")).toBe("mention");
    expect(t("@Deve, başlığı değiştir", "patron")).toBe("mention");
    expect(t("deve falconla oynuyorum")).toBeUndefined();
    expect(t("bugün deve gördüm", "patron")).toBeUndefined();
    expect(t("devekuşu koşuyor", "patron")).toBeUndefined();
    expect(t("selam HÖRGÜÇ nasılsın")).toBe("mention");
    expect(t("selam horguc")).toBe("mention");
    expect(t("hörgüçlü deve")).toBeUndefined();
    expect((await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/talk", headers: local, payload: { wakeWords: [{ word: "x" }] } })).statusCode).toBe(400);
    const blank = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/talk", headers: local, payload: { wakeWords: [{ word: "  ", who: "anyone", start: false }, { word: "Deve" }] } });
    expect(blank.statusCode).toBe(200);
    expect(bot.settings.get().talk.wakeWords).toEqual([{ word: "Deve", who: "anyone", start: false }]);
  });
});

describe("time zones", () => {
  it("finds local midnight in Istanbul", () => {
    const at = Date.UTC(2026, 11, 2, 22, 30); // 01:30 on 3 Dec in Istanbul (UTC+3)
    expect(new Date(startOfDay(at, "Europe/Istanbul")).toISOString()).toBe("2026-12-02T21:00:00.000Z");
  });
});

describe("chat lines in the panel", () => {
  it("lists, changes and resets a line, refuses broken ones, and names commands in the chat language", async () => {
    const { bot } = harness();
    const req = (method: "GET" | "PUT" | "DELETE" | "POST", url: string, payload?: unknown) =>
      bot.privateServer.inject({ method, url, headers: local, ...(payload ? { payload: payload as Record<string, unknown> } : {}) });
    bot.settings.update("bot", { language: "tr" });
    const list = (await req("GET", "/api/lines")).json() as { lang: string; builtin: boolean; missing: number; lines: Array<{ key: string; origin: string }> };
    expect(list).toMatchObject({ lang: "tr", builtin: true, missing: 0 });
    expect(list.lines.find((l) => l.key === "info.uptime")?.origin).toBe("builtin");
    // Another language before its translation: every line still English.
    const de = (await req("GET", "/api/lines?lang=de")).json() as { name: string; builtin: boolean; missing: number; lines: unknown[] };
    expect(de).toMatchObject({ name: "German", builtin: false, missing: de.lines.length });
    expect((await req("GET", "/api/lines?lang=not a code")).statusCode).toBe(400);

    expect((await req("PUT", "/api/lines/nope", { lang: "tr", text: "x" })).statusCode).toBe(404);
    expect((await req("PUT", "/api/lines/info.uptime", { lang: "tr", text: "Yayın açık." })).statusCode).toBe(422);
    expect((await req("PUT", "/api/lines/info.uptime", { lang: "tr", text: "Yayın {time} oldu açılalı." })).json()).toMatchObject({ origin: "you", text: "Yayın {time} oldu açılalı." });
    expect((await req("DELETE", "/api/lines/info.uptime?lang=tr")).json()).toMatchObject({ origin: "builtin" });
    expect((await req("POST", "/api/lines/translate", { lang: "tr" })).statusCode).toBe(409);

    const saat = async () => ((await req("GET", "/api/commands")).json() as { builtIn: Array<{ name: string; shown: string; aliases: string[] }> }).builtIn.find((c) => c.name === "saat");
    expect(await saat()).toMatchObject({ shown: "saat", aliases: expect.arrayContaining(["time"]) });
    bot.settings.update("bot", { language: "en" });
    expect(await saat()).toMatchObject({ shown: "time", aliases: expect.arrayContaining(["saat"]) });
  });
});
