import type { Logger } from "../logger.js";
import { heroFromNpc } from "./ids.js";

export const OPENDOTA = "https://api.opendota.com/api";

export interface DotaPlayer {
  name: string | null;
  rankTier: number | null;
  leaderboard: number | null;
}

export interface RecentMatch {
  matchId: string;
  heroId: number;
  /** When it ended (ms). */
  endedAt: number;
  durationS: number;
  kills: number;
  deaths: number;
  assists: number;
  won: boolean;
  partySize: number | null;
}

/**
 * OpenDota's free API (no key): rank, recent matches, hero names. It only sees finished games, and only for accounts
 * with "Expose Public Match Data" on in Dota. Answers are cached briefly so chat commands cannot hammer it.
 */
export class OpenDota {
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private heroes: Map<number, { npc: string; name: string }> | undefined;
  private heroesAt = 0;

  constructor(
    private readonly fetchImpl: typeof fetch,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
    private readonly base = OPENDOTA,
  ) {}

  private async get<T>(path: string, ttlMs: number): Promise<T> {
    const hit = this.cache.get(path);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as T;
    const res = await this.fetchImpl(`${this.base}${path}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`OpenDota answered ${res.status}`);
    const value = (await res.json()) as T;
    this.cache.set(path, { at: this.now(), value });
    return value;
  }

  async player(accountId: number): Promise<DotaPlayer> {
    const p = await this.get<{ profile?: { personaname?: string }; rank_tier?: number | null; leaderboard_rank?: number | null }>(`/players/${accountId}`, 10 * 60_000);
    return { name: p.profile?.personaname ?? null, rankTier: p.rank_tier ?? null, leaderboard: p.leaderboard_rank ?? null };
  }

  async recentMatches(accountId: number): Promise<RecentMatch[]> {
    const rows = await this.get<
      Array<{ match_id: number; hero_id: number; start_time: number; duration: number; kills: number; deaths: number; assists: number; player_slot: number; radiant_win: boolean; party_size?: number | null }>
    >(`/players/${accountId}/recentMatches`, 60_000);
    return rows.map((m) => ({
      matchId: String(m.match_id),
      heroId: m.hero_id,
      endedAt: (m.start_time + m.duration) * 1000,
      durationS: m.duration,
      kills: m.kills,
      deaths: m.deaths,
      assists: m.assists,
      won: m.player_slot < 128 === m.radiant_win,
      partySize: m.party_size ?? null,
    }));
  }

  /** Hero names by id and by "npc_dota_hero_…" name. Loaded once a day. */
  async heroName(idOrNpc: number | string): Promise<string> {
    if (!this.heroes || this.now() - this.heroesAt > 86_400_000) {
      try {
        const all = await this.get<Record<string, { id: number; name: string; localized_name: string }>>("/constants/heroes", 86_400_000);
        this.heroes = new Map(Object.values(all).map((h) => [h.id, { npc: h.name, name: h.localized_name }]));
        this.heroesAt = this.now();
      } catch (err) {
        this.log.debug({ err: (err as Error).message }, "hero names not loaded");
      }
    }
    if (typeof idOrNpc === "number") return this.heroes?.get(idOrNpc)?.name ?? `hero #${idOrNpc}`;
    for (const h of this.heroes?.values() ?? []) if (h.npc === idOrNpc) return h.name;
    return heroFromNpc(idOrNpc);
  }
}
