import type { Plugin } from "../core/commands.js";
import type { Database } from "../db/database.js";
import { kvGet, kvSet } from "../db/kv.js";
import { chatLang, t } from "../i18n/i18n.js";

interface ActivePoll {
  question: string;
  options: string[];
  votes: Map<number, number>;
  endsAt: number;
  timer: NodeJS.Timeout;
}

export const MAX_POLL_OPTIONS = 5;
const POLL_KEY = "poll_open";

/** Chat polls run by CamelBot (Kick's public API has no polls): vote by typing the option number. */
export class Polls {
  private active: ActivePoll | undefined;
  /** Called when a poll starts or ends (the panel's Commands page reloads). */
  onChange: (() => void) | undefined;

  constructor(
    private readonly say: (text: string) => Promise<void>,
    private readonly now: () => number = Date.now,
    /** Where the open poll is kept, so a restart in the middle of it keeps the poll and its votes. */
    private readonly db?: Database,
  ) {
    this.restore();
  }

  private restore(): void {
    if (!this.db) return;
    try {
      const saved = kvGet(this.db, POLL_KEY);
      if (!saved) return;
      const p = JSON.parse(saved) as { question: string; options: string[]; votes: Array<[number, number]>; endsAt: number };
      // A poll that ran out long before this start is not announced now.
      if (this.now() - p.endsAt > 15 * 60_000) {
        kvSet(this.db, POLL_KEY, null);
        return;
      }
      const ms = Math.max(30_000, p.endsAt - this.now());
      const timer = setTimeout(() => void this.end(), ms);
      timer.unref();
      this.active = { question: p.question, options: p.options, votes: new Map(p.votes), endsAt: this.now() + ms, timer };
    } catch {
      kvSet(this.db, POLL_KEY, null);
    }
  }

  private saveTimer: NodeJS.Timeout | undefined;

  private save(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const p = this.active;
    if (this.db) kvSet(this.db, POLL_KEY, p ? JSON.stringify({ question: p.question, options: p.options, votes: [...p.votes], endsAt: p.endsAt }) : null, this.now());
  }

  get isActive(): boolean {
    return this.active !== undefined;
  }

  /** The open poll with live counts, for the panel. */
  state(): { question: string; options: Array<{ text: string; votes: number }>; voters: number; endsAt: number } | null {
    const p = this.active;
    if (!p) return null;
    const all = [...p.votes.values()];
    return { question: p.question, options: p.options.map((text, i) => ({ text, votes: all.filter((v) => v === i + 1).length })), voters: all.length, endsAt: p.endsAt };
  }

  async start(question: string, options: string[], minutes = 2): Promise<string | undefined> {
    const clean = options.map((o) => o.trim()).filter(Boolean).slice(0, MAX_POLL_OPTIONS);
    if (!question.trim() || clean.length < 2) return t("polls.needs");
    if (this.active) return t("polls.open");
    const ms = Math.min(30, Math.max(1, minutes)) * 60_000;
    const timer = setTimeout(() => void this.end(), ms);
    timer.unref();
    this.active = { question: question.trim(), options: clean, votes: new Map(), endsAt: this.now() + ms, timer };
    this.save();
    this.onChange?.();
    const list = clean.map((o, i) => `${i + 1}) ${o}`).join(" · ");
    await this.say(t("polls.start", { question: this.active.question, options: list, minutes: Math.round(ms / 60_000) }));
    return undefined;
  }

  /** Records a vote if the message is just an option number (or "!oy N" / "!vote N"). Returns true when it was a vote. */
  vote(userId: number, content: string): boolean {
    if (!this.active) return false;
    const m = /^\s*(?:!(?:oy|vote)\s+)?([1-9])\s*$/i.exec(content);
    if (!m?.[1]) return false;
    const n = Number(m[1]);
    if (n > this.active.options.length) return false;
    if (this.active.votes.get(userId) !== n) {
      this.active.votes.set(userId, n);
      // Votes are saved a moment later, together.
      if (this.db && !this.saveTimer) {
        this.saveTimer = setTimeout(() => this.save(), 1500);
        this.saveTimer.unref?.();
      }
    }
    return true;
  }

  async end(): Promise<string | undefined> {
    const poll = this.active;
    if (!poll) return t("polls.none");
    clearTimeout(poll.timer);
    this.active = undefined;
    this.save();
    this.onChange?.();
    await this.say(formatResults(poll.question, poll.options, poll.votes));
    return undefined;
  }

  stop(): void {
    if (this.saveTimer) this.save();
    if (this.active) clearTimeout(this.active.timer);
    this.active = undefined;
  }
}

export function formatResults(question: string, options: string[], votes: Map<number, number>): string {
  const counts = options.map((_, i) => [...votes.values()].filter((v) => v === i + 1).length);
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return t("polls.noVotes", { question });
  const best = Math.max(...counts);
  const winners = options.filter((_, i) => counts[i] === best);
  const pct = new Intl.NumberFormat(chatLang(), { style: "percent", maximumFractionDigits: 0 });
  const parts = options.map((o, i) => `${o}: ${counts[i]} (${pct.format((counts[i] ?? 0) / total)})`);
  const verdict = winners.length > 1 ? t("polls.tie", { names: winners.join(", ") }) : t("polls.winner", { name: winners[0] });
  return t("polls.result", { question, parts: parts.join(" · "), verdict });
}

export function pollsPlugin(polls: Polls): Plugin {
  return {
    name: "polls",
    onMessage: (msg) => polls.vote(msg.sender.user_id, msg.content),
    stop: () => polls.stop(),
    commands: [
      {
        name: "anket",
        en: "poll",
        aliases: ["poll"],
        description: "Start a poll: !poll question | option | option (mods)",
        minRole: "moderator",
        async run(ctx) {
          const [question = "", ...options] = ctx.argText.split("|");
          const problem = await polls.start(question, options);
          if (problem) await ctx.reply(problem);
        },
      },
      {
        name: "anketbitir",
        en: "pollend",
        aliases: ["pollend"],
        description: "End the open poll (mods)",
        minRole: "moderator",
        async run(ctx) {
          const problem = await polls.end();
          if (problem) await ctx.reply(problem);
        },
      },
    ],
  };
}
