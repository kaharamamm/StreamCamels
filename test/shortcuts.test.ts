import { describe, expect, it, vi } from "vitest";
import { keyFromPress, keyParts, sameKey } from "../panel/src/shortcutKeys.js";
import { ShortcutRunner, shortcutName, type ShortcutDeps } from "../src/core/shortcuts.js";
import { openDatabase } from "../src/db/database.js";
import type { ObsSnapshot } from "../src/obs/obs.js";
import { AlertCenter } from "../src/overlays/alerts.js";
import { SettingsStore, type Shortcut } from "../src/settings/settings.js";

const press = (code: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("shortcut keys", () => {
  it("takes spare keys on their own and typing keys only with Ctrl or Alt", () => {
    expect(keyFromPress(press("F13"))).toEqual({ key: "F13" });
    expect(keyFromPress(press("Numpad1"))).toEqual({ key: "num1" });
    expect(keyFromPress(press("NumpadAdd", { shiftKey: true }))).toEqual({ key: "Shift+numadd" });
    expect(keyFromPress(press("KeyM", { ctrlKey: true, altKey: true }))).toEqual({ key: "Ctrl+Alt+M" });
    expect(keyFromPress(press("Digit5", { altKey: true }))).toEqual({ key: "Alt+5" });
    expect(keyFromPress(press("Minus", { ctrlKey: true }))).toEqual({ key: "Ctrl+-" });
    // On its own (or with only Shift) a letter would stop typing everywhere.
    expect(keyFromPress(press("KeyM"))).toHaveProperty("problem");
    expect(keyFromPress(press("KeyM", { shiftKey: true }))).toHaveProperty("problem");
    expect(keyFromPress(press("Space"))).toHaveProperty("problem");
    expect(keyFromPress(press("NumpadEnter"))).toHaveProperty("problem");
    // A modifier alone: still waiting for the key.
    expect(keyFromPress(press("ControlLeft", { ctrlKey: true }))).toBeNull();
  });

  it("writes keys the way the key boxes show them, and every key it makes is one the settings accept", () => {
    expect(keyParts("Ctrl+Alt+num1")).toEqual(["Ctrl", "Alt", "Num 1"]);
    expect(keyParts("Super+numsub")).toEqual(["Win", "Num −"]);
    expect(keyParts("")).toEqual([]);
    expect(sameKey("num1", "Num1")).toBe(true);
    expect(sameKey("", "")).toBe(false);
    const settings = new SettingsStore(openDatabase(":memory:"));
    const keys = ["F24", "num0", "Ctrl+Alt+M", "Ctrl+-", "Ctrl+\\", "Alt+`", "MediaPlayPause", "Shift+Insert"];
    settings.update("shortcuts", { on: true, list: keys.map((key, i) => ({ id: `k${i}`, key, action: "songSkip", target: "" })) });
    expect(settings.get().shortcuts.list.map((s) => s.key)).toEqual(keys);
    expect(() => settings.update("shortcuts", { on: true, list: [{ id: "x", key: "Ctrl+M; rm", action: "songSkip", target: "" }] })).toThrow();
  });
});

function fixture(list: Array<Partial<Shortcut> & Pick<Shortcut, "action">>, snap: Partial<ObsSnapshot> = {}) {
  const settings = new SettingsStore(openDatabase(":memory:"));
  settings.update("shortcuts", { on: true, list: list.map((s, i) => ({ id: `s${i}`, key: `F${13 + i}`, target: "", ...s })) });
  const state = { scene: "Oyun", previous: "Sahne" as string | null };
  const snapshot = {
    connected: true,
    scenes: ["Oyun", "Sahne", "Be right back"],
    audio: [{ name: "Mic/Aux", kind: "wasapi_input_capture", muted: false, db: 0, level: 0, monitor: "none" }],
    sources: [{ id: 7, name: "Kamera", kind: "dshow_input", label: "", enabled: true, locked: false, index: 1 }],
    record: { active: false, paused: false, durationMs: 0 },
    replay: { available: true, active: true },
    ...snap,
  } as unknown as ObsSnapshot;
  const activity: string[] = [];
  const alerts = new AlertCenter(settings);
  const d = {
    settings,
    obs: {
      snapshot: () => ({ ...snapshot, scene: state.scene }),
      setMute: vi.fn(async () => undefined),
      setSourceEnabled: vi.fn(async () => undefined),
      setRecording: vi.fn(async () => undefined),
      replayBuffer: vi.fn(async () => undefined),
    },
    scenes: {
      back: () => state.previous,
      switchTo: vi.fn(async (scene: string) => {
        state.previous = state.scene;
        state.scene = scene;
      }),
    },
    songs: { skip: vi.fn(() => ({ title: "x" })), pause: vi.fn(() => true), resume: vi.fn(() => true), isPaused: () => false },
    alerts,
    skipAlert: vi.fn(),
    marker: vi.fn(async () => undefined as string | undefined),
    activity: (text: string) => activity.push(text),
  } satisfies ShortcutDeps;
  return { runner: new ShortcutRunner(d), d, state, activity, settings };
}

describe("running a shortcut", () => {
  it("switches scenes, goes back, and turns Be right back on and off", async () => {
    const f = fixture([{ action: "scene", target: "Sahne" }, { action: "back" }, { action: "brb" }]);
    await f.runner.run("s0");
    expect(f.state.scene).toBe("Sahne");
    await f.runner.run("s1");
    expect(f.state.scene).toBe("Oyun");
    await f.runner.run("s2");
    expect(f.state.scene).toBe("Be right back");
    await f.runner.run("s2");
    expect(f.state.scene).toBe("Oyun");
    expect(f.activity).toEqual(["Shortcut F13: Switch to Sahne", "Shortcut F14: Back to Oyun", "Shortcut F15: Be right back on", "Shortcut F15: Be right back off, back to Oyun"]);
  });

  it("flips mute, a source and recording from what OBS shows now", async () => {
    const f = fixture([{ action: "mute", target: "Mic/Aux" }, { action: "source", target: "Kamera" }, { action: "record" }, { action: "replay" }]);
    for (const id of ["s0", "s1", "s2", "s3"]) await f.runner.run(id);
    expect(f.d.obs.setMute).toHaveBeenCalledWith("Mic/Aux", true);
    expect(f.d.obs.setSourceEnabled).toHaveBeenCalledWith(7, false);
    expect(f.d.obs.setRecording).toHaveBeenCalledWith(true);
    expect(f.d.obs.replayBuffer).toHaveBeenCalledWith("save");
    expect(f.activity).toEqual(["Shortcut F13: Muted Mic/Aux", "Shortcut F14: Hid Kamera", "Shortcut F15: Recording started", "Shortcut F16: Save the replay"]);
  });

  it("says what went wrong instead of failing quietly, and does nothing while shortcuts are off", async () => {
    const f = fixture([{ action: "scene", target: "Gone" }, { action: "replay" }], { replay: { available: true, active: false } });
    await f.runner.run("s0");
    await f.runner.run("s1");
    expect(f.activity).toEqual(['Shortcut F13: Switch to Gone did not work (OBS has no scene "Gone")', "Shortcut F14: Save the replay did not work (the replay buffer is off in OBS)"]);
    f.settings.update("shortcuts", { ...f.settings.get().shortcuts, on: false });
    await f.runner.run("s0");
    expect(f.activity).toHaveLength(2);
  });

  it("pauses alerts: new ones wait and play in order afterwards; tests still play", async () => {
    const f = fixture([{ action: "alertPause" }, { action: "alertReplay" }]);
    const played: string[] = [];
    f.d.alerts.subscribe((a) => played.push(a.who));
    await f.runner.run("s0");
    f.d.alerts.push({ type: "follow", who: "ayse", amount: null, message: null, title: null });
    f.d.alerts.push({ type: "follow", who: "test", amount: null, message: null, title: null, test: true });
    f.d.alerts.push({ type: "follow", who: "mehmet", amount: null, message: null, title: null });
    expect(played).toEqual(["test"]);
    expect(f.d.alerts.waiting()).toBe(2);
    await f.runner.run("s0");
    expect(played).toEqual(["test", "ayse", "mehmet"]);
    expect(f.d.alerts.waiting()).toBeNull();
    await f.runner.run("s1");
    expect(played.at(-1)).toBe("mehmet");
    expect(f.activity.slice(0, 2)).toEqual(["Shortcut F13: Alerts paused: new ones wait", "Shortcut F13: Alerts on again (2 waiting play now)"]);
  });

  it("names each action the way the panel lists it", () => {
    expect(shortcutName({ action: "brb", target: "" })).toBe("Be right back on and off");
    expect(shortcutName({ action: "mute", target: "Mic/Aux" })).toBe("Mute or unmute Mic/Aux");
  });
});
