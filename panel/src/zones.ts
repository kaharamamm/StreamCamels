/** Time zones: the ones to pick from, what the browser can use, and how one reads in the list. */

const known = new Map<string, boolean>();

/** An unknown name makes every date and time written with it throw. */
export function isZone(zone: string): boolean {
  let ok = known.get(zone);
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      ok = zone !== "";
    } catch {
      ok = false;
    }
    known.set(zone, ok);
  }
  return ok;
}

/** The PC's own time zone. */
export const pcZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The zone when it can be used, else the PC's. */
export const usableZone = (zone: string | undefined): string => (zone && isZone(zone) ? zone : pcZone());

let all: string[] | null = null;
/** Every zone the browser knows, UTC included. */
export function allZones(): string[] {
  all ??= [...new Set([...Intl.supportedValuesOf("timeZone"), "UTC"])].sort((a, b) => a.localeCompare(b));
  return all;
}

/** Letters only, so "istanbul", "İstanbul" and "new york" find Europe/Istanbul and America/New_York. */
const plain = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/[_/\s]+/g, " ")
    .trim();

/** The zones with every typed word in them, names starting with it first. A right name missing from the list (a newer or older spelling) is offered as typed. */
export function findZones(text: string, list: string[] = allZones()): string[] {
  const q = plain(text);
  if (!q) return list;
  const words = q.split(" ");
  const hits = list.filter((z) => words.every((w) => plain(z).includes(w)));
  const starts = (z: string) => plain(z.split("/").at(-1)!).startsWith(q);
  const sorted = [...hits.filter(starts), ...hits.filter((z) => !starts(z))];
  const typed = text.trim();
  return /^[A-Za-z]+\/[A-Za-z_/+-]+\d*$/.test(typed) && isZone(typed) && !sorted.some((z) => z.toLowerCase() === typed.toLowerCase()) ? [typed, ...sorted] : sorted;
}

/** "GMT+3 · 14:05": how far it is from Greenwich, and the time there now. */
export function zoneNote(zone: string, at: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "shortOffset", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("timeZoneName")} · ${get("hour")}:${get("minute")}`;
}
