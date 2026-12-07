import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { inChat } from "./help";
import { useLive } from "./store";

/** Where a line comes from: written by hand for the language, the AI's translation, the King's own, or English. */
export type LineOrigin = "builtin" | "ai" | "you" | "english";
export interface LineView {
  key: string;
  english: string | string[];
  text: string | string[];
  origin: LineOrigin;
}
export interface LinesData {
  lang: string;
  name: string;
  builtin: boolean;
  translating: boolean;
  missing: number;
  lines: LineView[];
}

/** Every chat line of a language (the chat's own when none is given), loaded again after each change. */
export function useChatLines(lang?: string) {
  const { changed, settings } = useLive();
  const code = lang ?? settings?.bot.language;
  const [data, setData] = useState<LinesData | null>(null);
  const load = useCallback(() => {
    if (!code) return;
    api<LinesData>(`/api/lines?lang=${encodeURIComponent(code)}`)
      .then(setData)
      .catch(() => undefined);
  }, [code]);
  useEffect(load, [load, changed.lines]);
  // While the AI translates, the lines fill in batch by batch: look again every few seconds.
  useEffect(() => {
    if (!data?.translating) return;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [data?.translating, load]);
  const current = data && data.lang === code ? data : null;
  /** One line's text in this language (its first variant), e.g. word("owner.title") → "Kral". */
  const word = (key: string): string => {
    const text = current?.lines.find((l) => l.key === key)?.text;
    return (Array.isArray(text) ? text[0] : text) ?? "";
  };
  return { data: current, setData, load, word };
}

/** Panel text with the commands as the chat knows them ("!efekt" stays in a Turkish chat, "!sfx" elsewhere). */
export function useInChat(): (text: string) => string {
  const { settings } = useLive();
  const lang = settings?.bot.language ?? "en";
  return (text) => inChat(text, lang);
}
