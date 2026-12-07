import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { activeUserFromRegistry, registryVdfPath } from "../src/dota/dotaSettings.js";
import { linuxSteamPlaces } from "../src/dota/gsi.js";
import { steamCommand } from "../src/dota/launchOption.js";
import { parseLspci, recommend, sysGpus, type PcInfo } from "../src/obs/autoSetup.js";
import { obsRoots } from "../src/obs/config.js";
import { linuxObsCommand } from "../src/obs/helpers.js";
import { needsOperator } from "../src/panel/setup.js";
import { linuxPids, outsideEnv, which } from "../src/util/platform.js";
import { forPc } from "../panel/src/help.js";

/** The Linux port (owner, 7 Dec 2026: Ubuntu, Mint, Pop!_OS): every place StreamCamels looks differs from Windows. */

const temps: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};
const put = (file: string, text = "") => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("Linux processes and programs", () => {
  it("finds running programs by their name in /proc, whatever their sandbox", () => {
    const proc = temp("cb-proc-");
    put(join(proc, "101", "comm"), "steam\n");
    put(join(proc, "202", "comm"), "dota2\n");
    put(join(proc, "303", "comm"), "obs\n");
    put(join(proc, "self", "comm"), "node\n");
    expect(linuxPids("steam", proc)).toEqual(["101"]);
    expect(linuxPids("obs", proc)).toEqual(["303"]);
    expect(linuxPids("discord", proc)).toEqual([]);
    expect(linuxPids("steam", join(proc, "missing"))).toEqual([]);
  });

  it("starts other programs without the AppImage's own folders", () => {
    const env = { APPDIR: "/tmp/.mount_SC", APPIMAGE: "/home/u/StreamCamels.AppImage", ARGV0: "x", OWD: "/home/u", PATH: "/tmp/.mount_SC/usr/bin:/usr/bin:/bin", LD_LIBRARY_PATH: "/tmp/.mount_SC/usr/lib", HOME: "/home/u" };
    expect(outsideEnv(env)).toEqual({ PATH: "/usr/bin:/bin", HOME: "/home/u" });
    const plain = { PATH: "/usr/bin" };
    expect(outsideEnv(plain)).toBe(plain);
  });

  it("finds a command on the PATH", () => {
    const bin = temp("cb-bin-");
    put(join(bin, "tailscale"), "#!/bin/sh\n");
    chmodSync(join(bin, "tailscale"), 0o755);
    expect(which("tailscale", bin)).toBe(join(bin, "tailscale"));
    expect(which("no-such-program-here", bin)).toBeNull();
  });
});

describe("Steam on Linux", () => {
  it("looks where Valve's package, Ubuntu's package, the Flatpak and the Snap keep Steam", () => {
    expect(linuxSteamPlaces("/home/u")).toEqual([
      "/home/u/.steam/steam",
      "/home/u/.steam/root",
      "/home/u/.steam/debian-installation",
      "/home/u/.local/share/Steam",
      "/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam",
      "/home/u/snap/steam/common/.local/share/Steam",
    ].map((p) => join(p)));
  });

  it("reads the signed-in account from Steam's registry file, next to the install it belongs to", () => {
    expect(registryVdfPath("/home/u/.local/share/Steam", "/home/u")).toBe(join("/home/u", ".steam", "registry.vdf"));
    expect(registryVdfPath("/home/u/.steam/debian-installation", "/home/u")).toBe(join("/home/u", ".steam", "registry.vdf"));
    expect(registryVdfPath("/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam", "/home/u")).toBe(join("/home/u/.var/app/com.valvesoftware.Steam", ".steam", "registry.vdf"));
    const registry = (user: string) =>
      `"Registry"\n{\n\t"HKCU"\n\t{\n\t\t"Software"\n\t\t{\n\t\t\t"Valve"\n\t\t\t{\n\t\t\t\t"Steam"\n\t\t\t\t{\n\t\t\t\t\t"ActiveProcess"\n\t\t\t\t\t{\n\t\t\t\t\t\t"pid"\t\t"4242"\n\t\t\t\t\t\t"ActiveUser"\t\t"${user}"\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n`;
    expect(activeUserFromRegistry(registry("98765432"))).toBe("98765432");
    expect(activeUserFromRegistry(registry("0x05e30a78"))).toBe(String(0x05e30a78));
    expect(activeUserFromRegistry(registry("0"))).toBe("0");
    expect(activeUserFromRegistry('"Registry"\n{\n}\n')).toBeNull();
  });

  it("asks the right Steam to close and open: steam.exe, the Flatpak, the Snap or the steam command", () => {
    const find = (name: string) => (name === "flatpak" ? "/usr/bin/flatpak" : name === "steam" ? "/usr/games/steam" : null);
    expect(steamCommand("C:\\Steam", "win32", find)).toEqual({ file: join("C:\\Steam", "steam.exe"), args: [] });
    expect(steamCommand("/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam", "linux", find)).toEqual({ file: "/usr/bin/flatpak", args: ["run", "com.valvesoftware.Steam"] });
    expect(steamCommand("/home/u/.local/share/Steam", "linux", find)).toEqual({ file: "/usr/games/steam", args: [] });
    expect(steamCommand("/home/u/.local/share/Steam", "linux", () => null)).toEqual({ file: join("/home/u/.local/share/Steam", "steam.sh"), args: [] });
  });
});

describe("OBS on Linux", () => {
  it("finds OBS's settings for OBS from apt and for the Flatpak", () => {
    const home = temp("cb-home-");
    expect(obsRoots({}, "linux", home)).toEqual([]);
    put(join(home, ".config", "obs-studio", "basic", "profiles", "Untitled", "basic.ini"));
    put(join(home, ".var", "app", "com.obsproject.Studio", "config", "obs-studio", "basic", "profiles", "Untitled", "basic.ini"));
    expect(obsRoots({}, "linux", home)).toEqual([join(home, ".config", "obs-studio"), join(home, ".var", "app", "com.obsproject.Studio", "config", "obs-studio")]);
    const xdg = temp("cb-xdg-");
    expect(obsRoots({ XDG_CONFIG_HOME: xdg }, "linux", home)).toEqual([join(home, ".var", "app", "com.obsproject.Studio", "config", "obs-studio")]);
  });

  it("opens OBS from apt, or the Flatpak (whose running copy lives in its sandbox)", () => {
    const flatpakOnly = (p: string) => p === join("/var/lib/flatpak/app", "com.obsproject.Studio");
    const find = (bin: string | null) => (name: string) => (name === "flatpak" ? "/usr/bin/flatpak" : name === "obs" ? bin : null);
    expect(linuxObsCommand(null, find("/usr/bin/obs"), "/home/u", () => false)).toEqual({ file: "/usr/bin/obs", args: [] });
    expect(linuxObsCommand(null, find(null), "/home/u", flatpakOnly)).toEqual({ file: "/usr/bin/flatpak", args: ["run", "com.obsproject.Studio"] });
    expect(linuxObsCommand("/app/bin/obs", find("/usr/bin/obs"), "/home/u", flatpakOnly)).toEqual({ file: "/usr/bin/flatpak", args: ["run", "com.obsproject.Studio"] });
    expect(linuxObsCommand(null, find(null), "/home/u", () => false)).toBeNull();
  });

  it("reads the graphics cards from lspci, or the kernel's list without it", () => {
    const lspci = [
      '00:02.0 "VGA compatible controller" "Intel Corporation" "Raptor Lake-S GT1 [UHD Graphics 770]" -r04 "ASUSTeK" "Device 8882"',
      '01:00.0 "VGA compatible controller" "NVIDIA Corporation" "AD106 [GeForce RTX 4060 Ti]" -ra1 "Micro-Star" "Device 5162"',
      '01:00.1 "Audio device" "NVIDIA Corporation" "AD106M High Definition Audio Controller" -ra1 "" ""',
      '00:0f.0 "VGA compatible controller" "VMware" "SVGA II Adapter" "" ""',
    ].join("\n");
    expect(parseLspci(lspci)).toEqual([
      { name: "Intel Corporation Raptor Lake-S GT1 [UHD Graphics 770]", vendor: "intel" },
      { name: "NVIDIA Corporation AD106 [GeForce RTX 4060 Ti]", vendor: "nvidia" },
    ]);
    expect(parseLspci('03:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 32 [Radeon RX 7800 XT]" "" ""')[0]?.vendor).toBe("amd");
    const drm = temp("cb-drm-");
    put(join(drm, "card0", "device", "vendor"), "0x1002\n");
    put(join(drm, "card0-DP-1", "status"), "connected\n");
    expect(sysGpus(drm)).toEqual([{ name: "AMD graphics card", vendor: "amd" }]);
  });

  it("picks Linux's encoders: NVENC (FFmpeg's before OBS 31), VAAPI for AMD and Intel, x264 without either", () => {
    const pc = (name: string, vendor: PcInfo["gpus"][number]["vendor"]): PcInfo => ({ gpus: [{ name, vendor }], cpu: "Test CPU", cores: 8, threads: 16, ramGb: 32, linux: true });
    const base = { width: 1920, height: 1080 };
    expect(recommend(pc("GeForce RTX 4060 Ti", "nvidia"), 40, 32, base)).toMatchObject({ encoderId: "obs_nvenc_h264_tex", encoderSettings: { preset: "p6" } });
    expect(recommend(pc("GeForce RTX 4060 Ti", "nvidia"), 40, 30, base)).toMatchObject({ encoderId: "ffmpeg_nvenc", encoderSettings: { preset2: "p6" } });
    expect(recommend(pc("Radeon RX 7800 XT", "amd"), 40, 32, base)).toMatchObject({ encoderId: "ffmpeg_vaapi_tex", encoderSettings: { rate_control: "CBR", keyint_sec: 2, bf: 0 } });
    expect(recommend(pc("UHD Graphics 770", "intel"), 40, 32, base).encoderId).toBe("ffmpeg_vaapi_tex");
    expect(recommend({ ...pc("", "other"), gpus: [] }, 40, 32, base).encoderId).toBe("obs_x264");
  });
});

describe("Tailscale and the panel on Linux", () => {
  it("knows when Tailscale wants this user as its operator", () => {
    expect(needsOperator("sending serve config: Access denied: serve config denied\n\nUse 'sudo tailscale funnel 3001' or 'sudo tailscale set --operator=$USER' to not require root.")).toBe(true);
    expect(needsOperator("Funnel is not enabled on your tailnet.")).toBe(false);
  });

  it("shows the words for the PC's system in help texts", () => {
    expect(forPc("Keeps running in the {{taskbar tray|tray}}.", "windows")).toBe("Keeps running in the taskbar tray.");
    expect(forPc("Keeps running in the {{taskbar tray|tray}}.", "linux")).toBe("Keeps running in the tray.");
    expect(forPc("Paste …{{\\dota 2 beta|/dota 2 beta}}", "linux")).toBe("Paste …/dota 2 beta");
  });
});
