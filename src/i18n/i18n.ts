import { EN } from "./en.js";
import { TR } from "./tr.js";

/**
 * CamelBot's chat lines in the King's language (owner, 6 Dec 2026: any language). A line is one text or several
 * variants (one is picked at random); {name} marks a value filled in when it is said. Turkish and English are written
 * by hand (en.ts, tr.ts); any other language gets its lines from the AI and the King's edits (ChatLines).
 */
export type Line = string | readonly string[];
export type LineKey = keyof typeof EN;
export type Vars = Record<string, string | number | null | undefined>;

/** Languages whose lines are written by hand. */
export const BUILTIN: Readonly<Record<string, Readonly<Record<LineKey, Line>>>> = { en: EN, tr: TR };

export interface LineSource {
  /** The chat language ("tr", "en", "de", "pt-BR"). */
  lang(): string;
  /** The line for a key in that language, or undefined for the English one. */
  line(key: LineKey): Line | undefined;
  /** The bot's name, for the {bot} mark every line may use (CamelBot when not set). */
  bot?(): string;
}

export function builtinLines(lang: string): LineSource {
  return { lang: () => lang, line: (key) => BUILTIN[lang]?.[key] };
}

let source: LineSource = builtinLines("en");

/** The app sets its ChatLines here once; tests set a built-in language. */
export function useLines(s: LineSource): void {
  source = s;
}

/** The chat language now. */
export function chatLang(): string {
  return source.lang();
}

/** Every variant of a line, in the chat language (English when it has none). */
export function variants(key: LineKey): readonly string[] {
  const own = source.line(key);
  const line = own === undefined || (Array.isArray(own) && !own.length) ? EN[key] : own;
  return typeof line === "string" ? [line] : (line as readonly string[]);
}

/**
 * A line in another language than the chat's (the Discord server's own): Turkish and English from the hand-written
 * lines, the chat language's own lines when it is that language, else English. "" = the chat language.
 */
export function tIn(lang: string, key: LineKey, vars?: Vars, random: () => number = Math.random): string {
  if (!lang || lang === source.lang()) return t(key, vars, random);
  const own = BUILTIN[lang]?.[key] ?? BUILTIN[lang.split("-")[0]!]?.[key] ?? EN[key];
  const all = typeof own === "string" ? [own] : own.length ? own : [EN[key] as string];
  return said(all[Math.min(all.length - 1, Math.floor(random() * all.length))] ?? "", vars);
}

/** Puts the values into {name} marks; a mark without a value stays as it is. */
export function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (mark, name: string) => {
    const v = vars[name];
    return v === undefined || v === null ? mark : String(v);
  });
}

/** A line in the chat language with its values filled in (a random variant when it has several). */
export function t(key: LineKey, vars?: Vars, random: () => number = Math.random): string {
  const all = variants(key);
  return said(all[Math.min(all.length - 1, Math.floor(random() * all.length))] ?? "", vars);
}

/** Fills a line in; one that starts with the owner's words starts its sentence with them ("{title} is…" → "The boss is…"). */
function said(text: string, vars?: Vars): string {
  const out = fill(text, withBot(vars));
  return /^\{(title|address)\}/.test(text) ? upperFirst(out) : out;
}

/** Every line may name the bot: {bot} is its name from the settings. */
function withBot(vars?: Vars): Vars {
  return { bot: source.bot?.() ?? "CamelBot", ...vars };
}

/** A language's name in English ("tr" → "Turkish"), for the AI and the panel. */
export function languageName(code: string, inLanguage = "en"): string {
  try {
    return new Intl.DisplayNames([inLanguage], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** How CamelBot addresses the streamer and names him to others: the King's own words, else the language's. */
export function ownerWords(bot: { ownerAddress: string; ownerTitle: string; pronoun?: "he" | "she" }): { address: string; title: string } {
  const she = bot.pronoun === "she";
  return { address: bot.ownerAddress.trim() || t(she ? "owner.addressShe" : "owner.address"), title: bot.ownerTitle.trim() || t(she ? "owner.titleShe" : "owner.title") };
}

/** A list in chat: "a, b and c". */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${t("list.and")} ${items[items.length - 1]}`;
}

/** Says a line: t (the chat language) or english (the panel's language). */
export type Say = (key: LineKey, vars?: Vars) => string;

/** A line in English, the panel's language, with its values filled in (the first variant). */
export function english(key: LineKey, vars?: Vars): string {
  const line = EN[key] as Line;
  return said(typeof line === "string" ? line : (line[0] ?? ""), vars);
}

/** The text with a capital first letter in the chat language ("the boss is…" → "The boss is…"). */
export function upperFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase(chatLang()) + text.slice(1);
}
