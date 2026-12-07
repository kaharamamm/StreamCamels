import type { FastifyInstance } from "fastify";
import type { ChatLines } from "../i18n/chatLines.js";
import { EN } from "../i18n/en.js";
import { BUILTIN, languageName, type LineKey } from "../i18n/i18n.js";
import type { SettingsStore } from "../settings/settings.js";

export interface LineRoutesDeps {
  lines: ChatLines;
  settings: SettingsStore;
  /** Starts the AI translation of a language's missing lines in the background (false: no AI to do it). */
  translate: (lang: string) => boolean;
  /** A line changed: the overlay pages get their words again. */
  changed: () => void;
}

const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

/** The panel's chat-lines editor: every line CamelBot says, in any language, and the King's own wording for each. */
export function registerLines(app: FastifyInstance, d: LineRoutesDeps): void {
  const langOf = (raw: unknown): string => {
    const lang = String(raw ?? "").trim() || d.settings.get().bot.language;
    if (!LANG.test(lang)) throw new Error("That is not a language code (en, tr, pt-BR).");
    return lang;
  };

  app.get<{ Querystring: { lang?: string } }>("/api/lines", async (req, reply) => {
    let lang: string;
    try {
      lang = langOf(req.query.lang);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    return {
      lang,
      name: languageName(lang),
      builtin: Boolean(BUILTIN[lang]),
      translating: d.lines.translating(),
      missing: d.lines.missing(lang),
      lines: d.lines.list(lang),
    };
  });

  app.put<{ Params: { key: string }; Body: { lang?: string; text?: unknown } }>("/api/lines/:key", async (req, reply) => {
    const key = req.params.key as LineKey;
    if (!(key in EN)) return reply.code(404).send({ error: "No such line." });
    const text = req.body?.text;
    if (typeof text !== "string" && !(Array.isArray(text) && text.every((v) => typeof v === "string"))) {
      return reply.code(400).send({ error: "Write the line." });
    }
    try {
      const lang = langOf(req.body?.lang);
      d.lines.set(lang, key, text as string | string[]);
      d.changed();
      return d.lines.list(lang).find((l) => l.key === key);
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
  });

  app.delete<{ Params: { key: string }; Querystring: { lang?: string } }>("/api/lines/:key", async (req, reply) => {
    const key = req.params.key as LineKey;
    if (!(key in EN)) return reply.code(404).send({ error: "No such line." });
    try {
      const lang = langOf(req.query.lang);
      d.lines.set(lang, key, null);
      d.changed();
      return d.lines.list(lang).find((l) => l.key === key);
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
  });

  app.post<{ Body: { lang?: string } }>("/api/lines/translate", async (req, reply) => {
    let lang: string;
    try {
      lang = langOf(req.body?.lang);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    if (BUILTIN[lang]) return reply.code(409).send({ error: `${languageName(lang)} is written by hand: nothing to translate.` });
    if (!d.lines.missing(lang)) return { started: false, missing: 0 };
    if (!d.translate(lang)) return reply.code(409).send({ error: "No AI is set up to translate (Settings → AI and keys)." });
    return { started: true, missing: d.lines.missing(lang) };
  });
}
