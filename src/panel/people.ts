import type { FastifyInstance } from "fastify";
import type { MemoryStore } from "../brain/memory.js";
import type { ActivityLog } from "../core/activity.js";
import type { ChatLog } from "../core/chatLog.js";
import type { Database } from "../db/database.js";
import type { SettingsStore } from "../settings/settings.js";
import { startOfDay } from "../util/time.js";
import { currentlyPunished } from "./moderation.js";

export interface PeopleDeps {
  db: Database;
  memory: MemoryStore;
  chatLog: ChatLog;
  settings: SettingsStore;
  activity: ActivityLog;
  /** The streamer's user id: always shown as "patron", whatever their chat lines say. */
  homeId: () => number | undefined;
  now: () => number;
  /** Compares with kick.com's ban list in the background when a person card opens. */
  banSync?: { poke(): void };
}

export type PeopleFilter = "all" | "regulars" | "new" | "staff" | "subs" | "strikes" | "remembered";

/** Someone who chatted 20+ times and was first seen over a week ago. */
const REGULAR_MESSAGES = 20;
const REGULAR_DAYS = 7;
/** Strikes count toward the punishment ladders for this long, so the panel shows the same window. */
const STRIKE_DAYS = 30;

interface Row {
  user_id: number;
  username: string;
  first_seen: number;
  last_seen: number;
  message_count: number;
  role: string | null;
  nickname: string | null;
  facts: string | null;
  ai_replies: number | null;
  hostility: number | null;
  forget: number | null;
  strikes: number;
}

const BASE = `
  SELECT v.user_id, v.username, v.first_seen, v.last_seen, v.message_count,
    (SELECT c.role FROM chat_log c WHERE c.user_id = v.user_id AND c.bot = 0 ORDER BY c.at DESC LIMIT 1) AS role,
    p.nickname, p.facts, p.ai_replies, p.hostility, p.forget,
    (SELECT COUNT(*) FROM mod_strikes s WHERE s.user_id = v.user_id AND s.at >= @strikeSince) AS strikes
  FROM viewers v LEFT JOIN viewer_profiles p ON p.user_id = v.user_id`;

function factsOf(raw: string | null): string[] {
  try {
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/** The People page: everyone who chatted, what CamelBot remembers about them and their record. */
export function registerPeople(app: FastifyInstance, d: PeopleDeps): void {
  app.get<{ Querystring: { filter?: string; q?: string; offset?: string } }>("/api/people", async (req) => {
    const now = d.now();
    const tz = d.settings.get().bot.timezone;
    const filter = (req.query.filter ?? "all") as PeopleFilter;
    const where: string[] = [];
    const params: Record<string, string | number> = { strikeSince: now - STRIKE_DAYS * 86_400_000 };
    switch (filter) {
      case "regulars":
        where.push("message_count >= @regMessages AND first_seen <= @regBefore");
        params.regMessages = REGULAR_MESSAGES;
        params.regBefore = now - REGULAR_DAYS * 86_400_000;
        break;
      case "new":
        where.push("first_seen >= @today");
        params.today = startOfDay(now, tz);
        break;
      case "staff":
        where.push("role IN ('moderator', 'vip', 'og')");
        break;
      case "subs":
        where.push("role IN ('subscriber', 'og', 'vip', 'moderator')");
        break;
      case "strikes":
        where.push("strikes > 0");
        break;
      case "remembered":
        where.push("(nickname IS NOT NULL OR (facts IS NOT NULL AND facts <> '[]'))");
        break;
      default:
        break;
    }
    const q = req.query.q?.trim();
    if (q) {
      where.push("(username LIKE @q OR nickname LIKE @q)");
      params.q = `%${q}%`;
    }
    const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
    const sql = `SELECT * FROM (${BASE}) ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY last_seen DESC LIMIT 101 OFFSET ${offset}`;
    const rows = d.db.prepare(sql).all(params) as unknown as Row[];
    const { timedOut, banned } = currentlyPunished(d.db, now);
    const out = new Map(timedOut.map((t) => [t.userId, t.endsAt]));
    const bans = new Set(banned.map((b) => b.userId));
    const totals = d.db
      .prepare("SELECT COUNT(*) AS all_, SUM(first_seen >= ?) AS today FROM viewers")
      .get(startOfDay(now, tz)) as { all_: number; today: number | null };
    return {
      total: totals.all_,
      newToday: totals.today ?? 0,
      more: rows.length > 100,
      people: rows.slice(0, 100).map((r) => ({
        userId: r.user_id,
        username: r.username,
        nickname: r.nickname,
        role: r.user_id === d.homeId() ? "patron" : (r.role ?? "viewer"),
        firstSeen: r.first_seen,
        lastSeen: r.last_seen,
        messages: r.message_count,
        facts: factsOf(r.facts).length,
        aiReplies: r.ai_replies ?? 0,
        strikes: r.strikes,
        forget: r.forget === 1,
        timedOutUntil: out.get(r.user_id) ?? null,
        banned: bans.has(r.user_id),
      })),
    };
  });

  app.get<{ Params: { id: string } }>("/api/people/:id", async (req, reply) => {
    d.banSync?.poke();
    const userId = Number(req.params.id);
    const now = d.now();
    const row = d.db.prepare(`SELECT * FROM (${BASE}) WHERE user_id = @id`).get({ id: userId, strikeSince: now - STRIKE_DAYS * 86_400_000 }) as Row | undefined;
    if (!row) return reply.code(404).send({ error: "CamelBot has not seen this person in chat." });
    const profile = d.memory.get(userId);
    const strikes = d.db
      .prepare("SELECT at, kind FROM mod_strikes WHERE user_id = ? AND at >= ? ORDER BY at DESC LIMIT 50")
      .all(userId, now - STRIKE_DAYS * 86_400_000) as Array<{ at: number; kind: string }>;
    const record = d.db
      .prepare("SELECT id, at, action, reason, detail, by FROM mod_log WHERE user_id = ? ORDER BY id DESC LIMIT 30")
      .all(userId) as Array<{ id: number; at: number; action: string; reason: string; detail: string | null; by: string }>;
    const support = d.db
      .prepare("SELECT type, COUNT(*) AS times, COALESCE(SUM(amount), 0) AS amount, MAX(at) AS last FROM stream_events WHERE lower(username) = lower(?) AND type IN ('follow', 'sub', 'gift', 'kicks', 'reward') GROUP BY type")
      .all(row.username) as Array<{ type: string; times: number; amount: number; last: number }>;
    const { timedOut, banned } = currentlyPunished(d.db, now);
    return {
      userId,
      username: row.username,
      role: userId === d.homeId() ? "patron" : (row.role ?? "viewer"),
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
      messages: row.message_count,
      profile,
      strikes,
      record,
      support,
      timedOutUntil: timedOut.find((t) => t.userId === userId)?.endsAt ?? null,
      banned: banned.some((b) => b.userId === userId),
      recent: d.chatLog.byUser(userId, 30),
    };
  });

  app.post<{ Params: { id: string }; Body: { nickname?: string | null; facts?: string[] } }>("/api/people/:id/profile", async (req, reply) => {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) return reply.code(400).send({ error: "Who?" });
    const facts = Array.isArray(req.body?.facts) ? req.body.facts.map(String) : undefined;
    const p = d.memory.setProfile(userId, {
      ...(req.body?.nickname !== undefined ? { nickname: req.body.nickname } : {}),
      ...(facts ? { facts } : {}),
    });
    d.activity.add("order", `Memory of ${userName(d.db, userId)} edited from the panel`);
    return { profile: p };
  });

  app.post<{ Params: { id: string }; Body: { forget?: boolean } }>("/api/people/:id/forget", async (req) => {
    const userId = Number(req.params.id);
    if (req.body?.forget === false) d.memory.remember(userId);
    else d.memory.forget(userId);
    d.activity.add("order", `${userName(d.db, userId)}: ${req.body?.forget === false ? "CamelBot may remember them again" : "forgotten"} (panel)`);
    return { profile: d.memory.get(userId) };
  });

  app.post<{ Params: { id: string } }>("/api/people/:id/strikes/clear", async (req) => {
    const userId = Number(req.params.id);
    const n = Number(d.db.prepare("DELETE FROM mod_strikes WHERE user_id = ?").run(userId).changes);
    d.activity.add("mod", `${userName(d.db, userId)}: ${n} strike${n === 1 ? "" : "s"} forgiven from the panel`);
    return { ok: true, cleared: n };
  });
}

function userName(db: Database, userId: number): string {
  const r = db.prepare("SELECT username FROM viewers WHERE user_id = ?").get(userId) as { username: string } | undefined;
  return r?.username ?? `#${userId}`;
}
