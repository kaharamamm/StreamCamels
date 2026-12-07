import { t, upperFirst } from "../i18n/i18n.js";

/** What happened in the streamer's game that CamelBot may comment on in chat. */
export type ReactionKind =
  | "win"
  | "loss"
  | "rampage"
  | "ultra"
  | "roshanUs"
  | "deathStreak"
  | "streak"
  | "triple"
  | "roshanThem"
  | "spree"
  | "death";

/** Most important first: one GSI update produces at most one chat line. */
export const PRIORITY: ReactionKind[] = ["win", "loss", "rampage", "ultra", "roshanUs", "deathStreak", "streak", "triple", "roshanThem", "spree", "death"];

/** Big moments: always posted (no gap), and written by Claude in "mix" mode. */
export const BIG = new Set<ReactionKind>(["win", "loss", "rampage", "ultra", "roshanUs", "deathStreak", "streak"]);

export interface ReactionFacts {
  hero: string;
  kills: number;
  deaths: number;
  assists: number;
  /** Streak length, deaths in a row, … */
  n: number;
  minutes: number;
}

/**
 * Free lines (no tokens), from the chat lines (dota.react.*). {title} is how CamelBot names the streamer. The King
 * asked for the royal roast: bad moments get a light, funny jab behind his back, good ones get a proud herald. Never
 * cruel, never personal.
 */
export function pickLine(kind: ReactionKind, f: ReactionFacts, rng: () => number = Math.random, title = t("owner.title")): string {
  return upperFirst(t(`dota.react.${kind}`, { title, hero: f.hero, n: f.n, k: f.kills, d: f.deaths, a: f.assists }, rng));
}

/** The moment in plain English for Claude. */
export function describeMoment(kind: ReactionKind, f: ReactionFacts): string {
  const kda = `${f.kills}/${f.deaths}/${f.assists}`;
  const at = `${f.minutes} min into the game, playing ${f.hero}, KDA ${kda}`;
  switch (kind) {
    case "win":
      return `The King WON the game (${f.minutes} min, ${f.hero}, KDA ${kda}). Proud herald.`;
    case "loss":
      return `The King LOST the game (${f.minutes} min, ${f.hero}, KDA ${kda}). A light royal roast or a mock-official excuse, never cruel.`;
    case "rampage":
      return `The King got a RAMPAGE (killed all five enemies in quick succession), ${at}. Big praise.`;
    case "ultra":
      return `The King got an ULTRA KILL (four kills in quick succession), ${at}. Praise.`;
    case "triple":
      return `The King got a triple kill, ${at}.`;
    case "streak":
      return `The King is on a ${f.n}-kill streak without dying, ${at}. Praise.`;
    case "spree":
      return `The King started a ${f.n}-kill streak, ${at}.`;
    case "roshanUs":
      return `The King's team killed Roshan and has the Aegis, ${at}.`;
    case "roshanThem":
      return `The enemy team killed Roshan, ${at}. A light jab is fine.`;
    case "deathStreak":
      return `The King died ${f.n} times in a row without a kill or assist, ${at}. A light royal roast behind his back, never cruel.`;
    case "death":
      return `The King died, ${at}. A light funny jab behind his back.`;
  }
}
