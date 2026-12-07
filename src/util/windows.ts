import { execFile, spawn } from "node:child_process";

/** Small Windows helpers for the one-click setup buttons. CamelBot runs in the streamer's own Windows session. */

export interface RunResult {
  ok: boolean;
  out: string;
}

export function run(file: string, args: string[], opts: { timeoutMs?: number; env?: Record<string, string> } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: opts.timeoutMs ?? 20_000, env: { ...process.env, ...opts.env } }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout}${stderr}`.trim() });
    });
  });
}

/** Runs a PowerShell script. Values go in through environment variables (CB_*), never pasted into the script text. */
export function powershell(script: string, env: Record<string, string> = {}, timeoutMs = 30_000): Promise<RunResult> {
  return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { env, timeoutMs });
}

export const isWindows = () => process.platform === "win32";

/** Is a program with this file name (e.g. "steam.exe") running in any session? */
export async function processRunning(image: string): Promise<boolean> {
  if (!isWindows()) return false;
  const { out } = await run("tasklist", ["/FI", `IMAGENAME eq ${image}`, "/NH"]);
  return out.toLowerCase().includes(image.toLowerCase());
}

/** The full path of a running program (first match), or null. */
export async function processPath(name: string): Promise<string | null> {
  if (!isWindows()) return null;
  const { ok, out } = await powershell("(Get-Process -Name $env:CB_NAME -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1).Path", { CB_NAME: name });
  return ok && out ? out.split(/\r?\n/)[0]!.trim() || null : null;
}

/** Starts a program that keeps running on its own (Steam), in its own folder. Returns an error text, or null. */
export function startProgram(exe: string, args: string[], workDir: string): Promise<string | null> {
  if (!isWindows()) return Promise.resolve("Only on Windows.");
  return new Promise((resolve) => {
    const child = spawn(exe, args, { cwd: workDir, detached: true, stdio: "ignore", windowsHide: false });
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
