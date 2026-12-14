import type { FastifyInstance } from "fastify";
import type { Database } from "../db/database.js";
import { kvSet } from "../db/kv.js";
import type { EarningsRange } from "../earnings/earnings.js";
import { SUBS_OPEN_KEY, type Stats } from "../stats/stats.js";
import { RANGES } from "./earnings.js";

export interface StatsRouteDeps {
  db: Database;
  now: () => number;
  /** Reads the channel from Kick again (subs and the rest). */
  refreshKick: () => Promise<void>;
}

/** The Statistics screen: viewers, chat and Kick's tick and partner steps, for a stream, 7 or 30 days, or everything. */
export function registerStats(app: FastifyInstance, stats: Stats, d: StatsRouteDeps): void {
  app.get<{ Querystring: { range?: string } }>("/api/stats", async (req) => stats.report(RANGES.includes(req.query.range as EarningsRange) ? (req.query.range as EarningsRange) : "30d"));
  // The refresh button: Kick's numbers are read every 10 minutes; this reads them now.
  app.post("/api/stats/refresh", async () => {
    await d.refreshKick();
    return { ok: true };
  });
  // "My subs are already open": Kick tells apps only how many subscribe, so a channel nobody subscribed to yet needs the streamer's word.
  app.post<{ Body: { open?: unknown } }>("/api/stats/subs-open", async (req) => {
    kvSet(d.db, SUBS_OPEN_KEY, req.body?.open === true ? "1" : null, d.now());
    return { ok: true };
  });
}
