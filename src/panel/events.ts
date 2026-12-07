import type { FastifyInstance } from "fastify";
import { EVENT_TYPES, type EventLog, type EventType, type StreamEvent } from "../core/events.js";
import type { Rates } from "../donations/rates.js";
import type { AlertCenter } from "../overlays/alerts.js";
import type { SettingsStore } from "../settings/settings.js";

export interface EventRoutesDeps {
  events: EventLog;
  alerts: AlertCenter;
  rates: Rates;
  settings: SettingsStore;
  now: () => number;
  /** Where "this stream" starts (the live stream, else the last one, else today). */
  since: () => { at: number; kind: "live" | "last" | "today" };
  startOfToday: () => number;
}

/** The Events screen and the Overview card: follows, subs, gifts, KICKs, donations and raids, thanked and replayed. */
export function registerEvents(app: FastifyInstance, d: EventRoutesDeps): void {
  app.get<{ Querystring: { range?: string; types?: string; unthanked?: string; q?: string; before?: string; limit?: string } }>("/api/stream-events", async (req) => {
    const range = req.query.range === "today" || req.query.range === "30d" ? req.query.range : "stream";
    const win = d.since();
    const from = range === "today" ? d.startOfToday() : range === "30d" ? d.now() - 30 * 86_400_000 : win.at;
    const types = String(req.query.types ?? "")
      .split(",")
      .filter((t): t is EventType => (EVENT_TYPES as string[]).includes(t));
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const events = d.events.list({ from, types, unthanked: req.query.unthanked === "1", q: req.query.q ?? "", before: Number(req.query.before) || undefined, limit: limit + 1 });
    const home = d.settings.get().bot.currency;
    const usd = await d.rates.rate("USD", home).catch(() => null);
    const r = d.settings.get().earnings;
    return {
      range,
      since: from,
      sinceKind: range === "stream" ? win.kind : range,
      currency: home,
      summary: d.events.summary(from),
      events: events.slice(0, limit),
      more: events.length > limit,
      top: d.events.top(from, Number.MAX_SAFE_INTEGER, usd === null ? null : { kick: r.kickUsd * usd, sub: r.subUsd * usd }),
    };
  });

  app.post<{ Params: { id: string }; Body: { thanked?: boolean } }>("/api/stream-events/:id/thank", async (req, reply) => {
    const e = d.events.thank(Number(req.params.id), req.body?.thanked !== false);
    return e ? { ok: true, event: e } : reply.code(404).send({ error: "That event is gone." });
  });

  /** Plays the event's alert on stream again, even when that kind of alert is switched off (the King asked for it). */
  app.post<{ Params: { id: string } }>("/api/stream-events/:id/replay", async (req, reply) => {
    const e = d.events.get(Number(req.params.id));
    if (!e) return reply.code(404).send({ error: "That event is gone." });
    d.alerts.show(alertOf(e));
    return { ok: true };
  });
}

/** The alert an event played (or would have played). */
export function alertOf(e: StreamEvent) {
  return {
    type: e.type,
    who: e.who,
    amount: e.amount,
    message: e.message,
    title: e.type === "donation" ? e.title : null,
    ...(e.type === "donation" ? { source: e.source, big: e.big } : {}),
  };
}
