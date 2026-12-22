import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { ActivityLog } from "../src/core/activity.js";
import { openDatabase } from "../src/db/database.js";
import { DotaService } from "../src/dota/dota.js";
import { DotaKnowledge } from "../src/dota/knowledge/kb.js";
import { LaunchOption } from "../src/dota/launchOption.js";
import { buildProbes, type ProbeDeps } from "../src/health/probes.js";
import { KickApiError } from "../src/kick/api.js";
import { KickSite } from "../src/kick/site.js";
import { silentLogger } from "../src/logger.js";
import { LiveBitrate } from "../src/obs/bitrate.js";
import { StreamEffects } from "../src/obs/effects.js";
import { ObsBridge, type ObsSnapshot } from "../src/obs/obs.js";
import { TimerStore, timersPlugin } from "../src/plugins/timers.js";
import { SecretStore, SettingsStore } from "../src/settings/settings.js";
import { SongQueue, type SongSource } from "../src/songs/songs.js";
import { otherLink, YouTube, type VideoInfo } from "../src/songs/youtube.js";
import { Sounds } from "../src/sounds/sounds.js";
import { streamStats } from "../src/stream/recap.js";
import { SecretBox } from "../src/util/secretBox.js";
import { API, chatMessage, FakeFetch, json, testConfig } from "./helpers.js";

/** The fixes of the 22 December 2026 review: OBS, songs, sounds, Dota, timers and the kick.com page. */

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "camelbot-fixes-"));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
afterEach(() => vi.useRealTimers());
const pause = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe("repeating messages", () => {
  function timer(fail: () => Error | null) {
    let now = 1_000_000_000;
    const tries: number[] = [];
    const store = new TimerStore(openDatabase(":memory:"), () => now);
    store.add("Discord: example.com", 5, "ali", 0);
    const plugin = timersPlugin(store, {
      live: { isLive: true } as never,
      recent: { viewerLinesSince: () => 99 } as never,
      say: async () => {
        tries.push(now);
        const err = fail();
        if (err) throw err;
      },
      log: silentLogger(),
      now: () => now,
    });
    /** Ticks every half minute, as the app does. */
    const run = async (minutes: number) => {
      for (let i = 0; i < minutes * 2; i++) {
        now += 30_000;
        await plugin.tick();
      }
    };
    return { tries, run, plugin, store };
  }

  it("counts a line Kick may have posted as sent, so it never comes twice", async () => {
    for (const err of [new Error("The operation was aborted due to timeout"), new KickApiError(500, "/chat", ""), new Error("Kick did not post the message.")]) {
      const t = timer(() => err);
      await t.run(9);
      expect(t.tries).toHaveLength(1);
    }
  });

  it("tries a line that certainly did not reach chat again, with longer waits, until it goes out", async () => {
    let down = true;
    const t = timer(() => (down ? new KickApiError(503, "/chat", "") : null));
    await t.run(12);
    const waits = t.tries.slice(1).map((at, i) => (at - t.tries[i]!) / 60_000);
    expect(waits).toEqual([1, 2, 4]);
    down = false;
    await t.run(5);
    expect(t.tries).toHaveLength(5);
    // Sent now: the next one is due after its own interval again.
    await t.run(4);
    expect(t.tries).toHaveLength(5);
  });

  it("never posts two at once when a line takes longer than a tick", async () => {
    const t = timer(() => null);
    await t.run(4.5);
    // Due now: the first tick is still sending when the next two come.
    await Promise.all([t.run(0.5), t.plugin.tick(), t.plugin.tick()]);
    expect(t.tries).toHaveLength(1);
  });
});

describe("the hidden kick.com page", () => {
  function site(o: { online: boolean }) {
    let launches = 0;
    const session = JSON.stringify({ cookies: [{ name: "session_token", value: "x".repeat(30) }], origins: [] });
    const launch = async () => {
      launches++;
      // A page opened offline stays broken, as in the real browser.
      const works = o.online;
      return {
        newContext: async () => ({
          newPage: async () => ({
            goto: async () => {
              if (!o.online) throw new Error("net::ERR_INTERNET_DISCONNECTED");
              return { status: () => 200 };
            },
            waitForTimeout: async () => undefined,
            evaluate: async () => {
              if (!works || !o.online) throw new Error("page.evaluate: TypeError: Failed to fetch");
              return { status: 200, text: '{"username":"camel"}' };
            },
          }),
          cookies: async () => [{ name: "session_token", value: "x".repeat(30) }],
          storageState: async () => ({}),
        }),
        close: async () => undefined,
      } as never;
    };
    const s = new KickSite({ browsersPath: "", session: { get: () => session, set: () => undefined }, slug: () => "example", log: silentLogger(), now: () => 1000, launch });
    const health = async () => {
      const probe = buildProbes({ site: () => s.status(), feeds: [] } as unknown as ProbeDeps).find((p) => p.id === "site")!;
      return probe.run(false);
    };
    return { s, launches: () => launches, health };
  }

  it("does not keep a page that never reached kick.com, says so, and works again once online", async () => {
    const o = { online: false };
    const t = site(o);
    await expect(t.s.whoAmI()).rejects.toThrow(/kick\.com did not answer/);
    expect(t.s.status()).toMatchObject({ open: false, lastError: "kick.com did not answer" });
    expect(await t.health()).toMatchObject({ state: "problem", detail: expect.stringMatching(/did not answer/) });
    o.online = true;
    expect(await t.s.whoAmI()).toBe("camel");
    expect(t.s.status()).toMatchObject({ open: true, lastError: null });
    expect(await t.health()).toMatchObject({ state: "ok" });
    await t.s.close();
  });

  it("closes a page whose request broke, does not send the order again by itself, and opens a new one next time", async () => {
    const o = { online: true };
    const t = site(o);
    await t.s.whoAmI();
    o.online = false;
    await expect(t.s.clearChat()).rejects.toThrow(/check whether it worked/);
    expect(t.s.status()).toMatchObject({ open: false, lastError: "kick.com did not answer" });
    o.online = true;
    await t.s.clearChat();
    expect(t.launches()).toBe(2);
    await t.s.close();
  });
});

describe("song requests", () => {
  const video = (id: string): VideoInfo => ({ id, title: `Song ${id}`, author: "Tarkan", seconds: 200, live: false, playable: true, embeddable: true, familySafe: true });
  function songs() {
    let now = 1_000_000_000;
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("songs", { enabled: true, onlyLive: false, safety: "basic" } as never);
    const money: string[] = [];
    const search = vi.fn(async () => []);
    const q = new SongQueue({
      db,
      yt: { search, info: async (id: string) => video(id) },
      settings,
      live: { isLive: true } as never,
      activity: new ActivityLog(db),
      log: silentLogger(),
      now: () => now,
      sendState: () => undefined,
      refund: (id) => void money.push(`refund ${id}`),
      played: (id) => void money.push(`accept ${id}`),
    });
    q.stop();
    q.playerEvent({ event: "ready" });
    const ask = (n: number, source: SongSource = "reward") =>
      q.request({ query: `https://youtu.be/AAAAAAAAAA${n}`, userId: n, username: "ali", role: "viewer", source, redemptionId: `R${n}` });
    /** The player page reports every 4 seconds; `at` null: it says "ready" (nothing loaded). */
    const report = (seconds: number, at: (s: number) => number | null) => {
      for (let s = 4; s <= seconds; s += 4) {
        now += 4000;
        const a = at(s);
        q.playerEvent(a === null ? { event: "ready" } : { event: "progress", songId: q.current()?.id ?? null, at: a });
      }
    };
    return { q, ask, report, money, search, tick: (ms: number) => (now += ms) };
  }

  it("takes the points only once the song moves: one still at 0:00 that YouTube refuses is given back", async () => {
    const t = songs();
    await t.ask(1);
    t.report(4, () => 0);
    expect(t.money).toEqual([]);
    t.q.playerEvent({ event: "error", songId: t.q.current()!.id, code: 150 });
    expect(t.money).toEqual(["refund R1"]);
    await t.ask(2);
    t.report(4, () => 3);
    // It broke after playing: the points are spent, and Kick could not give them back.
    t.q.playerEvent({ event: "error", songId: t.q.current()!.id, code: 5 });
    expect(t.money).toEqual(["refund R1", "accept R2"]);
  });

  it("settles the song that Play now cuts off, as Skip does", async () => {
    const t = songs();
    await t.ask(1);
    await t.ask(2);
    t.q.playNow(t.q.queue()[0]!.id);
    expect(t.money).toEqual(["accept R1"]);
    expect(t.q.current()?.redemptionId).toBe("R2");
  });

  it("gives up a song that stands still: given back if it never played, spent if it did", async () => {
    const t = songs();
    await t.ask(1);
    await t.ask(2);
    await t.ask(3);
    t.report(36, () => 0);
    expect(t.q.current()?.redemptionId).toBe("R1");
    t.report(8, () => 0);
    expect(t.money).toEqual(["refund R1"]);
    expect(t.q.current()?.redemptionId).toBe("R2");
    t.report(60, (s) => Math.min(s, 20));
    expect(t.money).toEqual(["refund R1", "accept R2"]);
    expect(t.q.current()?.redemptionId).toBe("R3");
    // The player lost the song (its "ended" never arrived): it does not hang either.
    t.report(48, () => null);
    expect(t.q.current()).toBeNull();
  });

  it("leaves a paused song, one that only buffered and one whose page was closed alone", async () => {
    const t = songs();
    await t.ask(1);
    t.report(36, () => 0);
    t.report(36, (s) => s);
    t.report(36, () => 36);
    t.q.pause();
    t.report(400, () => 36);
    t.q.resume();
    t.report(36, () => 36);
    t.tick(600_000); // the page is closed for ten minutes
    t.report(36, () => 36);
    expect(t.q.current()?.redemptionId).toBe("R1");
    expect(t.money).toEqual(["accept R1"]);
  });

  it("does not use up the queue when no song starts at all (the connection is down)", async () => {
    const t = songs();
    for (const n of [1, 2, 3, 4]) await t.ask(n, "donation");
    t.report(200, () => 0);
    expect(t.money).toEqual(["refund R1", "refund R2"]);
    expect(t.q.queue()).toHaveLength(1);
    t.report(200, () => 0);
    expect(t.money).toHaveLength(3);
  });

  it("answers a playlist, Spotify or clip link instead of searching for its text", async () => {
    for (const link of [
      "https://www.youtube.com/playlist?list=PLtest0000000000000001",
      "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
      "open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
      "https://youtube.com/clip/UgkxExample",
      "https://www.youtube.com/@example",
      "https://soundcloud.com/a/b",
    ])
      expect([link, otherLink(link)]).toEqual([link, true]);
    for (const fine of ["Tarkan Kuzu Kuzu", "AC/DC Thunderstruck", "https://youtu.be/AAAAAAAAAA1", "https://www.youtube.com/watch?v=AAAAAAAAAA1&list=PLtest0000000000000001", "https://music.youtube.com/watch?v=AAAAAAAAAA1", "will.i.am scream"])
      expect([fine, otherLink(fine)]).toEqual([fine, false]);

    const t = songs();
    expect(await t.q.request({ query: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", userId: 1, username: "ali", role: "viewer", source: "chat" })).toEqual({ ok: false, code: "link" });
    expect(t.search).not.toHaveBeenCalled();

    const fake = new FakeFetch().on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "m-1" } }));
    const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false });
    bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    bot.settings.update("songs", { enabled: true, onlyLive: false });
    await bot.handleChat(chatMessage({ content: "!sr https://www.youtube.com/playlist?list=PLtest0000000000000001" }));
    await vi.waitFor(() => expect(fake.callsTo("POST", `${API}/chat`)).toHaveLength(1));
    expect((JSON.parse(fake.callsTo("POST", `${API}/chat`)[0]!.body) as { content: string }).content).toMatch(/tek bir YouTube videosu değil/);
    await bot.stop();
  });

  it("asks YouTube with a time limit", async () => {
    const signals: unknown[] = [];
    const yt = new YouTube((async (_u: string, init?: RequestInit) => (signals.push(init?.signal), new Response("<html></html>"))) as never, silentLogger());
    await yt.search("x");
    await yt.info("AAAAAAAAAA1");
    await yt.playlist("PLtest0000000000000001");
    expect(signals).toEqual([expect.any(AbortSignal), expect.any(AbortSignal), expect.any(AbortSignal)]);
  });
});

describe("the song player page in OBS", () => {
  it("tries YouTube's player again until it loads, and does not call itself open before that", async () => {
    vi.useFakeTimers();
    const el = () => ({ classList: { add: () => undefined, toggle: () => undefined }, style: {}, textContent: "" });
    vi.stubGlobal("document", { getElementById: el });
    const posts: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => (posts.push(String(init?.body)), new Response("{}")));
    let tries = 0;
    const made: unknown[] = [];
    class Player {
      constructor() {
        made.push(this);
      }
    }
    vi.doMock("../panel/src/overlay/fonts", () => ({}));
    vi.doMock("../panel/src/overlay/common", () => ({
      connect: () => undefined,
      say: () => "",
      YT_ENDED: 0,
      loadYouTube: async () => {
        if (++tries < 3) throw new Error("YouTube's player did not load");
        return { Player };
      },
    }));
    try {
      // By its path only, so the server's type check does not read the panel's page.
      const page = new URL("../panel/src/overlay/songs.ts", import.meta.url).href;
      await import(/* @vite-ignore */ page);
      await vi.advanceTimersByTimeAsync(9000);
      expect([tries, made.length, posts]).toEqual([1, 0, []]);
      await vi.advanceTimersByTimeAsync(12_000);
      expect([tries, made.length]).toEqual([3, 1]);
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("../panel/src/overlay/common");
      vi.doUnmock("../panel/src/overlay/fonts");
    }
  });
});

describe("the link to OBS", () => {
  /** A fake OBS; `loading` answers nothing but the hello, `gate` holds its answers back. */
  function fakeObs() {
    const o = { loading: false, gate: null as Promise<void> | null, clients: 0, lists: 0 };
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("obs", { enabled: true, host: "127.0.0.1" });
    const activity = new ActivityLog(db);
    const bridge = new ObsBridge({
      settings,
      secrets: new SecretStore(db, new SecretBox("k".repeat(40))),
      activity,
      log: silentLogger(),
      pollMs: 10,
      createClient: () => {
        o.clients++;
        return {
          connect: async () => ({ obsWebSocketVersion: "5.5.0" }),
          disconnect: async () => undefined,
          on: () => undefined,
          off: () => undefined,
          call: async (name: string) => {
            if (name === "GetSceneList") o.lists++;
            if (o.gate) await o.gate;
            if (o.loading) throw new Error("OBS is not ready to perform the request.");
            if (name === "GetSceneList") return { currentProgramSceneName: "Oyun", scenes: [{ sceneName: "Oyun", sceneIndex: 0 }] };
            return {};
          },
        } as never;
      },
    });
    return { o, bridge, settings, activity };
  }

  it("asks for the scenes again while OBS still loads, and stops once it has them", async () => {
    const t = fakeObs();
    t.o.loading = true;
    t.bridge.start();
    await vi.waitFor(() => expect(t.bridge.snapshot().connected).toBe(true));
    await pause(60);
    expect(t.bridge.snapshot().scenes).toEqual([]);
    t.o.loading = false;
    await vi.waitFor(() => expect(t.bridge.snapshot()).toMatchObject({ scenes: ["Oyun"], scene: "Oyun" }), 3000);
    await pause(60);
    const asked = t.o.lists;
    await pause(150);
    expect(t.o.lists).toBe(asked);
    await t.bridge.stop();
  });

  it("connects again when a reconnect comes while the first connection still reads OBS", async () => {
    const t = fakeObs();
    let open!: () => void;
    t.o.gate = new Promise<void>((r) => (open = r));
    t.bridge.start();
    await vi.waitFor(() => expect(t.o.lists).toBe(1));
    await t.bridge.reconnect();
    t.o.gate = null;
    open();
    await vi.waitFor(() => expect(t.bridge.snapshot()).toMatchObject({ connected: true, scenes: ["Oyun"] }), 3000);
    expect(t.o.clients).toBe(2);
    await vi.waitFor(() => expect(t.activity.list().filter((a) => /Connected to OBS/.test(a.text))).toHaveLength(1));
    await t.bridge.stop();
  });
});

describe("viewers' effects in OBS", () => {
  function effects() {
    const snap = { connected: true, scene: "Oyun", scenes: ["Oyun", "Mola"], inputs: [{ name: "Kamera", kind: "x", label: "" }], collections: { current: "Yayın", list: [] } } as unknown as ObsSnapshot;
    const listeners = new Set<(s: ObsSnapshot) => void>();
    const calls: string[] = [];
    let wake: (() => void) | undefined;
    const obs = {
      snapshot: () => snap,
      subscribe: (f: (s: ObsSnapshot) => void) => (listeners.add(f), () => listeners.delete(f)),
      setScene: async (n: string) => {
        calls.push(`scene ${n}`);
        (snap as { scene: string }).scene = n;
      },
      placesOf: async () => [{ scene: "Oyun", id: 4, shown: false }],
      setItemEnabled: async (s: string, id: number, on: boolean) => {
        if (snap.collections.current !== "Yayın") throw new Error("No source was found");
        calls.push(`${on ? "show" : "hide"} ${s}#${id}`);
      },
    };
    const e = new StreamEffects({
      obs: obs as never,
      log: silentLogger(),
      note: () => undefined,
      // The effect's own wait lasts until end(); the short wait after a collection switch passes at once.
      sleep: (ms) => (ms === 1500 ? Promise.resolve() : new Promise<void>((r) => (wake = r))),
    });
    const collection = (name: string | null) => {
      (snap as { collections: { current: string } }).collections = { current: name } as never;
      for (const l of [...listeners]) l(snap);
    };
    return { e, calls, collection, end: () => wake!(), snap };
  }

  it("hides a source again once its scene collection is back, however often OBS changed collections meanwhile", async () => {
    const t = effects();
    await t.e.run({ kind: "source", target: "Kamera", filter: "", seconds: 5 }, "ali");
    t.collection("Podcast");
    t.end();
    await t.e.idle();
    for (const c of ["Müzik", "Podcast", "Müzik", "Podcast"]) {
      t.collection(c);
      await pause();
    }
    expect(t.calls).toEqual(["show Oyun#4"]);
    // OBS restarts: connected, but its collection is not known yet.
    (t.snap as { connected: boolean }).connected = false;
    t.collection(null);
    (t.snap as { connected: boolean }).connected = true;
    t.collection(null);
    await pause();
    expect(t.calls).toEqual(["show Oyun#4"]);
    t.collection("Yayın");
    await vi.waitFor(() => expect(t.calls).toEqual(["show Oyun#4", "hide Oyun#4"]));
  });

  it("stays on a scene the streamer orders while a viewer's reward shows it", async () => {
    const t = effects();
    await t.e.run({ kind: "scene", target: "Mola", filter: "", seconds: 5 }, "ali");
    await t.e.switchTo("Mola");
    t.end();
    await t.e.idle();
    expect(t.calls).toEqual(["scene Mola"]);
    expect(t.e.back()).toBe("Oyun");
    // Without his order it goes back, as before.
    await t.e.switchTo("Oyun");
    await t.e.run({ kind: "scene", target: "Mola", filter: "", seconds: 5 }, "ali");
    t.end();
    await t.e.idle();
    expect(t.calls.slice(1)).toEqual(["scene Oyun", "scene Mola", "scene Oyun"]);
  });
});

describe("the live bitrate", () => {
  it("gives a lowered stream its own bitrate back when StreamCamels closes, then takes the request back", async () => {
    const dir = tempDir();
    const now = 2_000_000_000_000;
    const obs = { snapshot: () => ({ connected: true, stream: null }), subscribe: () => () => undefined };
    const status = (bitrate: number, seq: number) => writeFileSync(join(dir, "camelbot-bitrate-status.json"), JSON.stringify({ v: 1, at: now / 1000, streaming: true, bitrate, seq }));
    const lb = new LiveBitrate({
      obs,
      settings: { get: () => ({ obs: { autoBitrate: true, bitrateFloor: 3500 } }) },
      activity: { add: () => undefined },
      log: silentLogger(),
      dir,
      scriptSource: join(process.cwd(), "obs", "camelbot-bitrate.lua"),
      now: () => now,
    } as never);
    lb.start();
    const inner = lb as unknown as { readStatus(): void; onSnapshot(s: unknown): void; change(to: number, why: string, own: boolean): void };
    const request = () => JSON.parse(readFileSync(join(dir, "camelbot-bitrate.json"), "utf8")) as { seq: number; bitrate: number | null };
    status(6000, 1);
    inner.readStatus();
    inner.onSnapshot({ connected: true, stream: { active: true, reconnecting: false, durationMs: 60_000, kbps: 0, skipped: 0, total: 1000, congestion: 0 } });
    inner.change(4000, "test", false);
    expect(request().bitrate).toBe(4000);
    const stopping = lb.stop();
    const back = request();
    expect(back.bitrate).toBe(6000);
    status(6000, back.seq); // OBS's script took it
    await stopping;
    expect(request().bitrate).toBeNull();
  });
});

describe("Dota's live data", () => {
  const LIVE = "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS";
  function dota() {
    let now = 1_000_000_000;
    let time = 600;
    const said: string[] = [];
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("dota", { enabled: true, reactions: "lines", reactOnlyLive: false, smallGapSeconds: 0 } as never);
    const d = new DotaService({
      db,
      settings,
      live: { isLive: true } as never,
      opendota: { heroName: async (x: string) => x } as never,
      steam: {} as never,
      activity: new ActivityLog(db),
      log: silentLogger(),
      now: () => now,
      say: async (text) => void said.push(text),
      rng: () => 0,
    });
    vi.spyOn(d as unknown as { loadRank(): Promise<void> }, "loadRank").mockResolvedValue(undefined);
    const token = d.token();
    const send = (k: number, x: number, a: number, o: { state?: string; after?: number; activity?: string } = {}) => {
      now += (o.after ?? 5) * 1000;
      time += o.after ?? 5;
      d.onGsi({
        auth: { token },
        player: { accountid: "123456789", activity: o.activity ?? "playing", kills: k, deaths: x, assists: a, kill_streak: k, team_name: "radiant" },
        hero: { name: "npc_dota_hero_axe" },
        map: { matchid: "77", game_state: o.state ?? LIVE, game_time: time, win_team: "none" },
      });
    };
    return { send, said: async () => (await pause(5), said) };
  }

  it("invents nothing from the zeros Dota sends while a reconnect loads, or from what happened meanwhile", async () => {
    for (const state of ["DOTA_GAMERULES_STATE_WAIT_FOR_PLAYERS_TO_LOAD", LIVE]) {
      const t = dota();
      t.send(12, 3, 5);
      t.send(12, 3, 5);
      t.send(0, 0, 0, { state });
      t.send(0, 0, 0, { state });
      t.send(17, 4, 6);
      expect(await t.said()).toEqual([]);
      // Real kills after the return are still cheered: three in a row, not eight.
      t.send(18, 4, 6);
      t.send(20, 4, 6);
      expect(await t.said()).toHaveLength(1);
    }
    // StreamCamels itself started during the load.
    const first = dota();
    first.send(0, 0, 0);
    first.send(12, 3, 5);
    expect(await first.said()).toEqual([]);
    // Away in the menu, or silent for minutes.
    const away = dota();
    away.send(2, 0, 0);
    away.send(0, 0, 0, { activity: "menu" });
    away.send(7, 0, 0);
    away.send(12, 0, 0, { after: 180 });
    expect(await away.said()).toEqual([]);
  });

  it("still calls a real rampage", async () => {
    const t = dota();
    t.send(1, 0, 0);
    for (const k of [2, 3, 4, 5, 6]) t.send(k, 0, 0);
    expect((await t.said()).join(" ")).toMatch(/rampage/i);
    const atOnce = dota();
    atOnce.send(1, 0, 0);
    atOnce.send(6, 1, 0);
    expect((await atOnce.said()).join(" ")).toMatch(/rampage/i);
  });

  it("keeps the hero reward off Kick until heroes can be found, and never because the knowledge is not read yet", async () => {
    const dir = tempDir();
    const kb = () => new DotaKnowledge({ db: openDatabase(":memory:"), dir, sources: {} as never, log: silentLogger(), now: Date.now });
    const none = kb();
    expect(none.heroesKnown()).toBe(false);
    writeFileSync(join(dir, "kb.json"), JSON.stringify({ heroes: [{ name: "Pudge", aliases: ["Pudge"] }] }));
    const saved = kb();
    // Built before, StreamCamels just started: the reward stays on Kick.
    expect(saved.heroesKnown()).toBe(true);
    saved.load();
    expect(saved.heroesKnown()).toBe(true);
    expect(saved.findHero("pudge")).toBe("Pudge");

    const fake = new FakeFetch()
      .on("POST", `${API}/channels/rewards`, () => json({ data: { id: "rw-1" } }))
      .on("PATCH", `${API}/channels/rewards/`, () => json({ data: {} }))
      .on("GET", `${API}/channels/rewards/redemptions`, () => json({ data: [] }));
    const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false });
    bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    bot.settings.update("rewards", { hero: { enabled: true, cost: 100 } });
    const known = vi.spyOn(bot.knowledge, "heroesKnown").mockReturnValue(false);
    expect(bot.rewards.blocked("hero")).toMatch(/Dota knowledge/);
    await bot.rewards.sync();
    expect(bot.rewards.kickId("hero")).toBeNull();
    known.mockReturnValue(true);
    expect(bot.rewards.blocked("hero")).toBeNull();
    await bot.rewards.sync();
    expect(bot.rewards.kickId("hero")).toBe("rw-1");
    await bot.stop();
  });

  it("opens Steam again when its settings file could not be changed", async () => {
    const root = tempDir();
    mkdirSync(join(root, "config"), { recursive: true });
    const id = "76561198083722517";
    writeFileSync(join(root, "config", "loginusers.vdf"), `"users"\n{\n\t"${id}"\n\t{\n\t\t"PersonaName"\t\t"MAIN"\n\t\t"MostRecent"\t\t"1"\n\t}\n}\n`);
    let steam = true;
    const started: string[][] = [];
    const launch = new LaunchOption({
      steamRoot: async () => root,
      activity: new ActivityLog(openDatabase(":memory:")),
      log: silentLogger(),
      running: async (p: string) => p === "steam" && steam,
      start: async (_file: string, args: string[]) => {
        started.push(args);
        steam = !args.includes("-shutdown");
        return null;
      },
    } as never);
    vi.spyOn(launch as unknown as { accounts(root: string): unknown[] }, "accounts").mockReturnValue([{ accountId: "123456789", name: "MAIN", set: false, mostRecent: true }]);
    await expect(launch.apply()).rejects.toThrow(/Could not change Steam's settings file/);
    expect(started).toHaveLength(2);
    expect(steam).toBe(true);
  });
});

describe("sounds and shared videos", () => {
  it("stops a link that did not start in time, and one that starts after it was given back", () => {
    vi.useFakeTimers();
    const db = openDatabase(":memory:");
    const events: string[] = [];
    const s = new Sounds({
      db,
      settings: new SettingsStore(db),
      activity: new ActivityLog(db),
      log: silentLogger(),
      now: () => Date.now(),
      dir: tempDir(),
      send: (e: string, d: { playId: number | null }) => events.push(`${e} ${d.playId}`),
      settle: (ref: string, ok: boolean) => events.push(`settle ${ref} ${ok}`),
      duck: (on: boolean) => events.push(`duck ${on}`),
    } as never);
    s.playerEvent({ event: "ready" });
    db.prepare(
      "INSERT INTO sound_plays (kind, sound_id, name, username, source, ref, at, status, detail, start_s, length_s, meta) VALUES ('link', NULL, 'clip', 'ali', 'points', 'R1', ?, 'waiting', '', 0, 20, ?)",
    ).run(Date.now(), JSON.stringify({ site: "youtube", videoId: "AAAAAAAAAA1" }));
    s.enqueue(1);
    vi.advanceTimersByTime(31_000);
    expect(events).toEqual(["duck true", "sound 1", "sound-stop 1", "duck false", "settle R1 false"]);
    s.playerEvent({ event: "started", playId: 1 });
    expect(events.at(-1)).toBe("sound-stop 1");
    expect(events).toHaveLength(6);
  });
});

describe("the stream recap", () => {
  it("takes the peak from the whole stream, also after StreamCamels restarted in it", () => {
    const db = openDatabase(":memory:");
    const add = db.prepare("INSERT INTO viewer_samples (at, viewers) VALUES (?, ?)");
    for (const [at, v] of [[500, 900], [1500, 240], [2500, 80]] as const) add.run(at, v);
    expect(streamStats(db, 1000, 3000, 80, "TRY").peakViewers).toBe(240);
    expect(streamStats(db, 1000, 3000, 300, "TRY").peakViewers).toBe(300);
  });
});
