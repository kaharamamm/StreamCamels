import type { MemoryStore } from "../brain/memory.js";
import type { Database } from "../db/database.js";
import type { KickApi } from "../kick/api.js";
import type { KickChannel, KickReward, KicksLeaderboardEntry } from "../kick/types.js";
import type { Logger } from "../logger.js";
import type { CustomCommands } from "../plugins/customCommands.js";
import type { TimerStore } from "../plugins/timers.js";
import type { SettingsStore } from "../settings/settings.js";
import { startOfDay } from "../util/time.js";
import type { LiveState } from "./liveState.js";
import { foldTr } from "./text.js";

export interface ChannelInfoDeps {
  db: Database;
  api: KickApi;
  live: LiveState;
  settings: SettingsStore;
  memory: MemoryStore;
  commands: CustomCommands;
  timers: TimerStore;
  homeId: () => number | undefined;
  log: Logger;
  now: () => number;
}

/** Words that mean "about the channel / the stream / the King". */
const WORDS = [
  "kanal", "kanalı", "kanalin", "channel", "takipçi", "takipci", "follower", "follow", "abone", "sub", "subs", "subscriber", "gift", "hediye",
  "kicks", "bağış", "bagis", "donate", "destek", "yayın", "yayin", "stream", "yayıncı", "yayinci", "streamer", "ne zaman", "saat kaçta",
  "kaç kişi", "kac kisi", "izleyici", "viewer", "rekor", "en çok", "en cok", "discord", "instagram", "youtube", "twitter", "tiktok",
  "sosyal", "link", "komut", "komutlar", "kural", "rules", "ödül", "odul", "reward", "puan", "points", "kategori", "başlık", "baslik", "title",
  "açıklama", "aciklama", "hakkında", "hakkinda", "kral kim", "kim bu", "son yayın", "son yayin",
];

const fmt = (n: number) => n.toLocaleString("en-GB");
const dur = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

/**
 * What CamelBot knows about the streamer's own Kick channel: Kick's channel data (description, category, tags,
 * subscribers), the KICKs leaderboard and channel-point rewards (refreshed every 10 minutes, no AI cost), plus its
 * own records (follows, subs, gifts, KICKs, stream history, chat, commands, timers, rules, what it remembers about
 * the King). Added to an answer only when a message is about the channel.
 */
export class ChannelInfo {
  private channel: KickChannel | null = null;
  private board: { week: KicksLeaderboardEntry[]; month: KicksLeaderboardEntry[]; lifetime: KicksLeaderboardEntry[] } | null = null;
  private rewards: KickReward[] = [];
  private fetchedAt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly d: ChannelInfoDeps) {}

  async refresh(): Promise<void> {
    try {
      const ch = await this.d.api.myChannel();
      if (ch) {
        // Never keep the stream key or ingest URL Kick sends for the owner's own channel.
        const { stream, ...rest } = ch as KickChannel & { stream?: Record<string, unknown> };
        const { key: _key, url: _url, ...safeStream } = (stream ?? {}) as Record<string, unknown>;
        this.channel = { ...rest, stream: safeStream } as KickChannel;
      }
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "channel info not read");
    }
    try {
      this.board = await this.d.api.kicksLeaderboard(10);
    } catch (err) {
      this.d.log.debug({ err: (err as Error).message }, "KICKs leaderboard not read");
    }
    try {
      this.rewards = await this.d.api.channelRewards();
    } catch (err) {
      this.d.log.debug({ err: (err as Error).message }, "channel rewards not read");
    }
    this.fetchedAt = this.d.now();
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 10 * 60_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** When Kick last answered (0: not yet). */
  checkedAt(): number {
    return this.fetchedAt;
  }

  /**
   * True when Kick shows the channel has or had subscribers, so subscriptions are open; null before Kick answers.
   * Kick gives no "subs open" flag to apps (docs.kick.com, GET /public/v1/channels, read 14 Dec 2026), only the counts.
   */
  hasSubscribers(): boolean | null {
    const ch = this.channel;
    if (!ch) return null;
    return (ch.active_subscribers_count ?? 0) + (ch.canceled_subscribers_count ?? 0) + (ch.active_gifted_subscribers_count ?? 0) > 0;
  }

  /** Active subs (own and gifted) as Kick last gave them. */
  activeSubs(): number | null {
    return this.channel?.active_subscribers_count ?? null;
  }

  /** True when a message is about the channel, the stream or the King. */
  wants(message: string): boolean {
    const text = ` ${foldTr(message).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
    return WORDS.some((w) => text.includes(` ${foldTr(w)} `));
  }

  /** The channel block for an answer, or null when the message is not about the channel. */
  contextFor(message: string): string | null {
    return this.wants(message) ? this.text() : null;
  }

  text(): string {
    const now = this.d.now();
    const s = this.d.settings.get();
    const tz = s.bot.timezone;
    const ch = this.channel;
    const live = this.d.live;
    const lines: string[] = [];
    const slug = ch?.slug ?? "?";
    lines.push(`CHANNEL kick.com/${slug} (the King's channel; data as of ${new Date(this.fetchedAt || now).toISOString().slice(11, 16)} UTC):`);
    if (ch?.channel_description) lines.push(`About: ${ch.channel_description.replace(/\s+/g, " ").slice(0, 400)}`);
    const tags = ch?.stream?.custom_tags?.length ? `; tags ${ch.stream.custom_tags.join(", ")}` : "";
    const category = live.category || ch?.category?.name;
    const title = live.title || ch?.stream_title;
    const facts = [category ? `category ${category}` : "", title ? `title "${title}"` : "", tags.replace(/^; /, ""), ch?.stream?.language ? `language ${ch.stream.language}` : ""].filter(Boolean);
    if (facts.length) lines.push(`${facts.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()));
    if (live.isLive) lines.push(`Live now for ${live.startedAt ? dur(now - live.startedAt) : "?"}, ${fmt(live.viewers)} watching (peak ${fmt(live.peak)}).`);
    if (ch?.active_subscribers_count !== undefined) {
      lines.push(`Subscribers: ${fmt(ch.active_subscribers_count)} active${ch.active_gifted_subscribers_count ? ` (${fmt(ch.active_gifted_subscribers_count)} of them gifted)` : ""}${ch.canceled_subscribers_count ? `, ${fmt(ch.canceled_subscribers_count)} canceled` : ""}. Kick does not give the follower count to bots.`);
    }

    // CamelBot's own records.
    const q = <T,>(sql: string, ...args: Array<string | number>) => this.d.db.prepare(sql).all(...args) as T[];
    const streams = q<{ type: string; at: number }>("SELECT type, at FROM stream_events WHERE type IN ('live', 'offline') ORDER BY at DESC LIMIT 40");
    const past: string[] = [];
    for (let i = 0; i < streams.length && past.length < 5; i++) {
      const e = streams[i]!;
      if (e.type !== "offline") continue;
      const start = streams.slice(i + 1).find((x) => x.type === "live");
      if (start) past.push(`${new Date(start.at).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (${dur(e.at - start.at)})`);
    }
    if (past.length) lines.push(`Recent streams: ${past.join("; ")}.`);
    const since30 = now - 30 * 86_400_000;
    const sums = (from: number) =>
      q<{ type: string; n: number; amount: number }>("SELECT type, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM stream_events WHERE at >= ? AND type IN ('follow', 'sub', 'gift', 'kicks', 'reward') GROUP BY type", from);
    const fmtSums = (rows: Array<{ type: string; n: number; amount: number }>) => {
      const g = (t: string) => rows.find((r) => r.type === t);
      return [
        `${g("follow")?.n ?? 0} follows`,
        `${g("sub")?.n ?? 0} subs`,
        `${g("gift")?.amount ?? 0} gifted subs`,
        `${fmt(g("kicks")?.amount ?? 0)} KICKs`,
        `${g("reward")?.n ?? 0} rewards redeemed`,
      ].join(", ");
    };
    if (live.isLive && live.startedAt) lines.push(`This stream: ${fmtSums(sums(live.startedAt))}.`);
    lines.push(`Today: ${fmtSums(sums(startOfDay(now, tz)))}. Last 30 days: ${fmtSums(sums(since30))}.`);
    const lastFollows = q<{ username: string }>("SELECT username FROM stream_events WHERE type = 'follow' AND username IS NOT NULL ORDER BY at DESC LIMIT 5");
    if (lastFollows.length) lines.push(`Latest followers: ${lastFollows.map((r) => r.username).join(", ")}.`);
    const gifters = q<{ username: string; n: number }>("SELECT username, SUM(amount) AS n FROM stream_events WHERE type = 'gift' AND at >= ? AND username IS NOT NULL GROUP BY username ORDER BY n DESC LIMIT 5", since30);
    if (gifters.length) lines.push(`Top sub gifters (30 days): ${gifters.map((r) => `${r.username} ${r.n}`).join(", ")}.`);
    const b = this.board;
    if (b) {
      const top = (list: KicksLeaderboardEntry[]) => list.slice(0, 5).map((e) => `${e.username} ${fmt(e.gifted_amount)}`).join(", ") || "none";
      lines.push(`KICKs leaderboard (Kick): this week ${top(b.week)}; this month ${top(b.month)}; all time ${top(b.lifetime)}.`);
    }
    const rewards = this.rewards.filter((r) => r.is_enabled !== false);
    if (rewards.length) lines.push(`Channel-point rewards: ${rewards.slice(0, 12).map((r) => `"${r.title}" ${fmt(r.cost)}${r.is_paused ? " (paused)" : ""}`).join(", ")}.`);

    const today = startOfDay(now, tz);
    const chat = q<{ n: number; people: number }>("SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS people FROM chat_log WHERE bot = 0 AND at >= ?", today)[0];
    const top = q<{ username: string; n: number }>("SELECT username, COUNT(*) AS n FROM chat_log WHERE bot = 0 AND at >= ? GROUP BY user_id ORDER BY n DESC LIMIT 5", now - 7 * 86_400_000);
    const known = q<{ n: number }>("SELECT COUNT(*) AS n FROM viewers")[0];
    lines.push(`Chat: ${fmt(chat?.n ?? 0)} messages today from ${fmt(chat?.people ?? 0)} people${top.length ? `; most active this week ${top.map((r) => `${r.username} (${r.n})`).join(", ")}` : ""}; ${fmt(known?.n ?? 0)} people have chatted here in total.`);

    const cmds = this.d.commands.all();
    if (cmds.length) lines.push(`Channel commands: ${cmds.slice(0, 20).map((c) => `!${c.name} → ${c.response.replace(/\s+/g, " ").slice(0, 80)}`).join(" | ")}`);
    const timers = this.d.timers.all().filter((t) => t.enabled);
    if (timers.length) lines.push(`Timed messages: ${timers.map((t) => `every ${t.intervalMinutes} min: ${t.message.slice(0, 80)}`).join(" | ")}`);
    const m = s.moderation;
    lines.push(`Chat rules: links only from ${m.linksFrom} and up; spam (${m.spamRepeats}× the same in ${m.spamSeconds} s) and floods are timed out; slurs and threats are deleted with a timeout.`);
    const home = this.d.homeId();
    const king = home ? this.d.memory.get(home) : null;
    if (king?.facts.length) lines.push(`About the King (remembered): ${king.facts.join("; ")}.`);
    return lines.join("\n");
  }
}
