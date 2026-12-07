import { execFile, spawn } from "node:child_process";
import { dirname } from "node:path";
import type { Logger } from "../logger.js";

function run(file: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 10_000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout}${stderr}` });
    });
  });
}

export type LaunchResult = "started" | "running" | "failed" | "not-installed" | "not-windows" | "too-soon";

/** OBS opens minimized to the tray and skips its "did not shut down properly" prompt. */
export const OBS_ARGS = ["--minimize-to-tray", "--disable-shutdown-check"];

/** What the launcher does on the PC (tests replace each). */
export interface LauncherTools {
  /** Where obs64.exe is (null: OBS is not installed). */
  findExe?: () => Promise<string | null>;
  /** Opens obs64.exe, detached. */
  open?: (exe: string) => void;
  running?: () => Promise<boolean>;
}

/**
 * Starts OBS, minimized to the tray, when it is not running. CamelBot runs in the streamer's own Windows session
 * (StreamCamels or npm start), so it opens obs64.exe itself (owner, 7 Dec 2026).
 */
export class ObsLauncher {
  private lastLaunch = 0;
  private readonly findExe: () => Promise<string | null>;
  private readonly open: (exe: string) => void;
  private readonly running: () => Promise<boolean>;

  constructor(
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
    private readonly platform: string = process.platform,
    tools: LauncherTools = {},
  ) {
    this.findExe = tools.findExe ?? (async () => null);
    this.open = tools.open ?? openObs;
    this.running = tools.running ?? (async () => /obs64\.exe/i.test((await run("tasklist", ["/FI", "IMAGENAME eq obs64.exe", "/NH"])).out));
  }

  /** Whether OBS is on this PC. */
  async installed(): Promise<boolean> {
    if (this.platform !== "win32") return false;
    return Boolean(await this.findExe().catch(() => null));
  }

  async isRunning(): Promise<boolean> {
    if (this.platform !== "win32") return false;
    return this.running();
  }

  async launch(): Promise<LaunchResult> {
    if (this.platform !== "win32") return "not-windows";
    if (await this.isRunning()) return "running";
    // OBS takes a few seconds to open; never start it twice.
    if (this.now() - this.lastLaunch < 60_000) return "too-soon";
    const exe = await this.findExe().catch(() => null);
    if (!exe) return "not-installed";
    try {
      this.open(exe);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, "could not open OBS");
      return "failed";
    }
    this.lastLaunch = this.now();
    this.log.info("opened OBS (minimized to the tray)");
    return "started";
  }
}

/** OBS must start in its own folder; it keeps running when CamelBot or StreamCamels stops. */
function openObs(exe: string): void {
  const child = spawn(exe, OBS_ARGS, { cwd: dirname(exe), detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => undefined);
  child.unref();
}
