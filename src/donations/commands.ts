import { foldTr } from "../core/text.js";

/**
 * Commands inside a paid message (a donation or a KICKs gift). The owner's rule (6 Dec 2026): a paid message does
 * something extra only when it carries the command, as in chat: "Kral harikasın !efekt davul". A message that just
 * mentions a sound or a voice does nothing extra.
 */

export type PaidAction = "voice" | "sound" | "video" | "song";

/** The command names per action, folded (no Turkish letters); the chat commands' own names and aliases. */
const NAMES: Record<PaidAction, string[]> = {
  voice: ["sesdegistir", "voice", "camelses", "camelvoice"],
  sound: ["efekt", "sound", "sfx"],
  video: ["video", "vid"],
  song: ["sr", "sarki", "song", "songrequest", "istek"],
};

export interface PaidRequest {
  action: PaidAction;
  /** What follows the command, up to the next command or the end. */
  arg: string;
}

export interface PaidMessage {
  requests: PaidRequest[];
  /** The message without the commands, for the alert and for reading aloud. */
  text: string;
}

const actionOf = (word: string): PaidAction | null => {
  const k = foldTr(word);
  for (const a of Object.keys(NAMES) as PaidAction[]) if (NAMES[a].includes(k)) return a;
  return null;
};

/**
 * Finds the commands in a paid message. A voice or sound command takes the words its name needs (`takes` says how
 * many of the argument's first words belong to the name; null when no name matches); a song request takes the rest of
 * its part. The first command of each kind counts.
 */
export function readPaidMessage(message: string, takes: Partial<Record<PaidAction, (arg: string) => number | null>> = {}): PaidMessage {
  const re = /(^|\s)!(\S+)/gu;
  const hits: Array<{ action: PaidAction; start: number; argStart: number }> = [];
  for (let m = re.exec(message); m; m = re.exec(message)) {
    const action = actionOf(m[2]!);
    if (action) hits.push({ action, start: m.index + m[1]!.length, argStart: m.index + m[0].length });
  }
  const requests: PaidRequest[] = [];
  const cut: Array<[number, number]> = [];
  hits.forEach((h, i) => {
    const partEnd = i + 1 < hits.length ? hits[i + 1]!.start : message.length;
    const part = message.slice(h.argStart, partEnd);
    let end = partEnd;
    if (h.action !== "song") {
      const n = takes[h.action]?.(part.trim()) ?? null;
      if (n === null) {
        cut.push([h.start, h.argStart]);
        return;
      }
      // Keep the words after the name in the message.
      const words = /\S+/g;
      let taken = 0;
      for (let w = words.exec(part); w && taken < n; w = words.exec(part)) {
        taken++;
        end = h.argStart + w.index + w[0].length;
      }
    }
    if (!requests.some((r) => r.action === h.action)) requests.push({ action: h.action, arg: message.slice(h.argStart, end).trim() });
    cut.push([h.start, end]);
  });
  let text = "";
  let at = 0;
  for (const [a, b] of cut) {
    text += message.slice(at, a);
    at = b;
  }
  text += message.slice(at);
  return { requests: requests.filter((r) => r.arg), text: text.replace(/\s{2,}/g, " ").trim() };
}
