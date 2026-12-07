import { roundPrice } from "../util/money.js";
import type { Settings } from "./settings.js";

const RULES = ["voice", "read", "song", "sound", "video", "share"] as const;

/**
 * The donation prices in another currency, when the King changes bot.currency: converted at `rate` (new units per old
 * unit) and rounded to two significant digits, so ₺50 becomes $1.2, not $1.1737. KICKs prices stay as they are.
 */
export function convertPrices(d: Settings["donations"], rate: number): Partial<Settings["donations"]> {
  const out: Partial<Settings["donations"]> = { alertFrom: roundPrice(d.alertFrom * rate), bigFrom: Math.max(0.01, roundPrice(d.bigFrom * rate)) };
  for (const k of RULES) out[k] = { ...d[k], min: Math.max(0.01, roundPrice(d[k].min * rate)) };
  return out;
}
