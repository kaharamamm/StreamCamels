import type { ActivityLog } from "../core/activity.js";
import type { LiveState } from "../core/liveState.js";
import { chatLang, listText, ownerWords, t } from "../i18n/i18n.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { money } from "../util/money.js";

/**
 * In-character thanks in chat for follows, subs, gifted subs and KICKs. Events of one kind that arrive close together
 * (a follow wave, a gift bomb, a sub train) are thanked in one line. Free lines cost nothing; Claude writes the bigger
 * ones in "mix" and all of them in "ai", falling back to a free line when the AI is unavailable.
 */

export type ThanksKind = "follow" | "sub" | "gift" | "kicks" | "donation";

interface Pending {
  names: string[];
  /** Sum of months / gifted subs / KICKs over the burst. */
  amount: number;
  messages: string[];
  timer: NodeJS.Timeout;
}

const GROUP_MS: Record<ThanksKind, number> = { follow: 20_000, sub: 8_000, gift: 6_000, kicks: 6_000, donation: 6_000 };

/** "@a, @b and @c", or the first six and how many more. */
export function joinNames(names: string[]): string {
  const at = [...new Set(names)].map((n) => `@${n}`);
  if (at.length <= 1) return at[0] ?? "";
  const shown = at.slice(0, 6);
  const rest = at.length - shown.length;
  return rest > 0 ? t("list.more", { names: shown.join(", "), n: rest }) : listText(shown);
}

export class Thanks {
  private readonly pending = new Map<ThanksKind, Pending>();
  private readonly rng: () => number;

  constructor(
    private readonly d: {
      settings: SettingsStore;
      live: LiveState;
      say: (text: string) => Promise<void>;
      /** Claude's line for a stream event; null when it has nothing. Throws when no AI is available. */
      aiLine: (event: string) => Promise<string | null>;
      activity: ActivityLog;
      log: Logger;
      rng?: () => number;
    },
  ) {
    this.rng = d.rng ?? Math.random;
  }

  /** A follow, sub, gift or KICKs event (who may be null for anonymous gifts). */
  add(kind: ThanksKind, who: string | null, amount = 1, message?: string | null): void {
    const s = this.d.settings.get().stream;
    if (s.thanks === "off" || !this.wanted(kind)) return;
    if (s.thanksOnlyLive && !this.d.live.isLive) return;
    const name = who?.trim() || t("thanks.anonymous");
    const p = this.pending.get(kind);
    if (p) {
      p.names.push(name);
      p.amount += amount;
      if (message) p.messages.push(message);
      return;
    }
    const timer = setTimeout(() => void this.flush(kind).catch((err: Error) => this.d.log.warn({ err: err.message, kind }, "thanks not posted")), GROUP_MS[kind]);
    timer.unref();
    this.pending.set(kind, { names: [name], amount, messages: message ? [message] : [], timer });
  }

  private wanted(kind: ThanksKind): boolean {
    const s = this.d.settings.get().stream;
    return kind === "follow" ? s.thankFollows : kind === "sub" ? s.thankSubs : kind === "gift" ? s.thankGifts : kind === "kicks" ? s.thankKicks : s.thankDonations;
  }

  /** Posts the line for everything of this kind collected so far. */
  async flush(kind: ThanksKind): Promise<void> {
    const p = this.pending.get(kind);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(kind);
    const mode = this.d.settings.get().stream.thanks;
    const useAi = mode === "ai" || (mode === "mix" && kind !== "follow");
    let line: string | null = null;
    if (useAi) {
      try {
        line = await this.d.aiLine(describe(kind, p, this.d.settings.get().bot.currency));
      } catch (err) {
        this.d.log.warn({ err: (err as Error).message, kind }, "AI thanks failed; using a ready line");
      }
    }
    line ??= this.readyLine(kind, p);
    // The AI may leave out names; the people thanked must always be named.
    const names = [...new Set(p.names)];
    const lang = chatLang();
    if (names.length <= 6 && !names.every((n) => line!.toLocaleLowerCase(lang).includes(n.toLocaleLowerCase(lang)))) line = `${joinNames(names)} ${line}`;
    await this.d.say(line);
    this.d.activity.add("kick", `Thanked in chat: ${kind} · ${names.join(", ")}`);
  }

  /** A free line (thanks.<kind>.one / .many). */
  private readyLine(kind: ThanksKind, p: Pending): string {
    const bot = this.d.settings.get().bot;
    const n = kind === "donation" ? money(p.amount, bot.currency, chatLang()) : p.amount.toLocaleString(chatLang());
    return t(`thanks.${kind}.${new Set(p.names).size > 1 ? "many" : "one"}`, { names: joinNames(p.names), n, title: ownerWords(bot).title }, this.rng);
  }

  stop(): void {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }
}

/** What happened, in words, for Claude. */
function describe(kind: ThanksKind, p: Pending, currency: string): string {
  const names = [...new Set(p.names)].join(", ");
  switch (kind) {
    case "follow":
      return `${names} followed the channel. Welcome them to the caravan.`;
    case "sub":
      return `${names} subscribed (${p.amount} month${p.amount === 1 ? "" : "s"} in total). Thank them.`;
    case "gift":
      return `${names} gifted ${p.amount} subscription${p.amount === 1 ? "" : "s"} to the chat. Thank them big.`;
    case "kicks":
      return `${names} sent ${p.amount} KICKs (Kick's tips)${p.messages.length ? ` with the message "${p.messages.join(" / ").slice(0, 200)}"` : ""}. Thank them.`;
    case "donation":
      return `${names} donated ${money(p.amount, currency)}${p.messages.length ? ` with the message "${p.messages.join(" / ").slice(0, 200)}"` : ""}. Thank them big.`;
  }
}
