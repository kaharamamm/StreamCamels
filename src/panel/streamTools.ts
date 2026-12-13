import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { StreamEffects } from "../obs/effects.js";
import { describeEffect, type Effect } from "../obs/effects.js";
import type { GoalBar } from "../overlays/goal.js";
import type { Giveaways } from "../plugins/giveaways.js";
import type { SettingsStore } from "../settings/settings.js";
import { clockOf, type Markers } from "../stream/markers.js";

export interface StreamToolsDeps {
  giveaways: Giveaways;
  markers: Markers;
  goal: GoalBar;
  effects: StreamEffects;
  settings: SettingsStore;
  activity: ActivityLog;
}

const KINDS = ["scene", "source", "filter", "shake", "zoom"];

/** Giveaways (Bot Commands), stream markers (Stream, Statistics), the goal bar (Overlays) and trying a reward effect (Channel points). */
export function registerStreamTools(app: FastifyInstance, d: StreamToolsDeps): void {
  app.get("/api/giveaway", async () => d.giveaways.state());

  app.post<{ Body: { prize?: string; minutes?: number } }>("/api/giveaway/start", async (req, reply) => {
    const prize = String(req.body?.prize ?? "");
    const problem = await d.giveaways.start(prize, Number(req.body?.minutes ?? 0));
    if (problem) return reply.code(400).send({ error: problem });
    d.activity.add("order", `Giveaway started from the panel: ${prize.slice(0, 80)}`);
    return { ok: true, state: d.giveaways.state() };
  });

  for (const what of ["draw", "redraw", "cancel"] as const) {
    app.post(`/api/giveaway/${what}`, async (_req, reply) => {
      const problem = await d.giveaways[what]();
      if (problem) return reply.code(409).send({ error: problem });
      return { ok: true, state: d.giveaways.state() };
    });
  }

  app.post<{ Body: { note?: string } }>("/api/markers", async (req, reply) => {
    const res = await d.markers.add(String(req.body?.note ?? ""), "you");
    if (!res.ok) return reply.code(409).send({ error: res.problem });
    return { ok: true, time: res.offset === null ? null : clockOf(res.offset) };
  });

  app.post<{ Params: { id: string } }>("/api/markers/:id/remove", async (req, reply) => (d.markers.remove(Number(req.params.id)) ? { ok: true } : reply.code(404).send({ error: "No such marker." })));

  app.get("/api/goal", async () => d.goal.state());

  /** The hand-set number: add to it (+1, -1) or set it. */
  app.post<{ Body: { add?: number; value?: number } }>("/api/goal/manual", async (req) => {
    const g = d.settings.get().overlays.goal;
    const next = req.body?.value !== undefined ? Number(req.body.value) : g.manual + Number(req.body?.add ?? 0);
    d.settings.update("overlays", { goal: { ...g, manual: Math.max(0, Math.min(10_000_000, Number.isFinite(next) ? next : g.manual)) } });
    return { ok: true, state: d.goal.tick() };
  });

  /** Counts again from now (a goal that runs over several streams). */
  app.post("/api/goal/restart", async () => {
    const g = d.settings.get().overlays.goal;
    d.settings.update("overlays", { goal: { ...g, setAt: Date.now(), manual: g.kind === "manual" ? 0 : g.manual } });
    d.activity.add("order", "Goal bar counts again from now (panel)");
    return { ok: true, state: d.goal.tick() };
  });

  /** Plays a reward's effect once, from the reward editor. */
  app.post<{ Body: Partial<Effect> }>("/api/effects/try", async (req, reply) => {
    const b = req.body ?? {};
    if (!KINDS.includes(String(b.kind))) return reply.code(400).send({ error: "Unknown effect." });
    const e: Effect = { kind: b.kind as Effect["kind"], target: String(b.target ?? ""), filter: String(b.filter ?? ""), seconds: Math.min(60, Math.max(1, Number(b.seconds) || 5)) };
    try {
      await d.effects.run(e, "a try from the panel");
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
    return { ok: true, what: describeEffect(e) };
  });
}
