import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect as tcpConnect } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import type { SecretStore, SettingsStore } from "../settings/settings.js";
import { closeProgram, type Command, isLinux, isWindows, powershell, processPath, processRunning, run, waitFor, which } from "../util/platform.js";
import { Ini } from "./ini.js";

/** One-click OBS setup: connecting CamelBot to OBS's WebSocket server without copying the password. */

export interface WebSocketConfig {
  enabled: boolean;
  port: number;
  authRequired: boolean;
  password: string;
}

/**
 * Where OBS keeps its WebSocket server's settings (read in obs-websocket's source, 8 Dec 2026): OBS 30.2 and newer in
 * plugin_config/obs-websocket/config.json, OBS 28 to 30.1 in the [OBSWebSocket] section of global.ini. OBS 30.2 and
 * newer move that section's values into config.json on their first start.
 */
export type WebSocketFormat = "json" | "ini";

export interface FoundConfig {
  file: string;
  format: WebSocketFormat;
  cfg: WebSocketConfig;
}

/** OBS's WebSocket server settings file inside one of OBS's settings folders (OBS 30.2 and newer). */
export const websocketFile = (root: string): string => join(root, "plugin_config", "obs-websocket", "config.json");
/** OBS's own settings file; OBS 28 to 30.1 keep the WebSocket server's settings in it. */
export const globalIniFile = (root: string): string => join(root, "global.ini");
const INI_SECTION = "OBSWebSocket";
const INI_KEYS = ["FirstLoad", "ServerEnabled", "ServerPort", "AuthRequired", "ServerPassword"];

const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
/** libobs writes \ as \\ and line breaks as \r and \n in its INI files (config-file.c), and reads them back. */
const iniUnescape = (value: string): string => value.replace(/\\([\\rn])/g, (_m, c: string) => (c === "r" ? "\r" : c === "n" ? "\n" : "\\"));
const iniEscape = (value: string): string => value.replace(/\\/g, "\\\\").replace(/\r/g, "\\r").replace(/\n/g, "\\n");
const newPassword = (): string => randomBytes(12).toString("base64url");
/** A JSON object, or null (unreadable: OBS would use its defaults too). Its error text could quote the password. */
const parseObject = (text: string | null): Record<string, unknown> | null => {
  try {
    const j: unknown = text === null ? null : JSON.parse(stripBom(text));
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

function readJsonConfig(root: string): FoundConfig | null {
  const file = websocketFile(root);
  if (!existsSync(file)) return null;
  try {
    const j = JSON.parse(stripBom(readFileSync(file, "utf8"))) as Record<string, unknown>;
    return {
      file,
      format: "json",
      cfg: {
        enabled: j.server_enabled === true,
        port: Number(j.server_port) || 4455,
        authRequired: j.auth_required !== false,
        password: typeof j.server_password === "string" ? j.server_password : "",
      },
    };
  } catch {
    return null;
  }
}

function readIniConfig(root: string): FoundConfig | null {
  const file = globalIniFile(root);
  if (!existsSync(file)) return null;
  try {
    const ini = Ini.parse(readFileSync(file, "utf8"));
    const get = (key: string) => {
      const v = ini.get(INI_SECTION, key);
      return v === undefined ? undefined : iniUnescape(v);
    };
    // OBS 30.2 and newer empty the section when they move its values into config.json.
    if (!INI_KEYS.some((key) => get(key) !== undefined)) return null;
    return {
      file,
      format: "ini",
      // A missing key is obs-websocket's default: server off, port 4455, password required.
      cfg: { enabled: get("ServerEnabled") === "true", port: Number(get("ServerPort")) || 4455, authRequired: get("AuthRequired") !== "false", password: get("ServerPassword") ?? "" },
    };
  } catch {
    return null;
  }
}

/**
 * OBS's WebSocket server settings, from the first folder that has them. Within a folder global.ini's section counts
 * first, as in OBS itself: OBS 28 to 30.1 read only it, and OBS 30.2 and newer take its values over config.json's
 * (then move them into config.json and empty the section).
 */
export function readWebSocketConfig(roots: string[]): FoundConfig | null {
  for (const root of roots) {
    const found = readIniConfig(root) ?? readJsonConfig(root);
    if (found) return found;
  }
  return null;
}

/**
 * Where this OBS (its version, as its program reports it) keeps the server's settings; "none": OBS before 28 has no
 * WebSocket server built in; null: no version in the text.
 */
export function formatForVersion(version: string): WebSocketFormat | "none" | null {
  const m = /(\d+)\.(\d+)/.exec(version);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  if (major < 28) return "none";
  return major > 30 || (major === 30 && minor >= 2) ? "json" : "ini";
}

export const OBS_FLATPAK = "com.obsproject.Studio";

/**
 * Linux: the running OBS (a Flatpak's runs from /app inside its sandbox), the obs command (apt or the OBS PPA), or the
 * Flatpak installed for the whole PC or for this user.
 */
export function linuxObsCommand(runningPath: string | null, find: (name: string) => string | null = which, home = homedir(), exists: (path: string) => boolean = existsSync): Command | null {
  const flatpak = (): Command | null => {
    const installed = [join("/var/lib/flatpak/app", OBS_FLATPAK), join(home, ".local", "share", "flatpak", "app", OBS_FLATPAK)].some(exists);
    const bin = find("flatpak");
    return installed && bin ? { file: bin, args: ["run", OBS_FLATPAK] } : null;
  };
  if (runningPath?.startsWith("/app/")) return flatpak();
  if (runningPath && exists(runningPath)) return { file: runningPath, args: [] };
  const obs = find("obs");
  return obs ? { file: obs, args: [] } : flatpak();
}

/** The settings folder of the OBS that CamelBot starts: the Flatpak's for the Flatpak, otherwise the usual one. */
export function launchRoot(cmd: Command | null, candidates: string[]): string | null {
  const flatpak = cmd?.args.includes(OBS_FLATPAK) ?? false;
  return candidates.find((root) => root.includes(OBS_FLATPAK) === flatpak) ?? candidates[0] ?? null;
}

/**
 * OBS's WebSocket settings (config.json) with the server on and a password (a fresh one when there is none). With no
 * settings yet (OBS never opened), a complete file: OBS keeps it on its first start instead of making its own with the
 * server off.
 */
export function serverOn(current: Record<string, unknown> | null, password: () => string = newPassword): Record<string, unknown> {
  const j: Record<string, unknown> = current ? { ...current } : { first_load: false, alerts_enabled: false, server_port: 4455 };
  j.server_enabled = true;
  j.auth_required = true;
  if (typeof j.server_password !== "string" || !j.server_password) j.server_password = password();
  return j;
}

/** The same in global.ini's [OBSWebSocket] section (OBS 28 to 30.1); the rest of the file stays as it is. */
export function iniServerOn(text: string | null, password: () => string = newPassword): { text: string; cfg: WebSocketConfig } {
  const ini = Ini.parse(text ?? "");
  const current = ini.get(INI_SECTION, "ServerPassword");
  const pass = (current === undefined ? "" : iniUnescape(current)).trim() || password();
  const port = Number(ini.get(INI_SECTION, "ServerPort")?.trim()) || 4455;
  ini.set(INI_SECTION, "FirstLoad", "false").set(INI_SECTION, "ServerEnabled", "true").set(INI_SECTION, "AuthRequired", "true").set(INI_SECTION, "ServerPassword", iniEscape(pass));
  return { text: ini.toString(), cfg: { enabled: true, port, authRequired: true, password: pass } };
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
/** Does CamelBot talk to an OBS on this PC (whose settings it can read and change)? */
export const isLocalHost = (host: string): boolean => LOCAL_HOSTS.has(host.trim().toLowerCase());

/** Find OBS met an open OBS whose server is off; the panel offers Restart OBS (issue #1). */
export class ObsServerOffError extends Error {
  readonly code = "obs-server-off";
  constructor() {
    super(
      "OBS is open, but its WebSocket server is off, so CamelBot cannot reach it. OBS may be running in the tray. Restart OBS turns the server on; or in OBS: Tools → WebSocket Server Settings → Enable WebSocket server, then press Find OBS.",
    );
  }
}

/** What the helpers do on the PC (tests replace each). */
export interface ObsHelperTools {
  running?: () => Promise<boolean>;
  /** Asks OBS to close as its own close button does; an error text, or null. */
  close?: () => Promise<string | null>;
  /** Waits until OBS has closed (false: it is still open after the wait). */
  waitClosed?: () => Promise<boolean>;
  command?: () => Promise<Command | null>;
  /** OBS's version as its program reports it ("33.0.3", "OBS Studio - 30.0.2"), or null. */
  version?: (cmd: Command) => Promise<string | null>;
  /** Whether something answers on this port of this PC (OBS's WebSocket server). */
  listening?: (port: number) => Promise<boolean>;
}

export interface ObsHelpersDeps {
  /** Every place OBS keeps its settings, whether or not OBS has been opened yet. */
  roots: () => string[];
  settings: SettingsStore;
  secrets: SecretStore;
  activity: ActivityLog;
  log: Logger;
  /** The streamer is live on Kick: CamelBot never closes OBS then. */
  isLive?: () => boolean;
  /** Opens OBS (minimized to the tray), even right after an earlier start. */
  launch?: () => Promise<string>;
  tools?: ObsHelperTools;
}

/** Windows: the version in obs64.exe; Linux: `obs --version` (also through the Flatpak). */
async function readObsVersion(cmd: Command): Promise<string | null> {
  if (isWindows()) {
    const r = await powershell("(Get-Item -LiteralPath $env:CB_OBS_EXE).VersionInfo.FileVersion", { CB_OBS_EXE: cmd.file }, 15_000);
    return r.ok && r.out ? r.out : null;
  }
  const r = await run(cmd.file, [...cmd.args, "--version"], { timeoutMs: 15_000 });
  return r.ok ? r.out : null;
}

/** Asked every second for up to 15 seconds: OBS opens its server only once it has loaded (the panel waits as long). */
function portAnswers(port: number): Promise<boolean> {
  const once = () =>
    new Promise<boolean>((resolve) => {
      const socket = tcpConnect({ host: "127.0.0.1", port });
      const done = (ok: boolean) => {
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(1000, () => done(false));
      socket.once("connect", () => done(true));
      socket.once("error", () => done(false));
    });
  return waitFor(once, 15_000, 1000);
}

export class ObsHelpers {
  private readonly running: () => Promise<boolean>;
  private readonly close: () => Promise<string | null>;
  private readonly waitClosed: () => Promise<boolean>;
  private readonly command: () => Promise<Command | null>;
  private readonly version: (cmd: Command) => Promise<string | null>;
  private readonly listening: (port: number) => Promise<boolean>;
  /** The settings folder of this PC's OBS once known: on Linux another OBS (apt or Flatpak) may have left its own. */
  private known: string | null = null;
  /** How OBS last started: a copy found only while it runs (not installed, e.g. OBS's ZIP) opens again after Restart OBS. */
  private lastCommand: Command | null = null;

  constructor(private readonly d: ObsHelpersDeps) {
    const t = d.tools ?? {};
    this.running = t.running ?? (() => processRunning("obs"));
    this.close = t.close ?? (() => closeProgram("obs"));
    this.waitClosed = t.waitClosed ?? (() => waitFor(async () => !(await this.running()), 20_000));
    this.command = t.command ?? (() => this.obsCommand());
    this.version = t.version ?? readObsVersion;
    this.listening = t.listening ?? portAnswers;
  }

  /** How OBS starts, its settings folder, and the folders to read: only that one once OBS is known. */
  private async locate(): Promise<{ cmd: Command | null; target: string | null; search: string[] }> {
    const cmd = await this.command().catch(() => null);
    const roots = this.d.roots();
    const target = launchRoot(cmd, roots);
    if (cmd) this.known = target;
    return { cmd, target, search: cmd && target ? [target] : roots };
  }

  /**
   * Find OBS: reads OBS's WebSocket settings and connects CamelBot with them. While OBS is closed it turns the server
   * on, writing OBS's settings itself when OBS has never been opened; OBS reads them when it starts.
   */
  async connect(): Promise<string> {
    const { cmd, target, search } = await this.locate();
    const found = readWebSocketConfig(search);
    // Asked after looking OBS up, before CamelBot may change OBS's settings.
    const running = await this.running();
    if (found?.cfg.enabled) {
      // An OBS that started before its server was turned on in its settings has nothing answering.
      if (running && !(await this.listening(found.cfg.port))) throw new ObsServerOffError();
      return this.use(found.cfg, false);
    }
    if (running) {
      if (found) throw new ObsServerOffError();
      throw new Error("CamelBot cannot find this OBS's WebSocket settings (OBS 28 and newer have them). In OBS: Tools → WebSocket Server Settings → Enable WebSocket server, then type its port and password in Settings → OBS.");
    }
    if (!found && !cmd) throw new Error("OBS is not on this PC. Press Download OBS, install it, then press Find OBS again.");
    // OBS is closed: switch the server on where this OBS reads it when it starts. Never opened: its version decides.
    let format = found?.format;
    if (!format) {
      const version = cmd ? await this.version(cmd).catch(() => null) : null;
      const fits = version ? formatForVersion(version) : null;
      if (fits === null) throw new Error("CamelBot cannot tell which OBS version this is, so it leaves OBS's settings alone. Open OBS once and close it, then press Find OBS again.");
      if (fits === "none") throw new Error("This OBS is older than OBS 28, which has no WebSocket server built in. Update OBS (Download OBS), then press Find OBS again.");
      // Asking the version takes a moment: an OBS opened meanwhile has already read its settings.
      if (await this.running()) throw new Error("OBS was opened while CamelBot was getting it ready. Press Find OBS again.");
      format = fits;
    }
    const file = found?.file ?? (target ? (format === "json" ? websocketFile(target) : globalIniFile(target)) : null);
    if (!file) throw new Error("CamelBot cannot find OBS's settings folder on this PC.");
    const existed = existsSync(file);
    const current = existed ? readFileSync(file, "utf8") : null;
    if (existed) copyFileSync(file, `${file}.camelbot.bak`);
    else mkdirSync(dirname(file), { recursive: true });
    let cfg: WebSocketConfig;
    if (format === "json") {
      const j = serverOn(parseObject(current));
      writeFileSync(file, JSON.stringify(j, null, 4), "utf8");
      cfg = { enabled: true, port: Number(j.server_port) || 4455, authRequired: true, password: String(j.server_password) };
    } else {
      const ini = iniServerOn(current);
      writeFileSync(file, ini.text, "utf8");
      cfg = ini.cfg;
    }
    this.d.log.info({ created: !existed, format }, "turned on OBS's WebSocket server");
    return this.use(cfg, true);
  }

  /** The password goes straight into CamelBot's encrypted store; it is never shown or logged. */
  private use(cfg: WebSocketConfig, turnedOn: boolean): string {
    const password = cfg.password.trim();
    const before = { port: this.d.settings.get().obs.port, password: this.d.secrets.get("obsPassword") };
    if (cfg.authRequired && password) this.d.secrets.set("obsPassword", password);
    this.d.settings.update("obs", { enabled: true, host: "127.0.0.1", port: cfg.port });
    if (turnedOn || before.port !== cfg.port || (cfg.authRequired && password && before.password !== password)) {
      this.d.activity.add("order", `${turnedOn ? "Turned on OBS's WebSocket server and connected" : "Connected"} to it on port ${cfg.port} (settings read from OBS)`);
    }
    return turnedOn ? `OBS's WebSocket server is on (port ${cfg.port}); CamelBot connects when OBS is open.` : `Connected using OBS's own settings (port ${cfg.port}).`;
  }

  /**
   * After a failed connection: takes the port and password from OBS's own settings on this PC when they differ from
   * CamelBot's (OBS opened before StreamCamels, a new OBS, or a changed password). True when something changed; the
   * OBS link then connects again by itself.
   */
  sync(): boolean {
    const o = this.d.settings.get().obs;
    if (!o.enabled || !isLocalHost(o.host)) return false;
    const roots = this.d.roots();
    // Linux with two OBS folders: look again which OBS runs (apt or Flatpak), so the next try reads only its folder.
    if (roots.length > 1) void this.locate();
    const found = readWebSocketConfig(this.known ? [this.known] : roots);
    if (!found?.cfg.enabled) return false;
    const { cfg } = found;
    const password = cfg.password.trim();
    // OBS wants a password but has none CamelBot can use: nothing to take (and no endless retrying).
    if (cfg.authRequired && !password) return false;
    const samePassword = !cfg.authRequired || this.d.secrets.get("obsPassword") === password;
    if (o.port === cfg.port && samePassword) return false;
    this.use(cfg, false);
    return true;
  }

  /**
   * Before CamelBot opens OBS (at start, Open OBS, the tray): the WebSocket server on, so CamelBot connects as soon as
   * OBS is up, also on OBS's very first start (issue #1). Quiet: a problem only goes to the log.
   */
  async prepareLaunch(): Promise<void> {
    const o = this.d.settings.get().obs;
    if (!o.enabled || !isLocalHost(o.host)) return;
    try {
      if (await this.running()) {
        if (this.d.roots().length > 1) await this.locate();
        return;
      }
      await this.connect();
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "could not turn on OBS's WebSocket server before opening OBS");
    }
  }

  /**
   * Restart OBS (offered when Find OBS meets an open OBS with its server off): closes OBS the way its own close does
   * (OBS asks first while it streams or records), turns the server on and opens OBS again. Never while live on Kick,
   * and only when CamelBot knows how to open this OBS again.
   */
  async restart(): Promise<string> {
    if (this.d.isLive?.()) {
      throw new Error("You are live on Kick, so CamelBot does not close OBS now. After the stream press Restart OBS again, or in OBS: Tools → WebSocket Server Settings → Enable WebSocket server.");
    }
    if (!(await this.command().catch(() => null))) {
      throw new Error("CamelBot cannot find OBS's program to open it again, so it leaves OBS open. In OBS: Tools → WebSocket Server Settings → Enable WebSocket server, then press Find OBS.");
    }
    if (await this.running()) {
      const failed = await this.close();
      if (failed) throw new Error(`OBS did not close (${failed}). Close it yourself, also from its tray icon, then press Find OBS.`);
      if (!(await this.waitClosed())) {
        throw new Error("OBS did not close. If it asks something (for example whether to stop a recording), answer it; or close OBS yourself, also from its tray icon, then press Find OBS.");
      }
    }
    let message: string;
    try {
      message = await this.connect();
    } catch (err) {
      // OBS is closed now: open it again before saying what went wrong.
      const opened = this.d.launch ? await this.d.launch().catch(() => "failed") : "not opened";
      throw new Error(`${(err as Error).message}${opened === "started" ? " OBS was opened again." : ""}`);
    }
    const result = this.d.launch ? await this.d.launch() : "not opened";
    this.d.activity.add("obs", "Restarted OBS with its WebSocket server on");
    return result === "started" ? "OBS restarted with its WebSocket server on; CamelBot connects in a few seconds." : `${message} Open OBS to connect.`;
  }

  /** How to start OBS: obs64.exe on Windows; on Linux the obs command or the Flatpak. */
  async obsCommand(): Promise<Command | null> {
    const cmd = await this.findObs();
    if (cmd) this.lastCommand = cmd;
    return cmd ?? (this.lastCommand && existsSync(this.lastCommand.file) ? this.lastCommand : null);
  }

  private async findObs(): Promise<Command | null> {
    if (isLinux()) return linuxObsCommand(await processPath("obs"));
    const runningPath = await processPath("obs");
    if (runningPath) return { file: runningPath, args: [] };
    const reg = await run("reg", ["query", "HKLM\\SOFTWARE\\OBS Studio", "/ve"]);
    const m = /REG_SZ\s+(.+)/.exec(reg.out);
    const candidates = [
      m?.[1] ? join(m[1].trim(), "bin", "64bit", "obs64.exe") : "",
      "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe",
      "C:\\Program Files (x86)\\obs-studio\\bin\\64bit\\obs64.exe",
    ];
    const exe = candidates.find((c) => c && existsSync(c));
    return exe ? { file: exe, args: [] } : null;
  }
}
