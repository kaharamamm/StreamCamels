import { t } from "../i18n/i18n.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { KickApi } from "../kick/api.js";

const HISTORY_MAX = 20;
/** Default timeout length of the second step (kept for callers that describe it). */
export const REPEAT_TIMEOUT_MINUTES = 10;

export type RepeatStage = "warn" | "timeout" | "ban";

export interface RepeatStep {
  action: RepeatStage;
  minutes?: number | undefined;
}

/** What the panel can change (settings group "repeat"); the defaults are the owner's rule. */
export interface RepeatRules {
  /** The same question this many times inside the window counts as deliberate. */
  times: number;
  windowMinutes: number;
  /** "near" = nearly the same words; "reworded" also catches looser rewordings. */
  similarity: "near" | "reworded";
  /** One step per offence: warning, then timeout, then ban. */
  steps: RepeatStep[];
  /** Earlier offences count for this long. */
  strikeHours: number;
}

export const DEFAULT_REPEAT_RULES: RepeatRules = {
  times: 3,
  windowMinutes: 15,
  similarity: "near",
  steps: [{ action: "warn" }, { action: "timeout", minutes: REPEAT_TIMEOUT_MINUTES }, { action: "ban" }],
  strikeHours: 24,
};

export interface RepeatVerdict {
  stage: RepeatStage;
  /** Timeout length for a timeout step. */
  minutes: number | null;
  /** How many times they asked it inside the window, this one included. */
  times: number;
  /** What happens if they keep going (null after a ban). */
  next: RepeatStep | null;
}

export interface RepeatGuardDeps {
  db: Database;
  api: KickApi;
  homeId: () => number | undefined;
  botName: string | (() => string);
  log: Logger;
  now: () => number;
  rules?: () => RepeatRules;
}

/**
 * Viewers may ask CamelBot anything, as often as they like, but asking the same thing again and again on purpose
 * walks them through the steps (by default a warning, then a 10-minute timeout, then a ban). A different question is
 * always fine. Moderators and the patron are never checked (the caller skips them).
 */
export class RepeatGuard {
  private readonly history = new Map<number, Array<{ at: number; text: string }>>();

  constructor(private readonly d: RepeatGuardDeps) {}

  private rules(): RepeatRules {
    const r = this.d.rules?.() ?? DEFAULT_REPEAT_RULES;
    return r.steps.length ? r : { ...r, steps: DEFAULT_REPEAT_RULES.steps };
  }

  /** Records a message aimed at CamelBot. Returns a verdict when it is a deliberate repeat. */
  observe(userId: number, content: string): RepeatVerdict | undefined {
    const r = this.rules();
    const now = this.d.now();
    const text = this.normalize(content);
    // Nothing left to compare ("camelbot?", emotes only): two of those are not the same question.
    if ([...text].length < 3) return undefined;
    const earlier = (this.history.get(userId) ?? []).filter((h) => now - h.at < r.windowMinutes * 60_000);
    const alike = r.similarity === "near" ? 0.8 : 0.62;
    const same = earlier.filter((h) => similarity(h.text, text) >= alike).length;
    earlier.push({ at: now, text });
    this.history.delete(userId);
    this.history.set(userId, earlier.slice(-HISTORY_MAX));
    // The longest-quiet people first: whoever's last question is out of the window is forgotten.
    for (const [id, h] of this.history) {
      if (now - (h.at(-1)?.at ?? 0) < r.windowMinutes * 60_000) break;
      this.history.delete(id);
    }
    if (same + 1 < r.times) return undefined;

    const strikes = this.strikes(userId, now - r.strikeHours * 3_600_000);
    const step = r.steps[Math.min(strikes, r.steps.length - 1)] as RepeatStep;
    const next = step.action === "ban" ? null : (r.steps[Math.min(strikes + 1, r.steps.length - 1)] ?? null);
    return { stage: step.action, minutes: step.action === "timeout" ? (step.minutes ?? REPEAT_TIMEOUT_MINUTES) : null, times: same + 1, next };
  }

  /**
   * Applies the verdict on Kick (nothing for a warning), records the strike and the mod log.
   * Returns false when Kick refused the timeout or ban; nothing is recorded then.
   */
  async enforce(userId: number, username: string, v: RepeatVerdict, content: string): Promise<boolean> {
    const home = this.d.homeId();
    if (v.stage !== "warn") {
      if (!home) return false;
      try {
        await this.d.api.banUser(home, userId, {
          ...(v.stage === "timeout" ? { minutes: v.minutes ?? REPEAT_TIMEOUT_MINUTES } : {}),
          reason: t("repeat.reason"),
        });
      } catch (err) {
        this.d.log.error({ err, user: username, stage: v.stage }, "repeat-question action failed");
        return false;
      }
    }
    const now = this.d.now();
    this.d.db.prepare("INSERT INTO mod_strikes (user_id, at, kind) VALUES (?, ?, 'repeat')").run(userId, now);
    const action = v.stage === "warn" ? "warn" : v.stage === "timeout" ? `timeout ${v.minutes ?? REPEAT_TIMEOUT_MINUTES}m` : "ban";
    this.d.db
      .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'repeat', ?, 'auto')")
      .run(now, userId, username, action, `${v.times}x: ${content.slice(0, 280)}`);
    if (v.stage === "ban") this.history.delete(userId);
    return true;
  }

  /** Folded, without CamelBot's name, mentions, emotes, punctuation or stretched letters ("nabeeer" = "naber"). */
  normalize(content: string): string {
    const raw = typeof this.d.botName === "function" ? this.d.botName() : this.d.botName;
    const name = foldTr(raw).replace(/[^a-z0-9]/g, "");
    const nameRe = new RegExp(`\\b${name.endsWith("bot") ? `${name.slice(0, -3)} ?bot` : name}\\b`, "g");
    return foldTr(content.replace(/\[emote:\d+:([^\]]*)\]/gi, " $1 "))
      .replace(/@\w+/g, " ")
      .replace(nameRe, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/(.)\1+/gu, "$1")
      .trim();
  }

  /** The person's last question got no answer (the AI failed): asking it again is not repeating. */
  unobserve(userId: number, content: string): void {
    const list = this.history.get(userId);
    const text = this.normalize(content);
    const i = list ? list.map((h) => h.text).lastIndexOf(text) : -1;
    if (list && i >= 0) list.splice(i, 1);
  }

  private strikes(userId: number, since: number): number {
    const row = this.d.db.prepare("SELECT COUNT(*) AS n FROM mod_strikes WHERE user_id = ? AND kind = 'repeat' AND at >= ?").get(userId, since) as {
      n: number;
    };
    return row.n;
  }
}

/** Dice coefficient over character trigrams; short texts must match exactly. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 3 || b.length < 3) return 0;
  const grams = (s: string) => {
    const p = ` ${s} `;
    const set = new Set<string>();
    for (let i = 0; i + 3 <= p.length; i++) set.add(p.slice(i, i + 3));
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return (2 * shared) / (ga.size + gb.size);
}
