import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import type { SecretStore, SettingsStore } from "../settings/settings.js";
import { closeProgram, type Command, isLinux, processPath, processRunning, run, waitFor, which } from "../util/platform.js";

/** One-click OBS setup: connecting CamelBot to OBS's WebSocket server without copying the password. */

export interface WebSocketConfig {
  enabled: boolean;
  port: number;
  authRequired: boolean;
  password: string;
}

/** OBS's WebSocket server settings (plugin_config/obs-websocket/config.json, OBS 30+), from the first folder that has them. */
export function readWebSocketConfig(roots: string[]): { file: string; cfg: WebSocketConfig } | null {
  for (const root of roots) {
    const file = websocketFile(root);
    if (!existsSync(file)) continue;
    try {
      const j = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
      return {
        file,
        cfg: {
          enabled: j.server_enabled === true,
          port: Number(j.server_port) || 4455,
          authRequired: j.auth_required !== false,
          password: typeof j.server_password === "string" ? j.server_password : "",
        },
      };
    } catch {
      /* unreadable: try the next folder */
    }
  }
  return null;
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

/** OBS's WebSocket server settings file inside one of OBS's settings folders. */
export const websocketFile = (root: string): string => join(root, "plugin_config", "obs-websocket", "config.json");

/** The settings folder of the OBS that CamelBot starts: the Flatpak's for the Flatpak, otherwise the usual one. */
export function launchRoot(cmd: Command | null, candidates: string[]): string | null {
  const flatpak = cmd?.args.includes(OBS_FLATPAK) ?? false;
  return candidates.find((root) => root.includes(OBS_FLATPAK) === flatpak) ?? candidates[0] ?? null;
}

/**
 * OBS's WebSocket settings with the server on and a password (a fresh one when there is none). With no settings yet
 * (OBS never opened), a complete file: OBS keeps it on its first start instead of making its own with the server off.
 */
export function serverOn(current: Record<string, unknown> | null, password: () => string = () => randomBytes(12).toString("base64url")): Record<string, unknown> {
  const j: Record<string, unknown> = current ? { ...current } : { first_load: false, alerts_enabled: false, server_port: 4455 };
  j.server_enabled = true;
  j.auth_required = true;
  if (typeof j.server_password !== "string" || !j.server_password) j.server_password = password();
  return j;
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

export class ObsHelpers {
  private readonly running: () => Promise<boolean>;
  private readonly close: () => Promise<string | null>;
  private readonly waitClosed: () => Promise<boolean>;
  private readonly command: () => Promise<Command | null>;

  constructor(private readonly d: ObsHelpersDeps) {
    const t = d.tools ?? {};
    this.running = t.running ?? (() => processRunning("obs"));
    this.close = t.close ?? (() => closeProgram("obs"));
    this.waitClosed = t.waitClosed ?? (() => waitFor(async () => !(await this.running()), 20_000));
    this.command = t.command ?? (() => this.obsCommand());
  }

  /**
   * Find OBS: reads OBS's WebSocket settings and connects CamelBot with them. While OBS is closed it turns the server
   * on, writing OBS's settings file itself when OBS has never been opened; OBS reads it when it starts.
   */
  async connect(): Promise<string> {
    const running = await this.running();
    const cmd = await this.command().catch(() => null);
    const roots = this.d.roots();
    const target = launchRoot(cmd, roots);
    const found = readWebSocketConfig(target ? [target, ...roots.filter((r) => r !== target)] : roots);
    if (found?.cfg.enabled) return this.use(found.cfg, false);
    if (running) {
      if (found) throw new ObsServerOffError();
      throw new Error("CamelBot cannot read this OBS's WebSocket settings (it needs OBS 30 or newer). In OBS: Tools → WebSocket Server Settings → Enable WebSocket server, then type its port and password in Settings → OBS.");
    }
    if (!found && !cmd) throw new Error("OBS is not on this PC. Press Download OBS, install it, then press Find OBS again.");
    const file = found?.file ?? (target ? websocketFile(target) : null);
    if (!file) throw new Error("CamelBot cannot find OBS's settings folder on this PC.");
    // OBS is closed: switch the server on; OBS reads this when it starts.
    const current = found ? (JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as Record<string, unknown>) : null;
    const j = serverOn(current);
    if (found) copyFileSync(file, `${file}.camelbot.bak`);
    else mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(j, null, 4), "utf8");
    this.d.log.info({ created: !found }, "turned on OBS's WebSocket server");
    return this.use({ enabled: true, port: Number(j.server_port) || 4455, authRequired: true, password: String(j.server_password) }, true);
  }

  /** The password goes straight into CamelBot's encrypted store; it is never shown or logged. */
  private use(cfg: WebSocketConfig, turnedOn: boolean): string {
    const before = { port: this.d.settings.get().obs.port, password: this.d.secrets.get("obsPassword") };
    if (cfg.authRequired && cfg.password) this.d.secrets.set("obsPassword", cfg.password);
    this.d.settings.update("obs", { enabled: true, host: "127.0.0.1", port: cfg.port });
    if (turnedOn || before.port !== cfg.port || (cfg.authRequired && before.password !== cfg.password)) {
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
    const found = readWebSocketConfig(this.d.roots());
    if (!found?.cfg.enabled) return false;
    const { cfg } = found;
    const samePassword = !cfg.authRequired || this.d.secrets.get("obsPassword") === cfg.password;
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
      if (await this.running()) return;
      await this.connect();
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "could not turn on OBS's WebSocket server before opening OBS");
    }
  }

  /**
   * Restart OBS (offered when Find OBS meets an open OBS with its server off): closes OBS the way its own close does
   * (OBS asks first while it streams or records), turns the server on and opens OBS again. Never while live on Kick.
   */
  async restart(): Promise<string> {
    if (this.d.isLive?.()) {
      throw new Error("You are live on Kick, so CamelBot does not close OBS now. After the stream press Restart OBS again, or in OBS: Tools → WebSocket Server Settings → Enable WebSocket server.");
    }
    if (await this.running()) {
      const failed = await this.close();
      if (failed) throw new Error(`OBS did not close (${failed}). Close it yourself, also from its tray icon, then press Find OBS.`);
      if (!(await this.waitClosed())) {
        throw new Error("OBS did not close. If it asks something (for example whether to stop a recording), answer it; or close OBS yourself, also from its tray icon, then press Find OBS.");
      }
    }
    const message = await this.connect();
    const result = this.d.launch ? await this.d.launch() : "not opened";
    this.d.activity.add("obs", "Restarted OBS with its WebSocket server on");
    return result === "started" ? "OBS restarted with its WebSocket server on; CamelBot connects in a few seconds." : `${message} Open OBS to connect.`;
  }

  /** How to start OBS: obs64.exe on Windows; on Linux the obs command or the Flatpak. */
  async obsCommand(): Promise<Command | null> {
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
