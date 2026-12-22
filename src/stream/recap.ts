import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import { chatLang, english, t, type Say } from "../i18n/i18n.js";
import { money } from "../util/money.js";

/** The numbers of one stream, from CamelBot's own records. */
export interface RecapStats {
  startedAt: number;
  endedAt: number;
  minutes: number;
  peakViewers: number;
  follows: number;
  subs: number;
  giftedSubs: number;
  kicks: number;
  /** Donations from every platform, in the King's currency (bot.currency), and how many. */
  donations: number;
  currency: string;
  donationCount: number;
  rewards: number;
  messages: number;
  chatters: number;
  newChatters: number;
  topChatters: Array<{ username: string; messages: number }>;
  dota: { wins: number; losses: number } | null;
  timeouts: number;
  bans: number;
  aiUsd: number;
}

export interface Recap {
  id: number;
  stats: RecapStats;
  line: string;
}

export function streamStats(db: Database, startedAt: number, endedAt: number, peakViewers: number, currency: string): RecapStats {
  const events = db.prepare("SELECT type, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM stream_events WHERE at >= ? AND at <= ? GROUP BY type").all(startedAt, endedAt) as Array<{
    type: string;
    n: number;
    amount: number;
  }>;
  const ev = (t: string) => events.find((e) => e.type === t) ?? { n: 0, amount: 0 };
  const chat = db.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS people FROM chat_log WHERE bot = 0 AND at >= ? AND at <= ?").get(startedAt, endedAt) as { n: number; people: number };
  const top = db
    .prepare("SELECT username, COUNT(*) AS n FROM chat_log WHERE bot = 0 AND at >= ? AND at <= ? GROUP BY user_id ORDER BY n DESC LIMIT 3")
    .all(startedAt, endedAt) as Array<{ username: string; n: number }>;
  const fresh = db.prepare("SELECT COUNT(*) AS n FROM viewers WHERE first_seen >= ? AND first_seen <= ?").get(startedAt, endedAt) as { n: number };
  const games = db.prepare("SELECT COALESCE(SUM(won = 1), 0) AS w, COALESCE(SUM(won = 0), 0) AS l FROM dota_matches WHERE at >= ? AND at <= ?").get(startedAt, endedAt) as { w: number; l: number };
  const mod = db.prepare("SELECT COALESCE(SUM(action LIKE 'timeout %'), 0) AS t, COALESCE(SUM(action = 'ban'), 0) AS b FROM mod_log WHERE at >= ? AND at <= ?").get(startedAt, endedAt) as { t: number; b: number };
  // The peak in memory starts again when StreamCamels restarts mid-stream; the samples keep the whole stream.
  const seen = db.prepare("SELECT COALESCE(MAX(viewers), 0) AS peak FROM viewer_samples WHERE at >= ? AND at <= ?").get(startedAt, endedAt) as { peak: number };
  const ai = db.prepare("SELECT COALESCE(SUM(usd), 0) AS usd FROM ai_usage WHERE at >= ? AND at <= ?").get(startedAt, endedAt) as { usd: number };
  return {
    startedAt,
    endedAt,
    minutes: Math.max(0, Math.round((endedAt - startedAt) / 60_000)),
    peakViewers: Math.max(peakViewers, seen.peak),
    follows: ev("follow").n,
    subs: ev("sub").n,
    giftedSubs: ev("gift").amount,
    kicks: ev("kicks").amount,
    donations: Math.round(ev("donation").amount * 100) / 100,
    donationCount: ev("donation").n,
    currency,
    rewards: ev("reward").n,
    messages: chat.n,
    chatters: chat.people,
    newChatters: fresh.n,
    topChatters: top.map((r) => ({ username: r.username, messages: r.n })),
    dota: games.w + games.l > 0 ? { wins: games.w, losses: games.l } : null,
    timeouts: mod.t,
    bans: mod.b,
    aiUsd: ai.usd,
  };
}

const num = (n: number) => n.toLocaleString(chatLang());
/** "3 h 20 min" in the chat language (say = english for the AI). */
export function duration(minutes: number, say: Say = t): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? say("recap.hm", { h, m }) : say("recap.m", { m });
}

/** The numbers as one chat line, only the parts that happened. */
export function statsLine(s: RecapStats): string {
  const parts = [duration(s.minutes)];
  if (s.peakViewers) parts.push(t("recap.peak", { n: num(s.peakViewers) }));
  if (s.follows) parts.push(t("recap.follows", { n: num(s.follows) }));
  if (s.subs) parts.push(t("recap.subs", { n: num(s.subs) }));
  if (s.giftedSubs) parts.push(t("recap.gifts", { n: num(s.giftedSubs) }));
  if (s.kicks) parts.push(t("recap.kicks", { n: num(s.kicks) }));
  if (s.donations) parts.push(t("recap.donations", { money: money(s.donations, s.currency, chatLang()) }));
  if (s.dota) parts.push(t("recap.dota", { w: s.dota.wins, l: s.dota.losses }));
  if (s.messages) parts.push(t("recap.chat", { n: num(s.messages), people: num(s.chatters) }));
  if (s.topChatters.length) parts.push(t("recap.top", { names: s.topChatters.map((c) => c.username).join(", ") }));
  return t("recap", { parts: parts.join(" · ") });
}

/** What Claude gets to write its sign-off from (English, like the other inputs). */
export function statsForAi(s: RecapStats): string {
  return [
    `The stream just ended after ${duration(s.minutes, english)}.`,
    `Peak viewers ${s.peakViewers}, ${s.follows} new followers, ${s.subs} subs, ${s.giftedSubs} gifted subs, ${s.kicks} KICKs, ${money(s.donations, s.currency)} in ${s.donationCount} donations, ${s.rewards} channel-point rewards.`,
    `${s.messages} chat messages from ${s.chatters} people (${s.newChatters} first-timers); most active: ${s.topChatters.map((t) => `${t.username} (${t.messages})`).join(", ") || "nobody"}.`,
    s.dota ? `Dota today: ${s.dota.wins} wins, ${s.dota.losses} losses.` : "No Dota games recorded.",
    `Moderation: ${s.timeouts} timeouts, ${s.bans} bans.`,
  ].join(" ");
}

/** Builds, posts and keeps the recap when a stream ends. */
export class StreamRecap {
  constructor(
    private readonly d: {
      db: Database;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      enabled: () => boolean;
      /** The King's currency (bot.currency). */
      currency: () => string;
      peakViewers: () => number;
      say: (text: string) => Promise<void>;
      /** Claude's in-character sign-off; throws when no AI is available. */
      aiLine: (event: string) => Promise<string | null>;
    },
  ) {}

  /** When the stream that just ended started: the last "live" event. */
  private startOfLastStream(end: number): number | null {
    const row = this.d.db.prepare("SELECT MAX(at) AS at FROM stream_events WHERE type = 'live' AND at <= ?").get(end) as { at: number | null };
    return row.at;
  }

  async streamEnded(): Promise<Recap | null> {
    const end = this.d.now();
    const start = this.startOfLastStream(end);
    if (start === null || end - start < 60_000) return null;
    const stats = streamStats(this.d.db, start, end, this.d.peakViewers(), this.d.currency());
    let sign: string | null = null;
    try {
      sign = await this.d.aiLine(`${statsForAi(stats)} Write a short in-character goodbye for chat (one or two sentences), mentioning one or two highlights.`);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "AI recap failed; posting the numbers only");
    }
    const numbers = statsLine(stats);
    const line = `${numbers}. ${sign ?? t("recap.bye")}`;
    const res = this.d.db.prepare("INSERT INTO stream_recaps (started_at, ended_at, stats, line) VALUES (?, ?, ?, ?)").run(start, end, JSON.stringify(stats), line);
    this.d.activity.add("kick", `Stream recap: ${numbers}`, { Recap: line });
    if (this.d.enabled()) await this.d.say(line);
    return { id: Number(res.lastInsertRowid), stats, line };
  }

  /** The last few recaps, newest first (panel). */
  list(limit = 10): Recap[] {
    const rows = this.d.db.prepare("SELECT id, stats, line FROM stream_recaps ORDER BY id DESC LIMIT ?").all(limit) as Array<{ id: number; stats: string; line: string }>;
    return rows.map((r) => ({ id: r.id, stats: JSON.parse(r.stats) as RecapStats, line: r.line }));
  }
}
