import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import type { Logger } from "../logger.js";
import type { KickBanEntry } from "../moderation/kickBans.js";
import { outsideEnv } from "../util/platform.js";

/**
 * What Kick's official bot API cannot do (chat modes, clearing chat, predictions, polls, pinning, the 18+ label), done
 * the way Kick's own website
 * does it: an invisible Chromium logged in as the CamelBot account (logged in once from Settings → System → Mod
 * tools) sends the same requests Kick's chat buttons send. Kick's developer terms forbid automating
 * the website; the owner chose this knowingly (docs/DECISIONS.md). Endpoints were read from kick.com's own scripts
 * on 2 Dec 2026 and may change when Kick changes its site.
 */

export interface SiteSession {
  /** Playwright storage state (cookies) of the logged-in CamelBot account, or undefined. Kept encrypted. */
  get(): string | undefined;
  set(value: string | null): void;
}

export type ChatMode = "emotes" | "subs" | "followers" | "slow";

export interface Prediction {
  id: string;
  title: string;
  state: string;
  outcomes: Array<{ id: string; title: string; total_vote_amount?: number }>;
}

export class SiteError extends Error {}

const IDLE_MS = 10 * 60_000;
/** How long kick.com may take to answer one request. */
const CALL_MS = 20_000;
const NO_ANSWER = "kick.com did not answer";

export class KickSite {
  private browser: Browser | undefined;
  private context: BrowserContext | undefined;
  private page: Page | undefined;
  private opening: Promise<Page> | undefined;
  private idle: NodeJS.Timeout | undefined;
  private lastError: string | null = null;
  private lastOkAt: number | null = null;
  private user: string | null = null;
  private chan: { slug: string; id: number; chatroomId: number } | undefined;

  constructor(
    private readonly d: {
      /** data/playwright: where `npx playwright install chromium` put the browser (shared by the service and the login script). */
      browsersPath: string;
      session: SiteSession;
      slug: () => string;
      log: Logger;
      now: () => number;
      /** Starts the invisible browser (tests pass their own). */
      launch?: () => Promise<Browser>;
    },
  ) {}

  configured(): boolean {
    return Boolean(this.d.session.get());
  }

  status() {
    return { configured: this.configured(), user: this.user, lastOkAt: this.lastOkAt, lastError: this.lastError, open: Boolean(this.page) };
  }

  private async open(): Promise<Page> {
    if (this.page) return this.page;
    if (this.opening) return this.opening;
    this.opening = (async () => {
      const state = this.d.session.get();
      if (!state) throw new SiteError("CamelBot is not logged in to kick.com yet (Settings → System → Mod tools).");
      this.browser = await (this.d.launch ?? (() => this.launch()))();
      this.context = await this.browser.newContext({ storageState: JSON.parse(state) as never, locale: "tr-TR" });
      const page = await this.context.newPage();
      let there = false;
      for (let attempt = 0; attempt < 3 && !there; attempt++) {
        const res = await page.goto(`https://kick.com/${this.d.slug()}`, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => null);
        there = Boolean(res && res.status() < 500);
        if (!there) await page.waitForTimeout(2000);
      }
      // A page that never reached kick.com cannot send anything: it is not kept, so the next order opens a new one.
      if (!there) {
        this.lastError = NO_ANSWER;
        throw new SiteError("kick.com did not answer; try again in a moment.");
      }
      this.page = page;
      return page;
    })();
    try {
      return await this.opening;
    } catch (err) {
      if (!(err instanceof SiteError)) this.lastError = "the hidden kick.com page could not open";
      await this.close();
      throw err;
    } finally {
      this.opening = undefined;
    }
  }

  private async launch(): Promise<Browser> {
    process.env.PLAYWRIGHT_BROWSERS_PATH = this.d.browsersPath;
    const { chromium } = await import("playwright");
    return chromium.launch({ headless: true, env: outsideEnv() });
  }

  /** One request from inside the logged-in kick.com page (same cookies and headers Kick's own site uses). */
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const page = await this.open();
    // The connection, the page or the browser went: a new page next time, since this one may never work again.
    const gone = async (err: Error): Promise<never> => {
      this.d.log.warn({ err: err.message, path }, "kick.com request failed");
      this.lastError = NO_ANSWER;
      if (this.page === page) await this.close();
      // Whether Kick did it is not known, so it is not sent again by itself.
      throw new SiteError(method === "GET" ? "kick.com did not answer; try again in a moment." : "kick.com did not answer; check whether it worked before trying again.");
    };
    const cookies = await this.context!.cookies("https://kick.com").catch(gone);
    const token = cookies.find((c) => c.name === "session_token")?.value;
    const xsrf = cookies.find((c) => c.name === "XSRF-TOKEN")?.value;
    if (!token) {
      this.lastError = "kick.com login missing";
      throw new SiteError("CamelBot's kick.com login is missing; log it in again (Settings → System → Mod tools).");
    }
    this.touch();
    const asked = page.evaluate(
      async ({ method, path, body, token, xsrf, ms }) => {
        const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${decodeURIComponent(token)}` };
        if (xsrf) headers["X-XSRF-TOKEN"] = decodeURIComponent(xsrf);
        const r = await fetch(path, { method, headers, credentials: "include", signal: AbortSignal.timeout(ms), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        return { status: r.status, text: await r.text() };
      },
      { method, path, body, token, xsrf, ms: CALL_MS },
    );
    const res = await asked.catch(gone);
    this.touch();
    if (res.status === 401 || res.status === 419) {
      this.lastError = "kick.com login expired";
      throw new SiteError("CamelBot's kick.com login has expired; log it in again in Settings → System → Mod tools.");
    }
    if (res.status === 403) {
      this.lastError = "kick.com refused (403)";
      throw new SiteError("kick.com refused: CamelBot may not be a moderator here, or Kick blocked the request.");
    }
    if (res.status >= 400) {
      this.lastError = `kick.com answered ${res.status}`;
      throw new SiteError(`kick.com answered ${res.status}: ${res.text.slice(0, 160)}`);
    }
    this.lastOkAt = this.d.now();
    this.lastError = null;
    await this.saveSession();
    try {
      return (res.text ? JSON.parse(res.text) : {}) as T;
    } catch {
      return {} as T;
    }
  }

  /** Cookies Kick refreshed during use are kept, so the login lasts. */
  private async saveSession(): Promise<void> {
    if (!this.context) return;
    try {
      this.d.session.set(JSON.stringify(await this.context.storageState()));
    } catch (err) {
      this.d.log.debug({ err: (err as Error).message }, "kick.com session not saved");
    }
  }

  private touch(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.close(), IDLE_MS);
    this.idle.unref();
  }

  async close(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    const b = this.browser;
    this.page = undefined;
    this.context = undefined;
    this.browser = undefined;
    await b?.close().catch(() => undefined);
  }

  /**
   * Uses a session_token cookie the owner copied from his normal browser (for accounts that sign in with Google,
   * which refuses automated browsers). Returns the account name, or throws when Kick does not accept it.
   */
  async useToken(raw: string): Promise<string> {
    const value = raw.trim().replace(/^session_token=/, "").replace(/;.*$/, "");
    if (value.length < 20) throw new SiteError("That does not look like a session_token value.");
    const state = {
      cookies: [{ name: "session_token", value, domain: ".kick.com", path: "/", expires: Math.floor(this.d.now() / 1000) + 30 * 86_400, httpOnly: false, secure: true, sameSite: "Lax" }],
      origins: [],
    };
    const before = this.d.session.get();
    this.d.session.set(JSON.stringify(state));
    await this.close();
    try {
      const user = await this.whoAmI();
      if (!user) throw new SiteError("Kick did not accept that session_token.");
      return user;
    } catch (err) {
      this.d.session.set(before ?? null);
      await this.close();
      throw err;
    }
  }

  /** Saves a login made in the visible login window (src/kick/siteLogin.ts). */
  async useSession(state: string, username: string): Promise<void> {
    this.d.session.set(state);
    this.user = username;
    this.lastError = null;
    await this.close();
  }

  /** Forgets the kick.com login. */
  async logout(): Promise<void> {
    this.d.session.set(null);
    this.user = null;
    this.lastError = null;
    await this.close();
  }

  /** Which kick.com account the session belongs to. */
  async whoAmI(): Promise<string | null> {
    const me = await this.call<{ username?: string }>("GET", "/api/v1/user");
    this.user = me.username ?? null;
    return this.user;
  }

  /**
   * Emote-only, subs-only, followers-only (value = minimum follow minutes, 0 = any follower) or slow mode (value =
   * seconds between messages). Kick's endpoint takes flat fields and answers with the chatroom's settings; it ignores
   * fields it does not know and still says 200, so the answer is checked (tested live on 2 Dec 2026).
   */
  async setChatMode(mode: ChatMode, on: boolean, value?: number | null): Promise<void> {
    const field = { emotes: "emotes_mode", subs: "subscribers_mode", followers: "followers_mode", slow: "slow_mode" }[mode];
    const body: Record<string, boolean | number> = { [field]: on };
    if (on && mode === "followers") body.following_min_duration = Math.min(600, Math.max(0, Math.round(value ?? 0)));
    if (on && mode === "slow") body.message_interval = Math.min(300, Math.max(1, Math.round(value ?? 10)));
    const r = await this.call<{ data?: { settings?: Record<string, unknown> } }>("PUT", `/api/internal/v1/channels/${this.d.slug()}/chatroom/settings`, body);
    const now = r.data?.settings;
    if (!now || now[field] !== on) throw new SiteError("kick.com did not apply the chat mode (its answer shows no change).");
  }

  async clearChat(): Promise<void> {
    await this.call("POST", `/api/v2/channels/${this.d.slug()}/chat-commands`, { command: "clear" });
  }

  /** A Kick prediction ("gamba"): two outcomes, viewers bet channel points. */
  async createPrediction(title: string, outcomes: [string, string], minutes: number): Promise<void> {
    await this.call("POST", `/api/v2/channels/${this.d.slug()}/predictions`, {
      title: title.slice(0, 45),
      outcomes: outcomes.map((o) => o.slice(0, 25)),
      duration: Math.min(30, Math.max(1, Math.round(minutes))) * 60,
    });
  }

  async latestPrediction(): Promise<Prediction | null> {
    // Kick answers { data: { prediction: {...} } } (checked live on 2 Dec 2026); null data = none yet.
    const r = await this.call<{ data?: { prediction?: Prediction | null } | null }>("GET", `/api/v2/channels/${this.d.slug()}/predictions/latest`);
    const p = r.data?.prediction ?? null;
    return p && typeof p.state === "string" ? p : null;
  }

  async updatePrediction(id: string, body: { state: "LOCKED" | "CANCELLED" } | { state: "RESOLVED"; winning_outcome_id: string }): Promise<void> {
    await this.call("PATCH", `/api/v2/channels/${this.d.slug()}/predictions/${id}`, body);
  }

  /** kick.com's own ids for the channel and its chatroom (not the same numbers as the streamer's user id). */
  private async channel(): Promise<{ id: number; chatroomId: number }> {
    const slug = this.d.slug();
    if (this.chan?.slug === slug) return this.chan;
    const c = await this.call<{ id?: number; chatroom?: { id?: number } }>("GET", `/api/v2/channels/${slug}`);
    if (!c.id || !c.chatroom?.id) throw new SiteError("kick.com did not return the channel.");
    this.chan = { slug, id: c.id, chatroomId: c.chatroom.id };
    return this.chan;
  }

  /** A user's latest messages in this channel, newest first (what a moderator's user card shows). */
  async userMessages(userId: number): Promise<SiteMessage[]> {
    const { id } = await this.channel();
    const r = await this.call<{ data?: { messages?: SiteMessage[] } | null }>("GET", `/api/v2/channels/${id}/users/${userId}/messages?cursor=0`);
    return [...(r.data?.messages ?? [])].filter((m) => m && typeof m.id === "string").sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  /** Pins a chat message on top of the chat (Kick's own pin button uses 20 minutes). */
  async pinMessage(m: SiteMessage, seconds: number): Promise<void> {
    const { chatroomId } = await this.channel();
    try {
      await this.call("POST", `/api/v2/channels/${this.d.slug()}/pinned-message`, {
        message: { id: m.id, chatroom_id: chatroomId, content: m.content, type: m.type ?? "message", created_at: m.created_at, sender: m.sender },
        duration: Math.round(seconds),
      });
    } catch (err) {
      // Kick only pins messages still in the live chat (not hours old, not from before a clear).
      if (err instanceof SiteError && /message not found/i.test(err.message)) throw new SiteError("Kick can't pin that message: it is too old, or it went when the chat was cleared.");
      throw err;
    }
  }

  async unpinMessage(): Promise<void> {
    await this.call("DELETE", `/api/v2/channels/${this.d.slug()}/pinned-message`);
  }

  /** A native Kick poll. Kick offers 30 s to 5 min (results then stay up to 5 min) and 2 to 6 options of up to 64 characters. */
  async createPoll(title: string, options: string[], seconds: number, resultSeconds = 60): Promise<void> {
    await this.call("POST", `/api/v2/channels/${this.d.slug()}/polls`, {
      title: title.slice(0, 64),
      options: options.slice(0, POLL_MAX_OPTIONS).map((o) => o.slice(0, 64)),
      duration: nearest(POLL_SECONDS, seconds),
      result_display_duration: nearest(POLL_RESULT_SECONDS, resultSeconds),
    });
  }

  /** The open Kick poll, or null. */
  async currentPoll(): Promise<{ title: string } | null> {
    const r = await this.call<{ data?: { poll?: { title?: string } | null } | null }>("GET", `/api/v2/channels/${this.d.slug()}/polls`);
    return r.data?.poll?.title ? { title: r.data.poll.title } : null;
  }

  /** Removes the open Kick poll. */
  async deletePoll(): Promise<void> {
    await this.call("DELETE", `/api/v2/channels/${this.d.slug()}/polls`);
  }

  /** kick.com's list of who is banned or timed out in the channel right now (what Kick's "Banned users" shows). */
  async bans(): Promise<KickBanEntry[]> {
    const r = await this.call<KickBanEntry[] | { data?: KickBanEntry[] }>("GET", `/api/v2/channels/${this.d.slug()}/bans`);
    return Array.isArray(r) ? r : (r.data ?? []);
  }

  /** The 18+ (mature) label of the running stream. Kick only allows it while live. */
  async setMature(on: boolean): Promise<void> {
    try {
      await this.call("PATCH", `/api/v2/channels/${this.d.slug()}/stream-info`, { is_mature: on });
    } catch (err) {
      // Offline, Kick refuses it with 403 (checked 2 Dec 2026); its own page only offers the switch during a stream.
      if (err instanceof SiteError && /refused/.test(err.message)) throw new SiteError("Kick did not change the 18+ label; that only works while live.");
      throw err;
    }
  }
}

export interface SiteMessage {
  id: string;
  content: string;
  created_at: string;
  type?: string;
  sender: { id: number; username: string; slug: string; identity?: unknown };
}

export const POLL_SECONDS = [30, 60, 120, 180, 240, 300];
const POLL_RESULT_SECONDS = [15, 30, 60, 120, 180, 240, 300];
export const POLL_MAX_OPTIONS = 6;
const nearest = (allowed: number[], v: number) => allowed.reduce((best, a) => (Math.abs(a - v) < Math.abs(best - v) ? a : best), allowed[0]!);

/** Where Playwright's Chromium lives: <data folder>/playwright (the repository's data/ when run from source). */
export const browsersPath = (dataDir: string) => join(dataDir, "playwright");
