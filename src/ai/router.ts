import type { Logger } from "../logger.js";
import { type BudgetGuard, costUsd } from "./budget.js";
import { NoAiAvailableError, spentOf, type AiProvider, type AiRequest, type AiResult } from "./types.js";
export type { AiResult };

/**
 * Picks who answers: Claude while it has budget and credits, otherwise (or when Claude fails or declines)
 * the free Gemini backup. Every call is recorded for the daily budget.
 */
export interface AiCallInfo {
  provider: string;
  model: string;
  purpose: string;
  who: string | undefined;
  usage: AiResult<unknown>["usage"];
  usd: number;
  ms: number;
}

export class AiRouter {
  constructor(
    private readonly providers: AiProvider[],
    private readonly budget: BudgetGuard,
    private readonly log: Logger,
    /** Hears about every successful call (the panel's activity log). */
    private readonly observer?: (call: AiCallInfo) => void,
  ) {}

  /** Providers that would be tried right now, in order. */
  plan(): AiProvider[] {
    return this.providers.filter((p) => p.available() && (!p.paid || this.budget.allowsPaid()));
  }

  async generate<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    const attempts: string[] = [];
    for (const provider of this.plan()) {
      const started = Date.now();
      try {
        const res = await provider.generate(req);
        const ms = Date.now() - started;
        const usd = costUsd(res.model, res.usage, provider.paid);
        this.budget.record({ provider: provider.name, model: res.model, purpose: req.purpose, usage: res.usage, usd, who: req.who, ms });
        this.observer?.({ provider: provider.name, model: res.model, purpose: req.purpose, who: req.who, usage: res.usage, usd, ms });
        return { ...res, provider: provider.name, usd };
      } catch (err) {
        const reason = (err as Error).message;
        attempts.push(`${provider.name}: ${reason}`);
        // An answer that could not be used still costs money: it counts for the daily limit and the usage screen.
        const spent = spentOf(err);
        if (spent) this.budget.record({ provider: provider.name, model: spent.model, purpose: req.purpose, usage: spent.usage, usd: costUsd(spent.model, spent.usage, provider.paid), who: req.who, ms: Date.now() - started });
        this.log.warn({ provider: provider.name, purpose: req.purpose, reason }, "AI provider failed, trying the next one");
      }
    }
    throw new NoAiAvailableError(attempts);
  }

  status(): { providers: Array<{ name: string; available: boolean }>; spentTodayUsd: number; dailyLimitUsd: number | undefined } {
    return {
      providers: this.providers.map((p) => ({ name: p.name, available: p.available() })),
      spentTodayUsd: this.budget.spentToday(),
      dailyLimitUsd: this.budget.limitUsd,
    };
  }
}
