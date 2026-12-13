import type { FastifyInstance } from "fastify";
import type { EarningsRange } from "../earnings/earnings.js";
import type { Stats } from "../stats/stats.js";
import { RANGES } from "./earnings.js";

/** The Statistics screen: viewers, chat and Kick's tick and partner steps, for a stream, 7 or 30 days, or everything. */
export function registerStats(app: FastifyInstance, stats: Stats): void {
  app.get<{ Querystring: { range?: string } }>("/api/stats", async (req) => stats.report(RANGES.includes(req.query.range as EarningsRange) ? (req.query.range as EarningsRange) : "30d"));
}
