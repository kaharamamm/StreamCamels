/** One piece of a chat line: plain text, or a Kick emote with its picture. */
export type ChatPart = { text: string } | { emote: string; src: string };

/**
 * Kick writes emotes as [emote:37226:KEKW] (its older emoji as [emoji:…]). Splits a line into text and pictures, for
 * the panel and the overlays; a code without a number has no picture and stays text.
 */
export function chatParts(content: string): ChatPart[] {
  const out: ChatPart[] = [];
  let last = 0;
  for (const m of content.matchAll(/\[(?:emote|emoji):(\d+)(?::([^\]]*))?\]/g)) {
    if (m.index > last) out.push({ text: content.slice(last, m.index) });
    out.push({ emote: m[2] || "emote", src: `https://files.kick.com/emotes/${m[1]}/fullsize` });
    last = m.index + m[0].length;
  }
  if (last < content.length) out.push({ text: content.slice(last) });
  return out;
}

/** The line with emote names instead of codes, for tooltips and labels (they cannot show pictures). */
export const chatPlain = (content: string): string => chatParts(content).map((p) => ("text" in p ? p.text : p.emote)).join("");
