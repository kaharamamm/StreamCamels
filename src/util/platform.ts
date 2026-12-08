import { execFile, spawn } from "node:child_process";
import { accessSync, constants, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * Small helpers for the one-click setup buttons, on Windows and Linux (Ubuntu, Mint, Pop!_OS: owner, 7 Dec 2026).
 * CamelBot runs in the streamer's own desktop session.
 */

export interface RunResult {
  ok: boolean;
  out: string;
}

/**
 * The environment for programs CamelBot starts. Inside the Linux AppImage it leaves out the AppImage's own folders and
 * names (APPDIR…): Steam, OBS or Tailscale would otherwise load the AppImage's libraries instead of their own.
 */
export function outsideEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const dir = env.APPDIR;
  if (!dir) return env;
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || ["APPDIR", "APPIMAGE", "ARGV0", "OWD"].includes(k)) continue;
    if (!/(PATH|_DIRS?|PERLLIB)$/.test(k)) {
      out[k] = v;
      continue;
    }
    const kept = v.split(":").filter((p) => p && !p.startsWith(dir));
    if (kept.length) out[k] = kept.join(":");
  }
  return out;
}

export function run(file: string, args: string[], opts: { timeoutMs?: number; env?: Record<string, string> } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: opts.timeoutMs ?? 20_000, env: { ...outsideEnv(), ...opts.env } }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout}${stderr}`.trim() });
    });
  });
}

/** Runs a PowerShell script. Values go in through environment variables (CB_*), never pasted into the script text. */
export function powershell(script: string, env: Record<string, string> = {}, timeoutMs = 30_000): Promise<RunResult> {
  return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { env, timeoutMs });
}

export const isWindows = () => process.platform === "win32";
export const isLinux = () => process.platform === "linux";

/** A program to start: the file and the arguments that come before CamelBot's own (flatpak run <app>). */
export interface Command {
  file: string;
  args: string[];
}

/** The programs CamelBot watches, by the name their process has on each system. */
export type Program = "steam" | "dota2" | "obs";
const IMAGES: Record<Program, { win32: string; linux: string }> = {
  steam: { win32: "steam.exe", linux: "steam" },
  dota2: { win32: "dota2.exe", linux: "dota2" },
  obs: { win32: "obs64.exe", linux: "obs" },
};

/** Linux: the ids of running processes with this name (/proc/<pid>/comm), Flatpak and Steam-runtime ones included. */
export function linuxPids(name: string, proc = "/proc"): string[] {
  let entries: string[];
  try {
    entries = readdirSync(proc);
  } catch {
    return [];
  }
  const pids: string[] = [];
  for (const pid of entries) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (readFileSync(join(proc, pid, "comm"), "utf8").trim() === name) pids.push(pid);
    } catch {
      /* it ended meanwhile */
    }
  }
  return pids;
}

/** Is this program running in any session? */
export async function processRunning(program: Program): Promise<boolean> {
  if (isLinux()) return linuxPids(IMAGES[program].linux).length > 0;
  if (!isWindows()) return false;
  const image = IMAGES[program].win32;
  const { out } = await run("tasklist", ["/FI", `IMAGENAME eq ${image}`, "/NH"]);
  return out.toLowerCase().includes(image.toLowerCase());
}

/** The full path of the running program (first match), or null. A Flatpak's path is inside its sandbox (/app/…). */
export async function processPath(program: Program): Promise<string | null> {
  if (isLinux()) {
    for (const pid of linuxPids(IMAGES[program].linux)) {
      try {
        return readlinkSync(join("/proc", pid, "exe"));
      } catch {
        /* someone else's process */
      }
    }
    return null;
  }
  if (!isWindows()) return null;
  const name = IMAGES[program].win32.replace(/\.exe$/i, "");
  const { ok, out } = await powershell("(Get-Process -Name $env:CB_NAME -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1).Path", { CB_NAME: name });
  return ok && out ? out.split(/\r?\n/)[0]!.trim() || null : null;
}

/**
 * Asks a program to close the way its own close button does; never forced. Windows sends its windows a close message
 * (taskkill without /F); Linux sends SIGINT, which OBS (since 29.1) answers by saving and closing its window, so it
 * still asks first while it streams or records. Returns an error text, or null.
 */
export async function closeProgram(program: Program): Promise<string | null> {
  if (isLinux()) {
    for (const pid of linuxPids(IMAGES[program].linux)) {
      try {
        process.kill(Number(pid), "SIGINT");
      } catch {
        /* it ended meanwhile, or belongs to someone else */
      }
    }
    return null;
  }
  if (!isWindows()) return "Only on Windows and Linux.";
  const r = await run("taskkill", ["/IM", IMAGES[program].win32]);
  return r.ok ? null : r.out || "taskkill failed";
}

/** Linux: where a command on PATH is (the desktop session's PATH, plus the folders Ubuntu puts programs in), or null. */
export function which(name: string, path = process.env.PATH ?? ""): string | null {
  const dirs = [...path.split(delimiter), "/usr/bin", "/usr/games", "/usr/local/bin", "/snap/bin", "/var/lib/flatpak/exports/bin"];
  for (const dir of dirs) {
    if (!dir) continue;
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** Starts a program that keeps running on its own (Steam), in its own folder. Returns an error text, or null. */
export function startProgram(exe: string, args: string[], workDir: string): Promise<string | null> {
  if (!isWindows() && !isLinux()) return Promise.resolve("Only on Windows and Linux.");
  return new Promise((resolve) => {
    const child = spawn(exe, args, { cwd: workDir, detached: true, stdio: "ignore", windowsHide: false, env: outsideEnv() });
    child.once("error", (err) => resolve(err.message));
    child.once("spawn", () => {
      child.unref();
      resolve(null);
    });
  });
}

/** Waits until `check` is true or the time runs out. */
export async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs: number, stepMs = 500): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
