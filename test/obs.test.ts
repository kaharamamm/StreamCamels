import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { outputFor, parseGpus, recommend, type PcInfo } from "../src/obs/autoSetup.js";
import { nextBitrate } from "../src/obs/bitrate.js";
import { cleanValue, dropSections, findProfileDir } from "../src/obs/config.js";
import { Ini } from "../src/obs/ini.js";
import { boxOf, placeTo, readTransform } from "../src/obs/layout.js";
import { OBS_ARGS, ObsLauncher } from "../src/obs/launcher.js";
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
