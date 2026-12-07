/** Steam's 64-bit ids are the 32-bit Dota account id plus this offset. */
export const STEAM64_BASE = 76561197960265728n;

export function toSteam64(accountId: number): string {
  return (BigInt(accountId) + STEAM64_BASE).toString();
}

export function fromSteam64(steam64: string | number | bigint): number | null {
  try {
    const n = BigInt(steam64);
    if (n <= STEAM64_BASE) return null;
    const id = Number(n - STEAM64_BASE);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/**
 * A Dota account id from what someone pastes: an account id, a Steam64 id, or a Dotabuff / OpenDota / STRATZ /
 * steamcommunity.com/profiles/… link. Vanity links (steamcommunity.com/id/name) need Steam: see `vanityName`.
 */
export function parseAccountId(raw: string): number | null {
  const text = raw.trim();
  const link = /(?:dotabuff\.com|opendota\.com|stratz\.com)\/players\/(\d+)/i.exec(text) ?? /steamcommunity\.com\/profiles\/(\d+)/i.exec(text);
  const digits = link?.[1] ?? (/^\d{3,20}$/.test(text) ? text : undefined);
  if (!digits) return null;
  const n = BigInt(digits);
  if (n > STEAM64_BASE) return fromSteam64(n);
  const id = Number(n);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** "camelamamm" from steamcommunity.com/id/camelamamm, to look up through Steam. */
export function vanityName(raw: string): string | null {
  return /steamcommunity\.com\/id\/([A-Za-z0-9_-]+)/i.exec(raw.trim())?.[1] ?? null;
}

const MEDALS = ["Herald", "Guardian", "Crusader", "Archon", "Legend", "Ancient", "Divine", "Immortal"];

/** OpenDota's rank_tier (tens = medal, ones = stars) and leaderboard place as text, e.g. "Ancient 3", "Immortal #812". */
export function rankText(rankTier: number | null | undefined, leaderboard: number | null | undefined): string | null {
  if (!rankTier) return null;
  const medal = MEDALS[Math.floor(rankTier / 10) - 1];
  if (!medal) return null;
  if (medal === "Immortal") return leaderboard ? `Immortal #${leaderboard}` : "Immortal";
  const stars = rankTier % 10;
  return stars >= 1 && stars <= 5 ? `${medal} ${stars}` : medal;
}

/** "npc_dota_hero_shadow_shaman" → "Shadow Shaman" when the real name is not known yet. */
export function heroFromNpc(npc: string): string {
  return npc
    .replace(/^npc_dota_hero_/, "")
    .split("_")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}
