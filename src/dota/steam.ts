import type { Logger } from "../logger.js";
import { fromSteam64 } from "./ids.js";

export const STEAM_API = "https://api.steampowered.com";

export interface SteamPresence {
  steam64: string;
  name: string;
  /** "570" while in Dota 2. */
  gameId: string | null;
  /** The game server while in a match (needs "Game details" public on the profile). */
  serverId: string | null;
}

export interface LivePlayers {
  /** 2 = Radiant, 3 = Dire. */
  teams: Array<{ team: number; players: Array<{ accountId: number; name: string; heroId: number | null }> }>;
}

/**
 * Steam's Web API with the streamer's key: who is in Dota right now, and the live player list of a running match
 * (GetRealtimeStats, not officially documented: CamelBot reports in the panel whether it works).
 */
export class SteamWeb {
  constructor(
    private readonly key: () => string | undefined,
    private readonly fetchImpl: typeof fetch,
    private readonly log: Logger,
    private readonly base = STEAM_API,
  ) {}

  available(): boolean {
    return Boolean(this.key());
  }

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const key = this.key();
    if (!key) throw new Error("No Steam Web API key");
    const qs = new URLSearchParams({ key, ...params });
    const res = await this.fetchImpl(`${this.base}${path}?${qs.toString()}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Steam answered ${res.status}`);
    return (await res.json()) as T;
  }

  async presence(steam64s: string[]): Promise<SteamPresence[]> {
    if (!steam64s.length) return [];
    const r = await this.get<{ response?: { players?: Array<{ steamid: string; personaname?: string; gameid?: string; gameserversteamid?: string }> } }>(
      "/ISteamUser/GetPlayerSummaries/v2/",
      { steamids: steam64s.join(",") },
    );
    return (r.response?.players ?? []).map((p) => ({
      steam64: p.steamid,
      name: p.personaname ?? p.steamid,
      gameId: p.gameid ?? null,
      serverId: p.gameserversteamid && p.gameserversteamid !== "0" ? p.gameserversteamid : null,
    }));
  }

  /** Everyone in a running match, by team. Null when Steam has nothing for that server. */
  async livePlayers(serverId: string): Promise<LivePlayers | null> {
    const r = await this.get<{ teams?: Array<{ team_number?: number; players?: Array<{ accountid?: number | string; name?: string; heroid?: number }> }> }>(
      "/IDOTA2MatchStats_570/GetRealtimeStats/v1/",
      { server_steam_id: serverId },
    );
    if (!r.teams?.length) return null;
    return {
      teams: r.teams.map((t) => ({
        team: t.team_number ?? 0,
        players: (t.players ?? [])
          .map((p) => {
            const raw = String(p.accountid ?? "");
            const id = raw.length > 12 ? fromSteam64(raw) : Number(raw);
            return { accountId: id ?? 0, name: p.name ?? "", heroId: p.heroid ?? null };
          })
          .filter((p) => p.accountId > 0),
      })),
    };
  }

  async resolveVanity(name: string): Promise<string | null> {
    const r = await this.get<{ response?: { success?: number; steamid?: string } }>("/ISteamUser/ResolveVanityURL/v1/", { vanityurl: name });
    return r.response?.success === 1 && r.response.steamid ? r.response.steamid : null;
  }

  warn(err: unknown, what: string): void {
    this.log.warn({ err: (err as Error).message }, what);
  }
}
