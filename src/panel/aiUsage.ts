import type { FastifyInstance } from "fastify";
import { priceOf } from "../ai/budget.js";
import type { Database } from "../db/database.js";
import type { SecretStore, SettingsStore } from "../settings/settings.js";
import { monthKey, startOfDay } from "../util/time.js";
import { usageForDays } from "./usage.js";

interface Row {
  at: number;
  day: string;
  provider: string;
  model: string;
  purpose: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  usd: number;
  who: string | null;
  ms: number | null;
}

export type UsageRange = "today" | "7d" | "14d" | "month";

/** Everything the AI & usage screen shows, for one range. */
export function aiUsage(db: Database, now: number, timeZone: string, range: UsageRange) {
  const today = startOfDay(now, timeZone);
  const days = range === "today" ? 1 : range === "7d" ? 7 : range === "14d" ? 14 : 0;
  const month = monthKey(now, timeZone);
  const select = `SELECT at, day, provider, model, purpose, input_tokens AS input, output_tokens AS output, cache_read_tokens AS cacheRead,
                  cache_write_tokens AS cacheWrite, usd, who, ms FROM ai_usage`;
  const rows = (
    range === "month"
      ? db.prepare(`${select} WHERE day LIKE ? ORDER BY at`).all(`${month}%`)
      : db.prepare(`${select} WHERE at >= ? ORDER BY at`).all(today - (days - 1) * 86_400_000)
  ) as unknown as Row[];

  const totals = { usd: 0, calls: rows.length, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const kinds = { cacheRead: { tokens: 0, usd: 0 }, input: { tokens: 0, usd: 0 }, output: { tokens: 0, usd: 0 }, cacheWrite: { tokens: 0, usd: 0 } };
  const purposes = new Map<string, { calls: number; usd: number }>();
  const perDay = new Map<string, number>();
  for (const r of rows) {
    totals.usd += r.usd;
    totals.input += r.input;
    totals.output += r.output;
    totals.cacheRead += r.cacheRead;
    totals.cacheWrite += r.cacheWrite;
    const paid = r.provider === "claude";
    const p = priceOf(r.model);
    const add = (k: keyof typeof kinds, tokens: number, price: number) => {
      kinds[k].tokens += tokens;
      if (paid) kinds[k].usd += (tokens * price) / 1_000_000;
    };
    add("cacheRead", r.cacheRead, p.cacheRead);
    add("input", r.input, p.input);
    add("output", r.output, p.output);
    add("cacheWrite", r.cacheWrite, p.cacheWrite);
    const pu = purposes.get(r.purpose) ?? { calls: 0, usd: 0 };
    pu.calls += 1;
    pu.usd += r.usd;
    purposes.set(r.purpose, pu);
    perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.usd);
  }

  // Every day in the range, oldest first, zeros included (so the chart has gaps where nothing happened).
  const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const chartDays: string[] = [];
  if (range === "month") {
    for (let t = today; dayKey.format(t).startsWith(month); t -= 86_400_000) chartDays.unshift(dayKey.format(t));
  } else {
    for (let i = days - 1; i >= 0; i--) chartDays.push(dayKey.format(today - i * 86_400_000 + 12 * 3_600_000));
  }
  const allIn = totals.input + totals.cacheRead + totals.cacheWrite;
  return {
    range,
    totals: {
      ...totals,
      tokens: allIn + totals.output,
      perCall: totals.calls ? totals.usd / totals.calls : 0,
      cacheHit: allIn ? totals.cacheRead / allIn : 0,
    },
    perDay: chartDays.map((day) => ({ day, usd: perDay.get(day) ?? 0 })),
    kinds,
    purposes: [...purposes.entries()].map(([purpose, v]) => ({ purpose, ...v })).sort((a, b) => b.usd - a.usd),
    recent: rows
      .slice(-25)
      .reverse()
      .map((r) => ({ at: r.at, purpose: r.purpose, who: r.who, model: r.model, provider: r.provider, input: r.input + r.cacheRead + r.cacheWrite, cached: r.cacheRead, output: r.output, usd: r.usd, ms: r.ms })),
    monthUsd: usageForDays(db, month).usd,
  };
}

export function registerAiUsage(app: FastifyInstance, deps: { db: Database; settings: SettingsStore; secrets: SecretStore; now: () => number; providers: () => Array<{ name: string; available: boolean }> }): void {
  app.get<{ Querystring: { range?: string } }>("/api/ai/usage", async (req) => {
    const range = (["today", "7d", "14d", "month"].includes(req.query.range ?? "") ? req.query.range : "14d") as UsageRange;
    return {
      ...aiUsage(deps.db, deps.now(), deps.settings.get().bot.timezone, range),
      providers: deps.providers(),
      keys: { anthropic: deps.secrets.source("anthropicApiKey"), gemini: deps.secrets.source("geminiApiKey") },
      settings: deps.settings.get().ai,
    };
  });
}
