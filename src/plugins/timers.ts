import type { Plugin } from "../core/commands.js";
import type { LiveState } from "../core/liveState.js";
import type { RecentChat } from "../core/recentChat.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import { t } from "../i18n/i18n.js";
import { KickApiError } from "../kick/api.js";
import { neverArrived } from "../kick/chatSender.js";
import type { Logger } from "../logger.js";

export interface Timer {
  id: number;
  message: string;
  intervalMinutes: number;
  minChatLines: number;
  lastSentAt: number;
}

export const MIN_TIMER_MINUTES = 5;

/** Repeating messages (socials, rules). Only posted while live, and only if people chatted since the last one. */
export class TimerStore {
  /** Called after any change (the panel's Commands page reloads). */
  onChange: (() => void) | undefined;

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  add(message: string, intervalMinutes: number, by: string, minChatLines = 5): number {
    const minutes = Math.max(MIN_TIMER_MINUTES, Math.round(intervalMinutes));
    const res = this.db
      .prepare("INSERT INTO timers (message, interval_minutes, min_chat_lines, enabled, last_sent_at, created_by) VALUES (?, ?, ?, 1, ?, ?)")
      .run(message.slice(0, 450), minutes, Math.max(0, Math.min(100, Math.round(minChatLines))), this.now(), by);
    this.onChange?.();
    return Number(res.lastInsertRowid);
  }

  remove(id: number): boolean {
    const done = Number(this.db.prepare("DELETE FROM timers WHERE id = ?").run(id).changes) > 0;
    if (done) this.onChange?.();
    return done;
  }

  list(): Timer[] {
    return (
      this.db.prepare("SELECT id, message, interval_minutes, min_chat_lines, last_sent_at FROM timers WHERE enabled = 1 ORDER BY id").all() as Array<{
        id: number;
        message: string;
        interval_minutes: number;
        min_chat_lines: number;
        last_sent_at: number;
      }>
    ).map((r) => ({ id: r.id, message: r.message, intervalMinutes: r.interval_minutes, minChatLines: r.min_chat_lines, lastSentAt: r.last_sent_at }));
  }

  /** Every timer, switched off ones too (panel). */
  all(): Array<Timer & { enabled: boolean; createdBy: string }> {
    return (
      this.db.prepare("SELECT * FROM timers ORDER BY id").all() as Array<{
        id: number;
        message: string;
        interval_minutes: number;
        min_chat_lines: number;
        enabled: number;
        last_sent_at: number;
        created_by: string;
      }>
    ).map((r) => ({
      id: r.id,
      message: r.message,
      intervalMinutes: r.interval_minutes,
      minChatLines: r.min_chat_lines,
      lastSentAt: r.last_sent_at,
      enabled: r.enabled === 1,
      createdBy: r.created_by,
    }));
  }

  /** Changes a timer from the panel. Returns false if it does not exist. */
  update(id: number, patch: { message?: string; intervalMinutes?: number; minChatLines?: number; enabled?: boolean }): boolean {
    const t = this.all().find((x) => x.id === id);
    if (!t) return false;
    this.db
      .prepare("UPDATE timers SET message = ?, interval_minutes = ?, min_chat_lines = ?, enabled = ? WHERE id = ?")
      .run(
        (patch.message ?? t.message).slice(0, 450),
        Math.max(MIN_TIMER_MINUTES, Math.round(patch.intervalMinutes ?? t.intervalMinutes)),
        Math.max(0, Math.min(100, Math.round(patch.minChatLines ?? t.minChatLines))),
        (patch.enabled ?? t.enabled) ? 1 : 0,
        id,
      );
    this.onChange?.();
    return true;
  }

  markSent(id: number): void {
    this.db.prepare("UPDATE timers SET last_sent_at = ? WHERE id = ?").run(this.now(), id);
    this.onChange?.();
  }
}

/** Kick was not reached or refused the line, so it is not in chat; after a timeout, say, it may be there. */
const notInChat = (err: unknown): boolean => neverArrived(err) || (err instanceof KickApiError && err.status >= 400 && err.status < 500);
/** The wait before a timer that did not reach chat is tried again: doubled each time, up to the timer's own interval. */
const RETRY_AFTER_MS = 60_000;

export function timersPlugin(
  store: TimerStore,
  deps: { live: LiveState; recent: RecentChat; say: (text: string) => Promise<void>; log: Logger; now: () => number },
  tickMs = 30_000,
): Plugin & { tick(): Promise<void> } {
  let handle: NodeJS.Timeout | undefined;
  /** Timers whose last line did not reach chat: how often it failed, and when to try again. */
  const failed = new Map<number, { times: number; again: number }>();
  let ticking = false;

  async function tick(): Promise<void> {
    // A line can take longer than a tick (the sender tries again itself): never two at once.
    if (ticking || !deps.live.isLive) return;
    ticking = true;
    try {
      for (const t of store.list()) {
        const due = deps.now() - t.lastSentAt >= t.intervalMinutes * 60_000 && deps.now() >= (failed.get(t.id)?.again ?? 0);
        if (!due || deps.recent.viewerLinesSince(t.lastSentAt) < t.minChatLines) continue;
        try {
          await deps.say(t.message);
        } catch (err) {
          deps.log.warn({ err, timer: t.id }, "timer message failed");
          if (notInChat(err)) {
            const times = (failed.get(t.id)?.times ?? 0) + 1;
            failed.set(t.id, { times, again: deps.now() + Math.min(t.intervalMinutes * 60_000, RETRY_AFTER_MS * 2 ** Math.min(times - 1, 10)) });
            return;
          }
          // It may be in chat (Kick only did not answer): it counts as sent, so the same line never comes twice.
        }
        failed.delete(t.id);
        store.markSent(t.id);
        // One a tick: timers that fall due together (as at the start of a stream) come half a minute apart.
        return;
      }
    } finally {
      ticking = false;
    }
  }

  return {
    name: "timers",
    tick,
    start() {
      handle = setInterval(() => void tick(), tickMs);
      handle.unref();
    },
    stop() {
      if (handle) clearInterval(handle);
    },
    commands: [
      {
        name: "zamanlayıcı",
        en: "timer",
        aliases: ["timer"],
        description: "Add, remove or list repeating messages (mods)",
        minRole: "moderator",
        async run(ctx) {
          const [action, first, ...rest] = ctx.args;
          const verb = foldTr(action ?? "");
          if (verb === "liste" || verb === "list") {
            const timers = store.list();
            await ctx.reply(
              timers.length
                ? timers.map((x) => t("timers.item", { id: x.id, minutes: x.intervalMinutes, message: x.message.slice(0, 40) })).join(" · ")
                : t("timers.none"),
            );
          } else if (verb === "ekle" || verb === "add") {
            const minutes = Number(first);
            const message = rest.join(" ").trim();
            if (!Number.isFinite(minutes) || !message) {
              await ctx.reply(t("timers.addUsage", { min: MIN_TIMER_MINUTES }));
              return;
            }
            const id = store.add(message, minutes, ctx.sender.username);
            await ctx.reply(t("timers.added", { id, minutes: Math.max(MIN_TIMER_MINUTES, Math.round(minutes)) }));
          } else if (verb === "sil" || verb === "remove" || verb === "delete") {
            const id = Number(first);
            await ctx.reply(Number.isInteger(id) && store.remove(id) ? t("timers.removed", { id }) : t("timers.unknown"));
          } else {
            await ctx.reply(t("timers.usage"));
          }
        },
      },
    ],
  };
}
