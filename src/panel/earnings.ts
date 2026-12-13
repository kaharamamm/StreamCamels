import type { FastifyInstance } from "fastify";
import type { Earnings, EarningsGroup, EarningsRange } from "../earnings/earnings.js";

export const RANGES: EarningsRange[] = ["stream", "last", "7d", "30d", "all"];
const GROUPS: EarningsGroup[] = ["hour", "day", "week", "month"];

/** The Earnings screen: counts and estimated money for a stream, 7 or 30 days, or everything. */
export function registerEarnings(app: FastifyInstance, d: { earnings: Earnings; ratesDate: () => string | null }): void {
  app.get<{ Querystring: { range?: string; group?: string } }>("/api/earnings", async (req) => {
    const range = RANGES.includes(req.query.range as EarningsRange) ? (req.query.range as EarningsRange) : "30d";
    const group = GROUPS.includes(req.query.group as EarningsGroup) ? (req.query.group as EarningsGroup) : undefined;
    return { ...(await d.earnings.report(range, group)), ratesDate: d.ratesDate() };
  });
}
