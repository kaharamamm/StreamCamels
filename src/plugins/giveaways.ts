import type { Plugin } from "../core/commands.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import { kvGet, kvSet } from "../db/kv.js";
import { t } from "../i18n/i18n.js";
import type { KickUserRef } from "../kick/types.js";

interface Entrant {
  userId: number;
  username: string;
  tickets: number;
}

interface Open {
  prize: string;
  startedAt: number;
  entries: Map<number, Entrant>;
  /** When it draws by itself; null: when the streamer or a mod says so. */
  endsAt: number | null;
  timer: NodeJS.Timeout | undefined;
}

/** The last draw, kept until the next giveaway starts so a winner who is not there can be redrawn. */
interface Drawn {
  id: number;
  prize: string;
  startedAt: number;
  entries: Map<number, Entrant>;
  winners: Entrant[];
}

export interface GiveawayState {
  open: { prize: string; startedAt: number; endsAt: number | null; entries: number; latest: string[] } | null;
  last: { prize: string; winner: string | null; entries: number; canRedraw: boolean } | null;
  recent: Array<{ prize: string; winner: string | null; entries: number; at: number }>;
}

const SUB_BADGES = new Set(["subscriber", "founder"]);
/** "Won today" for skipRecentWinners. */
const RECENT_MS = 12 * 3_600_000;
const OPEN_KEY = "giveaway_open";
const DRAWN_KEY = "giveaway_drawn";
const STALE_MS = 12 * 3_600_000;

/**
 * Giveaways in chat (owner, 12 Dec 2026): while one is open, !join (or !katıl) enters; the draw is fair, with an
 * optional extra chance for subscribers. Kick gives apps no way to hand out channel points, so the prize is whatever
 * the streamer names. Entries are silent (no reply per person); CamelBot posts the start and the winner.
 */
export class Giveaways {
  private open: Open | undefined;
  private drawn: Drawn | undefined;
  /** Called when a giveaway starts, gets an entry or ends (the panel's Commands screen reloads). */
  onChange: (() => void) | undefined;

  constructor(
    private readonly d: {
      db: Database;
      say: (text: string) => Promise<void>;
      now: () => number;
      rng?: () => number;
      settings: () => { subTickets: number; skipRecentWinners: boolean };
      /** Banned or in a timeout: they cannot win. */
      punished?: (userId: number) => boolean;
    },
  ) {
    this.restore();
  }

  /** The open giveaway and its entries outlive a restart or an update in the middle of it. */
  private restore(): void {
    this.restoreDrawn();
    try {
      const saved = kvGet(this.d.db, OPEN_KEY);
      if (!saved) return;
      const o = JSON.parse(saved) as { prize: string; startedAt: number; endsAt: number | null; entries: Entrant[] };
      // One left open when StreamCamels closed long ago is not picked up again.
      if (this.d.now() - o.startedAt > STALE_MS) {
        kvSet(this.d.db, OPEN_KEY, null);
        return;
      }
      const left = o.endsAt === null ? 0 : Math.max(30_000, o.endsAt - this.d.now());
      const timer = o.endsAt === null ? undefined : setTimeout(() => void this.draw().catch(() => undefined), left);
      timer?.unref();
      this.open = { prize: o.prize, startedAt: o.startedAt, endsAt: o.endsAt === null ? null : this.d.now() + left, entries: new Map(o.entries.map((e) => [e.userId, e])), timer };
    } catch {
      kvSet(this.d.db, OPEN_KEY, null);
    }
  }

  /** The last draw too: a winner who does not answer can be drawn again after a restart. */
  private restoreDrawn(): void {
    try {
      const saved = kvGet(this.d.db, DRAWN_KEY);
      if (!saved) return;
      const g = JSON.parse(saved) as { id: number; prize: string; startedAt: number; at: number; entries: Entrant[]; winners: Entrant[] };
      if (this.d.now() - g.at > STALE_MS) kvSet(this.d.db, DRAWN_KEY, null);
      else this.drawn = { id: g.id, prize: g.prize, startedAt: g.startedAt, entries: new Map(g.entries.map((e) => [e.userId, e])), winners: g.winners };
    } catch {
      kvSet(this.d.db, DRAWN_KEY, null);
    }
  }

  private saveDrawn(): void {
    const g = this.drawn;
    const now = this.d.now();
    kvSet(this.d.db, DRAWN_KEY, g ? JSON.stringify({ id: g.id, prize: g.prize, startedAt: g.startedAt, at: now, entries: [...g.entries.values()], winners: g.winners }) : null, now);
  }

  private saveTimer: NodeJS.Timeout | undefined;

  /** Saves the open giveaway (or that there is none) and tells the panel. Entries are saved a moment later, together. */
  private changed(now = true): void {
    if (now) this.save();
    else if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => this.save(), 1500);
      this.saveTimer.unref?.();
    }
    this.onChange?.();
  }

  private save(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const o = this.open;
    kvSet(this.d.db, OPEN_KEY, o ? JSON.stringify({ prize: o.prize, startedAt: o.startedAt, endsAt: o.endsAt, entries: [...o.entries.values()] }) : null, this.d.now());
  }

  get isOpen(): boolean {
    return this.open !== undefined;
  }

  state(): GiveawayState {
    const o = this.open;
    const recent = this.d.db
      .prepare("SELECT prize, winner_name AS winner, entries, ended_at AS at FROM giveaways ORDER BY id DESC LIMIT 6")
      .all() as GiveawayState["recent"];
    return {
      open: o ? { prize: o.prize, startedAt: o.startedAt, endsAt: o.endsAt, entries: o.entries.size, latest: [...o.entries.values()].slice(-8).reverse().map((e) => e.username) } : null,
      last: this.drawn
        ? {
            prize: this.drawn.prize,
            winner: this.drawn.winners.at(-1)?.username ?? null,
            entries: this.drawn.entries.size,
            canRedraw: [...this.drawn.entries.keys()].some((id) => !this.drawn!.winners.some((w) => w.userId === id)),
          }
        : null,
      recent,
    };
  }

  /** Opens a giveaway; minutes = 0 waits for the draw. Returns a problem to tell whoever asked, if any. */
  async start(prize: string, minutes = 0): Promise<string | undefined> {
    const name = prize.trim().slice(0, 100);
    if (!name) return t("giveaway.needsPrize");
    if (this.open) return t("giveaway.alreadyOpen", { prize: this.open.prize });
    const ms = minutes > 0 ? Math.min(60, Math.max(1, Math.round(minutes))) * 60_000 : 0;
    const timer = ms ? setTimeout(() => void this.draw().catch(() => undefined), ms) : undefined;
    timer?.unref();
    this.open = { prize: name, startedAt: this.d.now(), entries: new Map(), endsAt: ms ? this.d.now() + ms : null, timer };
    this.drawn = undefined;
    this.saveDrawn();
    this.changed();
    await this.d.say(ms ? t("giveaway.startTimed", { prize: name, minutes: ms / 60_000 }) : t("giveaway.start", { prize: name }));
    return undefined;
  }

  /** Enters the sender (once; a second !join changes nothing). False when no giveaway is open. */
  enter(sender: KickUserRef): boolean {
    const o = this.open;
    if (!o) return false;
    if (o.entries.has(sender.user_id)) return true;
    const sub = (sender.identity?.badges ?? []).some((b) => SUB_BADGES.has(b.type));
    o.entries.set(sender.user_id, { userId: sender.user_id, username: sender.username, tickets: sub ? this.d.settings().subTickets : 1 });
    this.changed(false);
    return true;
  }

  /** Closes entries and picks a winner. Returns a problem, if any. */
  async draw(): Promise<string | undefined> {
    const o = this.open;
    if (!o) return t("giveaway.none");
    if (o.timer) clearTimeout(o.timer);
    this.open = undefined;
    const pool = this.eligible([...o.entries.values()]);
    const winner = this.pick(pool);
    const id = Number(
      this.d.db
        .prepare("INSERT INTO giveaways (prize, started_at, ended_at, entries, winner_id, winner_name) VALUES (?, ?, ?, ?, ?, ?)")
        .run(o.prize, o.startedAt, this.d.now(), o.entries.size, winner?.userId ?? null, winner?.username ?? null).lastInsertRowid,
    );
    this.drawn = { id, prize: o.prize, startedAt: o.startedAt, entries: o.entries, winners: winner ? [winner] : [] };
    this.saveDrawn();
    this.changed();
    await this.d.say(winner ? t("giveaway.winner", { prize: o.prize, who: `@${winner.username}`, n: o.entries.size }) : t("giveaway.nobody", { prize: o.prize }));
    return undefined;
  }

  /** Picks someone else from the last giveaway (the winner did not answer). Returns a problem, if any. */
  async redraw(): Promise<string | undefined> {
    const g = this.drawn;
    if (!g) return t("giveaway.nothingToRedraw");
    const left = [...g.entries.values()].filter((e) => !g.winners.some((w) => w.userId === e.userId));
    // The same rule as the first draw: today's winners only when nobody else is left.
    const winner = this.pick(this.eligible(left));
    if (!winner) return t("giveaway.noOneLeft");
    g.winners.push(winner);
    this.saveDrawn();
    this.d.db.prepare("UPDATE giveaways SET winner_id = ?, winner_name = ? WHERE id = ?").run(winner.userId, winner.username, g.id);
    this.changed();
    await this.d.say(t("giveaway.redraw", { prize: g.prize, who: `@${winner.username}` }));
    return undefined;
  }

  /** Closes the open giveaway without a winner. */
  async cancel(): Promise<string | undefined> {
    const o = this.open;
    if (!o) return t("giveaway.none");
    if (o.timer) clearTimeout(o.timer);
    this.open = undefined;
    this.changed();
    await this.d.say(t("giveaway.cancelled", { prize: o.prize }));
    return undefined;
  }

  stop(): void {
    // Entries not saved yet are saved now: the giveaway goes on after the restart.
    if (this.saveTimer) this.save();
    if (this.open?.timer) clearTimeout(this.open.timer);
    this.open = undefined;
  }

  /** Leaves out whoever is banned or timed out, and today's winners (when switched on) unless that would leave nobody. */
  private eligible(entered: Entrant[]): Entrant[] {
    const all = entered.filter((e) => !this.d.punished?.(e.userId));
    if (!this.d.settings().skipRecentWinners) return all;
    const won = new Set(
      (this.d.db.prepare("SELECT winner_id AS id FROM giveaways WHERE winner_id IS NOT NULL AND ended_at >= ?").all(this.d.now() - RECENT_MS) as Array<{ id: number }>).map((r) => r.id),
    );
    const rest = all.filter((e) => !won.has(e.userId));
    return rest.length ? rest : all;
  }

  /** A fair pick, weighted by tickets. */
  private pick(pool: Entrant[]): Entrant | undefined {
    const total = pool.reduce((n, e) => n + e.tickets, 0);
    if (!total) return undefined;
    let r = (this.d.rng ?? Math.random)() * total;
    for (const e of pool) {
      r -= e.tickets;
      if (r < 0) return e;
    }
    return pool.at(-1);
  }
}

/** What the mods' !giveaway word means: draw, redraw, cancel, or a prize to start with. */
export function giveawayWord(word: string): "draw" | "redraw" | "cancel" | null {
  const w = foldTr(word);
  if (["draw", "cek", "end", "bitir"].includes(w)) return "draw";
  if (["redraw", "reroll", "yeniden", "tekrar"].includes(w)) return "redraw";
  if (["cancel", "iptal", "stop"].includes(w)) return "cancel";
  return null;
}

export function giveawaysPlugin(g: Giveaways): Plugin {
  return {
    name: "giveaways",
    stop: () => g.stop(),
    commands: [
      {
        name: "katil",
        shown: "katıl",
        en: "join",
        aliases: ["join"],
        description: "Enter the open giveaway",
        async run(ctx) {
          // Silent either way: a reply to every entry would flood the chat.
          g.enter(ctx.sender);
        },
      },
      {
        name: "cekilis",
        shown: "çekiliş",
        en: "giveaway",
        aliases: ["giveaway"],
        description: "Giveaway: !giveaway prize · !giveaway draw · !giveaway redraw · !giveaway cancel (mods)",
        minRole: "moderator",
        async run(ctx) {
          const word = giveawayWord(ctx.args[0] ?? "");
          const problem =
            word === "draw" ? await g.draw() : word === "redraw" ? await g.redraw() : word === "cancel" ? await g.cancel() : await g.start(ctx.argText);
          if (problem) await ctx.reply(problem);
        },
      },
    ],
  };
}
