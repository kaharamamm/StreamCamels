import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import { currencyCode } from "../util/money.js";

/**
 * Exchange rates, so money from every platform shows in the King's own currency (bot.currency) and one set of prices
 * works for all of them. Rates are the European Central Bank's daily reference rates (published on working days
 * around 16:00 CET), read at most twice a day and kept in the database, so a restart or a day without the ECB still
 * has the last ones.
 */

const ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const REFRESH_MS = 12 * 3_600_000;

interface Stored {
  /** The ECB's date for these rates. */
  date: string;
  fetchedAt: number;
  /** Units of each currency per euro. */
  perEur: Record<string, number>;
}

export class Rates {
  private loading: Promise<void> | undefined;

  constructor(
    private readonly d: {
      db: Database;
      log: Logger;
      fetchImpl: typeof fetch;
      now: () => number;
    },
  ) {}

  private stored(): Stored | null {
    const row = this.d.db.prepare("SELECT value FROM kv WHERE key = 'fx_rates'").get() as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as Stored;
    } catch {
      return null;
    }
  }

  /** The date of the rates in use, or null before the first read. */
  date(): string | null {
    return this.stored()?.date ?? null;
  }

  /** Units of `to` for one `from`, from the rates in hand (no request); null when either is unknown. */
  rateNow(from: string, to: string): number | null {
    const a = currencyCode(from);
    const b = currencyCode(to);
    if (a === b) return 1;
    const perEur = this.stored()?.perEur;
    if (!perEur) return null;
    const fromPerEur = a === "EUR" ? 1 : perEur[a];
    const toPerEur = b === "EUR" ? 1 : perEur[b];
    return fromPerEur && toPerEur ? toPerEur / fromPerEur : null;
  }

  /** Units of `to` for one `from`, reading today's rates first when the ones in hand are old. */
  async rate(from: string, to: string): Promise<number | null> {
    if (currencyCode(from) === currencyCode(to)) return 1;
    const s = this.stored();
    if (!s || this.d.now() - s.fetchedAt > REFRESH_MS) await this.refresh();
    return this.rateNow(from, to);
  }

  /** An amount in another currency (to the cent), or null when either currency has no rate. */
  async convert(amount: number, from: string, to: string): Promise<number | null> {
    const r = await this.rate(from, to);
    return r === null ? null : Math.round(amount * r * 100) / 100;
  }

  /** Reads today's rates (one request at a time; a failure keeps the last ones). */
  refresh(): Promise<void> {
    this.loading ??= (async () => {
      try {
        const res = await this.d.fetchImpl(ECB, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`ECB answered ${res.status}`);
        const parsed = parseEcb(await res.text());
        if (!parsed) throw new Error("ECB rates not understood");
        const value: Stored = { ...parsed, fetchedAt: this.d.now() };
        this.d.db
          .prepare("INSERT INTO kv (key, value, updated_at) VALUES ('fx_rates', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
          .run(JSON.stringify(value), this.d.now());
      } catch (err) {
        this.d.log.warn({ err: (err as Error).message }, "exchange rates not read");
      } finally {
        this.loading = undefined;
      }
    })();
    return this.loading;
  }
}

/** The ECB's daily XML: <Cube time='2026-12-04'> with <Cube currency='USD' rate='1.0512'/> lines. */
export function parseEcb(xml: string): { date: string; perEur: Record<string, number> } | null {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const perEur: Record<string, number> = {};
  for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) {
    const rate = Number(m[2]);
    if (rate > 0) perEur[m[1]!] = rate;
  }
  return date && perEur.USD ? { date, perEur } : null;
}

/**
 * SQL for a donation's worth in the King's currency: exactly what was given when it came in that currency, else its
 * dollar worth on arrival at today's rate (null without a rate). Use with `worthParams`.
 */
export const WORTH_SQL = "(CASE WHEN UPPER(currency) = ? THEN amount ELSE value_usd * ? END)";
export function worthParams(home: string, usdToHome: number | null): [string, number | null] {
  return [currencyCode(home), usdToHome];
}
