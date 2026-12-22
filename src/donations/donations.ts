import { t } from "../i18n/i18n.js";
import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { EventLog } from "../core/events.js";
import type { AlertCenter } from "../overlays/alerts.js";
import type { Settings, SettingsStore } from "../settings/settings.js";
import type { RequestFail, RequestResult } from "../songs/songs.js";
import { KICK_CLIP, SHARE_FAIL_EN, shareLink, type ShareResult } from "../sounds/share.js";
import type { ClipKind, PlayFail, PlayResult, SoundSource } from "../sounds/sounds.js";
import type { ThanksKind } from "../stream/thanks.js";
import type { SwitchResult, VoiceChoice } from "../voice/voices.js";
import { currencyCode, money } from "../util/money.js";
import { readPaidMessage, type PaidAction } from "./commands.js";
import { WORTH_SQL, worthParams } from "./rates.js";
import { PLATFORM_LABEL, type DonationPlatform, type IncomingDonation } from "./types.js";

/**
 * Every donation (BynoGame, Streamlabs, StreamElements) and KICKs gift goes through here: counted once, shown with
 * CamelBot's own alert, thanked, and what the paid message asks for (owner, 6 Dec 2026: only with its command) is
 * done. Each of those is a row in donation_actions, tracked until it is done, so nobody pays without getting what
 * the rules promise: what fails stays visible on the Donations screen with Retry.
 */

export type ActionKind = "alert" | "thanks" | "read" | "voice" | "song" | "sound" | "video" | "share";
/** working → done | waiting (a voice, song or sound in line; a shared video waiting for the King) | failed (needs the King) | handled | skipped (rule said no, or the King rejected it) | test. */
export type ActionStatus = "working" | "done" | "waiting" | "failed" | "handled" | "skipped" | "test";

export interface DonationAction {
  id: number;
  action: ActionKind;
  arg: string;
  status: ActionStatus;
  detail: string;
}

export interface DonationRow {
  id: number;
  at: number;
  platform: DonationPlatform;
  label: string;
  sender: string;
  message: string;
  amount: number;
  currency: string;
  /** What it is worth in the King's currency (bot.currency), or null without an exchange rate. */
  worth: number | null;
  test: boolean;
  actions: DonationAction[];
}

type Rule = Settings["donations"]["voice"];
type RuleName = "voice" | "read" | "song" | "sound" | "video" | "share";

const SONG_FAIL: Record<RequestFail, string> = {
  off: "song requests are off",
  role: "not allowed",
  offline: "songs only while live",
  empty: "no song named",
  full: "the queue is full",
  perUser: "too many songs from them",
  notFound: "song not found",
  unplayable: "song cannot play",
  embed: "song cannot play outside YouTube",
  live: "a live stream, not a song",
  long: "song too long",
  age: "age-restricted song",
  unsafe: "song not allowed",
  dupe: "already in the queue",
  error: "YouTube did not answer",
  link: "not a link to one YouTube video",
};

const clipFail = (kind: ClipKind): Record<PlayFail, string> => ({
  empty: `no ${kind} named`,
  unknown: `no such ${kind}`,
  disabled: `that ${kind} is switched off`,
  noPlayer: "the alerts page is not open in OBS",
  full: "too many sounds and videos waiting",
  viewerCooldown: "too soon",
  soundCooldown: "too soon",
});
const CLIP_FAIL: Record<ClipKind, Record<PlayFail, string>> = { sound: clipFail("sound"), video: clipFail("video") };

const VOICE_FAIL: Record<"unknown" | "same" | "busy" | "noVoice", string> = {
  unknown: "no such voice",
  same: "already that voice",
  busy: "too many voice switches waiting",
  noVoice: "CamelBot has no voice yet",
};

export class Donations {
  constructor(
    private readonly d: {
      db: Database;
      settings: SettingsStore;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      rates: { convert: (amount: number, from: string, to: string) => Promise<number | null>; rateNow: (from: string, to: string) => number | null };
      alerts: Pick<AlertCenter, "push">;
      /** The Events screen keeps every real one (tests are left out). */
      events?: Pick<EventLog, "add">;
      thanks: { add: (kind: ThanksKind, who: string | null, amount?: number, message?: string | null) => void };
      /** Reads a message aloud on stream; throws when it cannot. */
      speak: (text: string, username: string) => Promise<void>;
      banned: (text: string) => boolean;
      /** The text as the stream may show it: without links, null with a slur or threat in it. */
      forStream: (text: string) => string | null;
      voices: {
        leading: (text: string) => { choice: VoiceChoice; words: number } | null;
        request: (name: string, by: string, source: "kicks" | "donation", redemptionId: string | null) => Promise<SwitchResult>;
      };
      songs: { request: (r: { query: string; userId: number | null; username: string; role: "viewer"; source: "donation"; redemptionId: string }) => Promise<RequestResult> };
      sounds: {
        leading: (text: string, kind?: ClipKind) => { sound: { name: string }; words: number } | null;
        request: (r: { text: string; username: string; source: SoundSource; ref?: string; limits: "none"; kind?: ClipKind }) => PlayResult;
      };
      /** Shared YouTube links: checked, then they wait for the King (Videos screen). */
      share: { submit: (x: { text: string; username: string; source: SoundSource; ref?: string | null; paid?: string }) => Promise<ShareResult> };
      say: (text: string) => Promise<void>;
      onChange?: () => void;
    },
  ) {}

  /**
   * A donation or KICKs gift from any platform. Returns its row id, or null when it was already handled (platforms
   * send some events twice).
   */
  async receive(x: IncomingDonation): Promise<number | null> {
    const res = this.d.db
      .prepare("INSERT OR IGNORE INTO donations (platform, external_id, at, sender, user_id, message, amount, currency, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(x.platform, x.externalId, this.d.now(), x.sender, x.userId ?? null, x.message, x.amount, x.currency, x.test ? 1 : 0);
    if (!res.changes) return null;
    const id = Number(res.lastInsertRowid);
    const kicks = x.platform === "kicks";
    // Its worth in the King's currency (prices, alerts, thanks) and in dollars (kept, for any currency later).
    const home = this.d.settings.get().bot.currency;
    const [worth, usd] = kicks ? [null, null] : await Promise.all([this.d.rates.convert(x.amount, x.currency, home), this.d.rates.convert(x.amount, x.currency, "USD")]);
    if (usd !== null) this.d.db.prepare("UPDATE donations SET value_usd = ? WHERE id = ?").run(usd, id);
    const label = PLATFORM_LABEL[x.platform];
    const shown = formatAmount(x.amount, x.currency, worth, home);
    // An unknown voice name still counts as asked (one word), so its failure shows on the Donations screen.
    const paid = readPaidMessage(x.message, {
      voice: (arg) => this.d.voices.leading(arg)?.words ?? (arg ? 1 : null),
      sound: (arg) => this.d.sounds.leading(arg)?.words ?? (arg ? 1 : null),
      video: (arg) => this.d.sounds.leading(arg, "video")?.words ?? (arg ? 1 : null),
    });

    if (x.test) this.d.activity.add("kick", `Test donation (${label}): ${shown}${x.message ? ` · ${x.message.slice(0, 120)}` : ""}`);
    else {
      this.d.activity.add("kick", `${x.sender} ${kicks ? "sent" : "donated"} ${shown}${kicks ? (x.gift ? ` (${x.gift})` : "") : ` on ${label}`}${x.message ? `: ${x.message.slice(0, 120)}` : ""}`);
      // KICKs are already counted for the stream from Kick's event; donations count in the King's currency.
      if (!kicks) this.d.db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, 'donation', ?, ?)").run(this.d.now(), x.sender, worth ?? 0);
    }

    // On stream, in Events (its Play button puts it on stream) and in the thanks: nothing chat's own filter would delete.
    // The Donations screen keeps the message as it was sent.
    const who = this.d.forStream(x.sender) ?? t("thanks.anonymous");
    const message = paid.text ? this.d.forStream(paid.text) : null;
    // CamelBot's alert (KICKs keep their own alert type).
    const s = this.d.settings.get().donations;
    if (!x.test) {
      this.d.events?.add(
        kicks
          ? { type: "kicks", who, amount: x.amount, message }
          : { type: "donation", who, amount: worth, message, title: formatAmount(x.amount, x.currency, null, home), source: label, big: worth !== null && worth >= s.bigFrom },
      );
    }
    if (kicks || worth === null || worth >= s.alertFrom) {
      const alert = kicks
        ? this.d.alerts.push({ type: "kicks", who, amount: x.amount, message, title: null, test: x.test })
        : this.d.alerts.push({ type: "donation", who, amount: worth, message, title: formatAmount(x.amount, x.currency, null, home), source: label, big: worth !== null && worth >= s.bigFrom, test: x.test });
      if (alert) this.action(id, "alert", "", x.test ? "test" : "done", alert.big ? "big" : "");
    }

    if (x.test) {
      // A test sounds like the real thing: the message is read aloud and a sound plays. Nothing is thanked, counted
      // or rewarded, and a voice switch or song only shows what CamelBot would do.
      for (const [rule, arg] of this.wanted(paid)) {
        const why =
          this.blocked(rule, x, worth) ??
          (rule === "voice" && !this.d.voices.leading(arg)
            ? `no voice "${arg.slice(0, 30)}"`
            : (rule === "sound" || rule === "video") && !this.d.sounds.leading(arg, rule)
              ? `no ${rule} "${arg.slice(0, 30)}"`
              : null);
        if (!why && (rule === "read" || rule === "sound" || rule === "video" || rule === "share")) void this.runTest(this.action(id, rule, arg, "test", "doing it"), rule, arg, x, shown);
        else this.action(id, rule, arg, "test", why ? `would not: ${why}` : "would do it");
      }
      this.d.onChange?.();
      return id;
    }

    const st = this.d.settings.get().stream;
    if (kicks) this.d.thanks.add("kicks", who, x.amount, message);
    else if (st.thankDonations && worth !== null) this.d.thanks.add("donation", who, worth, message);

    for (const [rule, arg] of this.wanted(paid)) {
      const why = this.blocked(rule, x, worth);
      const actionId = this.action(id, rule, arg, why ? "skipped" : "working", why ?? "");
      if (!why) await this.run(actionId, rule, arg, { ...x, paid: shown });
    }
    this.d.onChange?.();
    return id;
  }

  /**
   * The rewards a paid message asks for: reading aloud needs no command, nor does sharing a video (a YouTube link in
   * the message, or a Kick clip link, which is turned away with its reason); the others need their command. The link
   * is not read aloud.
   */
  private wanted(paid: ReturnType<typeof readPaidMessage>): Array<[RuleName, string]> {
    const out: Array<[RuleName, string]> = [];
    const link = shareLink(paid.text)?.raw ?? KICK_CLIP.exec(paid.text)?.[0] ?? null;
    const read = link
      ? paid.text
          .replace(link, " ")
          .replace(/\s{2,}/g, " ")
          .trim()
      : paid.text;
    if (read.length >= 2 && this.d.settings.get().donations.read.enabled) out.push(["read", read]);
    if (link) out.push(["share", link]);
    for (const r of paid.requests) out.push([r.action satisfies PaidAction as RuleName, r.arg]);
    return out;
  }

  /** Why a rule does not apply to this donation (off, or under its price), or null. */
  private blocked(rule: RuleName, x: IncomingDonation, worth: number | null): string | null {
    const r: Rule = this.d.settings.get().donations[rule];
    const what = { voice: "voice switching", read: "reading aloud", song: "song requests", sound: "sounds", video: "videos", share: "video sharing" }[rule];
    if (!r.enabled) return `${what} for donations is off`;
    if (x.platform === "kicks") return x.amount >= r.minKicks ? null : `under ${r.minKicks} KICKs`;
    if (worth === null) return `no exchange rate for ${x.currency}`;
    return worth >= r.min ? null : `under ${money(r.min, this.d.settings.get().bot.currency)}`;
  }

  private action(donationId: number, action: ActionKind, arg: string, status: ActionStatus, detail: string): number {
    const res = this.d.db
      .prepare("INSERT INTO donation_actions (donation_id, action, arg, status, detail, attempts, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?)")
      .run(donationId, action, arg.slice(0, 300), status, detail.slice(0, 200), this.d.now());
    return Number(res.lastInsertRowid);
  }

  private set(actionId: number, status: ActionStatus, detail: string): void {
    this.d.db.prepare("UPDATE donation_actions SET status = ?, detail = ?, updated_at = ? WHERE id = ?").run(status, detail.slice(0, 200), this.d.now(), actionId);
  }

  /** Does one reward and records how it went. */
  private async run(actionId: number, rule: RuleName, arg: string, x: { sender: string; platform: DonationPlatform; userId?: number | null; paid?: string }): Promise<void> {
    this.d.db.prepare("UPDATE donation_actions SET attempts = attempts + 1, updated_at = ? WHERE id = ?").run(this.d.now(), actionId);
    try {
      switch (rule) {
        case "read": {
          const text = arg.replace(/\s+/g, " ").trim();
          if (this.d.banned(text) || /(?:https?:\/\/|www\.)\S+/i.test(text)) return this.set(actionId, "skipped", "has a banned word or a link");
          await this.d.speak(text.slice(0, this.d.settings.get().rewards.tts.maxChars), x.sender);
          return this.set(actionId, "done", "");
        }
        case "voice": {
          const choice = this.d.voices.leading(arg)?.choice;
          if (!choice) return this.set(actionId, "failed", `no voice "${arg.slice(0, 30)}"`);
          const res = await this.d.voices.request(choice.name, x.sender, x.platform === "kicks" ? "kicks" : "donation", `don:${actionId}`);
          if (!res.ok) return this.set(actionId, res.code === "same" ? "done" : "failed", res.code === "same" ? `already ${choice.name}` : VOICE_FAIL[res.code]);
          if (res.applied) return this.set(actionId, "done", `→ ${res.voice.name}`);
          this.set(actionId, "waiting", `→ ${res.voice.name} · in line`);
          await this.d.say(t("donations.voice.queued", { user: x.sender, voice: res.voice.name, minutes: Math.max(1, Math.round(res.waitMs / 60_000)) }));
          return;
        }
        case "song": {
          const res = await this.d.songs.request({ query: arg, userId: x.userId ?? null, username: x.sender, role: "viewer", source: "donation", redemptionId: `don:${actionId}` });
          if (!res.ok) return this.set(actionId, "failed", res.reason ?? SONG_FAIL[res.code]);
          this.set(actionId, res.position === 0 ? "done" : "waiting", res.position === 0 ? `playing ${res.song.title}` : `#${res.position} · ${res.song.title}`);
          return;
        }
        case "sound":
        case "video": {
          const res = this.d.sounds.request({ text: arg, username: x.sender, source: x.platform === "kicks" ? "kicks" : "donation", ref: `don:${actionId}`, limits: "none", kind: rule });
          if (!res.ok) return this.set(actionId, "failed", CLIP_FAIL[rule][res.code]);
          // Done when the alerts page starts it (settle).
          return this.set(actionId, "waiting", res.position === 0 ? `playing ${res.play.name}` : `#${res.position} · ${res.play.name}`);
        }
        case "share": {
          const res = await this.d.share.submit({ text: arg, username: x.sender, source: x.platform === "kicks" ? "kicks" : "donation", ref: `don:${actionId}`, paid: x.paid ?? "" });
          if (!res.ok) return this.set(actionId, "failed", SHARE_FAIL_EN[res.code]);
          // Done when it starts playing; skipped when the King rejects it (settle).
          return this.set(actionId, "waiting", `waiting for you (Videos) · ${res.play.name}`);
        }
      }
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message, rule }, "donation reward failed");
      this.set(actionId, "failed", (err as Error).message.slice(0, 120));
    }
  }

  /** The part of a test that is done for real: reading the message aloud, playing a sound (outside paid tracking). */
  private async runTest(actionId: number, rule: "read" | "sound" | "video" | "share", arg: string, x: { sender: string; platform: DonationPlatform }, paid: string): Promise<void> {
    try {
      if (rule === "read") {
        const text = arg.replace(/\s+/g, " ").trim();
        if (this.d.banned(text) || /(?:https?:\/\/|www\.)\S+/i.test(text)) return this.set(actionId, "test", "would not: has a banned word or a link");
        await this.d.speak(text.slice(0, this.d.settings.get().rewards.tts.maxChars), x.sender);
        return this.set(actionId, "test", "read aloud");
      }
      if (rule === "share") {
        // It waits on the Videos screen like a real one; approving or rejecting it settles nothing.
        const res = await this.d.share.submit({ text: arg, username: x.sender, source: x.platform === "kicks" ? "kicks" : "donation", paid: `${paid} (test)` });
        return this.set(actionId, "test", res.ok ? `waiting for you (Videos) · ${res.play.name}` : `could not: ${SHARE_FAIL_EN[res.code]}`);
      }
      const res = this.d.sounds.request({ text: arg, username: x.sender, source: x.platform === "kicks" ? "kicks" : "donation", limits: "none", kind: rule });
      this.set(actionId, "test", res.ok ? (res.position === 0 ? `playing ${res.play.name}` : `#${res.position} · ${res.play.name}`) : `could not: ${CLIP_FAIL[rule][res.code]}`);
    } catch (err) {
      this.set(actionId, "test", `could not: ${(err as Error).message.slice(0, 120)}`);
    } finally {
      this.d.onChange?.();
    }
  }

  /**
   * A voice switch, song, sound or shared video that waited its turn: done when it happened, failed when it was
   * dropped, skipped when the King rejected a shared video (KICKs and donations cannot be paid back; it stays thanked).
   */
  settle(actionId: number, ok: boolean, detail?: string, rejected = false): void {
    const row = this.d.db.prepare("SELECT status, detail FROM donation_actions WHERE id = ?").get(actionId) as { status: string; detail: string } | undefined;
    if (!row || (row.status !== "waiting" && row.status !== "done")) return;
    this.set(actionId, ok ? "done" : rejected ? "skipped" : "failed", detail ?? (ok ? row.detail.replace(/ · in line$/, "").replace(/^#\d+ · /, "played ") : "dropped before its turn"));
    this.d.onChange?.();
  }

  /** The King's Retry on a failed reward. */
  async retry(actionId: number): Promise<void> {
    const row = this.d.db
      .prepare("SELECT a.action, a.arg, a.status, d.sender, d.platform, d.user_id FROM donation_actions a JOIN donations d ON d.id = a.donation_id WHERE a.id = ?")
      .get(actionId) as { action: ActionKind; arg: string; status: string; sender: string; platform: DonationPlatform; user_id: number | null } | undefined;
    if (!row) throw new Error("Not found.");
    if (row.status !== "failed") throw new Error("Only a reward that failed can be tried again.");
    if (row.action === "alert" || row.action === "thanks") throw new Error("This one cannot be tried again.");
    this.set(actionId, "working", "");
    await this.run(actionId, row.action, row.arg, { sender: row.sender, platform: row.platform, userId: row.user_id });
    this.d.activity.add("order", `Donation reward tried again: ${row.action} for ${row.sender}`);
    this.d.onChange?.();
  }

  /** The King took care of a failed reward himself. */
  handled(actionId: number): void {
    const res = this.d.db.prepare("UPDATE donation_actions SET status = 'handled', updated_at = ? WHERE id = ? AND status = 'failed'").run(this.d.now(), actionId);
    if (!res.changes) throw new Error("Only a reward that failed can be marked handled.");
    this.d.onChange?.();
  }

  /**
   * Voice switches, songs and sounds that were waiting when CamelBot stopped never happen: they need the King now.
   * A shared video still waiting for him keeps waiting (Sounds.recover runs first and puts approved ones back).
   */
  recover(): void {
    const res = this.d.db
      .prepare(
        "UPDATE donation_actions SET status = 'failed', detail = 'CamelBot restarted before it happened', updated_at = ? WHERE status IN ('waiting', 'working') AND NOT (action = 'share' AND status = 'waiting' AND EXISTS (SELECT 1 FROM sound_plays p WHERE p.ref = 'don:' || donation_actions.id AND p.status = 'waiting')) AND NOT (action = 'song' AND status = 'waiting' AND EXISTS (SELECT 1 FROM songs s WHERE s.redemption_id = 'don:' || donation_actions.id AND s.status = 'queued'))",
      )
      .run(this.d.now());
    if (res.changes) this.d.activity.add("error", `${res.changes} donation reward${Number(res.changes) === 1 ? "" : "s"} did not happen before CamelBot restarted: Donations screen`);
  }

  /** Donations since a time, newest first, with what CamelBot did for each. */
  list(since: number, limit = 100): DonationRow[] {
    const rows = this.d.db.prepare(`SELECT *, ${WORTH_SQL} AS worth FROM donations WHERE at >= ? ORDER BY at DESC, id DESC LIMIT ?`).all(...this.worth(), since, limit) as Array<Record<string, unknown>>;
    const acts = this.d.db.prepare("SELECT id, action, arg, status, detail FROM donation_actions WHERE donation_id = ? ORDER BY id");
    return rows.map((r) => ({
      id: Number(r.id),
      at: Number(r.at),
      platform: r.platform as DonationPlatform,
      label: PLATFORM_LABEL[r.platform as DonationPlatform] ?? String(r.platform),
      sender: String(r.sender),
      message: String(r.message),
      amount: Number(r.amount),
      currency: String(r.currency),
      worth: r.platform === "kicks" || r.worth === null ? null : Math.round(Number(r.worth) * 100) / 100,
      test: Number(r.test) === 1,
      actions: (acts.all(Number(r.id)) as Array<Record<string, unknown>>).map((a) => ({ id: Number(a.id), action: a.action as ActionKind, arg: String(a.arg), status: a.status as ActionStatus, detail: String(a.detail) })),
    }));
  }

  /** The parameters for WORTH_SQL: the King's currency and today's dollar rate for it. */
  private worth(): [string, number | null] {
    const home = this.d.settings.get().bot.currency;
    return worthParams(home, this.d.rates.rateNow("USD", home));
  }

  /**
   * Totals since a time (tests left out), in the King's currency; "needs you" counts every failed reward not yet
   * handled, whenever it was.
   */
  stats(since: number): {
    total: number;
    count: number;
    kicks: number;
    kicksCount: number;
    biggest: { amount: number; sender: string; at: number } | null;
    rewardsDone: number;
    rewardsTotal: number;
    waiting: number;
    needsYou: number;
  } {
    const w = this.worth();
    const sum = this.d.db.prepare(`SELECT COALESCE(SUM(${WORTH_SQL}), 0) AS t, COUNT(*) AS n FROM donations WHERE at >= ? AND test = 0 AND platform != 'kicks'`).get(...w, since) as { t: number; n: number };
    const kicks = this.d.db.prepare("SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS n FROM donations WHERE at >= ? AND test = 0 AND platform = 'kicks'").get(since) as { t: number; n: number };
    const big = this.d.db
      .prepare(`SELECT ${WORTH_SQL} AS worth, sender, at FROM donations WHERE at >= ? AND test = 0 AND platform != 'kicks' AND worth IS NOT NULL ORDER BY worth DESC LIMIT 1`)
      .get(...w, since) as { worth: number; sender: string; at: number } | undefined;
    const acts = this.d.db
      .prepare(
        "SELECT a.status AS status, COUNT(*) AS n FROM donation_actions a JOIN donations d ON d.id = a.donation_id WHERE d.at >= ? AND d.test = 0 AND a.action IN ('read', 'voice', 'song', 'sound', 'video', 'share') AND a.status != 'skipped' GROUP BY a.status",
      )
      .all(since) as Array<{ status: string; n: number }>;
    const n = (s: string) => acts.find((a) => a.status === s)?.n ?? 0;
    const needsYou = (this.d.db.prepare("SELECT COUNT(*) AS n FROM donation_actions WHERE status = 'failed'").get() as { n: number }).n;
    return {
      total: Math.round(sum.t * 100) / 100,
      count: sum.n,
      kicks: kicks.t,
      kicksCount: kicks.n,
      biggest: big ? { amount: Math.round(big.worth * 100) / 100, sender: big.sender, at: big.at } : null,
      rewardsDone: n("done") + n("handled"),
      rewardsTotal: acts.reduce((a, r) => a + r.n, 0),
      waiting: n("waiting") + n("working"),
      needsYou,
    };
  }
}

/** As given, with its worth in the King's currency when it came in another: $5, ₺150 · $3.50, 1,500 KICKs. */
export function formatAmount(amount: number, currency: string, worth: number | null, home: string): string {
  const cur = currencyCode(currency);
  if (cur === "KICKS") return `${amount.toLocaleString("en-US")} KICKs`;
  const own = money(amount, cur);
  return worth === null || cur === currencyCode(home) ? own : `${own} · ${money(worth, home)}`;
}
