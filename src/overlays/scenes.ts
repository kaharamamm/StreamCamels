import type { Database } from "../db/database.js";
import type { EventLog, StreamEvent } from "../core/events.js";
import type { SettingsStore } from "../settings/settings.js";

/** One line of "Today's supporters" on the Ending screen; the page words it in the chat language. */
export interface SceneSupporter {
  who: string;
  type: "gift" | "donation" | "kicks" | "sub" | "raid";
  /** Subs given, the donation's worth in the King's currency, KICKs, months, raid viewers. */
  amount: number | null;
  /** A donation as it was given ($5, ₺150). */
  title: string | null;
}

export interface SceneState {
  /** kick.com/<slug>. */
  channel: string;
  title: string;
  category: string;
  live: boolean;
  startedAt: number | null;
  peak: number;
  currency: string;
  latestFollower: { who: string; at: number } | null;
  latestSub: { who: string; months: number | null; at: number } | null;
  /** This stream so far (or the last one, while offline). */
  stream: { from: number; follows: number; subs: number; gifted: number; topGifter: { who: string; n: number } | null; supporters: SceneSupporter[] };
  settings: { startMinutes: number; brbMinutes: number; brbText: string; nextStream: string; footer: string; afterStart: string; afterBrb: string; music: { starting: boolean; brb: boolean; ending: boolean }; musicVolume: number };
}

export interface SceneDeps {
  db: Database;
  events: Pick<EventLog, "list" | "summary" | "top" | "subscribe">;
  settings: SettingsStore;
  now: () => number;
  channel: () => string;
  live: () => { isLive: boolean; title: string; category: string; startedAt: number | null; peak: number };
  send: (state: SceneState) => void;
}

const TICK_MS = 10_000;
const MAX_SUPPORTERS = 6;

/**
 * What the scene screens show (owner, 12 Dec 2026: Starting soon, Be right back, Ending): the stream's title and game,
 * the latest follower and sub, and this stream's numbers and supporters. The pages count their own countdowns down;
 * this sends them only changes.
 */
export class SceneInfo {
  private timer: NodeJS.Timeout | undefined;
  private last = "";
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly d: SceneDeps) {}

  /** The stream the numbers are for: the one on air, else the last one, else the last 12 hours. */
  private from(): number {
    const live = this.d.live();
    if (live.isLive && live.startedAt) return live.startedAt;
    const row = this.d.db.prepare("SELECT at FROM stream_events WHERE type = 'live' ORDER BY at DESC LIMIT 1").get() as { at: number } | undefined;
    return row?.at ?? this.d.now() - 12 * 3600_000;
  }

  state(): SceneState {
    const s = this.d.settings.get();
    const live = this.d.live();
    const from = this.from();
    const latest = (type: "follow" | "sub"): StreamEvent | undefined => this.d.events.list({ types: [type], limit: 1 })[0];
    const follower = latest("follow");
    const sub = latest("sub");
    const sum = this.d.events.summary(from);
    const gifter = this.d.events
      .top(from, Number.MAX_SAFE_INTEGER, null, 20)
      .filter((t) => t.giftedSubs > 0)
      .sort((a, b) => b.giftedSubs - a.giftedSubs)[0];
    return {
      channel: `kick.com/${this.d.channel()}`,
      title: live.title,
      category: live.category,
      live: live.isLive,
      startedAt: live.isLive ? live.startedAt : null,
      peak: live.peak,
      currency: s.bot.currency,
      latestFollower: follower ? { who: follower.who, at: follower.at } : null,
      latestSub: sub ? { who: sub.who, months: sub.amount, at: sub.at } : null,
      stream: { from, follows: sum.follows, subs: sum.subs, gifted: sum.giftedSubs, topGifter: gifter ? { who: gifter.who, n: gifter.giftedSubs } : null, supporters: this.supporters(from) },
      settings: { ...s.overlays.scenes },
    };
  }

  /** The biggest support first (gifts, donations and KICKs by size), then subs and raids, one line per person. */
  private supporters(from: number): SceneSupporter[] {
    const rows = this.d.events.list({ types: ["gift", "donation", "kicks", "sub", "raid"], from, limit: 200 });
    const rank = (e: StreamEvent) => (e.type === "gift" ? 3 : e.type === "donation" || e.type === "kicks" ? 2 : e.type === "raid" ? 1 : 0);
    const sorted = rows.slice().sort((a, b) => rank(b) - rank(a) || (b.amount ?? 0) - (a.amount ?? 0) || b.at - a.at);
    const seen = new Set<string>();
    const out: SceneSupporter[] = [];
    for (const e of sorted) {
      const key = e.who.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ who: e.who, type: e.type as SceneSupporter["type"], amount: e.amount, title: e.title === "renewal" ? null : e.title });
      if (out.length >= MAX_SUPPORTERS) break;
    }
    return out;
  }

  tick(): SceneState {
    const st = this.state();
    const key = JSON.stringify(st);
    if (key !== this.last) {
      this.last = key;
      this.d.send(st);
    }
    return st;
  }

  start(): void {
    this.d.settings.onChange((_s, group) => {
      if (group === "overlays" || group === "bot") this.tick();
    });
    this.unsubscribe = this.d.events.subscribe(() => this.tick());
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.unsubscribe?.();
  }
}
