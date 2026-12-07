import type { Logger } from "../logger.js";
import type { KickApi } from "./api.js";
import { WANTED_EVENTS } from "./types.js";

export interface SubscriptionReport {
  existing: string[];
  created: string[];
  failed: Array<{ name: string; error: string }>;
}

/**
 * Makes sure the streamer's channel is subscribed to every event CamelBot uses.
 * The webhook URL itself is set once in the Kick developer page, not per subscription.
 */
export async function ensureSubscriptions(api: KickApi, log: Logger): Promise<SubscriptionReport> {
  const current = await api.listSubscriptions();
  const have = new Set(current.filter((s) => s.method === "webhook").map((s) => `${s.event}@${s.version}`));
  const missing = WANTED_EVENTS.filter((e) => !have.has(`${e.name}@${e.version}`));
  const report: SubscriptionReport = {
    existing: WANTED_EVENTS.filter((e) => have.has(`${e.name}@${e.version}`)).map((e) => e.name),
    created: [],
    failed: [],
  };
  if (missing.length === 0) return report;

  const results = await api.createSubscriptions(missing);
  for (const r of results) {
    if (r.error) report.failed.push({ name: r.name, error: r.error });
    else report.created.push(r.name);
  }
  if (report.failed.length) log.warn({ failed: report.failed }, "some Kick event subscriptions failed");
  else log.info({ created: report.created }, "Kick event subscriptions created");
  return report;
}
