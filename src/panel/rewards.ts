import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { KickApi } from "../kick/api.js";
import type { Rewards } from "../rewards/rewards.js";
import { ownerWords } from "../i18n/i18n.js";
import { decodeEntities, REWARD_KINDS, rewardDefs } from "../rewards/rewards.js";
import type { Speech } from "../rewards/speech.js";
import type { SettingsStore } from "../settings/settings.js";

export interface RewardRoutesDeps {
  api: Pick<KickApi, "channelRewards">;
  rewards: Rewards;
  /** Start of this stream (or of the last one, or of today), for the counts. */
  since: () => { at: number; kind: "live" | "last" | "today" };
  speech: Speech;
  settings: SettingsStore;
  ttsDir: string;
}

/** The Channel points screen (rewards, redemptions, the hero vote) and the text-to-speech clips the alerts page plays. */
export function registerRewards(app: FastifyInstance, d: RewardRoutesDeps): void {
  app.get("/api/rewards", async () => {
    const v = d.settings.get().voice;
    return {
      defs: rewardDefs(ownerWords(d.settings.get().bot).title),
      status: d.rewards.status(),
      heroVotes: d.rewards.heroVotes(),
      tts: { hasKey: d.speech.hasKey(), hasVoice: Boolean(v.defaultId), voiceName: v.defaultName, menu: v.menu.length },
    };
  });

  /** The owner's ElevenLabs voices (names and ElevenLabs' own samples; nothing new is spoken). */
  app.get("/api/rewards/voices", async (_req, reply) => {
    try {
      return await d.speech.voices();
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /**
   * Every reward on the channel (CamelBot's, other apps', made on kick.com), read from Kick, with this stream's count;
   * then CamelBot's own rewards that are not on Kick (switched off, waiting for a voice, or refused by Kick).
   */
  app.get("/api/rewards/kick", async (_req, reply) => {
    let list: Awaited<ReturnType<KickApi["channelRewards"]>>;
    try {
      list = await d.api.channelRewards();
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
    const per = d.rewards.stats(d.since().at).perReward;
    const cfg = d.settings.get().rewards;
    const out = list.map((r) => {
      const kind = d.rewards.kindOf(r.id);
      const own = d.rewards.customOf(r.id);
      return {
        id: r.id as string | null,
        title: decodeEntities(r.title),
        description: decodeEntities(r.description ?? ""),
        cost: r.cost,
        color: r.background_color ?? null,
        enabled: r.is_enabled !== false,
        paused: r.is_paused === true,
        input: r.is_user_input_required === true,
        // CamelBot's: a built-in kind or one of the King's own (by its id in the settings).
        key: (kind ?? own?.id ?? null) as string | null,
        action: (kind ?? own?.action ?? null) as string | null,
        count: per[r.id] ?? 0,
        error: kind ? d.rewards.status()[kind].error : own ? d.rewards.customError(own.id) : null,
        blocked: kind ? d.rewards.blocked(kind) : null,
        leftover: !kind && !own && d.rewards.isLeftover(r.id),
      };
    });
    const onKick = new Set(out.map((r) => r.key).filter(Boolean));
    for (const kind of REWARD_KINDS) {
      if (onKick.has(kind)) continue;
      const look = d.rewards.look(kind);
      out.push({ id: null, ...look, cost: cfg[kind].cost, enabled: false, paused: cfg[kind].paused === true, input: true, key: kind, action: kind, count: 0, error: d.rewards.status()[kind].error, blocked: d.rewards.blocked(kind), leftover: false });
    }
    for (const c of cfg.custom) {
      if (onKick.has(c.id)) continue;
      out.push({ id: null, title: c.title, description: c.description, color: c.color, cost: c.cost, enabled: false, paused: c.paused, input: c.input, key: c.id, action: c.action, count: 0, error: d.rewards.customError(c.id), blocked: null, leftover: false });
    }
    return out;
  });

  /** The latest redemptions and this stream's counts. */
  app.get("/api/redemptions", async () => {
    const since = d.since();
    return { since: since.at, sinceKind: since.kind, stats: d.rewards.stats(since.at), items: d.rewards.recent(40) };
  });

  app.post<{ Params: { id: string; what: string } }>("/api/redemptions/:id/:what", async (req, reply) => {
    if (req.params.what !== "done" && req.params.what !== "refund") return reply.code(404).send({ error: "Unknown action." });
    try {
      await d.rewards.settleByHand(req.params.id, req.params.what === "done");
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /**
   * Deletes one of CamelBot's rewards from Kick: key is a built-in kind or the id of one of the King's own; kickId a
   * reward CamelBot made but no longer uses (never one it did not make).
   */
  app.post<{ Body: { key?: string; kickId?: string } }>("/api/rewards/delete", async (req, reply) => {
    const key = String(req.body?.key ?? "");
    const kickId = String(req.body?.kickId ?? "");
    if (!key && !/^[0-9A-Za-z]{10,40}$/.test(kickId)) return reply.code(400).send({ error: "Which reward?" });
    try {
      if (key) await d.rewards.deleteFromKick(key);
      else await d.rewards.deleteLeftover(kickId);
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** CamelBot's own wording for its built-in rewards (what an empty title or description goes back to). */
  app.get("/api/rewards/defaults", async () => {
    const defs = rewardDefs(ownerWords(d.settings.get().bot).title);
    return Object.fromEntries(REWARD_KINDS.map((k) => [k, defs[k]]));
  });

  app.post("/api/rewards/sync", async () => {
    await d.rewards.sync();
    return { status: d.rewards.status() };
  });

  app.post("/api/rewards/hero-votes/reset", async () => {
    d.rewards.resetHeroVotes();
    return { ok: true };
  });

  app.get<{ Params: { file: string } }>("/overlay-tts/:file", async (req, reply) => {
    const file = req.params.file;
    if (!/^tts-\d+\.mp3$/.test(file) || !existsSync(join(d.ttsDir, file))) return reply.code(404).send();
    return reply.type("audio/mpeg").send(createReadStream(join(d.ttsDir, file)));
  });
}

