import { foldTr } from "../core/text.js";

/** slur and threat: deleted in chat with a timeout. tts: only kept out of what CamelBot reads aloud (chat may swear). */
export type TermKind = "slur" | "threat" | "tts";

export interface CompiledTerm {
  term: string;
  kind: TermKind;
  re: RegExp;
  /** Also matched with spaces removed, to catch "n i g g e r". Only for single words of 5+ letters (fewer false hits). */
  squashed: RegExp | undefined;
}

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

/** Lower-case, Turkish-folded, accents off, leetspeak undone, only letters and digits (of any script) in words separated by single spaces. */
export function normalizeForMatch(text: string): string {
  return foldTr(text)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]+/g, "")
    .normalize("NFC")
    // "!" is an i inside a word ("n!ce"), and a mark at its end ("kys!").
    .replace(/[013457@$]|!(?=[\p{L}\p{N}])/gu, (c) => LEET[c] ?? c)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/** Scripts written without spaces between words: a term is found anywhere in the text, not only as a whole word. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Each letter may repeat ("niiigger"); words of a phrase may be split by any spacing. Whole words only. */
export function compileTerm(term: string, kind: TermKind): CompiledTerm | undefined {
  const words = normalizeForMatch(term).split(" ").filter(Boolean);
  if (words.length === 0) return undefined;
  const body = words.map((w) => [...w].map((c) => `${escapeRe(c)}+`).join("")).join(" +");
  // Inside squashed text ("n i g g e r") only for slurs and threats: read-aloud words would also be found across
  // ordinary Turkish words ("tamam inan" holds "amina", "kapı penisilin" holds "penis").
  const single = kind !== "tts" && words.length === 1 && (words[0]?.length ?? 0) >= 5;
  return {
    term: words.join(" "),
    kind,
    re: new RegExp(NO_SPACES.test(body) ? body : `(?:^| )${body}(?= |$)`, "u"),
    squashed: single ? new RegExp(body, "u") : undefined,
  };
}

export function findBannedTerm(text: string, terms: CompiledTerm[]): CompiledTerm | undefined {
  const norm = normalizeForMatch(text);
  if (!norm) return undefined;
  const squashed = norm.replace(/ /g, "");
  return terms.find((t) => t.re.test(norm) || (t.squashed !== undefined && t.squashed.test(squashed)));
}

const LINK_RE =
  /(?:https?:\/\/|www\.)\S+|\bdiscord\.gg\/\S+|\b[a-z0-9][a-z0-9-]{0,62}\.(?:com|net|org|io|gg|tv|me|co|xyz|ru|tr|link|ly|app|dev|live|shop|site|online|store|info|biz|cc|to|club|fun|top|pro|lol|bet|casino|vip)(?:\.[a-z]{2})?(?:\/\S*)?\b/i;

/**
 * A song request whose only links are YouTube links ("!sr https://youtu.be/…"): not a link to punish while song
 * requests are on. Any other link in the same message still counts.
 */
export function isSongRequestLink(text: string): boolean {
  if (!/^\s*!(sr|şarkı|sarki|song|songrequest|istek)(?=\s|$)/i.test(text)) return false;
  const rest = text.replace(/(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/\S*/gi, " ");
  return !containsLink(rest);
}

/** The text with its links taken out. */
export function withoutLinks(text: string): string {
  return text.replace(new RegExp(LINK_RE.source, "giu"), " ").replace(/\s{2,}/g, " ").trim();
}

export function containsLink(text: string): boolean {
  // Kick emotes look like [emote:123:Name]; they are never links.
  return LINK_RE.test(text.replace(/\[emote:\d+:[^\]]*\]/gi, " "));
}

/**
 * Starter list, seeded once. Only unambiguous slurs and hate phrases plus explicit threats; ordinary Turkish swearing is
 * allowed by the patron's rule. The patron and mods edit the list with !yasak.
 */
export const DEFAULT_BANNED_TERMS: ReadonlyArray<{ term: string; kind: TermKind }> = [
  { term: "nigger", kind: "slur" },
  { term: "niggers", kind: "slur" },
  { term: "faggot", kind: "slur" },
  { term: "faggots", kind: "slur" },
  { term: "kike", kind: "slur" },
  { term: "chink", kind: "slur" },
  { term: "tranny", kind: "slur" },
  { term: "pis ermeni", kind: "slur" },
  { term: "pis kürt", kind: "slur" },
  { term: "pis yahudi", kind: "slur" },
  { term: "pis arap", kind: "slur" },
  { term: "pis suriyeli", kind: "slur" },
  { term: "pis çingene", kind: "slur" },
  { term: "seni öldüreceğim", kind: "threat" },
  { term: "seni gebertecegim", kind: "threat" },
  { term: "evini bulacağım", kind: "threat" },
  { term: "adresini biliyorum", kind: "threat" },
  { term: "kill yourself", kind: "threat" },
  { term: "kys", kind: "threat" },
  { term: "intihar et", kind: "threat" },
];

/**
 * Words CamelBot never reads aloud (the read-aloud reward), on top of the slurs and threats. The owner allows
 * swearing in chat, so these only apply to text to speech. Whole words, any spelling and stretching; common suffixed
 * forms are listed on purpose. Editable on the Mod page.
 */
export const DEFAULT_TTS_TERMS: readonly string[] = [
  // Turkish swearing and insults
  "amk", "aq", "amq", "amına", "amina", "amınakoyim", "aminakoyim", "amınakoyayım", "amcık", "amcik", "amcığı", "amk çocuğu",
  "orospu", "orospu çocuğu", "oç", "oc", "piç", "pic", "piçlik", "kahpe", "sürtük", "pezevenk", "gavat", "ibne", "götveren",
  "göt", "götü", "götünü", "götüne", "sik", "sikik", "sikerim", "siktir", "siktirgit", "sikeyim", "sikiş", "sikis", "sikişmek",
  "yarrak", "yarak", "yarram", "taşak", "taşşak", "daşşak", "dalyarak", "sokayım", "sokarım", "ananı", "ananı sikeyim", "bacını",
  "avradını", "kancık", "puşt", "yavşak", "şerefsiz", "ırz", "tecavüz",
  // sexual
  "seks", "sex", "porno", "porn", "mastürbasyon", "masturbasyon", "31 çekmek", "oral", "anal", "meme", "memeler",
  "nude", "nudes", "azgın", "sperm", "vajina", "penis", "erotik", "onlyfans",
  // English
  "fuck", "fucking", "motherfucker", "shit", "bitch", "whore", "slut", "dick", "cock", "pussy", "cunt", "asshole", "nigga",
];
