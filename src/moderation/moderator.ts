import { t } from "../i18n/i18n.js";
import type { ActivityLog } from "../core/activity.js";
import type { ChatLog } from "../core/chatLog.js";
import type { RecentChat } from "../core/recentChat.js";
import { atLeast, type Role } from "../core/roles.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { KickApi } from "../kick/api.js";
import type { ChatMessage } from "../kick/types.js";
import { compileTerm, containsLink, DEFAULT_BANNED_TERMS, DEFAULT_TTS_TERMS, findBannedTerm, normalizeForMatch, withoutLinks, type CompiledTerm, type TermKind } from "./filters.js";

const STRIKE_WINDOW_MS = 60 * 60 * 1000;
const SLUR_REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The numbers the panel can change (settings group "moderation"); these defaults are the owner's rules. */
export interface ModRules {
  linksFrom: Role;
  spamRepeats: number;
  spamSeconds: number;
  floodMessages: number;
  floodSeconds: number;
  /** Timeout minutes by strike number for links/spam; 0 = delete and warn only. */
  ladder: number[];
  slurMinutes: number;
  slurRepeatMinutes: number;
}

export const DEFAULT_MOD_RULES: ModRules = {
  linksFrom: "subscriber",
  spamRepeats: 3,
  spamSeconds: 30,
  floodMessages: 7,
  floodSeconds: 10,
  ladder: [0, 1, 10, 60],
  slurMinutes: 10,
  slurRepeatMinutes: 1440,
};

export interface ModeratorDeps {
  db: Database;
  api: KickApi;
  recent: RecentChat;
  homeId: () => number | undefined;
  botUserId: () => number | undefined;
  say: (text: string) => Promise<void>;
  log: Logger;
  now?: () => number;
  /** False while moderation is switched off (e.g. offline, if the patron turned that off). */
  active?: () => boolean;
  activity?: ActivityLog;
  chatLog?: ChatLog;
  /** Current rules from the panel's settings. */
  rules?: () => ModRules;
  /** Links that are fine anyway (YouTube links in song requests while requests are on). */
  allowedLink?: (content: string) => boolean;
}

export const WHY: Record<NonNullable<ModVerdict>["kind"], string> = {
  slur: "slur",
  threat: "threat",
  link: "link from a non-sub",
  spam: "same message again and again",
  flood: "flooding the chat",
};

export type ModVerdict = { kind: "slur" | "threat" | "link" | "spam" | "flood"; minutes: number } | undefined;

/** Automatic moderation per the patron's rules. Moderators and the patron are never filtered. */
export class Moderator {
  private terms: CompiledTerm[] = [];
  private chatTerms: CompiledTerm[] = [];
  private readonly now: () => number;

  constructor(private readonly d: ModeratorDeps) {
    this.now = d.now ?? Date.now;
    this.seedOnce();
    this.reload();
  }

  private seedOnce(): void {
    const insert = this.d.db.prepare("INSERT OR IGNORE INTO banned_terms (term, kind, added_by, added_at) VALUES (?, ?, 'default', ?)");
    if (!this.d.db.prepare("SELECT value FROM kv WHERE key = 'banned_terms_seeded'").get()) {
      for (const t of DEFAULT_BANNED_TERMS) insert.run(normalizeForMatch(t.term), t.kind, this.now());
      this.d.db.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('banned_terms_seeded', '1', ?)").run(this.now());
    }
    // The read-aloud list came later; seeded once on its own.
    if (!this.d.db.prepare("SELECT value FROM kv WHERE key = 'tts_terms_seeded'").get()) {
      for (const t of DEFAULT_TTS_TERMS) insert.run(normalizeForMatch(t), "tts", this.now());
      this.d.db.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('tts_terms_seeded', '1', ?)").run(this.now());
    }
  }

  reload(): void {
    const rows = this.d.db.prepare("SELECT term, kind FROM banned_terms").all() as Array<{ term: string; kind: TermKind }>;
    this.terms = rows.map((r) => compileTerm(r.term, r.kind)).filter((t): t is CompiledTerm => t !== undefined);
    this.chatTerms = this.terms.filter((t) => t.kind !== "tts");
  }

  addTerm(term: string, kind: TermKind, by: string): boolean {
    const norm = normalizeForMatch(term);
    if (norm.length < 2) return false;
    this.d.db.prepare("INSERT OR REPLACE INTO banned_terms (term, kind, added_by, added_at) VALUES (?, ?, ?, ?)").run(norm, kind, by, this.now());
    this.reload();
    return true;
  }

  removeTerm(term: string): boolean {
    const ok = Number(this.d.db.prepare("DELETE FROM banned_terms WHERE term = ?").run(normalizeForMatch(term)).changes) > 0;
    this.reload();
    return ok;
  }

  /** True when the text has a banned word or phrase (any spelling), e.g. a message to read aloud. */
  hasBannedTerm(text: string): boolean {
    return findBannedTerm(text, this.terms) !== undefined;
  }

  /**
   * What a viewer typed for a donation or a reward, as the stream may show it or CamelBot may repeat it: links are taken
   * out, and a text with a slur or a threat is not shown at all (null). Chat's own filter never saw this text.
   */
  forStream(text: string): string | null {
    const clean = withoutLinks(text);
    return !clean || findBannedTerm(text, this.chatTerms) ? null : clean;
  }

  termCount(): number {
    return this.chatTerms.length;
  }

  /**
   * What should happen to this message (no side effects). `recent` is the chat it was written in (Discord has its own).
   * `links: false`: links are fine there (Discord, where sharing clips is normal; owner, 19 Dec 2026).
   */
  judge(msg: ChatMessage, role: Role, recent: RecentChat = this.d.recent, opts: { links?: boolean } = {}): ModVerdict {
    if (atLeast(role, "moderator") || msg.sender.user_id === this.d.botUserId()) return undefined;
    const uid = msg.sender.user_id;
    const now = this.now();
    const r = this.d.rules?.() ?? DEFAULT_MOD_RULES;

    // Read-aloud-only words are not chat offences.
    const banned = findBannedTerm(msg.content, this.chatTerms);
    if (banned) {
      const repeat = this.strikes(uid, banned.kind, now - SLUR_REPEAT_WINDOW_MS) > 0;
      return { kind: banned.kind === "threat" ? "threat" : "slur", minutes: repeat ? r.slurRepeatMinutes : r.slurMinutes };
    }

    let kind: "link" | "spam" | "flood" | undefined;
    if (opts.links !== false && !atLeast(role, r.linksFrom) && containsLink(msg.content) && !this.d.allowedLink?.(msg.content)) kind = "link";
    else {
      const mine = recent.fromUserSince(uid, now - r.floodSeconds * 1000);
      const same = normalizeForMatch(msg.content);
      const repeats = recent.fromUserSince(uid, now - r.spamSeconds * 1000).filter((l) => normalizeForMatch(l.content) === same).length;
      if (same.length >= 3 && repeats >= r.spamRepeats) kind = "spam";
      else if (mine.length >= r.floodMessages) kind = "flood";
    }
    if (!kind) return undefined;
    const strikeNo = this.strikes(uid, kind === "link" ? "link" : "spam", now - STRIKE_WINDOW_MS) + 1;
    const ladder = r.ladder.length ? r.ladder : DEFAULT_MOD_RULES.ladder;
    return { kind, minutes: ladder[Math.min(strikeNo, ladder.length) - 1] ?? 60 };
  }

  /** Applies the verdict. Returns true if the message was handled (nothing else should react to it). */
  async check(msg: ChatMessage, role: Role): Promise<boolean> {
    if (this.d.active && !this.d.active()) return false;
    const verdict = this.judge(msg, role);
    if (!verdict) return false;
    const uid = msg.sender.user_id;
    const home = this.d.homeId();
    this.strike(uid, verdict);

    // Each on its own: a message Kick would not delete (a mod was faster) does not save its writer from the timeout.
    const worked = (run: Promise<unknown>) =>
      run.then(
        () => true,
        (err: unknown) => (this.d.log.error({ err, user: msg.sender.username, kind: verdict.kind }, "moderation action failed"), false),
      );
    const deleted = await worked(this.d.api.deleteMessage(msg.message_id));
    const timedOut = verdict.minutes > 0 && home !== undefined && (await worked(this.d.api.banUser(home, uid, { minutes: verdict.minutes, reason: `CamelBot: ${verdict.kind}` })));
    const done = whatHappened(verdict, deleted, timedOut, "Kick");
    this.log(uid, msg.sender.username, done.log, verdict.kind, msg.content);
    this.d.chatLog?.mark(msg.message_id, { ...(deleted ? { deleted } : {}), warn: true, tag: `${done.shown} · ${WHY[verdict.kind]}` });
    this.d.activity?.add("mod", `${msg.sender.username} · ${WHY[verdict.kind]} · ${done.shown}`, {
      Message: verdict.kind === "slur" || verdict.kind === "threat" ? "[hidden: matched a banned word]" : msg.content.slice(0, 300),
    });
    if (done.say) await this.d.say(warning(msg.sender.username, done.say)).catch(() => undefined);
    return true;
  }

  /** Counts the offence toward the person's next, longer timeout. */
  strike(userId: number, verdict: NonNullable<ModVerdict>): void {
    this.d.db.prepare("INSERT INTO mod_strikes (user_id, at, kind) VALUES (?, ?, ?)").run(userId, this.now(), verdict.kind === "flood" ? "spam" : verdict.kind);
  }

  private strikes(userId: number, kind: string, since: number): number {
    const row = this.d.db.prepare("SELECT COUNT(*) AS n FROM mod_strikes WHERE user_id = ? AND kind = ? AND at >= ?").get(userId, kind, since) as {
      n: number;
    };
    return row.n;
  }

  private log(userId: number, username: string, action: string, reason: string, content: string): void {
    this.d.db
      .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, ?, ?, 'auto')")
      .run(this.now(), userId, username, action, reason, content.slice(0, 300));
  }
}

/**
 * What really happened to an offence, for the mod log, the Activity list and the warning: a timeout that was refused is
 * never logged or announced as one. `say` is the warning to give, or null when it would claim something untrue.
 */
export function whatHappened(v: NonNullable<ModVerdict>, deleted: boolean, timedOut: boolean, site: "Kick" | "Discord"): { log: string; shown: string; say: NonNullable<ModVerdict> | null } {
  const length = v.minutes >= 60 ? `${Math.round(v.minutes / 60)} h` : `${v.minutes} min`;
  const second = v.minutes === 0 ? "warned" : timedOut ? `${length} timeout` : `${length} timeout failed`;
  const missed = v.minutes > 0 && !timedOut;
  return {
    log: timedOut ? `timeout ${v.minutes}m` : deleted ? "delete+warn" : "warn",
    shown: `${deleted ? "deleted" : `not deleted (${site} refused)`} · ${second}`,
    // The lines for slurs and threats name the timeout; the others also have one without it.
    say: !missed ? v : v.kind === "slur" || v.kind === "threat" ? null : { ...v, minutes: 0 },
  };
}

/** CamelBot's warning line for an offence, in the chat language. */
export function warning(user: string, v: NonNullable<ModVerdict>): string {
  const time = v.minutes >= 60 ? t("mod.warn.h", { n: Math.round(v.minutes / 60) }) : t("mod.warn.m", { n: v.minutes });
  switch (v.kind) {
    case "slur":
      return t("mod.warn.slur", { user, time });
    case "threat":
      return t("mod.warn.threat", { user, time });
    case "link":
      return t(v.minutes > 0 ? "mod.warn.link.timeout" : "mod.warn.link", { user, time });
    default:
      return t(v.minutes > 0 ? "mod.warn.spam.timeout" : "mod.warn.spam", { user, time });
  }
}
