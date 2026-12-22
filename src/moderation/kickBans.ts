import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import { currentlyPunished } from "../panel/moderation.js";

/**
 * Keeps CamelBot's mod log in step with bans and timeouts made on kick.com itself (by the King or another mod).
 * Kick sends an event for every ban or timeout (`moderation.banned`) but none for unbans, so unbans are found by
 * comparing with Kick's own ban list (through CamelBot's kick.com login) when the panel looks at moderation.
 */

/** One row of kick.com's ban list (read from kick.com's scripts and checked live, 2 Dec 2026). */
export interface KickBanEntry {
  banned_user?: { id?: number; user_id?: number; username?: string };
  banned_by?: { id?: number; username?: string };
  ban?: { banned_at?: string; permanent?: boolean; expires_at?: string | null; reason?: string | null };
}

const SAME_ACTION_WINDOW_MS = 60_000;

/**
 * A ban or timeout CamelBot made itself shows up again as Kick's event a moment later: that one is not logged twice. A
 * moderator turning CamelBot's timeout into a ban (or changing its length) within that minute is a new action.
 */
function justLogged(db: Database, userId: number, action: string, now: number): boolean {
  const last = db
    .prepare("SELECT action FROM mod_log WHERE user_id = ? AND (action IN ('ban', 'unban') OR action LIKE 'timeout %') AND at >= ? ORDER BY at DESC, id DESC LIMIT 1")
    .get(userId, now - SAME_ACTION_WINDOW_MS) as { action: string } | undefined;
  if (!last || last.action === "unban") return false;
  if (last.action === action) return true;
  // Kick's times are rounded: a timeout a minute longer or shorter is the same one.
  const [a, b] = [last.action, action].map((x) => Number(/^timeout (\d+)m$/.exec(x)?.[1] ?? NaN));
  return Math.abs((a ?? NaN) - (b ?? NaN)) <= 1;
}

/** Whether someone is banned or in a timeout right now, by the mod log. */
export function isPunished(db: Database, userId: number, now: number): boolean {
  const last = db
    .prepare("SELECT at, action FROM mod_log WHERE user_id = ? AND (action IN ('ban', 'unban') OR action LIKE 'timeout %') ORDER BY at DESC, id DESC LIMIT 1")
    .get(userId) as { at: number; action: string } | undefined;
  if (!last || last.action === "unban") return false;
  const minutes = Number(/^timeout (\d+)m$/.exec(last.action)?.[1] ?? NaN);
  return last.action === "ban" || last.at + minutes * 60_000 > now;
}

/** "you" when the King did it, otherwise the moderator's name. */
function whoDid(moderator: { user_id?: number; id?: number; username?: string } | undefined, homeId: number | undefined): string {
  const id = moderator?.user_id ?? moderator?.id;
  if (id !== undefined && id === homeId) return "you";
  return moderator?.username ? moderator.username : "kick.com";
}

/** Records Kick's `moderation.banned` event. Returns what was logged, or null when it was CamelBot's own action. */
export function recordKickBan(
  d: { db: Database; activity: ActivityLog; now: () => number; homeId: () => number | undefined },
  payload: unknown,
): { username: string; action: string; by: string } | null {
  const p = (payload ?? {}) as {
    moderator?: { user_id?: number; username?: string };
    banned_user?: { user_id?: number; username?: string };
    metadata?: { reason?: string | null; created_at?: string | null; expires_at?: string | null };
  };
  const userId = p.banned_user?.user_id;
  const username = p.banned_user?.username ?? "?";
  if (typeof userId !== "number") return null;
  const now = d.now();
  const start = Date.parse(p.metadata?.created_at ?? "") || now;
  const end = p.metadata?.expires_at ? Date.parse(p.metadata.expires_at) : NaN;
  const action = Number.isFinite(end) ? `timeout ${Math.max(1, Math.round((end - start) / 60_000))}m` : "ban";
  if (justLogged(d.db, userId, action, now)) return null;
  const by = whoDid(p.moderator, d.homeId());
  d.db
    .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'kick.com', ?, ?)")
    .run(start, userId, username, action, p.metadata?.reason?.trim() || null, by);
  d.activity.add("mod", `${username} · ${action === "ban" ? "banned" : action} on kick.com${by === "you" ? " by you" : by === "kick.com" ? "" : ` by ${by}`}`);
  return { username, action, by };
}

/**
 * Compares CamelBot's view (mod log) with kick.com's ban list and fixes the log: lifted on kick.com → an unban row;
 * banned while CamelBot was off → a ban or timeout row. Returns how many rows were added.
 */
export function reconcileKickBans(
  d: { db: Database; activity: ActivityLog; now: () => number; homeId: () => number | undefined },
  list: KickBanEntry[],
): number {
  const now = d.now();
  const kick = new Map<number, KickBanEntry>();
  for (const e of list) {
    const id = e.banned_user?.id ?? e.banned_user?.user_id;
    if (typeof id === "number") kick.set(id, e);
  }
  const ours = currentlyPunished(d.db, now);
  const oursIds = new Set([...ours.banned.map((b) => b.userId), ...ours.timedOut.map((t) => t.userId)]);
  let added = 0;
  const insert = d.db.prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'kick.com', ?, ?)");
  for (const p of [...ours.banned, ...ours.timedOut]) {
    if (kick.has(p.userId)) continue;
    insert.run(now, p.userId, p.username, "unban", "lifted on kick.com", "kick.com");
    d.activity.add("mod", `${p.username} · ban or timeout lifted on kick.com`);
    added++;
  }
  for (const [userId, e] of kick) {
    if (oursIds.has(userId)) continue;
    const username = e.banned_user?.username ?? "?";
    const at = Date.parse(e.ban?.banned_at ?? "") || now;
    const end = e.ban?.expires_at ? Date.parse(e.ban.expires_at) : NaN;
    const permanent = e.ban?.permanent !== false && !Number.isFinite(end);
    if (!permanent && Number.isFinite(end) && end <= now) continue;
    const action = permanent ? "ban" : `timeout ${Math.max(1, Math.round((end - at) / 60_000))}m`;
    const by = whoDid(e.banned_by, d.homeId());
    insert.run(at, userId, username, action, e.ban?.reason?.trim() || null, by);
    d.activity.add("mod", `${username} · ${permanent ? "banned" : action} on kick.com (found in Kick's ban list)`);
    added++;
  }
  return added;
}

/** Runs the comparison at most once a minute, in the background (opening kick.com can take a few seconds). */
export class KickBanSync {
  private lastAt = 0;
  private running: Promise<void> | undefined;

  constructor(
    private readonly d: {
      db: Database;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      homeId: () => number | undefined;
      configured: () => boolean;
      list: () => Promise<KickBanEntry[]>;
    },
  ) {}

  /** Starts a comparison unless one ran in the last minute or CamelBot has no kick.com login. */
  poke(): void {
    if (this.running || !this.d.configured() || this.d.now() - this.lastAt < 60_000) return;
    this.lastAt = this.d.now();
    this.running = this.d
      .list()
      .then((list) => {
        reconcileKickBans(this.d, list);
      })
      .catch((err: Error) => this.d.log.debug({ err: err.message }, "kick.com ban list not compared"))
      .finally(() => {
        this.running = undefined;
      });
  }

  /** For tests: waits for a running comparison. */
  async settle(): Promise<void> {
    await this.running;
  }
}
