import type { KickConfig } from "../config.js";
import type { Logger } from "../logger.js";
import type { TokenStore } from "./tokens.js";
import type { KickAccount, KickChannel, KickReward, KickSubscription, KicksLeaderboardEntry, KickUser } from "./types.js";

export class KickApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly responseBody: string,
  ) {
    super(`Kick API ${path} failed with HTTP ${status}: ${responseBody.slice(0, 200)}`);
  }
}

type Query = Record<string, string | number | ReadonlyArray<string | number> | undefined>;

interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Use this exact token instead of the stored one (right after login, before saving). */
  bearer?: string;
  /** API version path segment; most endpoints are v1, categories search is v2. */
  apiVersion?: 1 | 2;
}

export interface KickCategory {
  id: number;
  name: string;
  thumbnail?: string;
  tags?: string[];
}

/** Kick allows timeouts of 1 minute to 7 days (docs.kick.com/apis/moderation). */
export const MAX_TIMEOUT_MINUTES = 10080;

const MAX_RATE_LIMIT_RETRIES = 3;
/** Kick may ask for a long pause; chat lines wait in one queue behind this call, so it is never longer than this. */
const MAX_RATE_WAIT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 15_000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Thin client for api.kick.com/public/v1. Refreshes on 401 once, backs off on 429. */
export class KickApi {
  constructor(
    private readonly cfg: KickConfig,
    private readonly tokens: TokenStore,
    private readonly log: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {}

  async request<T>(account: KickAccount | null, method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const base = opts.apiVersion === 2 ? this.cfg.apiBase.replace(/\/v1$/, "/v2") : this.cfg.apiBase;
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(opts.query ?? {})) {
      if (value === undefined) continue;
      for (const v of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(v));
    }

    let retried401 = false;
    let force = false;
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { Accept: "application/json" };
      let used: string | undefined;
      if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
      else if (account) headers.Authorization = `Bearer ${(used = await this.tokens.accessToken(account, { force }))}`;
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";

      // A Kick that takes the connection and never answers must not hold CamelBot's chat for minutes.
      const res = await this.fetchImpl(url, {
        method,
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      });

      if (res.status === 401 && account && !opts.bearer && !retried401) {
        retried401 = true;
        // Refreshed only when no other request has done it meanwhile (a burst of 401s makes one refresh).
        force = (await this.tokens.accessToken(account)) === used;
        continue;
      }
      if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, MAX_RATE_WAIT_MS) : 1000 * 2 ** attempt;
        this.log.warn({ path, delay }, "Kick rate limit, retrying");
        await this.wait(delay);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new KickApiError(res.status, path, text);
      return (text ? JSON.parse(text) : undefined) as T;
    }
  }

  /** The user behind a token (no id = the token's own user). */
  async currentUser(account: KickAccount | null, bearer?: string): Promise<KickUser> {
    const res = await this.request<{ data: KickUser[] }>(account, "GET", "/users", bearer ? { bearer } : {});
    const user = res.data[0];
    if (!user) throw new KickApiError(200, "/users", "empty data");
    return user;
  }

  async channelBySlug(account: KickAccount, slug: string): Promise<KickChannel | undefined> {
    const res = await this.request<{ data: KickChannel[] }>(account, "GET", "/channels", { query: { slug } });
    return res.data[0];
  }

  /** Up to 50 channels by slug in one call (unknown slugs are simply missing from the answer). */
  async channelsBySlugs(account: KickAccount, slugs: string[]): Promise<KickChannel[]> {
    const list = [...new Set(slugs)].filter((s) => /^[a-z0-9_-]{1,25}$/.test(s)).slice(0, 50);
    if (!list.length) return [];
    const res = await this.request<{ data: KickChannel[] }>(account, "GET", "/channels", { query: { slug: list } });
    return res.data;
  }

  /** The streamer's KICKs leaderboard: this week, this month and all time. */
  async kicksLeaderboard(top = 10): Promise<{ week: KicksLeaderboardEntry[]; month: KicksLeaderboardEntry[]; lifetime: KicksLeaderboardEntry[] }> {
    const res = await this.request<{ data: { week?: KicksLeaderboardEntry[]; month?: KicksLeaderboardEntry[]; lifetime?: KicksLeaderboardEntry[] } }>("streamer", "GET", "/kicks/leaderboard", { query: { top } });
    return { week: res.data.week ?? [], month: res.data.month ?? [], lifetime: res.data.lifetime ?? [] };
  }

  /** The streamer's channel-point rewards. */
  async channelRewards(): Promise<KickReward[]> {
    const res = await this.request<{ data: KickReward[] }>("streamer", "GET", "/channels/rewards");
    return res.data;
  }

  /** Creates a reward (docs.kick.com/apis/channel-rewards). Only the app that created a reward may change it later. */
  async createReward(body: { title: string; cost: number; description?: string; background_color?: string; is_enabled?: boolean; is_user_input_required?: boolean; should_redemptions_skip_request_queue?: boolean }): Promise<KickReward> {
    const res = await this.request<{ data: KickReward }>("streamer", "POST", "/channels/rewards", { body: rewardText(body) });
    return res.data;
  }

  async updateReward(id: string, patch: { title?: string; cost?: number; description?: string; background_color?: string; is_enabled?: boolean; is_paused?: boolean; is_user_input_required?: boolean }): Promise<void> {
    await this.request<unknown>("streamer", "PATCH", `/channels/rewards/${encodeURIComponent(id)}`, { body: rewardText(patch) });
  }

  async deleteReward(id: string): Promise<void> {
    await this.request<unknown>("streamer", "DELETE", `/channels/rewards/${encodeURIComponent(id)}`);
  }

  /** Marks redemptions as done (the points stay spent). At most 25 per call. Returns the ones Kick refused, with its reason. */
  async acceptRedemptions(ids: string[]): Promise<Array<{ id: string; reason: string }>> {
    const res = await this.request<{ data?: Array<{ id: string; reason: string }> }>("streamer", "POST", "/channels/rewards/redemptions/accept", { body: { ids: ids.slice(0, 25) } });
    return Array.isArray(res?.data) ? res.data : [];
  }

  /** Turns redemptions down: the viewer gets the points back. At most 25 per call. Returns the ones Kick refused. */
  async rejectRedemptions(ids: string[]): Promise<Array<{ id: string; reason: string }>> {
    const res = await this.request<{ data?: Array<{ id: string; reason: string }> }>("streamer", "POST", "/channels/rewards/redemptions/reject", { body: { ids: ids.slice(0, 25) } });
    return Array.isArray(res?.data) ? res.data : [];
  }

  /** Redemptions still waiting (Kick's default filter), per reward; can_manage: CamelBot may mark them done or give the points back. */
  async pendingRedemptions(): Promise<Array<{ reward: { id: string; title: string; cost: number; can_manage?: boolean }; redemptions: Array<{ id: string; redeemed_at: string; redeemer: { user_id: number }; status: string; user_input: string }> }>> {
    const res = await this.request<{ data?: Array<{ reward: { id: string; title: string; cost: number; can_manage?: boolean }; redemptions: Array<{ id: string; redeemed_at: string; redeemer: { user_id: number }; status: string; user_input: string }> }> }>("streamer", "GET", "/channels/rewards/redemptions");
    return Array.isArray(res?.data) ? res.data : [];
  }

  /** At least one field must be set (docs.kick.com/apis/channels). */
  async updateChannel(patch: { stream_title?: string; category_id?: number; custom_tags?: string[] }): Promise<void> {
    await this.request<void>("streamer", "PATCH", "/channels", { body: patch });
  }

  async sendChat(
    account: KickAccount,
    body: { content: string; type: "user" | "bot"; broadcaster_user_id?: number; reply_to_message_id?: string },
  ): Promise<{ is_sent: boolean; message_id: string }> {
    const res = await this.request<{ data: { is_sent: boolean; message_id: string } }>(account, "POST", "/chat", { body });
    return res.data;
  }

  /** The streamer's own channel (no parameters = the token's channel). */
  async myChannel(): Promise<KickChannel | undefined> {
    const res = await this.request<{ data: KickChannel[] }>("streamer", "GET", "/channels");
    return res.data[0];
  }

  /** Every Kick user has a channel whose slug is their username; its owner id is their user id. */
  async userIdBySlug(slug: string): Promise<number | undefined> {
    const clean = slug.replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_-]{1,25}$/.test(clean)) return undefined;
    return (await this.channelBySlug("streamer", clean))?.broadcaster_user_id;
  }

  async deleteMessage(messageId: string): Promise<void> {
    await this.request<void>("streamer", "DELETE", `/chat/${encodeURIComponent(messageId)}`);
  }

  /** Timeout when `minutes` is given (1–10080), otherwise a permanent ban. */
  async banUser(broadcasterUserId: number, userId: number, opts: { minutes?: number; reason?: string } = {}): Promise<void> {
    const body: Record<string, unknown> = { broadcaster_user_id: broadcasterUserId, user_id: userId };
    if (opts.minutes !== undefined) body.duration = Math.min(MAX_TIMEOUT_MINUTES, Math.max(1, Math.round(opts.minutes)));
    if (opts.reason) body.reason = opts.reason.slice(0, 100);
    await this.request<unknown>("streamer", "POST", "/moderation/bans", { body });
  }

  async unbanUser(broadcasterUserId: number, userId: number): Promise<void> {
    await this.request<unknown>("streamer", "DELETE", "/moderation/bans", { body: { broadcaster_user_id: broadcasterUserId, user_id: userId } });
  }

  /** Category search by name (v2 endpoint; names need at least 3 characters). */
  async searchCategories(name: string): Promise<KickCategory[]> {
    const q = name.trim();
    if (q.length < 3) return [];
    const res = await this.request<{ data: KickCategory[] }>("streamer", "GET", "/categories", {
      apiVersion: 2,
      query: { name: q.slice(0, 100), limit: 10 },
    });
    return res.data ?? [];
  }

  async listSubscriptions(): Promise<KickSubscription[]> {
    const res = await this.request<{ data: KickSubscription[] }>("streamer", "GET", "/events/subscriptions");
    return res.data ?? [];
  }

  async createSubscriptions(
    events: ReadonlyArray<{ name: string; version: number }>,
  ): Promise<Array<{ name: string; version: number; subscription_id?: string; error?: string }>> {
    const res = await this.request<{ data: Array<{ name: string; version: number; subscription_id?: string; error?: string }> }>(
      "streamer",
      "POST",
      "/events/subscriptions",
      { body: { events, method: "webhook" } },
    );
    return res.data ?? [];
  }

  async deleteSubscriptions(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.request<void>("streamer", "DELETE", "/events/subscriptions", { query: { id: ids } });
  }
}

/**
 * Kick stores a reward's title and description HTML-encoded and shows them so: "Kral'a" became "Kral&#39;a" on
 * kick.com (6 Dec 2026). The typographic apostrophe (’) is left alone, so rewards are sent with that.
 */
export function rewardText<T extends { title?: string; description?: string }>(body: T): T {
  const fix = (s: string) => s.replace(/'/g, "’");
  return { ...body, ...(body.title !== undefined ? { title: fix(body.title) } : {}), ...(body.description !== undefined ? { description: fix(body.description) } : {}) };
}
