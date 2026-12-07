import type { Database } from "../db/database.js";

export interface UsageTotals {
  usd: number;
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface TokenBucket {
  start: number;
  cache: number;
  input: number;
  output: number;
  usd: number;
}

/** Totals of AI use between two times. */
export function usageBetween(db: Database, from: number, to: number): UsageTotals {
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(usd),0) AS usd, COUNT(*) AS calls, COALESCE(SUM(input_tokens),0) AS input, COALESCE(SUM(output_tokens),0) AS output,
              COALESCE(SUM(cache_read_tokens),0) AS cacheRead, COALESCE(SUM(cache_write_tokens),0) AS cacheWrite
       FROM ai_usage WHERE at >= ? AND at < ?`,
    )
    .get(from, to) as unknown as UsageTotals;
  return r;
}

/** Totals for calendar days whose key starts with `prefix` ("2026-12" for a month). */
export function usageForDays(db: Database, prefix: string): UsageTotals {
  return db
    .prepare(
      `SELECT COALESCE(SUM(usd),0) AS usd, COUNT(*) AS calls, COALESCE(SUM(input_tokens),0) AS input, COALESCE(SUM(output_tokens),0) AS output,
              COALESCE(SUM(cache_read_tokens),0) AS cacheRead, COALESCE(SUM(cache_write_tokens),0) AS cacheWrite
       FROM ai_usage WHERE day LIKE ?`,
    )
    .get(`${prefix}%`) as unknown as UsageTotals;
}

/** Tokens in fixed buckets ending now (default: last hour in 5-minute steps). */
export function tokenBuckets(db: Database, now: number, buckets = 12, bucketMs = 5 * 60_000): TokenBucket[] {
  const end = Math.ceil(now / bucketMs) * bucketMs;
  const start = end - buckets * bucketMs;
  const out: TokenBucket[] = Array.from({ length: buckets }, (_, i) => ({ start: start + i * bucketMs, cache: 0, input: 0, output: 0, usd: 0 }));
  const rows = db
    .prepare("SELECT at, input_tokens AS input, output_tokens AS output, cache_read_tokens AS cache, cache_write_tokens AS cw, usd FROM ai_usage WHERE at >= ? AND at < ?")
    .all(start, end) as Array<{ at: number; input: number; output: number; cache: number; cw: number; usd: number }>;
  for (const r of rows) {
    const b = out[Math.floor((r.at - start) / bucketMs)];
    if (!b) continue;
    b.cache += r.cache;
    b.input += r.input + r.cw;
    b.output += r.output;
    b.usd += r.usd;
  }
  return out;
}

/** Moderation actions since a time, by kind. */
export function moderationSince(db: Database, since: number): { warned: number; deleted: number; timeouts: number; bans: number } {
  const rows = db.prepare("SELECT action, COUNT(*) AS n FROM mod_log WHERE at >= ? GROUP BY action").all(since) as Array<{ action: string; n: number }>;
  const out = { warned: 0, deleted: 0, timeouts: 0, bans: 0 };
  for (const r of rows) {
    if (r.action.startsWith("timeout")) out.timeouts += r.n;
    else if (r.action === "ban") out.bans += r.n;
    else if (r.action === "warn") out.warned += r.n;
    else if (r.action.startsWith("delete")) out.deleted += r.n;
  }
  return out;
}
