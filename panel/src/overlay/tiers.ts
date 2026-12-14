// No imports: the tests (Node) load this file, and the rest of the overlay code needs a browser.

/** One look of an alert kind (src/overlays/designs.ts alertTierSchema): null is the tier below's, then the design's. */
export interface AlertTier {
  from: number;
  big?: boolean;
  label: string | null;
  title: string | null;
  line: string | null;
  motion: string | null;
  place: string | null;
  size: number | null;
  seconds: number | null;
  color: "accent" | "money" | "custom" | null;
  customColor: string;
  media: { file: string; place: "card" | "tile" | "screen" } | null;
  sound: string | null;
  volume: number | null;
}

/** What the tier choice reads of an alert. */
interface Played {
  type: string;
  amount: number | null;
  big?: boolean;
}

/** How this alert plays: its kind's tier (src/overlays/designs.ts alertTierSchema), what it leaves unset from the first. */
export type Look = Omit<AlertTier, "from" | "big">;
const PLAIN: Look = { label: null, title: null, line: null, motion: null, place: null, size: null, seconds: null, color: null, customColor: "#ffffff", media: null, sound: null, volume: null };
const LOOK_KEYS = Object.keys(PLAIN) as Array<keyof Look & string>;

/**
 * The highest tier the alert's number reaches, on top of the kind's first tier. The donation's big tier starts at the
 * big amount (Donations); a big donation always reaches it.
 */
export function lookFor(a: Played, kinds: Partial<Record<string, AlertTier[]>> | undefined, bigFrom = 0): Look {
  const tiers = kinds?.[a.type] ?? [];
  const n = a.amount ?? 0;
  const from = (t: AlertTier) => (t.big ? (a.big ? Math.min(bigFrom, n) : bigFrom || Infinity) : t.from);
  const reached = tiers
    .slice(1)
    .filter((t) => from(t) <= n)
    .sort((x, y) => from(y) - from(x))[0];
  const look: Look = { ...PLAIN };
  for (const t of [tiers[0], reached]) {
    if (!t) continue;
    for (const k of LOOK_KEYS) if (k !== "customColor" && t[k] !== null && t[k] !== undefined) (look as Record<string, unknown>)[k] = t[k];
    if (t.color === "custom") look.customColor = t.customColor;
  }
  return look;
}
