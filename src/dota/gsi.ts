import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fromSteam64 } from "./ids.js";

/**
 * Dota 2 Game State Integration: Dota itself posts live game data to CamelBot (needs the launch option
 * -gamestateintegration and a config file in game/dota/cfg/gamestate_integration). While playing, it describes only
 * the streamer and their hero; other players appear only when spectating.
 */
export interface GsiSnapshot {
  token: string | null;
  accountId: number | null;
  playerName: string | null;
  /** "playing", "menu", … */
  activity: string | null;
  matchId: string | null;
  gameState: string | null;
  gameTime: number | null;
  winTeam: string | null;
  team: string | null;
  hero: string | null;
  heroAlive: boolean | null;
  kills: number;
  deaths: number;
  assists: number;
  killStreak: number;
  events: Array<{ type: string; team: string | null; killedByTeam: string | null; gameTime: number | null }>;
  /** True when this is a spectator's view (several players). */
  spectating: boolean;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);

export function parseGsi(body: unknown): GsiSnapshot {
  const b = (body ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const player = (b.player ?? {}) as Record<string, unknown>;
  const map = (b.map ?? {}) as Record<string, unknown>;
  const hero = (b.hero ?? {}) as Record<string, unknown>;
  // A spectator gets players keyed by team ("team2": {"player0": …}); a player gets one flat object.
  const spectating = Object.keys(player).some((k) => /^team\d$/.test(k));
  const accountId = spectating ? null : (Number(str(player.accountid)) || (str(player.steamid) ? fromSteam64(str(player.steamid) as string) : null)) || null;
  const events = Array.isArray(b.events) ? (b.events as Array<Record<string, unknown>>) : [];
  return {
    token: str((b.auth as Record<string, unknown> | undefined)?.token),
    accountId,
    playerName: spectating ? null : str(player.name),
    activity: spectating ? "spectating" : str(player.activity),
    matchId: str(map.matchid),
    gameState: str(map.game_state),
    gameTime: map.game_time === undefined ? null : num(map.game_time),
    winTeam: str(map.win_team),
    team: spectating ? null : str(player.team_name),
    hero: spectating ? null : str(hero.name),
    heroAlive: typeof hero.alive === "boolean" ? hero.alive : null,
    kills: spectating ? 0 : num(player.kills),
    deaths: spectating ? 0 : num(player.deaths),
    assists: spectating ? 0 : num(player.assists),
    killStreak: spectating ? 0 : num(player.kill_streak),
    events: events.map((e) => ({ type: String(e.event_type ?? ""), team: str(e.team), killedByTeam: str(e.killed_by_team), gameTime: e.game_time === undefined ? null : num(e.game_time) })),
    spectating,
  };
}

const run = promisify(execFile);
const CONFIG_NAME = "gamestate_integration_camelbot.cfg";

/**
 * Linux: where Steam keeps itself for Valve's package, Ubuntu's package (debian-installation), the Flatpak or the Snap
 * (~/.steam/steam links to the one in use).
 */
export function linuxSteamPlaces(home = homedir()): string[] {
  return [
    join(home, ".steam", "steam"),
    join(home, ".steam", "root"),
    join(home, ".steam", "debian-installation"),
    join(home, ".local", "share", "Steam"),
    join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
    join(home, "snap", "steam", "common", ".local", "share", "Steam"),
  ];
}

/** The same folder once, however it was reached (symlinks resolved). */
function real(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

/** Steam folders on this PC: the usual places, the registry and every library they list. */
async function steamRoots(): Promise<string[]> {
  const roots = new Set<string>();
  if (process.platform === "linux") {
    for (const dir of linuxSteamPlaces()) if (existsSync(dir)) roots.add(real(dir));
  } else {
    roots.add("C:\\Program Files (x86)\\Steam");
    roots.add("C:\\Program Files\\Steam");
  }
  if (process.platform === "win32") {
    for (const key of ["HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", "HKLM\\SOFTWARE\\Valve\\Steam", "HKCU\\Software\\Valve\\Steam"]) {
      try {
        const { stdout } = await run("reg", ["query", key], { windowsHide: true });
        const m = /(?:InstallPath|SteamPath)\s+REG_SZ\s+(.+)/i.exec(stdout);
        if (m?.[1]) roots.add(m[1].trim().replace(/\//g, "\\"));
      } catch {
        // not there
      }
    }
  }
  const libraries = new Set<string>();
  for (const root of roots) {
    const vdf = join(root, "steamapps", "libraryfolders.vdf");
    if (!existsSync(vdf)) continue;
    libraries.add(root);
    for (const m of readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) {
      const lib = m[1]!.replace(/\\\\/g, "\\");
      libraries.add(process.platform === "linux" ? real(lib) : lib);
    }
  }
  return [...libraries];
}

/** Dota's game/dota folder, or null. `override` is the panel's setting. */
export async function findDotaDir(override: string): Promise<string | null> {
  if (override) return existsSync(override) ? override : null;
  for (const lib of await steamRoots()) {
    const dir = join(lib, "steamapps", "common", "dota 2 beta", "game", "dota");
    if (existsSync(dir)) return dir;
  }
  return null;
}

export function gsiConfigPath(dotaDir: string): string {
  return join(dotaDir, "cfg", "gamestate_integration", CONFIG_NAME);
}

export function gsiConfig(url: string, token: string): string {
  return `"CamelBot"
{
  "uri"           "${url}"
  "timeout"       "5.0"
  "buffer"        "0.1"
  "throttle"      "0.5"
  "heartbeat"     "30.0"
  "data"
  {
    "provider"    "1"
    "map"         "1"
    "player"      "1"
    "hero"        "1"
    "abilities"   "0"
    "items"       "0"
    "events"      "1"
  }
  "auth"
  {
    "token"       "${token}"
  }
}
`;
}

/** Is CamelBot's config in place with this address and token? */
export function gsiInstalled(dotaDir: string, url: string, token: string): boolean {
  const file = gsiConfigPath(dotaDir);
  if (!existsSync(file)) return false;
  const text = readFileSync(file, "utf8");
  return text.includes(url) && text.includes(token);
}

export function writeGsiConfig(dotaDir: string, url: string, token: string): string {
  const file = gsiConfigPath(dotaDir);
  mkdirSync(join(dotaDir, "cfg", "gamestate_integration"), { recursive: true });
  writeFileSync(file, gsiConfig(url, token), "utf8");
  return file;
}

/** Steam's own install folder (with userdata, and steam.exe on Windows), or null. Libraries never have userdata. */
export async function steamInstallRoot(): Promise<string | null> {
  const marker = process.platform === "win32" ? "steam.exe" : "userdata";
  for (const r of await steamRoots()) if (existsSync(join(r, marker)) && existsSync(join(r, "userdata"))) return r;
  return null;
}
