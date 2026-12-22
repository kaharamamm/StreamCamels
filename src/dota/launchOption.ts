import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import { hasLaunchOption, loginUsers, withLaunchOption } from "../util/vdf.js";
import { type Command, type Program, processRunning, startProgram, waitFor, which } from "../util/platform.js";

/**
 * Dota only talks to game-state integration when Steam starts it with -gamestateintegration. That launch option lives
 * in each Steam account's userdata/<id>/config/localconfig.vdf, which Steam rewrites when it closes, so the file is
 * changed only while Steam is closed: CamelBot asks Steam to close (steam -shutdown),
 * adds the option to every account on this PC that has Dota, and opens Steam again.
 */

export const DOTA_APP = "570";
export const GSI_OPTION = "-gamestateintegration";

export interface LaunchAccount {
  accountId: string;
  name: string;
  mostRecent: boolean;
  /** true: set; false: Dota entry without it; null: this account never opened Dota here. */
  set: boolean | null;
}

export interface LaunchOptionView {
  steamFound: boolean;
  accounts: LaunchAccount[];
  /** The account Steam signed in last has the option. */
  ready: boolean;
  steamRunning: boolean;
  dotaRunning: boolean;
}

export interface LaunchOptionDeps {
  /** Steam's install folder (the one with userdata), or null. */
  steamRoot: () => Promise<string | null>;
  activity: ActivityLog;
  log: Logger;
  running?: (program: Program) => Promise<boolean>;
  /** Starts Steam (tests replace it). */
  start?: (exe: string, args: string[], dir: string) => Promise<string | null>;
}

/** How to start Steam: steam.exe on Windows; on Linux the Flatpak, the Snap or the steam command (Steam's own steam.sh last). */
export function steamCommand(root: string, platform: string = process.platform, find: (name: string) => string | null = which): Command {
  if (platform === "win32") return { file: join(root, "steam.exe"), args: [] };
  if (root.includes("/.var/app/com.valvesoftware.Steam/")) return { file: find("flatpak") ?? "flatpak", args: ["run", "com.valvesoftware.Steam"] };
  if (root.includes("/snap/steam/")) return { file: find("steam") ?? "/snap/bin/steam", args: [] };
  return { file: find("steam") ?? join(root, "steam.sh"), args: [] };
}

function localConfig(root: string, accountId: string): string {
  return join(root, "userdata", accountId, "config", "localconfig.vdf");
}

export class LaunchOption {
  private busy = false;

  constructor(private readonly d: LaunchOptionDeps) {}

  private running(program: Program): Promise<boolean> {
    return (this.d.running ?? processRunning)(program);
  }

  private accounts(root: string): LaunchAccount[] {
    let users: Array<{ accountId: string; name: string; mostRecent: boolean }> = [];
    try {
      users = loginUsers(readFileSync(join(root, "config", "loginusers.vdf"), "utf8"));
    } catch {
      /* no sign-in list: fall back to the folders */
    }
    let ids: string[] = [];
    try {
      ids = readdirSync(join(root, "userdata")).filter((x) => /^\d+$/.test(x) && x !== "0");
    } catch {
      return [];
    }
    return ids
      .filter((id) => existsSync(localConfig(root, id)))
      .map((id) => {
        const u = users.find((x) => x.accountId === id);
        let set: boolean | null = null;
        try {
          set = hasLaunchOption(readFileSync(localConfig(root, id), "utf8"), DOTA_APP, GSI_OPTION);
        } catch {
          set = null;
        }
        return { accountId: id, name: u?.name ?? id, mostRecent: u?.mostRecent ?? false, set };
      })
      .sort((a, b) => Number(b.mostRecent) - Number(a.mostRecent) || Number(b.set !== null) - Number(a.set !== null));
  }

  async view(): Promise<LaunchOptionView> {
    const root = await this.d.steamRoot();
    const accounts = root ? this.accounts(root) : [];
    const recent = accounts.find((a) => a.mostRecent);
    const [steamRunning, dotaRunning] = await Promise.all([this.running("steam"), this.running("dota2")]);
    return {
      steamFound: Boolean(root),
      accounts,
      ready: recent ? recent.set === true : accounts.some((a) => a.set === true),
      steamRunning,
      dotaRunning,
    };
  }

  /** Adds the launch option for every account here that has Dota (and the last signed-in one). */
  async apply(): Promise<string> {
    if (this.busy) throw new Error("Already working on it.");
    const root = await this.d.steamRoot();
    if (!root) throw new Error("CamelBot cannot find Steam on this PC.");
    if (await this.running("dota2")) throw new Error("Close Dota first; Steam has to restart for this.");
    this.busy = true;
    try {
      const steam = steamCommand(root);
      const wasRunning = await this.running("steam");
      if (wasRunning) {
        const err = await (this.d.start ?? startProgram)(steam.file, [...steam.args, "-shutdown"], root);
        if (err) throw new Error(`Could not ask Steam to close: ${err}`);
        const closed = await waitFor(async () => !(await this.running("steam")), 45_000, 1000);
        if (!closed) throw new Error("Steam did not close. Close it yourself (Steam → Exit), then press again.");
      }
      const changed: string[] = [];
      let failed: Error | undefined;
      try {
        for (const a of this.accounts(root)) {
          if (a.set === true || (a.set === null && !a.mostRecent)) continue;
          const file = localConfig(root, a.accountId);
          const text = readFileSync(file, "utf8");
          const next = withLaunchOption(text, DOTA_APP, GSI_OPTION);
          if (next === null) continue;
          copyFileSync(file, `${file}.camelbot.bak`);
          writeFileSync(file, next, "utf8");
          changed.push(a.name);
        }
      } catch (err) {
        // Steam was closed for this, so it opens again either way.
        failed = err as Error;
      }
      if (wasRunning) {
        const err = await (this.d.start ?? startProgram)(steam.file, steam.args, root);
        if (err) this.d.log.warn({ err }, "could not reopen Steam");
      }
      if (failed) throw new Error(`Could not change Steam's settings file (${failed.message}).`);
      if (!changed.length) return "Every Steam account here already starts Dota with -gamestateintegration.";
      this.d.activity.add("order", `Added ${GSI_OPTION} to Dota's launch options (${changed.join(", ")})`);
      return `Added for ${changed.join(", ")}.${wasRunning ? " Steam is opening again." : ""}`;
    } finally {
      this.busy = false;
    }
  }
}
