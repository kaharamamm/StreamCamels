import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import type { KickApi } from "../kick/api.js";
import type { Logger } from "../logger.js";
import { ownerWords, t, upperFirst } from "../i18n/i18n.js";
import { soundFailText } from "../plugins/sounds.js";
import { failText, requestText } from "../plugins/songs.js";
import type { Settings, SettingsStore } from "../settings/settings.js";
import type { SongQueue } from "../songs/songs.js";
import { shareFailText, type MediaShare } from "../sounds/share.js";
import type { Sounds } from "../sounds/sounds.js";
import type { VoiceBox } from "../voice/voices.js";

/**
 * Channel-point rewards CamelBot runs itself. It creates them on Kick when the King switches them on (Kick lets only
 * the app that made a reward change it, so these are CamelBot's own), keeps their cost and title in step, and handles
 * each redemption: done → accepted (points stay spent); not possible → rejected (Kick gives the points back).
 */

export type RewardKind = "ask" | "hero" | "song" | "tts" | "voice" | "sound" | "video" | "share";
export const REWARD_KINDS: RewardKind[] = ["ask", "hero", "song", "tts", "voice", "sound", "video", "share"];

const REWARD_COLORS: Record<RewardKind, string> = {
  ask: "#53fc18",
  hero: "#f5b53d",
  song: "#53fc18",
  tts: "#f5b53d",
  voice: "#53fc18",
  sound: "#f5b53d",
  video: "#53fc18",
  share: "#f5b53d",
};

/**
 * CamelBot's own wording for its rewards, in the chat language (title: how it names the streamer). What an empty
 * title or description goes back to; Kick takes a title up to 50 characters and a description up to 200.
 */
export function rewardDefs(title: string): Record<RewardKind, { title: string; description: string; color: string }> {
  return Object.fromEntries(
    REWARD_KINDS.map((k) => [
      k,
      {
        title: upperFirst(t(`reward.${k}.title`, { title })).slice(0, 50),
        description: upperFirst(t(`reward.${k}.description`, { title })).slice(0, 200),
        color: REWARD_COLORS[k],
      },
    ]),
  ) as Record<RewardKind, { title: string; description: string; color: string }>;
}

interface Redemption {
  id: string;
  status: string;
  userInput: string;
  rewardId: string;
  userId: number | null;
  username: string;
}

type CustomReward = Settings["rewards"]["custom"][number];

export interface HeroVote {
  hero: string;
  votes: number;
  voters: string[];
}

export class Rewards {
  private lastError: Partial<Record<RewardKind, string>> = {};
  private readonly customErrors: Record<string, string> = {};
  private syncTimer: NodeJS.Timeout | undefined;
  private syncing: Promise<void> | undefined;
  /** What was last sent to Kick per reward, so a sync only sends what changed (Kick rate-limits reward writes). */
  private readonly sent = new Map<string, string>();

  constructor(
    private readonly d: {
      db: Database;
      api: Pick<KickApi, "createReward" | "updateReward" | "deleteReward" | "acceptRedemptions" | "rejectRedemptions" | "pendingRedemptions">;
      settings: SettingsStore;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      say: (text: string) => Promise<void>;
      /** CamelBot's answer to a paid question; null or a throw when no AI can answer. */
      answer: (question: string, who: { userId: number | null; username: string }) => Promise<string | null>;
      /** The hero a viewer means, or null. */
      findHero: (text: string) => string | null;
      /** False when no hero can be found at all: the Dota knowledge was never built. */
      heroesKnown?: () => boolean;
      songs: SongQueue;
      voices: VoiceBox;
      sounds: Pick<Sounds, "request" | "hasEnabled" | "queuedRefs">;
      /** Shared YouTube links: checked, then they wait for the King (Videos screen). */
      share: Pick<MediaShare, "submit">;
      /** Speaks the text on stream; throws when it cannot. */
      speak: (text: string, username: string) => Promise<void>;
      /** True when the text contains a banned word (Moderation screen). */
      banned: (text: string) => boolean;
      /** The text as the stream and chat may show it: without links, null with a slur or threat in it. */
      forStream: (text: string) => string | null;
      /** Plays a reward's stream effect: null once it shows on stream, else why it could not (the points go back). */
      effect?: (e: CustomReward["effect"], username: string) => Promise<string | null>;
      onChange?: () => void;
    },
  ) {}

  private kv(key: string): string | null {
    return (this.d.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  private setKv(key: string, value: string | null): void {
    if (value === null) this.d.db.prepare("DELETE FROM kv WHERE key = ?").run(key);
    else
      this.d.db
        .prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(key, value, this.d.now());
  }

  /** Kick's id of CamelBot's reward of this kind, once created. */
  kickId(kind: RewardKind): string | null {
    return this.kv(`reward:${kind}`);
  }

  kindOf(rewardId: string): RewardKind | null {
    return REWARD_KINDS.find((k) => this.kickId(k) === rewardId) ?? null;
  }

  /** The King's own reward with this Kick id. */
  customOf(rewardId: string): CustomReward | null {
    return this.d.settings.get().rewards.custom.find((c) => this.kv(`reward:custom:${c.id}`) === rewardId) ?? null;
  }

  /** CamelBot made this reward on Kick (so it may mark its redemptions done or give the points back). */
  ownsReward(rewardId: string): boolean {
    return Boolean(rewardId) && (this.kindOf(rewardId) !== null || this.customOf(rewardId) !== null);
  }

  /** What viewers see for one of CamelBot's rewards: the King's wording where he set one. */
  look(kind: RewardKind): { title: string; description: string; color: string } {
    const cfg = this.d.settings.get().rewards[kind];
    const def = rewardDefs(ownerWords(this.d.settings.get().bot).title)[kind];
    return { title: cfg.title || def.title, description: cfg.description || def.description, color: cfg.color || def.color };
  }

  /** Every reward id CamelBot ever made on Kick (Kick's list does not say which app made a reward). */
  private made(): Set<string> {
    try {
      return new Set(JSON.parse(this.kv("rewards_made") ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  }

  private setMade(ids: Set<string>): void {
    this.setKv("rewards_made", JSON.stringify([...ids].slice(-200)));
  }

  private forget(rewardId: string): void {
    const made = this.made();
    if (made.delete(rewardId)) this.setMade(made);
  }

  /** CamelBot made this reward but no longer uses it (left over after a failed delete, say). */
  isLeftover(rewardId: string): boolean {
    return this.made().has(rewardId) && !this.ownsReward(rewardId);
  }

  /** Deletes a reward CamelBot made but no longer uses; never one CamelBot did not make. */
  async deleteLeftover(rewardId: string): Promise<void> {
    if (this.ownsReward(rewardId)) throw new Error("CamelBot still uses this reward: delete it with its own Delete button.");
    if (!this.made().has(rewardId)) throw new Error("CamelBot did not make this reward: change it where it was made.");
    try {
      await this.d.api.deleteReward(rewardId);
    } catch (err) {
      const msg = (err as Error).message;
      if (/\b40[13]\b/.test(msg)) throw new Error("Kick did not allow it: another app made this reward.");
      if (!/\b404\b/.test(msg)) throw err;
    }
    this.forget(rewardId);
    this.d.activity.add("order", "Left-over reward deleted from Kick (panel)");
    this.d.onChange?.();
  }

  /** Kick's last refusal for one of the King's own rewards. */
  customError(id: string): string | null {
    return this.customErrors[id] ?? null;
  }

  /** Kick's id of one of the King's own rewards, once created. */
  customKickId(id: string): string | null {
    return this.kv(`reward:custom:${id}`);
  }

  /** Why a built-in reward cannot be on Kick yet, or null. */
  blocked(kind: RewardKind): string | null {
    const hasVoice = Boolean(this.d.voices.defaultVoice());
    if (kind === "tts" && !hasVoice) return "Needs CamelBot's voice (Bot Voice screen)";
    if (kind === "voice" && (!hasVoice || this.d.settings.get().voice.menu.length === 0)) return "Needs voices in the menu (Bot Voice screen)";
    if (kind === "sound" && !this.d.sounds.hasEnabled("sound")) return "Needs a sound in the library (Sounds screen)";
    if (kind === "video" && !this.d.sounds.hasEnabled("video")) return "Needs a video in the library (Videos screen)";
    if (kind === "hero" && this.d.heroesKnown?.() === false) return "Needs the Dota knowledge: press Update now under Settings → Dota first";
    return null;
  }

  /** Each reward: on in the settings, created on Kick, and the last problem. */
  status(): Record<RewardKind, { enabled: boolean; cost: number; onKick: boolean; error: string | null }> {
    const s = this.d.settings.get().rewards;
    return Object.fromEntries(REWARD_KINDS.map((k) => [k, { enabled: s[k].enabled, cost: s[k].cost, onKick: Boolean(this.kickId(k)), error: this.lastError[k] ?? null }])) as Record<
      RewardKind,
      { enabled: boolean; cost: number; onKick: boolean; error: string | null }
    >;
  }

  /** Runs sync() a moment after the settings change (several quick changes, one sync). */
  scheduleSync(delayMs = 1500): void {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.sync(), delayMs);
    this.syncTimer.unref();
  }

  /** Makes Kick match the settings: creates switched-on rewards, updates their look, cost and pause, switches off the others. */
  async sync(): Promise<void> {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    if (this.syncing) return this.syncing;
    this.syncing = (async () => {
      const s = this.d.settings.get().rewards;
      // The rewards CamelBot made before it kept this list count too.
      const known = this.made();
      const mapped = this.d.db.prepare("SELECT value FROM kv WHERE key LIKE 'reward:%'").all() as Array<{ value: string }>;
      if (mapped.some((r) => !known.has(r.value))) this.setMade(new Set([...known, ...mapped.map((r) => r.value)]));
      for (const kind of REWARD_KINDS) {
        const cfg = s[kind];
        const def = this.look(kind);
        // Reading aloud needs CamelBot's own voice; switching needs a voice menu too.
        const on = cfg.enabled && !this.blocked(kind);
        await this.syncOne(`reward:${kind}`, def.title, on, {
          title: def.title,
          cost: cfg.cost,
          description: def.description,
          background_color: def.color,
          is_paused: cfg.paused === true,
          is_user_input_required: true,
        }).then(
          () => delete this.lastError[kind],
          (msg: string) => (this.lastError[kind] = msg),
        );
      }
      for (const c of s.custom) {
        await this.syncOne(`reward:custom:${c.id}`, c.title, c.enabled, {
          title: c.title,
          cost: c.cost,
          description: c.description,
          background_color: c.color,
          is_paused: c.paused,
          is_user_input_required: c.input,
        }).then(
          () => delete this.customErrors[c.id],
          (msg: string) => (this.customErrors[c.id] = msg),
        );
      }
      // The King's rewards deleted in the panel go from Kick too.
      const keep = new Set(s.custom.map((c) => `reward:custom:${c.id}`));
      const stale = this.d.db.prepare("SELECT key, value FROM kv WHERE key LIKE 'reward:custom:%'").all() as Array<{ key: string; value: string }>;
      for (const row of stale.filter((r) => !keep.has(r.key))) {
        // Kept until Kick confirms, so the next sync tries again (a refused delete must not leave it on Kick unseen).
        const gone = await this.d.api.deleteReward(row.value).then(
          () => true,
          (err: Error) => {
            if (/\b404\b/.test(err.message)) return true;
            this.d.log.warn({ err: err.message }, "custom reward not deleted on Kick");
            return false;
          },
        );
        if (gone) {
          this.setKv(row.key, null);
          this.sent.delete(row.key);
          this.forget(row.value);
        }
      }
      await this.reconcile();
      this.d.onChange?.();
    })();
    try {
      await this.syncing;
    } finally {
      this.syncing = undefined;
    }
  }

  /** Creates or updates one reward CamelBot owns. Rejects with a short message when Kick refuses. */
  private async syncOne(
    key: string,
    title: string,
    on: boolean,
    body: { title: string; cost: number; description: string; background_color: string; is_paused: boolean; is_user_input_required: boolean },
  ): Promise<void> {
    const id = this.kv(key);
    const wire = JSON.stringify({ ...body, is_enabled: on });
    const create = async () => {
      const r = await this.d.api.createReward({ ...body, is_enabled: true, should_redemptions_skip_request_queue: false });
      this.setKv(key, r.id);
      this.setMade(new Set([...this.made(), r.id]));
      this.sent.set(key, wire);
      this.d.activity.add("kick", `Channel-point reward created on Kick: "${title}" (${body.cost})`);
    };
    try {
      if (on && !id) await create();
      else if (id && this.sent.get(key) !== wire) {
        try {
          await this.d.api.updateReward(id, { ...body, is_enabled: on });
          this.sent.set(key, wire);
        } catch (err) {
          // Deleted on kick.com: forget it, and make it again if it should be on.
          if (!/\b404\b/.test((err as Error).message)) throw err;
          this.setKv(key, null);
          this.sent.delete(key);
          if (on) await create();
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      this.d.log.warn({ err: msg, key }, "reward sync failed");
      this.d.activity.add("error", `Reward "${title}" could not be set on Kick: ${msg.slice(0, 160)}`);
      throw msg.slice(0, 200);
    }
  }

  /** Deletes one of CamelBot's rewards from Kick: a built-in one is switched off, the King's own is removed from his list. */
  async deleteFromKick(key: string): Promise<void> {
    const rewards = this.d.settings.get().rewards;
    if ((REWARD_KINDS as string[]).includes(key)) {
      const kind = key as RewardKind;
      const id = this.kickId(kind);
      if (id) await this.d.api.deleteReward(id).catch((err: Error) => {
        if (!/\b404\b/.test(err.message)) throw err;
      });
      this.setKv(`reward:${kind}`, null);
      this.sent.delete(`reward:${kind}`);
      if (id) this.forget(id);
      this.d.settings.update("rewards", { [kind]: { ...rewards[kind], enabled: false } });
    } else {
      if (!rewards.custom.some((c) => c.id === key)) throw new Error("No such reward.");
      // sync() deletes it from Kick once it is gone from the list.
      this.d.settings.update("rewards", { custom: rewards.custom.filter((c) => c.id !== key) });
    }
    this.d.activity.add("order", `Reward deleted from Kick (panel)`);
    await this.sync();
  }

  /** Redemptions Kick still has waiting (made while CamelBot was off, too) go into the list. */
  private async reconcile(): Promise<void> {
    let groups: Awaited<ReturnType<KickApi["pendingRedemptions"]>> = [];
    try {
      groups = await this.d.api.pendingRedemptions();
    } catch (err) {
      this.d.log.debug({ err: (err as Error).message }, "pending redemptions not read");
      return;
    }
    const known = this.d.db.prepare("SELECT 1 FROM redemptions WHERE id = ?");
    const name = this.d.db.prepare("SELECT username FROM viewers WHERE user_id = ?");
    for (const g of groups)
      for (const r of g.redemptions ?? []) {
        if (known.get(r.id)) continue;
        const username = (name.get(r.redeemer.user_id) as { username?: string } | undefined)?.username ?? `#${r.redeemer.user_id}`;
        this.store({ id: r.id, at: Date.parse(r.redeemed_at) || this.d.now(), rewardId: g.reward.id, rewardTitle: g.reward.title, cost: g.reward.cost, userId: r.redeemer.user_id, username, input: r.user_input ?? "", status: "pending" });
      }
  }

  private store(r: { id: string; at: number; rewardId: string; rewardTitle: string; cost: number | null; userId: number | null; username: string; input: string; status: string }): void {
    // A later status wins; a late "pending" never undoes "accepted" or "rejected".
    this.d.db
      .prepare(
        `INSERT INTO redemptions (id, at, reward_id, reward_title, cost, user_id, username, user_input, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = CASE WHEN excluded.status = 'pending' THEN redemptions.status ELSE excluded.status END, updated_at = excluded.updated_at`,
      )
      .run(r.id, r.at, r.rewardId, r.rewardTitle, r.cost, r.userId, r.username, r.input, r.status, this.d.now());
    this.d.onChange?.();
  }

  /** Every redemption event from Kick (all rewards), kept for the Channel points screen. */
  record(payload: unknown): void {
    const p = (payload ?? {}) as { id?: unknown; status?: unknown; user_input?: unknown; redeemed_at?: unknown; reward?: { id?: unknown; title?: unknown; cost?: unknown }; redeemer?: { user_id?: unknown; username?: unknown } };
    const id = String(p.id ?? "");
    if (!id) return;
    const at = typeof p.redeemed_at === "string" ? Date.parse(p.redeemed_at) : NaN;
    this.store({
      id,
      at: Number.isFinite(at) ? at : this.d.now(),
      rewardId: String(p.reward?.id ?? ""),
      rewardTitle: decodeEntities(typeof p.reward?.title === "string" ? p.reward.title : "?"),
      cost: typeof p.reward?.cost === "number" ? p.reward.cost : null,
      userId: typeof p.redeemer?.user_id === "number" ? p.redeemer.user_id : null,
      username: typeof p.redeemer?.username === "string" ? p.redeemer.username : "?",
      input: typeof p.user_input === "string" ? p.user_input.trim() : "",
      status: String(p.status ?? "pending").toLowerCase(),
    });
  }

  /**
   * The latest redemptions, newest first. mine: CamelBot may mark it done or give the points back; queued: a song or a
   * voice switch waiting its turn (it settles itself when it plays or is dropped).
   */
  recent(limit = 40): Array<{ id: string; at: number; rewardId: string; reward: string; cost: number | null; username: string; input: string; status: string; mine: boolean; queued: boolean }> {
    const rows = this.d.db.prepare("SELECT * FROM redemptions ORDER BY at DESC LIMIT ?").all(limit) as Array<Record<string, unknown>>;
    const queued = new Set([...this.d.songs.queue(), this.d.songs.current()].flatMap((s) => (s?.redemptionId ? [s.redemptionId] : [])));
    for (const id of this.d.voices.queuedRedemptions()) queued.add(id);
    for (const id of this.d.sounds.queuedRefs()) queued.add(id);
    return rows.map((r) => ({
      id: String(r.id),
      at: Number(r.at),
      rewardId: String(r.reward_id),
      reward: String(r.reward_title),
      cost: r.cost === null ? null : Number(r.cost),
      username: String(r.username),
      input: String(r.user_input),
      status: String(r.status),
      mine: this.ownsReward(String(r.reward_id)),
      queued: queued.has(String(r.id)),
    }));
  }

  /** Redemptions of some rewards (another app's, such as Blerp's), newest first, and how many since a time. */
  redemptionsOf(rewardIds: string[], since: number, limit = 30): { since: number; items: Array<{ id: string; at: number; reward: string; username: string; status: string }> } {
    if (!rewardIds.length) return { since: 0, items: [] };
    const marks = rewardIds.map(() => "?").join(", ");
    const rows = this.d.db.prepare(`SELECT id, at, reward_title, username, status FROM redemptions WHERE reward_id IN (${marks}) ORDER BY at DESC LIMIT ?`).all(...rewardIds, limit) as Array<Record<string, unknown>>;
    const count = this.d.db.prepare(`SELECT COUNT(*) AS n FROM redemptions WHERE reward_id IN (${marks}) AND at >= ?`).get(...rewardIds, since) as { n: number };
    return {
      since: Number(count.n),
      items: rows.map((r) => ({ id: String(r.id), at: Number(r.at), reward: String(r.reward_title), username: String(r.username), status: String(r.status) })),
    };
  }

  /** Redeemed, points spent and given back since a time; waiting is every redemption of CamelBot's rewards still open. */
  stats(since: number): { redeemed: number; spent: number; givenBack: number; waiting: number; perReward: Record<string, number> } {
    const rows = this.d.db.prepare("SELECT reward_id, status, COALESCE(cost, 0) AS cost FROM redemptions WHERE at >= ?").all(since) as Array<{ reward_id: string; status: string; cost: number }>;
    const perReward: Record<string, number> = {};
    for (const r of rows) perReward[r.reward_id] = (perReward[r.reward_id] ?? 0) + 1;
    const open = this.d.db.prepare("SELECT reward_id FROM redemptions WHERE status = 'pending'").all() as Array<{ reward_id: string }>;
    return {
      redeemed: rows.length,
      spent: rows.filter((r) => r.status !== "rejected").reduce((a, r) => a + r.cost, 0),
      givenBack: rows.filter((r) => r.status === "rejected").length,
      waiting: open.filter((r) => this.ownsReward(r.reward_id)).length,
      perReward,
    };
  }

  /** The King marks a redemption done (accept: true) or gives the points back, from the panel. */
  async settleByHand(id: string, accept: boolean): Promise<void> {
    const failed = accept ? await this.d.api.acceptRedemptions([id]) : await this.d.api.rejectRedemptions([id]);
    const f = failed.find((x) => x.id === id);
    if (f) throw new Error(f.reason === "NOT_OWNED" ? "Another app made this reward, so only that app can do this." : `Kick said: ${f.reason}`);
    this.d.db.prepare("UPDATE redemptions SET status = ?, updated_at = ? WHERE id = ?").run(accept ? "accepted" : "rejected", this.d.now(), id);
    this.d.onChange?.();
  }

  /** A redemption handled later (a voice switch that waited): accepted when done, refunded when dropped. */
  settle(id: string, accept: boolean): void {
    void (accept ? this.accept(id) : this.reject(id));
  }

  private async accept(id: string): Promise<void> {
    const failed = await this.d.api.acceptRedemptions([id]).catch((err: Error) => (this.d.log.warn({ err: err.message }, "redemption not accepted"), null));
    if (failed && !failed.some((f) => f.id === id)) this.d.db.prepare("UPDATE redemptions SET status = 'accepted', updated_at = ? WHERE id = ?").run(this.d.now(), id);
  }

  /** Gives the points back. False when Kick refused (an expired sign-in, it was already handled on kick.com…). */
  async reject(id: string): Promise<boolean> {
    const failed = await this.d.api.rejectRedemptions([id]).catch((err: Error) => (this.d.log.warn({ err: err.message }, "redemption not rejected"), null));
    if (!failed || failed.some((f) => f.id === id)) {
      this.d.activity.add("error", `Kick did not give the points back for redemption ${id}; it waits on the Channel points screen.`);
      return false;
    }
    this.d.db.prepare("UPDATE redemptions SET status = 'rejected', updated_at = ? WHERE id = ?").run(this.d.now(), id);
    return true;
  }

  /** What someone typed for a reward, as CamelBot may repeat it in chat ("…" when it may not). */
  private shown(text: string, max: number): string {
    return this.d.forStream(text)?.slice(0, max) ?? "…";
  }

  /** Gives the points back and tells the viewer, without claiming they are back when Kick refused. */
  private async refundAndSay(id: string, who: string, why: string): Promise<void> {
    const ok = await this.reject(id);
    await this.d.say(t(ok ? "rewards.refund" : "rewards.refundFailed", { who, why }));
  }

  /** A redemption from Kick's event. Returns true when it was one of CamelBot's rewards. */
  async redeemed(payload: unknown): Promise<boolean> {
    const p = (payload ?? {}) as { id?: unknown; status?: unknown; user_input?: unknown; reward?: { id?: unknown }; redeemer?: { user_id?: unknown; username?: unknown } };
    const r: Redemption = {
      id: String(p.id ?? ""),
      status: String(p.status ?? "pending").toLowerCase(),
      userInput: typeof p.user_input === "string" ? p.user_input.trim() : "",
      rewardId: String(p.reward?.id ?? ""),
      userId: typeof p.redeemer?.user_id === "number" ? p.redeemer.user_id : null,
      username: typeof p.redeemer?.username === "string" ? p.redeemer.username : t("rewards.someone"),
    };
    const custom = this.customOf(r.rewardId);
    if (custom && r.id && r.status === "pending") {
      if (custom.action === "say" && custom.text) {
        await this.d.say(custom.text.replace(/\{user\}/g, `@${r.username}`).replace(/\{input\}/g, this.shown(r.userInput, 200)));
        await this.accept(r.id);
      }
      if (custom.action === "effect") {
        const problem = this.d.effect ? await this.d.effect(custom.effect, r.username) : "no OBS";
        if (problem) {
          this.d.activity.add("kick", `Reward ${custom.title} for ${r.username}: points given back (${problem})`);
          await this.refundAndSay(r.id, `@${r.username}`, t("rewards.effect.off"));
        } else await this.accept(r.id);
      }
      // "manual": it waits on the Channel points screen until the King marks it done or gives the points back.
      return true;
    }
    const kind = this.kindOf(r.rewardId);
    if (!kind || !r.id || r.status !== "pending") return false;
    const who = `@${r.username}`;
    const refund = (why: string) => this.refundAndSay(r.id, who, why);
    switch (kind) {
      case "ask": {
        if (r.userInput.length < 3) return (await refund(t("rewards.ask.empty")), true);
        let line: string | null = null;
        try {
          line = await this.d.answer(r.userInput, { userId: r.userId, username: r.username });
        } catch (err) {
          this.d.log.warn({ err: (err as Error).message }, "paid question not answered");
        }
        if (!line) return (await refund(t("rewards.ask.down")), true);
        await this.d.say(`${who} ${line}`);
        await this.accept(r.id);
        return true;
      }
      case "hero": {
        const hero = this.d.findHero(r.userInput);
        if (!hero) return (await refund(t("rewards.hero.unknown", { name: this.shown(r.userInput, 40) })), true);
        const votes = this.addHeroVote(hero, r.username);
        await this.accept(r.id);
        const top = votes.slice(0, 3).map((v) => `${v.hero} ${v.votes}`).join(" · ");
        await this.d.say(t("rewards.hero.voted", { who, hero, top }));
        return true;
      }
      case "song": {
        const res = await this.d.songs.request({ query: r.userInput, userId: r.userId, username: r.username, role: "viewer", source: "reward", redemptionId: r.id });
        if (!res.ok) {
          await refund(failText(res.code, { ...this.d.settings.get().songs, reason: res.reason }));
          return true;
        }
        // Accepted when it starts playing; rejected (points back) if it is removed or cannot play.
        await this.d.say(requestText(r.username, res, this.d.settings.get().songs));
        return true;
      }
      case "voice": {
        const res = await this.d.voices.request(r.userInput, r.username, "points", r.id);
        if (!res.ok) {
          const why =
            res.code === "unknown"
              ? t("rewards.voice.unknown", { name: this.shown(r.userInput, 30) })
              : t(res.code === "same" ? "rewards.voice.same" : res.code === "busy" ? "rewards.voice.busy" : "rewards.voice.none");
          return (await refund(why), true);
        }
        if (!res.applied) await this.d.say(t("rewards.voice.queued", { who, voice: res.voice.name, minutes: Math.max(1, Math.round(res.waitMs / 60_000)) }));
        else await this.d.say(t("rewards.voice.done", { who, voice: res.voice.name }));
        return true;
      }
      case "sound":
      case "video": {
        // Accepted when it starts playing; rejected (points back) if it is taken out or cannot play.
        const res = this.d.sounds.request({ text: r.userInput, username: r.username, source: "points", ref: r.id, limits: "none", kind });
        if (!res.ok) return (await refund(soundFailText(res.code, this.shown(r.userInput, 100), res.waitSeconds, kind)), true);
        return true;
      }
      case "share": {
        // Waits for the King: accepted when it starts playing; points back when he rejects it or it cannot play.
        const cost = this.d.settings.get().rewards.share.cost;
        const res = await this.d.share.submit({ text: r.userInput, username: r.username, source: "points", ref: r.id, paid: `${cost.toLocaleString("en-US")} points` });
        if (!res.ok) return (await refund(shareFailText(res.code)), true);
        await this.d.say(t("rewards.share.got", { who, title: ownerWords(this.d.settings.get().bot).title }));
        return true;
      }
      case "tts": {
        const s = this.d.settings.get().rewards.tts;
        const text = r.userInput.replace(/\s+/g, " ").trim();
        if (text.length < 2) return (await refund(t("rewards.tts.empty")), true);
        if (this.d.banned(text) || /(?:https?:\/\/|www\.)\S+/i.test(text)) return (await refund(t("rewards.tts.refused")), true);
        try {
          await this.d.speak(text.slice(0, s.maxChars), r.username);
        } catch (err) {
          this.d.log.warn({ err: (err as Error).message }, "tts failed");
          return (await refund(t("rewards.tts.down")), true);
        }
        await this.accept(r.id);
        return true;
      }
    }
  }

  /** The song paid with points started playing: the points are spent for good. */
  songPlayed(redemptionId: string): void {
    void this.accept(redemptionId);
  }

  heroVotes(): HeroVote[] {
    let tally: Record<string, string[]> = {};
    try {
      tally = JSON.parse(this.kv("hero_votes") ?? "{}") as Record<string, string[]>;
    } catch {
      tally = {};
    }
    return Object.entries(tally)
      .map(([hero, voters]) => ({ hero, votes: voters.length, voters }))
      .sort((a, b) => b.votes - a.votes || a.hero.localeCompare(b.hero));
  }

  private addHeroVote(hero: string, username: string): HeroVote[] {
    const tally = Object.fromEntries(this.heroVotes().map((v) => [v.hero, v.voters]));
    tally[hero] = [...(tally[hero] ?? []), username];
    this.setKv("hero_votes", JSON.stringify(tally));
    this.d.onChange?.();
    return this.heroVotes();
  }

  resetHeroVotes(): void {
    this.setKv("hero_votes", null);
    this.d.onChange?.();
  }

  stop(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer);
  }
}

/** Kick hands reward titles back HTML-encoded ("Kral&#39;a"). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k[0] === "#") return String.fromCodePoint(k[1] === "x" ? parseInt(k.slice(2), 16) : Number(k.slice(1)));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[k] ?? m;
  });
}
