import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/core/commands.js";
import { EventLog } from "../src/core/events.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { moveFields, StreamEffects } from "../src/obs/effects.js";
import { readTransform } from "../src/obs/layout.js";
import type { ObsSnapshot } from "../src/obs/obs.js";
import { SceneSwitch } from "../src/overlays/sceneSwitch.js";
import { renderResponse } from "../src/plugins/customCommands.js";
import { Giveaways } from "../src/plugins/giveaways.js";
import { Polls } from "../src/plugins/polls.js";
import { TimerStore, timersPlugin } from "../src/plugins/timers.js";
import { SettingsStore } from "../src/settings/settings.js";

describe("chat commands, edge cases (QA 14 Dec 2026)", () => {
  it("keeps a viewer's $ signs as text in a custom command's reply", () => {
    const reply = renderResponse("{user} alkışlıyor: {hedef}", { user: "ali", count: 1, target: "$`$`$&$'" });
    expect(reply).toBe("ali alkışlıyor: $`$`$&$'");
  });

  it("reads a command with an invisible character stuck to its name", () => {
    expect(parseCommand("!ping\u200B")?.key).toBe("ping");
    expect(parseCommand("!sr\u{E0000} tarkan")).toMatchObject({ key: "sr", args: ["tarkan"] });
    expect(parseCommand("\u200B!sr tarkan \u{E0000}")).toMatchObject({ key: "sr", argText: "tarkan" });
    // Inside the words they stay: a family emoji keeps its joiners.
    expect(parseCommand("!ask 👨\u200D👩\u200D👧 nasıl?")?.argText).toBe("👨\u200D👩\u200D👧 nasıl?");
  });

  it("sends one timer a tick, so timers due together do not flood the chat", async () => {
    const db = openDatabase(":memory:");
    let now = 10 * 3_600_000;
    const store = new TimerStore(db, () => now);
    store.add("Discord: …", 15, "you", 0);
    store.add("Instagram: …", 15, "you", 0);
    now += 60 * 60_000;
    const said: string[] = [];
    const timers = timersPlugin(store, { live: { isLive: true } as never, recent: { viewerLinesSince: () => 99 } as never, say: async (t) => void said.push(t), log: silentLogger(), now: () => now });
    await timers.tick();
    expect(said).toHaveLength(1);
    await timers.tick();
    expect(said).toHaveLength(2);
  });

  it("keeps an open giveaway and an open poll through a restart", async () => {
    const db = openDatabase(":memory:");
    const said: string[] = [];
    const make = () => new Giveaways({ db, say: async (t) => void said.push(t), now: () => 1_000, settings: () => ({ subTickets: 1, skipRecentWinners: false }) });
    const before = make();
    await before.start("Steam kodu");
    before.enter({ user_id: 5, username: "ali" } as never);
    before.stop();
    const after = make();
    expect(after.state().open).toMatchObject({ prize: "Steam kodu", entries: 1 });
    await after.draw();
    expect(said.at(-1)).toContain("@ali");
    expect(make().isOpen).toBe(false);
    // One left open long ago is not picked up again.
    await make().start("Eski");
    const later = new Giveaways({ db, say: async () => undefined, now: () => 1_000 + 13 * 3_600_000, settings: () => ({ subTickets: 1, skipRecentWinners: false }) });
    expect(later.isOpen).toBe(false);

    const p1 = new Polls(async () => undefined, () => 1_000, db);
    await p1.start("Hangi oyun?", ["Dota", "CS"], 2);
    p1.vote(7, "2");
    p1.stop();
    const p2 = new Polls(async (t) => void said.push(t), () => 1_000, db);
    expect(p2.state()).toMatchObject({ question: "Hangi oyun?", voters: 1 });
    await p2.end();
    expect(new Polls(async () => undefined, () => 1_000, db).state()).toBeNull();
    p2.stop();
  });
});

describe("reward effects, edge cases (QA 14 Dec 2026)", () => {
  function obsFake() {
    const snap = { connected: true, scene: "Oyun", scenes: ["Oyun", "BRB Mola"], inputs: [{ name: "Kamera", kind: "dshow_input", label: "" }] } as unknown as ObsSnapshot;
    const calls: string[] = [];
    const listeners: Array<(s: ObsSnapshot) => void> = [];
    const obs = {
      snapshot: () => snap,
      subscribe: (l: (s: ObsSnapshot) => void) => (listeners.push(l), () => undefined),
      scenesOnAir: async () => new Set(["Oyun"]),
      setScene: async () => undefined,
      // Kamera shows in "Oyun" (on air) and is hidden on purpose in "BRB Mola".
      placesOf: async () => [
        { scene: "Oyun", id: 4, shown: true },
        { scene: "BRB Mola", id: 7, shown: false },
      ],
      setItemEnabled: async (s: string, id: number, on: boolean) => void calls.push(`${on ? "show" : "hide"} ${s}#${id}`),
      filterEnabled: async () => false,
      setFilterEnabled: async (_s: string, f: string, on: boolean) => {
        if (!snap.connected) throw new Error("OBS is not connected");
        calls.push(`${f} ${on ? "on" : "off"}`);
      },
      itemOnAir: async () => null,
      setItemTransform: async () => undefined,
    };
    return { snap, calls, listeners, obs };
  }

  it("refuses to show a source that already shows on air, leaving other scenes alone", async () => {
    const f = obsFake();
    const effects = new StreamEffects({ obs: f.obs as never, log: silentLogger(), note: () => undefined, sleep: async () => undefined });
    await expect(effects.run({ kind: "source", target: "Kamera", filter: "", seconds: 5 }, "ali")).rejects.toThrow(/already showing/);
    expect(f.calls).toEqual([]);
  });

  it("puts an effect back once OBS is connected again", async () => {
    const f = obsFake();
    // OBS drops while the filter is on.
    const effects = new StreamEffects({ obs: f.obs as never, log: silentLogger(), note: () => undefined, sleep: async () => void ((f.snap as { connected: boolean }).connected = false) });
    await effects.run({ kind: "filter", target: "Kamera", filter: "Ters renk", seconds: 5 }, "ali");
    await effects.idle();
    expect(f.calls).toEqual(["Ters renk on"]);
    (f.snap as { connected: boolean }).connected = true;
    for (const l of f.listeners) l(f.snap);
    await new Promise((r) => setTimeout(r, 0));
    expect(f.calls).toEqual(["Ters renk on", "Ters renk off"]);
  });

  it("zooms a mirrored camera around its middle too", () => {
    const base = { positionX: 100, positionY: 50, alignment: 5, scaleY: 0.5, sourceWidth: 1920, sourceHeight: 1080 };
    expect(moveFields(readTransform({ ...base, scaleX: 0.5 }), 0, 0, 1.25).positionX).toBe(-20);
    expect(moveFields(readTransform({ ...base, scaleX: -0.5 }), 0, 0, 1.25).positionX).toBe(220);
  });
});

describe("scene countdown switch, edge cases (QA 14 Dec 2026)", () => {
  it("keeps the time already counted: a newly chosen scene, OBS away for a moment, CamelBot restarted", () => {
    const settings = new SettingsStore(openDatabase(":memory:"));
    settings.update("overlays", { scenes: { ...settings.get().overlays.scenes, startMinutes: 5, afterStart: "" } });
    let clock = 0;
    let saved: string | null = null;
    let snap = { scene: "Game", scenes: ["Game", "Starting soon"] } as unknown as ObsSnapshot;
    const listeners: Array<(s: ObsSnapshot) => void> = [];
    const go = (scene: string | null) => ((snap = { ...snap, scene } as ObsSnapshot), listeners.forEach((l) => l(snap)));
    const timers: Array<{ ms: number; off?: boolean }> = [];
    const make = () =>
      new SceneSwitch({
        settings,
        obs: { snapshot: () => snap, subscribe: (l) => (listeners.push(l), () => undefined), setScene: async () => undefined },
        activity: { add: () => ({}) as never },
        send: () => undefined,
        setTimer: (_fn, ms) => (timers.push({ ms }), timers.length - 1),
        clearTimer: (t) => void (timers[t as number]!.off = true),
        now: () => clock,
        store: { get: () => saved, set: (v) => void (saved = v) },
      });
    const live = () => timers.filter((t) => !t.off);
    make().start();
    go("Starting soon");
    expect(live()).toHaveLength(0);
    clock = 3 * 60_000;
    settings.update("overlays", { scenes: { ...settings.get().overlays.scenes, afterStart: "Game" } });
    expect(live().map((t) => t.ms)).toEqual([2 * 60_000]);
    // OBS away and back on the same scene: the countdown goes on.
    go(null);
    go("Starting soon");
    expect(live().map((t) => t.ms)).toEqual([2 * 60_000]);
    // OBS itself restarted (away 30 s): its pages count from the top again, so does the switch.
    go(null);
    clock += 30_000;
    go("Starting soon");
    expect(live().map((t) => t.ms)).toEqual([5 * 60_000]);
    clock -= 30_000;
    // Back to the first countdown: CamelBot restarted a minute later, the screen still on air.
    saved = JSON.stringify({ kind: "starting", since: 0 });
    clock = 4 * 60_000;
    listeners.length = 0;
    make().start();
    expect(timers.at(-1)!.ms).toBe(60_000);
    // CamelBot and OBS both started again: OBS's pages count from the top, so the switch does too.
    listeners.length = 0;
    snap = { ...snap, scene: null, connected: false } as unknown as ObsSnapshot;
    make().start();
    go(null);
    snap = { ...snap, connected: true } as unknown as ObsSnapshot;
    go("Starting soon");
    expect(timers.at(-1)!.ms).toBe(5 * 60_000);
  });
});

describe("Ending screen numbers (QA 14 Dec 2026)", () => {
  it("ranks the top gifter and the supporters over the whole stream", () => {
    const db = openDatabase(":memory:");
    const events = new EventLog(db, () => 5_000);
    events.add({ type: "gift", who: "cömert", amount: 50 });
    for (let i = 0; i < 250; i++) events.add({ type: "donation", who: `donor${i}`, amount: 10 + i, title: `₺${10 + i}` });
    expect(events.topGifter(0)).toEqual({ who: "cömert", n: 50 });
    expect(events.supporters(0)[0]).toMatchObject({ who: "cömert", type: "gift" });
  });
});
