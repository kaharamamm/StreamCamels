import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { outputFor, parseGpus, recommend, type PcInfo } from "../src/obs/autoSetup.js";
import { nextBitrate } from "../src/obs/bitrate.js";
import { cleanValue, dropSections, findProfileDir } from "../src/obs/config.js";
import { Ini } from "../src/obs/ini.js";
import { boxOf, placeTo, readTransform } from "../src/obs/layout.js";
import { OBS_ARGS, ObsLauncher } from "../src/obs/launcher.js";
import { formatForVersion, globalIniFile, iniServerOn, launchRoot, ObsHelpers, ObsServerOffError, readWebSocketConfig, serverOn, websocketFile } from "../src/obs/helpers.js";
import { ObsBridge, obsProblem } from "../src/obs/obs.js";
import { ActivityLog } from "../src/core/activity.js";
import { openDatabase } from "../src/db/database.js";
import { SecretStore, SettingsStore } from "../src/settings/settings.js";
import { SecretBox } from "../src/util/secretBox.js";
import type { Command } from "../src/util/platform.js";
import { silentLogger } from "../src/logger.js";

const BOM = String.fromCharCode(0xfeff);

describe("OBS profile file (basic.ini)", () => {
  const text = `${BOM}[General]\r\nName=İsimsiz\r\n\r\n[Output]\r\nMode=Simple\r\nReconnect=true\r\n\r\n[Video]\r\nBaseCX=2560\r\n`;

  it("reads and changes keys, keeping the byte-order mark, line endings and other lines", () => {
    const ini = Ini.parse(text);
    expect(ini.get("General", "Name")).toBe("İsimsiz");
    expect(ini.get("Output", "Mode")).toBe("Simple");
    expect(ini.get("Output", "Nope")).toBeUndefined();
    ini.set("Output", "Mode", "Advanced").set("Output", "DynamicBitrate", false).set("Audio", "SampleRate", 48000);
    const out = ini.toString();
    expect(out.startsWith(BOM)).toBe(true);
    expect(out).toContain("[Output]\r\nMode=Advanced\r\nReconnect=true\r\nDynamicBitrate=false\r\n\r\n[Video]");
    expect(out).toContain("\r\n[Audio]\r\nSampleRate=48000\r\n");
    expect(out.split("\r\n").every((l) => !l.includes("\n"))).toBe(true);
    expect(Ini.parse(out).get("Video", "BaseCX")).toBe("2560");
  });

  it("drops sign-in sections when copying a profile", () => {
    const withTwitch = `${text}\r\n[Twitch]\r\nToken=abc\r\nName=me\r\n\r\n[Hotkeys]\r\nX=1\r\n`;
    const out = dropSections(withTwitch, ["Twitch", "Auth"]);
    expect(out).not.toContain("Token=abc");
    expect(out).toContain("[Hotkeys]\r\nX=1");
    expect(out.startsWith(BOM)).toBe(true);
  });

  it("finds a profile's folder by its name", () => {
    const root = mkdtempSync(join(tmpdir(), "camelbot-obs-"));
    try {
      for (const [dir, name] of [
        ["Untitled", "İsimsiz"],
        ["CamelBot", "CamelBot"],
      ]) {
        mkdirSync(join(root, "basic", "profiles", dir!), { recursive: true });
        writeFileSync(join(root, "basic", "profiles", dir!, "basic.ini"), `${BOM}[General]\r\nName=${name}\r\n`);
      }
      expect(findProfileDir([root], "CamelBot")).toBe(join(root, "basic", "profiles", "CamelBot"));
      expect(findProfileDir([root], "İsimsiz")).toBe(join(root, "basic", "profiles", "Untitled"));
      expect(findProfileDir([root], "Other")).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("checks values against their field", () => {
    const bitrate = { key: "bitrate", label: "Video bitrate", type: "number" as const, min: 500, max: 50_000 };
    expect(cleanValue(bitrate, "6000")).toBe(6000);
    expect(() => cleanValue(bitrate, 100)).toThrow(/between/);
    const preset = { key: "preset", label: "Preset", type: "select" as const, options: [["p5", "P5"], ["p6", "P6"]] as Array<[string, string]> };
    expect(cleanValue(preset, "p6")).toBe("p6");
    expect(() => cleanValue(preset, "p9")).toThrow(/choices/);
    // A value OBS already had stays allowed.
    expect(cleanValue(preset, "hq", "hq")).toBe("hq");
    expect(cleanValue({ key: "x", label: "x", type: "text" }, "a\nb")).toBe("a b");
  });
});

describe("OBS auto setup", () => {
  const pc = (gpus: string[], threads = 16): PcInfo => ({ gpus: parseGpus(JSON.stringify(gpus.map((Name) => ({ Name })))), cpu: "Test CPU", cores: threads / 2, threads, ramGb: 32 });

  it("ignores virtual screens when reading the graphics cards", () => {
    expect(parseGpus(JSON.stringify([{ Name: "Parsec Virtual Display Adapter" }, { Name: "NVIDIA GeForce RTX 4060 Ti" }]))).toEqual([{ name: "NVIDIA GeForce RTX 4060 Ti", vendor: "nvidia" }]);
    expect(parseGpus(JSON.stringify({ Name: "AMD Radeon RX 7800 XT" }))).toEqual([{ name: "AMD Radeon RX 7800 XT", vendor: "amd" }]);
    expect(parseGpus("not json")).toEqual([]);
  });

  it("gives a fast line with an RTX card Kick's best: 1080p60 at 8000 kbps on NVENC P6", () => {
    const p = recommend(pc(["NVIDIA GeForce RTX 4060 Ti"]), 40, 32, { width: 2560, height: 1440 });
    expect(p).toMatchObject({ encoderId: "obs_nvenc_h264_tex", width: 1920, height: 1080, fps: 60, bitrate: 8000, audioBitrate: 160 });
    expect(p.encoderSettings).toMatchObject({ rate_control: "CBR", bitrate: 8000, keyint_sec: 2, preset: "p6", profile: "high" });
    expect(p.floor).toBe(4750);
    expect(p.floor).toBeGreaterThanOrEqual(2500);
  });

  it("steps the picture down on a slower line and keeps a quarter of it free", () => {
    const p = recommend(pc(["NVIDIA GeForce RTX 4060 Ti"]), 6, 32, { width: 1920, height: 1080 });
    // 6 Mbit/s × 0.75 − 160 audio = 4340 → 4250 kbps.
    expect(p.bitrate).toBe(4250);
    expect([p.width, p.height, p.fps]).toEqual([1280, 720, 60]);
    const slow = recommend(pc(["NVIDIA GeForce RTX 4060 Ti"]), 3, 32, { width: 1920, height: 1080 });
    expect([slow.width, slow.height, slow.fps]).toEqual([852, 480, 30]);
  });

  it("uses the older NVENC name on OBS before 31, and the processor without a graphics card", () => {
    expect(recommend(pc(["NVIDIA GeForce GTX 1660"]), 40, 30, { width: 1920, height: 1080 })).toMatchObject({ encoderId: "jim_nvenc", encoderSettings: { preset2: "p5" } });
    const cpu = recommend(pc(["Microsoft Basic Display Adapter"], 8), 40, 32, { width: 1920, height: 1080 });
    expect(cpu.encoderId).toBe("obs_x264");
    expect(cpu.height).toBeLessThanOrEqual(720);
  });

  it("keeps the canvas shape for the output size", () => {
    expect(outputFor(1664, { width: 2560, height: 1440 })).toEqual({ width: 1664, height: 936 });
    expect(outputFor(1920, { width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
  });
});

describe("Live bitrate", () => {
  const base = { now: 100_000, current: 6000, target: 6000, floor: 3500, dropRatio: 0, congestion: 0, lastDown: 0, lastUp: 0, calmSince: 0 };

  it("steps down when frames drop, never under the floor", () => {
    expect(nextBitrate({ ...base, dropRatio: 0.02 })).toMatchObject({ to: 5000 });
    expect(nextBitrate({ ...base, current: 3750, dropRatio: 0.02 })).toMatchObject({ to: 3500 });
    expect(nextBitrate({ ...base, current: 3500, dropRatio: 0.02 })).toBeNull();
    expect(nextBitrate({ ...base, congestion: 0.8 })?.why).toMatch(/backing up/);
  });

  it("waits between steps and only climbs back after the line has been calm", () => {
    expect(nextBitrate({ ...base, dropRatio: 0.02, lastDown: 97_000 })).toBeNull();
    expect(nextBitrate({ ...base, current: 4500, calmSince: 80_000 })).toBeNull();
    expect(nextBitrate({ ...base, current: 4500, calmSince: 10_000 })).toMatchObject({ to: 5000 });
    expect(nextBitrate({ ...base, current: 5750, calmSince: 10_000 })).toMatchObject({ to: 6000 });
    expect(nextBitrate({ ...base, calmSince: 10_000 })).toBeNull();
  });
});

describe("Moving sources (layout)", () => {
  const t = readTransform({ positionX: 1920, positionY: 0, alignment: 4 | 2, scaleX: 0.5, scaleY: 0.5, sourceWidth: 800, sourceHeight: 200, boundsType: "OBS_BOUNDS_NONE" });

  it("reads the box from the anchor, scale and crop", () => {
    expect(boxOf(t)).toEqual({ x: 1520, y: 0, w: 400, h: 100 });
    expect(boxOf({ ...t, cropLeft: 200 })).toEqual({ x: 1620, y: 0, w: 300, h: 100 });
  });

  it("moves and resizes by changing the position and scale", () => {
    expect(placeTo(t, { x: 100, y: 50, w: 400, h: 100 })).toEqual({ positionX: 500, positionY: 50 });
    expect(placeTo(t, { x: 100, y: 50, w: 800, h: 200 })).toEqual({ scaleX: 1, scaleY: 1, positionX: 900, positionY: 50 });
    const bounded = { ...t, boundsType: "OBS_BOUNDS_SCALE_INNER", boundsWidth: 640, boundsHeight: 160, alignment: 5 };
    expect(placeTo(bounded, { x: 0, y: 0, w: 320, h: 80 })).toEqual({ boundsWidth: 320, boundsHeight: 80, positionX: 0, positionY: 0 });
  });
});

describe("Opening OBS", () => {
  const launcher = (o: { exe: string | null; running?: boolean; fails?: boolean; t?: { now: number } }) => {
    const opened: string[] = [];
    const t = o.t ?? { now: 1_000_000 };
    const l = new ObsLauncher(silentLogger(), () => t.now, "win32", {
      find: async () => (o.exe ? { file: o.exe, args: [] } : null),
      open: (cmd) => {
        if (o.fails) throw new Error("spawn EACCES");
        opened.push(cmd.file);
      },
      running: async () => o.running ?? false,
    });
    return { l, opened, t };
  };

  it("opens obs64.exe itself, minimized to the tray, and never twice within a minute", async () => {
    const { l, opened, t } = launcher({ exe: "D:/OBS/bin/64bit/obs64.exe" });
    expect(await l.installed()).toBe(true);
    expect(await l.launch()).toBe("started");
    expect(opened).toEqual(["D:/OBS/bin/64bit/obs64.exe"]);
    expect(await l.launch()).toBe("too-soon");
    t.now += 61_000;
    expect(await l.launch()).toBe("started");
    expect(OBS_ARGS).toEqual(["--minimize-to-tray", "--disable-shutdown-check"]);
  });

  it("leaves a running OBS alone and says when OBS is not on this PC", async () => {
    expect(await launcher({ exe: "obs64.exe", running: true }).l.launch()).toBe("running");
    const none = launcher({ exe: null });
    expect(await none.l.installed()).toBe(false);
    expect(await none.l.launch()).toBe("not-installed");
    expect(await launcher({ exe: "obs64.exe", fails: true }).l.launch()).toBe("failed");
    expect(await new ObsLauncher(silentLogger(), Date.now, "darwin").launch()).toBe("unsupported");
  });
});

describe("OBS's WebSocket server (issue #1)", () => {
  const made: string[] = [];
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

  const setup = (
    o: { running?: boolean; command?: Command | null; config?: Record<string, unknown>; ini?: string; version?: string | null; listening?: boolean; live?: boolean; closes?: boolean } = {},
  ) => {
    const home = mkdtempSync(join(tmpdir(), "camelbot-obsws-"));
    made.push(home);
    const native = join(home, ".config", "obs-studio");
    const flatpak = join(home, ".var", "app", "com.obsproject.Studio", "config", "obs-studio");
    if (o.config) {
      mkdirSync(join(native, "plugin_config", "obs-websocket"), { recursive: true });
      writeFileSync(websocketFile(native), JSON.stringify(o.config), "utf8");
    }
    if (o.ini !== undefined) {
      mkdirSync(native, { recursive: true });
      writeFileSync(globalIniFile(native), o.ini, "utf8");
    }
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    const secrets = new SecretStore(db, new SecretBox("k".repeat(40)));
    const state = { running: o.running ?? false, closed: 0, launched: 0 };
    const helpers = new ObsHelpers({
      roots: () => [native, flatpak],
      settings,
      secrets,
      activity: new ActivityLog(db),
      log: silentLogger(),
      isLive: () => o.live ?? false,
      launch: async () => {
        state.launched++;
        state.running = true;
        return "started";
      },
      tools: {
        running: async () => state.running,
        close: async () => {
          state.closed++;
          if (o.closes !== false) state.running = false;
          return null;
        },
        waitClosed: async () => !state.running,
        command: async () => (o.command === undefined ? { file: "/usr/bin/obs", args: [] } : o.command),
        version: async () => (o.version === undefined ? "OBS Studio - 32.0.2" : o.version),
        listening: async () => o.listening ?? true,
      },
    });
    const read = () => JSON.parse(readFileSync(websocketFile(native), "utf8")) as Record<string, unknown>;
    return { helpers, settings, secrets, state, native, flatpak, read };
  };

  it("writes OBS's settings with the server on before OBS's first start", async () => {
    const t = setup();
    expect(await t.helpers.connect()).toMatch(/server is on/);
    const j = t.read();
    expect(j).toMatchObject({ server_enabled: true, auth_required: true, first_load: false, server_port: 4455 });
    expect(String(j.server_password).length).toBeGreaterThan(10);
    expect(t.secrets.get("obsPassword")).toBe(j.server_password);
    expect(t.settings.get().obs).toMatchObject({ enabled: true, host: "127.0.0.1", port: 4455 });
  });

  it("turns a closed OBS's server on and keeps its own port and password", async () => {
    const t = setup({ config: { server_enabled: false, server_port: 4460, auth_required: true, server_password: "own-pass", alerts_enabled: true } });
    await t.helpers.connect();
    expect(t.read()).toMatchObject({ server_enabled: true, server_port: 4460, server_password: "own-pass", alerts_enabled: true });
    expect(existsSync(`${websocketFile(t.native)}.camelbot.bak`)).toBe(true);
    expect(t.secrets.get("obsPassword")).toBe("own-pass");
    expect(t.settings.get().obs.port).toBe(4460);
  });

  it("offers Restart OBS when OBS is open with its server off, and restarts it", async () => {
    const t = setup({ running: true, config: { server_enabled: false, server_port: 4455, server_password: "" } });
    const err = await t.helpers.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ObsServerOffError);
    expect((err as ObsServerOffError).code).toBe("obs-server-off");
    expect(await t.helpers.restart()).toMatch(/restarted/);
    expect(t.state).toMatchObject({ closed: 1, launched: 1, running: true });
    expect(t.read().server_enabled).toBe(true);
  });

  it("never closes OBS while live, and says so when OBS does not close", async () => {
    const live = setup({ running: true, live: true, config: { server_enabled: false } });
    await expect(live.helpers.restart()).rejects.toThrow(/live on Kick/);
    expect(live.state.closed).toBe(0);
    const stuck = setup({ running: true, closes: false, config: { server_enabled: false } });
    await expect(stuck.helpers.restart()).rejects.toThrow(/did not close/);
    expect(stuck.state.launched).toBe(0);
  });

  it("prepares OBS before opening it only when OBS is closed and on this PC", async () => {
    const open = setup({ running: true });
    await open.helpers.prepareLaunch();
    expect(existsSync(websocketFile(open.native))).toBe(false);
    const remote = setup();
    remote.settings.update("obs", { host: "192.168.1.20" });
    await remote.helpers.prepareLaunch();
    expect(existsSync(websocketFile(remote.native))).toBe(false);
    const closed = setup();
    await closed.helpers.prepareLaunch();
    expect(closed.read().server_enabled).toBe(true);
  });

  it("takes OBS's own password when OBS was open before StreamCamels", () => {
    const t = setup({ running: true, config: { server_enabled: true, server_port: 4455, auth_required: true, server_password: "obs-pass" } });
    expect(t.helpers.sync()).toBe(true);
    expect(t.secrets.get("obsPassword")).toBe("obs-pass");
    expect(t.helpers.sync()).toBe(false);
  });

  it("says OBS is missing, picks the Flatpak's folder for the Flatpak, and tells closed from server off", async () => {
    await expect(setup({ command: null }).helpers.connect()).rejects.toThrow(/not on this PC/);
    const roots = ["/h/.config/obs-studio", "/h/.var/app/com.obsproject.Studio/config/obs-studio"];
    expect(launchRoot({ file: "/usr/bin/flatpak", args: ["run", "com.obsproject.Studio"] }, roots)).toBe(roots[1]);
    expect(launchRoot({ file: "/usr/bin/obs", args: [] }, roots)).toBe(roots[0]);
    expect(launchRoot(null, ["C:/Users/u/AppData/Roaming/obs-studio"])).toBe("C:/Users/u/AppData/Roaming/obs-studio");
    expect(serverOn({ server_password: "keep" }).server_password).toBe("keep");
    const refused = new Error("connect ECONNREFUSED 127.0.0.1:4455");
    expect(obsProblem(refused, true, true)).toMatch(/OBS is open/);
    expect(obsProblem(refused, true, false)).toMatch(/not running/);
    expect(obsProblem(refused, true, null)).toMatch(/not running, or/);
  });

  it("opens OBS again right after Restart OBS closed it", async () => {
    const opened: string[] = [];
    const l = new ObsLauncher(silentLogger(), () => 1_000_000, "linux", { find: async () => ({ file: "obs", args: [] }), open: (c) => opened.push(c.file), running: async () => false });
    expect(await l.launch()).toBe("started");
    expect(await l.launch()).toBe("too-soon");
    expect(await l.launch(true)).toBe("started");
  });

  it("uses global.ini for OBS 28 to 30.1 and leaves the rest of that file alone", async () => {
    const ini = `${BOM}[General]\r\nLanguage=tr-TR\r\n\r\n[OBSWebSocket]\r\nFirstLoad=false\r\nServerEnabled=false\r\nServerPort=4456\r\nServerPassword=old-pass\r\n`;
    const t = setup({ ini });
    expect(await t.helpers.connect()).toMatch(/server is on/);
    const out = readFileSync(globalIniFile(t.native), "utf8");
    expect(out.startsWith(`${BOM}[General]\r\nLanguage=tr-TR\r\n`)).toBe(true);
    expect(out).toContain("ServerEnabled=true\r\n");
    expect(out).toContain("ServerPassword=old-pass\r\n");
    expect(existsSync(websocketFile(t.native))).toBe(false);
    expect(existsSync(`${globalIniFile(t.native)}.camelbot.bak`)).toBe(true);
    expect(t.secrets.get("obsPassword")).toBe("old-pass");
    expect(t.settings.get().obs.port).toBe(4456);
  });

  it("asks a never-opened OBS its version first, and changes nothing when it cannot tell", async () => {
    const old = setup({ version: "OBS Studio - 30.0.2" });
    await old.helpers.connect();
    expect(existsSync(websocketFile(old.native))).toBe(false);
    expect(readFileSync(globalIniFile(old.native), "utf8")).toMatch(/\[OBSWebSocket\]\nFirstLoad=false\nServerEnabled=true\nAuthRequired=true\nServerPassword=\S{10,}\n/);
    const unknown = setup({ version: null });
    await expect(unknown.helpers.connect()).rejects.toThrow(/which OBS version/);
    expect(existsSync(websocketFile(unknown.native)) || existsSync(globalIniFile(unknown.native))).toBe(false);
    expect(unknown.secrets.get("obsPassword")).toBeFalsy();
    expect(["30.1.2", "OBS Studio - 30.2.0", "33.0.3", "27.2.3", "no version"].map(formatForVersion)).toEqual(["ini", "json", "json", "none", null]);
    const obs27 = setup({ version: "OBS Studio - 27.2.3" });
    await expect(obs27.helpers.connect()).rejects.toThrow(/older than OBS 28/);
    expect(existsSync(globalIniFile(obs27.native))).toBe(false);
    expect(iniServerOn("[OBSWebSocket]\nServerPassword= keep \n").cfg).toMatchObject({ password: "keep", port: 4455 });
  });

  it("reads global.ini's section before config.json, as OBS does, with libobs's escapes", async () => {
    const t = setup({ ini: "[OBSWebSocket]\nFirstLoad=false\nServerEnabled=false\nServerPassword=a\\\\b\n", config: { server_enabled: true, server_password: "stale" } });
    expect(readWebSocketConfig([t.native])).toMatchObject({ format: "ini", cfg: { enabled: false, password: "a\\b" } });
    await t.helpers.connect();
    expect(t.secrets.get("obsPassword")).toBe("a\\b");
    expect(readFileSync(globalIniFile(t.native), "utf8")).toContain("ServerPassword=a\\\\b\n");
    expect(t.read().server_password).toBe("stale");
  });

  it("offers Restart OBS when the settings say on but nothing answers (OBS started before they changed)", async () => {
    const config = { server_enabled: true, server_port: 4455, auth_required: true, server_password: "obs-pass" };
    await expect(setup({ running: true, listening: false, config }).helpers.connect()).rejects.toBeInstanceOf(ObsServerOffError);
    expect(await setup({ running: true, listening: true, config }).helpers.connect()).toMatch(/Connected using/);
  });

  it("reads only the Flatpak's folder for the Flatpak when an apt OBS left its own", async () => {
    const t = setup({ command: { file: "/usr/bin/flatpak", args: ["run", "com.obsproject.Studio"] }, config: { server_enabled: true, server_port: 4455, auth_required: true, server_password: "apt-pass" } });
    await t.helpers.connect();
    expect(t.secrets.get("obsPassword")).not.toBe("apt-pass");
    expect(JSON.parse(readFileSync(websocketFile(t.flatpak), "utf8")).server_password).toBe(t.secrets.get("obsPassword"));
    expect(t.helpers.sync()).toBe(false);
    expect(t.secrets.get("obsPassword")).not.toBe("apt-pass");
  });

  it("leaves OBS open when it cannot open it again, and reopens it when turning the server on fails", async () => {
    const lost = setup({ running: true, command: null, config: { server_enabled: false } });
    await expect(lost.helpers.restart()).rejects.toThrow(/leaves OBS open/);
    expect(lost.state.closed).toBe(0);
    const failing = setup({ running: true, version: null });
    await expect(failing.helpers.restart()).rejects.toThrow(/which OBS version.*opened again/);
    expect(failing.state).toMatchObject({ closed: 1, launched: 1 });
  });

  it("does not retry forever on a password CamelBot cannot store", () => {
    const empty = setup({ config: { server_enabled: true, server_port: 4455, auth_required: true, server_password: "" } });
    expect(empty.helpers.sync()).toBe(false);
    const padded = setup({ config: { server_enabled: true, server_port: 4455, auth_required: true, server_password: " pass " } });
    expect(padded.helpers.sync()).toBe(true);
    expect(padded.secrets.get("obsPassword")).toBe("pass");
    expect(padded.helpers.sync()).toBe(false);
  });

  it("says 'connecting' while a just-opened OBS starts its server, then 'server off'", async () => {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("obs", { enabled: true, host: "127.0.0.1" });
    const t = { now: 1_000_000 };
    const bridge = new ObsBridge({
      settings,
      secrets: new SecretStore(db, new SecretBox("k".repeat(40))),
      activity: new ActivityLog(db),
      log: silentLogger(),
      now: () => t.now,
      running: async () => true,
      createClient: () =>
        ({
          connect: async () => {
            throw new Error("connect ECONNREFUSED 127.0.0.1:4455");
          },
          disconnect: async () => undefined,
          on: () => undefined,
          off: () => undefined,
          call: async () => ({}),
        }) as never,
    });
    bridge.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(bridge.snapshot()).toMatchObject({ connected: false, problem: null, serverOff: false });
    t.now += 16_000;
    await bridge.reconnect();
    await new Promise((r) => setTimeout(r, 20));
    expect(bridge.snapshot()).toMatchObject({ serverOff: true, problem: expect.stringMatching(/OBS is open/) });
    await bridge.stop();
  });
});
