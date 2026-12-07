import { foldTr } from "../core/text.js";
import type { KickApi } from "./api.js";
import type { KickChannel } from "./types.js";

/** A channel name as Kick writes slugs: lower case, Turkish letters folded, no spaces. */
export function slugOf(raw: string): string {
  return foldTr(
    raw
      .trim()
      .replace(/^@/, "")
      .replace(/^(https?:\/\/)?(www\.)?kick\.com\//i, "")
      .replace(/[/?#].*$/, ""),
  )
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9_-]/g, "");
}

/** How alike two names are, 0…1 (edit distance). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n]! / Math.max(m, n);
}

/**
 * Names worth trying for what the King said: the name itself, spacing variants, common streamer suffixes, and names
 * CamelBot already knows (people seen in chat, Dota friends) that contain it or are contained in it. Kick's official
 * API has no channel search, only lookups by exact name, so this is how "the closest channel" is found.
 */
export function slugCandidates(raw: string, known: string[]): string[] {
  const base = slugOf(raw);
  const spaced = foldTr(raw.trim()).replace(/[^a-z0-9\s_-]/g, "").trim();
  const out = new Set<string>();
  if (!base) return [];
  out.add(base);
  // "Falcon_Doto" may be kick.com/falcondoto.
  if (/[_-]/.test(base)) out.add(base.replace(/[_-]/g, ""));
  if (/\s/.test(spaced)) {
    out.add(spaced.replace(/\s+/g, "_"));
    out.add(spaced.replace(/\s+/g, "-"));
  }
  for (const suffix of ["tv", "_tv", "ttv", "official", "_", "1"]) out.add(`${base}${suffix}`);
  for (const k of known) {
    const s = slugOf(k);
    const close =
      s.includes(base) ||
      (base.length >= 4 && base.includes(s)) ||
      similarity(s, base) >= 0.75 ||
      // A typo in the start of a longer name: "falkon" → "falcondoto".
      (base.length >= 4 && s.length > base.length && similarity(s.slice(0, base.length), base) >= 0.8);
    if (s.length >= 3 && close) out.add(s);
  }
  return [...out].filter((s) => /^[a-z0-9_-]{1,25}$/.test(s)).slice(0, 50);
}

/** The channel the King meant: the exact name if it exists, otherwise the closest one found. */
export async function findChannel(api: KickApi, raw: string, known: string[]): Promise<{ channel: KickChannel; exact: boolean } | null> {
  const base = slugOf(raw);
  if (!base) return null;
  const found = await api.channelsBySlugs("streamer", slugCandidates(raw, known));
  if (!found.length) return null;
  const exact = found.find((c) => c.slug.toLowerCase() === base);
  if (exact) return { channel: exact, exact: true };
  const best = [...found].sort((a, b) => similarity(b.slug.toLowerCase(), base) - similarity(a.slug.toLowerCase(), base))[0]!;
  return { channel: best, exact: false };
}
