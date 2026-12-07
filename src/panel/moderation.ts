import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import type { KickApi } from "../kick/api.js";
import type { Moderator } from "../moderation/moderator.js";
import type { SettingsStore } from "../settings/settings.js";
import { startOfDay } from "../util/time.js";

interface LogRow {
  id: number;
  at: number;
  user_id: number | null;
  username: string | null;
  action: string;
  reason: string;
  detail: string | null;
  by: string;
}

export interface ModerationDeps {
  /** Compares with kick.com's ban list in the background (catches unbans made on kick.com). */
  banSync?: { poke(): void };
  db: Database;
  api: KickApi;
  moderator: Moderator;
  settings: SettingsStore;
  activity: ActivityLog;
  homeId: () => number | undefined;
  now: () => number;
}

const minutesOf = (action: string): number | null => {
  const m = /^timeout (\d+)m$/.exec(action);
  return m ? Number(m[1]) : null;
};

/** Who is timed out or banned right now, from the mod log (a later unban ends both). */
export function currentlyPunished(db: Database, now: number) {
  const rows = db.prepare("SELECT * FROM mod_log WHERE user_id IS NOT NULL AND (action LIKE 'timeout %' OR action IN ('ban', 'unban')) AND at >= ? ORDER BY at").all(now - 90 * 86_400_000) as unknown as LogRow[];
  const last = new Map<number, LogRow>();
  for (const r of rows) last.set(r.user_id as number, r);
  const timedOut: Array<{ userId: number; username: string; endsAt: number; at: number }> = [];
  const banned: Array<{ userId: number; username: string; at: number; by: string; reason: string }> = [];
  for (const r of last.values()) {
    const mins = minutesOf(r.action);
    if (mins !== null && r.at + mins * 60_000 > now) timedOut.push({ userId: r.user_id as number, username: r.username ?? "?", endsAt: r.at + mins * 60_000, at: r.at });
    if (r.action === "ban") banned.push({ userId: r.user_id as number, username: r.username ?? "?", at: r.at, by: r.by, reason: r.reason });
  }
  return { timedOut: timedOut.sort((a, b) => a.endsAt - b.endsAt), banned: banned.sort((a, b) => b.at - a.at).slice(0, 50) };
}

export function registerModeration(app: FastifyInstance, d: ModerationDeps): void {
  app.get<{ Querystring: { filter?: string; q?: string; before?: string } }>("/api/moderation", async (req) => {
    d.banSync?.poke();
    const now = d.now();
    const s = d.settings.get();
    const where: string[] = [];
    const args: Array<string | number> = [];
    switch (req.query.filter) {
      case "auto":
        where.push("by = 'auto'");
        break;
      case "you":
        where.push("by = 'you'");
        break;
      case "timeouts":
        where.push("action LIKE 'timeout %'");
        break;
      case "bans":
        where.push("action IN ('ban', 'unban')");
        break;
      default:
        break;
    }
    if (req.query.q?.trim()) {
      where.push("(username LIKE ? OR detail LIKE ?)");
      args.push(`%${req.query.q.trim()}%`, `%${req.query.q.trim()}%`);
    }
    if (req.query.before) {
      where.push("id < ?");
      args.push(Number(req.query.before));
    }
    const log = d.db.prepare(`SELECT * FROM mod_log ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT 100`).all(...args) as unknown as LogRow[];
    const today = d.db.prepare("SELECT reason, COUNT(*) AS n FROM mod_log WHERE at >= ? GROUP BY reason").all(startOfDay(now, s.bot.timezone)) as Array<{ reason: string; n: number }>;
    const count = (...reasons: string[]) => today.filter((t) => reasons.includes(t.reason)).reduce((a, t) => a + t.n, 0);
    const terms = d.db.prepare("SELECT term, kind, added_by AS addedBy FROM banned_terms ORDER BY kind, term").all() as Array<{ term: string; kind: string; addedBy: string }>;
    return {
      rules: {
        slurs: { today: count("slur", "threat"), firstMinutes: s.moderation.slurMinutes, repeatMinutes: s.moderation.slurRepeatMinutes },
        links: { today: count("link"), from: s.moderation.linksFrom, ladder: s.moderation.ladder },
        spam: { today: count("spam", "flood"), repeats: s.moderation.spamRepeats, seconds: s.moderation.spamSeconds, flood: s.moderation.floodMessages, floodSeconds: s.moderation.floodSeconds, ladder: s.moderation.ladder },
        repeat: { today: count("repeat"), times: s.repeat.times, minutes: s.repeat.windowMinutes, steps: s.repeat.steps },
      },
      log: log.map((r) => ({ id: r.id, at: r.at, userId: r.user_id, username: r.username, action: r.action, reason: r.reason, detail: r.detail, by: r.by })),
      ...currentlyPunished(d.db, now),
      terms,
    };
  });

  app.post<{ Body: { userId?: number; username?: string } }>("/api/mod/unban", async (req, reply) => {
    const home = d.homeId();
    const userId = Number(req.body?.userId);
    const username = String(req.body?.username ?? "");
    if (!home) return reply.code(409).send({ error: "Log the streamer account in first." });
    if (!Number.isInteger(userId) || userId <= 0) return reply.code(400).send({ error: "Who?" });
    try {
      await d.api.unbanUser(home, userId);
    } catch (err) {
      return reply.code(502).send({ error: `Kick refused: ${(err as Error).message}` });
    }
    d.db.prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, 'unban', 'panel', NULL, 'you')").run(d.now(), userId, username);
    d.activity.add("mod", `${username} · unbanned from the panel`);
    return { ok: true };
  });

  app.post<{ Body: { term?: string; kind?: string } }>("/api/mod/terms", async (req, reply) => {
    const term = String(req.body?.term ?? "").trim();
    const kind = req.body?.kind === "threat" ? "threat" : req.body?.kind === "tts" ? "tts" : "slur";
    if (!d.moderator.addTerm(term, kind, "you")) return reply.code(400).send({ error: "Write at least two letters." });
    d.activity.add("mod", `Banned ${kind} added from the panel`);
    return { ok: true };
  });

  app.post<{ Body: { term?: string } }>("/api/mod/terms/remove", async (req, reply) => {
    if (!d.moderator.removeTerm(String(req.body?.term ?? ""))) return reply.code(404).send({ error: "Not on the list." });
    return { ok: true };
  });
}
