import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { Logger } from "../logger.js";
import { type Command, outsideEnv, processRunning } from "../util/platform.js";

/** "unsupported": a system where CamelBot does not open OBS (only Windows and Linux). */
export type LaunchResult = "started" | "running" | "failed" | "not-installed" | "unsupported" | "too-soon";

/** OBS opens minimized to the tray and skips its "did not shut down properly" prompt. */
export const OBS_ARGS = ["--minimize-to-tray", "--disable-shutdown-check"];

/** What the launcher does on the PC (tests replace each). */
export interface LauncherTools {
  /** How to start OBS (null: OBS is not installed). */
  find?: () => Promise<Command | null>;
  /** Opens OBS, detached. */
  open?: (cmd: Command) => void;
  running?: () => Promise<boolean>;
}

/**
 * Starts OBS, minimized to the tray, when it is not running. CamelBot runs in the streamer's own desktop session
 * (StreamCamels or npm start), so it opens OBS itself (owner, 7 Dec 2026), on Windows and Linux.
 */
export class ObsLauncher {
  private lastLaunch = 0;
  private readonly find: () => Promise<Command | null>;
  private readonly open: (cmd: Command) => void;
  private readonly running: () => Promise<boolean>;

  constructor(
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
    private readonly platform: string = process.platform,
    tools: LauncherTools = {},
  ) {
    this.find = tools.find ?? (async () => null);
    this.open = tools.open ?? ((cmd) => openObs(cmd, this.platform));
    this.running = tools.running ?? (() => processRunning("obs"));
  }

  get supported(): boolean {
    return this.platform === "win32" || this.platform === "linux";
  }

  /** Whether OBS is on this PC. */
  async installed(): Promise<boolean> {
    if (!this.supported) return false;
    return Boolean(await this.find().catch(() => null));
  }

  async isRunning(): Promise<boolean> {
    if (!this.supported) return false;
    return this.running();
  }

  /** `force`: right after CamelBot closed OBS itself (Restart OBS), so the one-minute guard does not apply. */
  async launch(force = false): Promise<LaunchResult> {
    if (!this.supported) return "unsupported";
    if (await this.isRunning()) return "running";
    // OBS takes a few seconds to open; never start it twice.
    if (!force && this.now() - this.lastLaunch < 60_000) return "too-soon";
    const cmd = await this.find().catch(() => null);
    if (!cmd) return "not-installed";
    try {
      this.open(cmd);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, "could not open OBS");
      return "failed";
    }
    this.lastLaunch = this.now();
    this.log.info("opened OBS (minimized to the tray)");
    return "started";
  }
}

/** On Windows OBS must start in its own folder; it keeps running when CamelBot or StreamCamels stops. */
function openObs(cmd: Command, platform: string): void {
  const cwd = platform === "win32" ? dirname(cmd.file) : homedir();
  const child = spawn(cmd.file, [...cmd.args, ...OBS_ARGS], { cwd, detached: true, stdio: "ignore", windowsHide: false, env: outsideEnv() });
  child.on("error", () => undefined);
  child.unref();
}
