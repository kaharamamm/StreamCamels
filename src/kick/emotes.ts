import { EMOTES, type EmoteMood, type KickEmote } from "./emoteCatalog.js";

export { EMOTES, type EmoteMood, type KickEmote };

const byName = new Map(EMOTES.map((e) => [e.name.toLowerCase(), e]));

/** How chat writes an emote: [emote:ID:NAME]. */
export function emoteTag(e: KickEmote): string {
  return `[emote:${e.id}:${e.name}]`;
}

/** The emote with this name (any case), if CamelBot knows it. */
export function emoteByName(name: string | null | undefined): KickEmote | undefined {
  if (!name) return undefined;
  return byName.get(name.trim().replace(/^\[emote:\d+:|\]$/g, "").toLowerCase());
}

/** Emote codes turned back into their names, for places that cannot show emotes (stream title, memory). */
export function stripEmotes(text: string): string {
  return text.replace(/\[emote:\d+:([^\]]+)\]/g, "$1").replace(/\s+/g, " ").trim();
}

/** A random emote of this mood. */
export function emoteForMood(mood: EmoteMood, rng: () => number = Math.random): KickEmote | undefined {
  const list = EMOTES.filter((e) => e.mood === mood);
  return list.length ? list[Math.floor(rng() * list.length) % list.length] : undefined;
}

/** Adds the chosen emote to a chat line (once; not if the line already ends with it). */
export function withEmote(line: string, name: string | null | undefined): string {
  const e = emoteByName(name);
  if (!e || !line.trim()) return line;
  const tag = emoteTag(e);
  return line.includes(tag) ? line : `${line.trim()} ${tag}`;
}

/** The emote names for the character prompt, a handful per mood (Kick's own emotes before the emoji set). */
export function emotePromptList(perMood = 6): string {
  const moods = [...new Set(EMOTES.map((e) => e.mood))];
  return moods
    .map((m) => {
      const names = EMOTES.filter((e) => e.mood === m)
        .sort((a, b) => Number(a.name.startsWith("emoji")) - Number(b.name.startsWith("emoji")))
        .slice(0, perMood)
        .map((e) => e.name);
      return `${m}: ${names.join(" ")}`;
    })
    .join("; ");
}
