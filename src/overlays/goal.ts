import type { Database } from "../db/database.js";
import { t, upperFirst } from "../i18n/i18n.js";
import type { SettingsStore } from "../settings/settings.js";

export interface GoalState {
  kind: string;
  title: string;
  have: number;
  need: number;
  /** For donations: the streamer's currency (the overlay shows money). */
  currency: string | null;
  reached: boolean;
  /** When counting starts (null: from the next stream, while offline). */
  since: number | null;
  /** Who helped last (null for active subs and a number set by hand). */
  last: string | null;
}

export interface GoalDeps {
  db: Database;
  now: () => number;
  settings: SettingsStore;
  live: () => { isLive: boolean; startedAt: number | undefined };
  /** Active subs from Kick's channel info; null when Kick has not answered. */
  activeSubs: () => number | null;
  /** Sends the new state to the overlay pages and the panel. */
  send: (state: GoalState) => void;
  say: (text: string) => Promise<void>;
}

const TICK_MS = 5_000;
const SAY_AGAIN_MS = 60_000;

/**
 * The goal bar on stream (owner, 12 Dec 2026; /overlay/goal.html). It counts from CamelBot's own stream events (follows,
 * subs and gifts, KICKs, donations in the streamer's currency), Kick's active subs, or a number set by hand. Kick
 * gives apps no total follower count, so a follower goal counts new follows. Checked every few seconds; the pages hear
 * only changes. CamelBot says it in chat once when a goal is reached.
 */
export class GoalBar {
  private timer: NodeJS.Timeout | undefined;
  private last = "";

  constructor(private readonly d: GoalDeps) {}

  state(): GoalState {
    const s = this.d.settings.get();
    const g = s.overlays.goal;
    const live = this.d.live();
    const since = g.kind === "activeSubs" || g.kind === "manual" ? null : g.from === "set" ? g.setAt || this.d.now() : live.isLive ? (live.startedAt ?? this.d.now()) : null;
    const have = this.count(g.kind, since, g.manual);
    return {
      kind: g.kind,
      title: g.title || upperFirst(t(`goal.${g.kind}`)),
      have,
      need: g.target,
      currency: g.kind === "donations" ? s.bot.currency : null,
      reached: have >= g.target,
      since,
      last: this.lastWho(g.kind, since),
    };
  }

  private lastWho(kind: string, since: number | null): string | null {
    const types: Record<string, string> = { follows: "'follow'", subs: "'sub', 'gift'", kicks: "'kicks'", donations: "'donation'" };
    if (since === null || !types[kind]) return null;
    const row = this.d.db.prepare(`SELECT username FROM stream_events WHERE type IN (${types[kind]}) AND at >= ? AND username IS NOT NULL ORDER BY at DESC, id DESC LIMIT 1`).get(since) as { username: string } | undefined;
    return row?.username ?? null;
  }

  private count(kind: string, since: number | null, manual: number): number {
    if (kind === "manual") return manual;
    if (kind === "activeSubs") return this.d.activeSubs() ?? 0;
    if (since === null) return 0;
    const sum = (sql: string) => Number((this.d.db.prepare(sql).get(since) as { n: number | null }).n ?? 0);
    switch (kind) {
      case "follows":
        return sum("SELECT COUNT(*) AS n FROM stream_events WHERE type = 'follow' AND at >= ?");
      case "subs":
        return sum("SELECT COALESCE(SUM(CASE WHEN type = 'gift' THEN COALESCE(amount, 1) ELSE 1 END), 0) AS n FROM stream_events WHERE type IN ('sub', 'gift') AND at >= ?");
      case "kicks":
        return sum("SELECT COALESCE(SUM(amount), 0) AS n FROM stream_events WHERE type = 'kicks' AND at >= ?");
      case "donations":
        return Math.round(sum("SELECT COALESCE(SUM(amount), 0) AS n FROM stream_events WHERE type = 'donation' AND at >= ?") * 100) / 100;
      default:
        return 0;
    }
  }

  /** Works the state out again; sends it when it changed and says it in chat the first time a goal is reached. */
  tick(): GoalState {
    // Kick's active subs not read yet (just after start): wait, so the bar does not show 0 and then "reached".
    if (this.d.settings.get().overlays.goal.kind === "activeSubs" && this.d.activeSubs() === null) return this.state();
    const st = this.state();
    const key = JSON.stringify(st);
    if (key !== this.last) {
      this.last = key;
      this.d.send(st);
    }
    const g = this.d.settings.get().overlays.goal;
    const which = `${st.kind}:${st.need}:${st.since ?? g.setAt}:${st.title}`;
    // Only a goal reached just now: not one already met when it was set, changed or CamelBot started.
    const crossed = st.reached && this.seen?.which === which && !this.seen.reached;
    this.seen = { which, reached: st.reached };
    if (crossed) this.due = { which, at: this.d.now() };
    if (this.due && (this.due.which !== which || !st.reached || !g.announce || this.kv("goal:announced") === which)) this.due = undefined;
    if (this.due && this.due.at <= this.d.now()) {
      const due = this.due;
      // Not again while this one is on its way; a minute later when chat did not take it.
      due.at = Infinity;
      this.d.say(t("goal.reached", { title: st.title })).then(
        () => this.setKv("goal:announced", which),
        () => (due.at = this.d.now() + SAY_AGAIN_MS),
      );
    }
    return st;
  }

  /** A reached goal still to be said in chat, and when to try. */
  private due: { which: string; at: number } | undefined;

  private seen: { which: string; reached: boolean } | undefined;

  start(): void {
    this.d.settings.onChange((_s, group) => {
      if (group === "overlays" || group === "bot") this.tick();
    });
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private kv(key: string): string | null {
    return (this.d.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  private setKv(key: string, value: string): void {
    this.d.db
      .prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, value, this.d.now());
  }
}
