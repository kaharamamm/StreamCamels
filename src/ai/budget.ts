import type { Database } from "../db/database.js";
import type { AiPurpose, AiUsage } from "./types.js";

/**
 * USD per million tokens (Claude API list prices, Dec 2026; prompts up to 100K tokens).
 * cacheWrite is the 1-hour cache price (2x input), which is what ClaudeProvider uses.
 */
interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const PRICES: Record<string, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 4 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 4 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 8 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 8 },
};
/** Unknown Claude models are costed like the most expensive one we use, so cost reports err on the high side. */
const FALLBACK_PRICE: Price = { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 20 };

/** USD per million tokens for a model (the panel splits costs by token kind with it). */
export function priceOf(model: string): Price {
  return PRICES[model] ?? FALLBACK_PRICE;
}

/** Anthropic's web search: $10 per 1,000 searches (the pages read are billed as input tokens). */
export const WEB_SEARCH_USD = 0.01;

export function costUsd(model: string, usage: AiUsage, paid: boolean): number {
  if (!paid) return 0;
  const p = PRICES[model] ?? FALLBACK_PRICE;
  return (
    (usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      usage.cacheReadTokens * p.cacheRead +
      usage.cacheWriteTokens * p.cacheWrite) /
      1_000_000 +
    (usage.webSearches ?? 0) * WEB_SEARCH_USD
  );
}

/** Tracks paid AI spend per calendar day (streamer's time zone), with an optional daily cap (none by default). */
export class BudgetGuard {
  private dayFormat: Intl.DateTimeFormat;
  private zone: string;
  private readonly timezone: () => string;

  private readonly limit: () => number | undefined;

  /** `dailyLimitUsd` may be a getter so the panel's setting applies at once. */
  constructor(
    private readonly db: Database,
    dailyLimitUsd: number | undefined | (() => number | undefined),
    timezone: string | (() => string),
    private readonly now: () => number = Date.now,
  ) {
    this.limit = typeof dailyLimitUsd === "function" ? dailyLimitUsd : () => dailyLimitUsd;
    this.timezone = typeof timezone === "function" ? timezone : () => timezone;
    this.zone = this.timezone();
    this.dayFormat = BudgetGuard.format(this.zone);
  }

  private static format(zone: string): Intl.DateTimeFormat {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
    }
  }

  /** The day in the streamer's time zone; a zone changed in Settings applies at once (no restart). */
  today(): string {
    const zone = this.timezone();
    if (zone !== this.zone) {
      this.zone = zone;
      this.dayFormat = BudgetGuard.format(zone);
    }
    return this.dayFormat.format(this.now());
  }

  spentToday(): number {
    const row = this.db.prepare("SELECT COALESCE(SUM(usd), 0) AS usd FROM ai_usage WHERE day = ?").get(this.today()) as { usd: number };
    return row.usd;
  }

  allowsPaid(): boolean {
    const limit = this.limit();
    return limit === undefined || this.spentToday() < limit;
  }

  get limitUsd(): number | undefined {
    return this.limit();
  }

  record(entry: { provider: string; model: string; purpose: AiPurpose; usage: AiUsage; usd: number; who?: string | undefined; ms?: number }): void {
    this.db
      .prepare(
        `INSERT INTO ai_usage (at, day, provider, model, purpose, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, usd, who, ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.now(),
        this.today(),
        entry.provider,
        entry.model,
        entry.purpose,
        entry.usage.inputTokens,
        entry.usage.outputTokens,
        entry.usage.cacheReadTokens,
        entry.usage.cacheWriteTokens,
        entry.usd,
        entry.who ?? null,
        entry.ms ?? null,
      );
  }
}
