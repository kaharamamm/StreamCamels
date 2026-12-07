import { z } from "zod";
import type { AiRouter } from "../ai/router.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { EN } from "./en.js";
import { TR } from "./tr.js";
import { BUILTIN, languageName, type Line, type LineKey, type LineSource } from "./i18n.js";

/** Where a line comes from: written by hand for the language, the AI's translation, the King's own, or English. */
export type LineOrigin = "builtin" | "ai" | "you" | "english";

export interface LineView {
  key: LineKey;
  english: Line;
  text: Line;
  origin: LineOrigin;
}

const KEYS = Object.keys(EN) as LineKey[];
/** Lines per AI call: small enough for a reliable answer, few enough calls for a whole language. */
const BATCH = 60;

const marks = (line: Line): string[] => [...new Set((typeof line === "string" ? [line] : line).join(" ").match(/\{\w+\}/g) ?? [])].sort();

/**
 * The chat lines CamelBot uses (i18n's source): the King's own changes first, then the lines written by hand for the
 * chat language (Turkish, English), then the AI's translation (any other language), then English.
 */
export class ChatLines implements LineSource {
  private readonly cache = new Map<string, Map<string, { text: Line; by: "ai" | "you" }>>();
  private running: Promise<number> | null = null;

  constructor(
    private readonly db: Database,
    private readonly settings: SettingsStore,
    private readonly now: () => number = Date.now,
  ) {}

  lang(): string {
    return this.settings.get().bot.language;
  }

  bot(): string {
    return this.settings.get().bot.name;
  }

  line(key: LineKey): Line | undefined {
    const lang = this.lang();
    return this.stored(lang).get(key)?.text ?? BUILTIN[lang]?.[key];
  }

  /** Every line of a language, for the panel's editor. */
  list(lang: string): LineView[] {
    const own = this.stored(lang);
    return KEYS.map((key) => {
      const english = EN[key] as Line;
      const saved = own.get(key);
      if (saved) return { key, english, text: saved.text, origin: saved.by };
      const builtin = BUILTIN[lang]?.[key];
      return builtin ? { key, english, text: builtin, origin: "builtin" } : { key, english, text: english, origin: "english" };
    });
  }

  /** How many lines of a language still show in English (none for Turkish and English). */
  missing(lang: string): number {
    return this.list(lang).filter((l) => l.origin === "english").length;
  }

  /** The King's own text for a line (null puts back the written or translated one). Keeps its {marks}. */
  set(lang: string, key: LineKey, text: Line | null, by: "ai" | "you" = "you"): void {
    if (!(key in EN)) throw new Error("No such line.");
    if (text === null) {
      this.db.prepare("DELETE FROM chat_lines WHERE lang = ? AND key = ?").run(lang, key);
    } else {
      const clean = typeof text === "string" ? text.trim() : text.map((v) => v.trim()).filter(Boolean);
      if (!clean.length) throw new Error("Write the line.");
      // Marks both hand-written lines use must stay; any mark either uses (and {bot}) may be added.
      const en = marks(EN[key] as Line);
      const tr = marks(TR[key]);
      const allowed = new Set([...en, ...tr, "{bot}"]);
      const own = marks(clean);
      const missing = en.filter((m) => tr.includes(m) && !own.includes(m));
      if (missing.length) throw new Error(`Keep the line's marks: ${missing.join(" ")}.`);
      const unknown = own.filter((m) => !allowed.has(m));
      if (unknown.length) throw new Error(`This line can't fill ${unknown.join(" ")}; it can use ${[...allowed].join(" ")}.`);
      this.db
        .prepare("INSERT INTO chat_lines (lang, key, text, by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (lang, key) DO UPDATE SET text = excluded.text, by = excluded.by, updated_at = excluded.updated_at")
        .run(lang, key, typeof clean === "string" ? clean : JSON.stringify(clean), by, this.now());
    }
    this.cache.delete(lang);
  }

  /** Whether a translation is running now. */
  translating(): boolean {
    return this.running !== null;
  }

  /**
   * Has the AI translate the English lines a language lacks (once; the King can edit them after). A line whose
   * translation lost or added a {mark} stays English. Returns how many lines it wrote.
   */
  translate(lang: string, ai: AiRouter, log: Logger, who?: string): Promise<number> {
    if (BUILTIN[lang]) return Promise.resolve(0);
    this.running ??= this.translateAll(lang, ai, log, who).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async translateAll(lang: string, ai: AiRouter, log: Logger, who?: string): Promise<number> {
    const name = languageName(lang);
    const todo = this.list(lang).filter((l) => l.origin === "english");
    const system = [
      `You translate the chat lines of CamelBot, a Kick live-stream chat bot, from English into ${name} (${lang}).`,
      `CamelBot is cocky and sharp-tongued with viewers but always helpful, and a polite, professional assistant to the streamer. Write the way people really type in a ${name} live chat: casual, short, natural, no stiff textbook phrasing. Keep jokes as jokes (adapt them so they land in ${name}).`,
      "Rules: keep every {mark} exactly as written ({bot} is the bot's name, {title} how it names the streamer) (same name, in braces; move it where the grammar needs it). Keep !commands, @names, numbers, KICKs, URLs and emoji as they are. A list of variants stays a list with the same number of variants. Answer every key you are given.",
    ].join("\n");
    let written = 0;
    for (let i = 0; i < todo.length; i += BATCH) {
      const part = todo.slice(i, i + BATCH);
      const input = JSON.stringify(Object.fromEntries(part.map((l) => [l.key, l.english])));
      const res = await ai.generate({
        purpose: "lines",
        system,
        input: `Translate these lines. Answer {"lines": {key: translation}}.\n${input}`,
        schema: z.object({ lines: z.record(z.string(), z.union([z.string(), z.array(z.string())])) }),
        maxTokens: 8000,
        who,
      });
      for (const l of part) {
        const got = res.data.lines[l.key];
        if (got === undefined) continue;
        try {
          this.set(lang, l.key, got, "ai");
          written++;
        } catch (err) {
          log.warn({ key: l.key, lang, reason: (err as Error).message }, "AI translation of a chat line skipped");
        }
      }
    }
    return written;
  }

  private stored(lang: string): Map<string, { text: Line; by: "ai" | "you" }> {
    let map = this.cache.get(lang);
    if (map) return map;
    map = new Map();
    try {
      const rows = this.db.prepare("SELECT key, text, by FROM chat_lines WHERE lang = ?").all(lang) as Array<{ key: string; text: string; by: "ai" | "you" }>;
      for (const r of rows) map.set(r.key, { text: parseLine(r.text), by: r.by });
    } catch {
      // A closed database (a stopped app in tests): the written lines still work.
      return map;
    }
    this.cache.set(lang, map);
    return map;
  }
}

function parseLine(text: string): Line {
  if (!text.startsWith("[")) return text;
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : text;
  } catch {
    return text;
  }
}
