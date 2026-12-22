import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import { isLinux, isWindows, type Program, processRunning, run } from "../util/platform.js";
import { find, loginUsers, parseVdf } from "../util/vdf.js";
import { DOTA_APP } from "./launchOption.js";

/**
 * Copies one Steam account's Dota settings to another (owner, 7 Dec 2026): Save on the account Steam is signed in to,
 * sign in to the other account in Steam, press Apply. Dota keeps its settings per account in
 * Steam\userdata\<account id>\570:
 * - remote/cfg/dotakeys_personal.lst: the hotkeys; local/cfg/user_keys_0_slot0..3.vcfg: console binds.
 * - local/cfg/user_convars_0_slot0.vcfg: game options and the chat wheel.
 * - remote/cfg/hero_grid_config.json, herobuilds.cfg (with the guides/*.build files it points to), hero_facet_config.cfg.
 * Options and binds also live in the copy Dota last synced (…_lastclouded) and in the cloud copy (remote/user_convars.vcfg,
 * LF line ends). Apply writes all three the way Dota leaves them after a sync, so Dota sees no change from the cloud and
 * Steam uploads the new files. Not copied: video.txt and machine_convars.vcfg (this PC's screen and machine), stats.
 */

const CONVARS = "local/cfg/user_convars_0_slot0.vcfg";
const KEYS = "local/cfg/user_keys_0_slot0.vcfg";
const HOTKEYS = "remote/cfg/dotakeys_personal.lst";
const BUILDS = "remote/cfg/herobuilds.cfg";

/** Each saved file and the other copies Dota keeps of it (lf: written with LF line ends, like Dota's cloud copy). */
const FILES: Array<{ file: string; copies?: Array<{ path: string; lf?: boolean }> }> = [
  { file: CONVARS, copies: [{ path: `${CONVARS}_lastclouded` }, { path: "remote/user_convars.vcfg", lf: true }] },
  { file: KEYS, copies: [{ path: `${KEYS}_lastclouded` }, { path: "remote/user_keys.vcfg", lf: true }] },
  { file: "local/cfg/user_keys_0_slot1.vcfg" },
  { file: "local/cfg/user_keys_0_slot2.vcfg" },
  { file: "local/cfg/user_keys_0_slot3.vcfg" },
  { file: HOTKEYS },
  { file: "remote/cfg/hero_grid_config.json" },
  { file: BUILDS },
  { file: "remote/cfg/hero_facet_config.cfg" },
];

/** Steam writes this once Dota has run on the account on this PC (its cloud files are here). */
const SYNCED = "remotecache.vdf";

export interface SettingsAccount {
  accountId: string;
  name: string;
}

export interface DotaSettingsView {
  steamFound: boolean;
  /** The account Steam is signed in to (the last one when Steam is closed); hasDota: Dota has run on it here. */
  current: (SettingsAccount & { hasDota: boolean }) | null;
  saved: (SettingsAccount & { at: number; files: number }) | null;
  /** The current account already has the saved settings. */
  applied: boolean;
  /** When the current account's own settings were kept, before the first Apply since the last Undo (Undo). */
  undoAt: number | null;
  dotaRunning: boolean;
}

interface Saved extends SettingsAccount {
  at: number;
  files: string[];
}

interface Backup {
  at: number;
  /** The account's own files, there before Apply (kept in the backup folder). */
  existed: string[];
  /** Files Apply created; Undo removes them. */
  created: string[];
}

export interface DotaSettingsDeps {
  /** Steam's install folder (the one with userdata), or null. */
  steamRoot: () => Promise<string | null>;
  /** Where the saved set and the backups live (data/dota-settings, shared by every channel on this PC). */
  dir: string;
  /** The names given in Settings → Dota → Your accounts (MAIN, SMURF…). */
  accountNames: () => Array<{ id: number; name: string }>;
  activity: ActivityLog;
  log: Logger;
  now?: () => number;
  running?: (program: Program) => Promise<boolean>;
  /** The account id Steam is signed in to now ("0" when signed out), or null; tests replace it. */
  activeUser?: (steamRoot: string) => Promise<string | null>;
}

/**
 * Linux: Steam keeps its registry in a file beside the install, <home>/.steam/registry.vdf, where <home> is the
 * user's home folder, or the Flatpak's or Snap's own (root …/.local/share/Steam or ~/.steam/<folder>).
 */
export function registryVdfPath(steamRoot: string, home = homedir()): string {
  const m = /^(.*)\/\.local\/share\/Steam\/?$/.exec(steamRoot) ?? /^(.*)\/\.steam\/[^/]+\/?$/.exec(steamRoot);
  return join(m?.[1] || home, ".steam", "registry.vdf");
}

/** registry.vdf → HKCU/Software/Valve/Steam/ActiveProcess/ActiveUser, written in decimal or as 0x hex. */
export function activeUserFromRegistry(text: string): string | null {
  const v = find(parseVdf(text), ["Registry", "HKCU", "Software", "Valve", "Steam", "ActiveProcess", "ActiveUser"])?.value?.trim();
  if (!v) return null;
  const n = /^0x[0-9a-f]+$/i.test(v) ? parseInt(v, 16) : /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? String(n) : null;
}

/** The 32-bit id of the account Steam is signed in to ("0" when signed out): ActiveProcess → ActiveUser. */
export async function steamActiveUser(steamRoot: string): Promise<string | null> {
  if (isLinux()) {
    try {
      return activeUserFromRegistry(readFileSync(registryVdfPath(steamRoot), "utf8"));
    } catch {
      return null;
    }
  }
  if (!isWindows()) return null;
  const { ok, out } = await run("reg", ["query", "HKCU\\Software\\Valve\\Steam\\ActiveProcess", "/v", "ActiveUser"]);
  const m = ok ? /ActiveUser\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out) : null;
  return m ? String(parseInt(m[1]!, 16)) : null;
}

/** The guide files herobuilds.cfg points to ("cloud: guides/axe_1565533766.build"). */
export function guideFiles(herobuilds: Buffer): string[] {
  const names = new Set<string>();
  for (const m of herobuilds.toString("latin1").matchAll(/cloud: guides\/([A-Za-z0-9_.-]+\.build)/g)) names.add(`remote/guides/${m[1]!}`);
  return [...names];
}

export class DotaSettingsCopy {
  private busy = false;
  private root: string | null = null;

  constructor(private readonly d: DotaSettingsDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private running(program: Program): Promise<boolean> {
    return (this.d.running ?? processRunning)(program);
  }

  private async steamRoot(): Promise<string | null> {
    this.root ??= await this.d.steamRoot();
    return this.root;
  }

  private get savedDir(): string {
    return join(this.d.dir, "saved");
  }

  private backupDir(accountId: string): string {
    return join(this.d.dir, `backup-${accountId}`);
  }

  private readJson<T>(file: string): T | null {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as T;
    } catch {
      return null;
    }
  }

  private saved(): Saved | null {
    return this.readJson<Saved>(join(this.d.dir, "saved.json"));
  }

  private backup(accountId: string): Backup | null {
    return this.readJson<Backup>(`${this.backupDir(accountId)}.json`);
  }

  /** The account Steam is signed in to; with Steam closed, the one it signed in last. */
  private async current(root: string): Promise<SettingsAccount | null> {
    let users: Array<{ accountId: string; name: string; mostRecent: boolean }> = [];
    try {
      users = loginUsers(readFileSync(join(root, "config", "loginusers.vdf"), "utf8"));
    } catch {
      /* no sign-in list: names fall back to the id */
    }
    let id: string | null;
    if (await this.running("steam")) {
      const active = await (this.d.activeUser ?? steamActiveUser)(root);
      // No registry answer (an older Steam on Linux): the account it signed in last.
      id = active === null ? (users.find((u) => u.mostRecent)?.accountId ?? null) : active !== "0" ? active : null;
    } else id = users.find((u) => u.mostRecent)?.accountId ?? null;
    if (!id) return null;
    const named = this.d.accountNames().find((a) => String(a.id) === id);
    return { accountId: id, name: named?.name || users.find((u) => u.accountId === id)?.name || id };
  }

  private base(root: string, accountId: string): string {
    return join(root, "userdata", accountId, DOTA_APP);
  }

  /** Every file Apply writes for this saved set (each saved file and Dota's other copies of it). */
  private targets(saved: Saved): string[] {
    return saved.files.flatMap((f) => [f, ...(FILES.find((x) => x.file === f)?.copies ?? []).map((c) => c.path)]);
  }

  /** The account already has every saved file as saved. */
  private same(saved: Saved, base: string): boolean {
    return saved.files.every((f) => {
      try {
        return readFileSync(join(base, f)).equals(readFileSync(join(this.savedDir, f)));
      } catch {
        return false;
      }
    });
  }

  async view(): Promise<DotaSettingsView> {
    const [root, dotaRunning] = await Promise.all([this.steamRoot(), this.running("dota2")]);
    const s = this.saved();
    const saved = s ? { accountId: s.accountId, name: s.name, at: s.at, files: s.files.length } : null;
    if (!root) return { steamFound: false, current: null, saved, applied: false, undoAt: null, dotaRunning };
    const cur = await this.current(root);
    const base = cur ? this.base(root, cur.accountId) : null;
    return {
      steamFound: true,
      current: cur && base ? { ...cur, hasDota: existsSync(join(base, SYNCED)) } : null,
      saved,
      applied: Boolean(s && cur && base && cur.accountId !== s.accountId && this.same(s, base)),
      undoAt: cur ? (this.backup(cur.accountId)?.at ?? null) : null,
      dotaRunning,
    };
  }

  private async guard<T>(fn: (root: string, account: SettingsAccount) => Promise<T> | T): Promise<T> {
    if (this.busy) throw new Error("Already working on it.");
    const root = await this.steamRoot();
    if (!root) throw new Error("StreamCamels cannot find Steam on this PC.");
    if (await this.running("dota2")) throw new Error("Close Dota first: it writes its settings when it closes.");
    const account = await this.current(root);
    if (!account) throw new Error("Steam is not signed in to an account.");
    this.busy = true;
    try {
      return await fn(root, account);
    } finally {
      this.busy = false;
    }
  }

  /** Keeps a copy of the signed-in account's Dota settings (replaces the one saved before). */
  save(): Promise<string> {
    return this.guard((root, acc) => {
      const base = this.base(root, acc.accountId);
      const files = FILES.map((f) => f.file).filter((f) => existsSync(join(base, f)));
      if (!files.includes(CONVARS) && !files.includes(HOTKEYS)) throw new Error(`${acc.name} has no Dota settings on this PC yet: open Dota once on it.`);
      if (files.includes(BUILDS)) files.push(...guideFiles(readFileSync(join(base, BUILDS))).filter((f) => existsSync(join(base, f))));
      rmSync(this.savedDir, { recursive: true, force: true });
      for (const f of files) {
        mkdirSync(dirname(join(this.savedDir, f)), { recursive: true });
        copyFileSync(join(base, f), join(this.savedDir, f));
      }
      const saved: Saved = { accountId: acc.accountId, name: acc.name, at: this.now(), files };
      mkdirSync(this.d.dir, { recursive: true });
      writeFileSync(join(this.d.dir, "saved.json"), JSON.stringify(saved, null, 2), "utf8");
      this.d.activity.add("dota", `Saved the Dota settings of ${acc.name}`, { Files: String(files.length) });
      return `Saved ${acc.name}'s Dota settings. Sign in to your other account in Steam, then press Apply.`;
    });
  }

  /** Writes the saved settings into the signed-in account, after keeping its own for Undo. */
  apply(): Promise<string> {
    return this.guard((root, acc) => {
      const saved = this.saved();
      if (!saved) throw new Error("Nothing saved yet: press Save on the account whose settings you want.");
      if (saved.accountId === acc.accountId) throw new Error(`These settings came from ${acc.name}. Sign in to your other account in Steam first.`);
      const base = this.base(root, acc.accountId);
      if (!existsSync(join(base, SYNCED))) throw new Error(`Open Dota once on ${acc.name} and close it, then press Apply.`);
      if (this.same(saved, base)) return `${acc.name} already has these settings.`;

      // Keep the account's own files: a later Undo puts them back and removes the files Apply added. After an earlier
      // Apply they are kept already, and what the account has now is not its own.
      const bak = this.backupDir(acc.accountId);
      const kept = this.backup(acc.accountId);
      if (!kept) rmSync(bak, { recursive: true, force: true });
      const backup: Backup = kept ?? { at: this.now(), existed: [], created: [] };
      const known = new Set([...backup.existed, ...backup.created]);
      const targets = this.targets(saved);
      // What is there right now, for an Apply that fails half way.
      const before = targets.map((t) => [t, existsSync(join(base, t)) ? readFileSync(join(base, t)) : null] as const);
      for (const t of targets.filter((x) => !known.has(x))) {
        if (existsSync(join(base, t))) {
          mkdirSync(dirname(join(bak, t)), { recursive: true });
          copyFileSync(join(base, t), join(bak, t));
          backup.existed.push(t);
        } else backup.created.push(t);
      }
      mkdirSync(this.d.dir, { recursive: true });
      writeFileSync(`${bak}.json`, JSON.stringify(backup, null, 2), "utf8");

      try {
        for (const f of saved.files) {
          const data = readFileSync(join(this.savedDir, f));
          const copies = FILES.find((x) => x.file === f)?.copies ?? [];
          for (const { path, lf } of [{ path: f, lf: false }, ...copies]) {
            mkdirSync(dirname(join(base, path)), { recursive: true });
            writeFileSync(join(base, path), lf ? Buffer.from(data.toString("latin1").replace(/\r\n/g, "\n"), "latin1") : data);
          }
        }
      } catch (err) {
        try {
          for (const [t, data] of before) {
            if (data) writeFileSync(join(base, t), data);
            else rmSync(join(base, t), { force: true });
          }
          if (!kept) this.forget(acc.accountId);
        } catch (undoErr) {
          this.d.log.warn({ err: undoErr }, "could not put the Dota files back after a failed Apply");
          throw new Error(`Could not write ${acc.name}'s Dota files (${(err as Error).message}). Press Undo to put back what was there.`);
        }
        throw new Error(`Could not write ${acc.name}'s Dota files (${(err as Error).message}). Nothing was changed.`);
      }
      this.d.activity.add("dota", `Applied the Dota settings of ${saved.name} to ${acc.name}`, { Files: String(saved.files.length) });
      return `${saved.name}'s settings are on ${acc.name} now. Start Dota to check; Undo puts ${acc.name}'s own back.`;
    });
  }

  /** Puts back the signed-in account's own settings, from before the first Apply. */
  undo(): Promise<string> {
    return this.guard((root, acc) => {
      const backup = this.backup(acc.accountId);
      if (!backup) throw new Error(`Nothing to undo on ${acc.name}.`);
      this.restore(this.base(root, acc.accountId), acc.accountId, backup);
      this.d.activity.add("dota", `Put back ${acc.name}'s own Dota settings`);
      return `${acc.name}'s own settings are back.`;
    });
  }

  private restore(base: string, accountId: string, backup: Backup): void {
    const bak = this.backupDir(accountId);
    for (const t of backup.existed) {
      mkdirSync(dirname(join(base, t)), { recursive: true });
      copyFileSync(join(bak, t), join(base, t));
    }
    for (const t of backup.created) rmSync(join(base, t), { force: true });
    this.forget(accountId);
  }

  /** The kept files are not needed any more. */
  private forget(accountId: string): void {
    const bak = this.backupDir(accountId);
    rmSync(bak, { recursive: true, force: true });
    rmSync(`${bak}.json`, { force: true });
  }
}
