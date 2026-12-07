import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import type { SecretStore, SettingsStore } from "../settings/settings.js";
import { type Command, isLinux, processPath, processRunning, run, which } from "../util/platform.js";

/** One-click OBS setup: connecting CamelBot to OBS's WebSocket server without copying the password. */

export interface WebSocketConfig {
  enabled: boolean;
  port: number;
  authRequired: boolean;
  password: string;
}

/** OBS's WebSocket server settings (plugin_config/obs-websocket/config.json, OBS 28+), from the first folder that has them. */
export function readWebSocketConfig(roots: string[]): { file: string; cfg: WebSocketConfig } | null {
  for (const root of roots) {
    const file = join(root, "plugin_config", "obs-websocket", "config.json");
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

export interface ObsHelpersDeps {
  roots: () => string[];
  settings: SettingsStore;
  secrets: SecretStore;
  activity: ActivityLog;
  log: Logger;
}

export class ObsHelpers {
  constructor(private readonly d: ObsHelpersDeps) {}

  /** Reads OBS's WebSocket settings and connects CamelBot with them. Turns the server on when OBS is closed. */
  async connect(): Promise<string> {
    const found = readWebSocketConfig(this.d.roots());
    if (!found) throw new Error("CamelBot cannot find OBS's settings on this PC. Install OBS and open it once.");
    let { cfg } = found;
    if (!cfg.enabled) {
      if (await processRunning("obs")) {
        throw new Error("OBS's WebSocket server is off. Close OBS and press again (CamelBot turns it on), or in OBS: Tools → WebSocket Server Settings → Enable.");
      }
      // OBS is closed: switch the server on with a fresh password; OBS reads this when it starts.
      const j = JSON.parse(readFileSync(found.file, "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
      j.server_enabled = true;
      j.auth_required = true;
      if (typeof j.server_password !== "string" || !j.server_password) j.server_password = randomBytes(12).toString("base64url");
      copyFileSync(found.file, `${found.file}.camelbot.bak`);
      writeFileSync(found.file, JSON.stringify(j, null, 4), "utf8");
      cfg = { enabled: true, port: Number(j.server_port) || 4455, authRequired: true, password: String(j.server_password) };
    }
    // The password goes straight into CamelBot's encrypted store; it is never shown or logged.
    if (cfg.authRequired && cfg.password) this.d.secrets.set("obsPassword", cfg.password);
    this.d.settings.update("obs", { enabled: true, host: "127.0.0.1", port: cfg.port });
    this.d.activity.add("order", `Connected to OBS's WebSocket server on port ${cfg.port} (settings read from OBS)`);
    return `Connected using OBS's own settings (port ${cfg.port}).`;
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
