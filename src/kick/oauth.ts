import { createHash, randomBytes } from "node:crypto";
import type { KickConfig } from "../config.js";
import type { KickAccount } from "./types.js";

/** Everything CamelBot needs from the channel owner's account (docs.kick.com/getting-started/scopes). */
export const STREAMER_SCOPES = [
  "user:read",
  "channel:read",
  "channel:write",
  "chat:write",
  "events:subscribe",
  "moderation:ban",
  "moderation:chat_message:manage",
  "kicks:read",
  "channel:rewards:read",
  "channel:rewards:write",
] as const;

/** A separate CamelBot account only needs to know who it is and to chat. */
export const BOT_SCOPES = ["user:read", "chat:write"] as const;

export interface TokenGrant {
  accessToken: string;
  refreshToken: string;
  /** Unix ms */
  expiresAt: number;
  scope: string;
}

interface PendingLogin {
  verifier: string;
  account: KickAccount;
  createdAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 20;

export class KickOAuthError extends Error {}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

/** OAuth 2.1 with PKCE against id.kick.com (docs.kick.com/getting-started/generating-tokens-oauth2-flow). */
export class KickOAuth {
  private readonly pending = new Map<string, PendingLogin>();

  constructor(
    private readonly cfg: KickConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  createAuthorizeUrl(account: KickAccount): { url: string; state: string } {
    this.prune();
    const state = base64Url(randomBytes(24));
    const { verifier, challenge } = createPkcePair();
    this.pending.set(state, { verifier, account, createdAt: this.now() });

    const url = new URL(`${this.cfg.idBase}/oauth/authorize`);
    url.searchParams.set("client_id", this.cfg.clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", this.cfg.redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", (account === "bot" ? BOT_SCOPES : STREAMER_SCOPES).join(" "));
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.toString(), state };
  }

  async exchangeCode(code: string, state: string): Promise<{ account: KickAccount; grant: TokenGrant }> {
    const found = this.pending.get(state);
    this.pending.delete(state);
    if (!found || this.now() - found.createdAt > STATE_TTL_MS) {
      throw new KickOAuthError("Login link expired or unknown. Start the login again.");
    }
    const grant = await this.requestToken(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: this.cfg.clientId,
        client_secret: this.cfg.clientSecret,
        redirect_uri: this.cfg.redirectUri,
        code_verifier: found.verifier,
      }),
    );
    return { account: found.account, grant };
  }

  /** Refresh rotates both tokens; always store the new refresh token. */
  async refresh(refreshToken: string): Promise<TokenGrant> {
    return this.requestToken(
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: this.cfg.clientId,
        client_secret: this.cfg.clientSecret,
      }),
    );
  }

  private async requestToken(body: URLSearchParams): Promise<TokenGrant> {
    const res = await this.fetchImpl(`${this.cfg.idBase}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // non-JSON error page
    }
    const accessToken = typeof json.access_token === "string" ? json.access_token : "";
    if (!res.ok || !accessToken) {
      const reason = (json.error_description ?? json.error ?? `HTTP ${res.status}`) as string;
      throw new KickOAuthError(`Kick token request failed: ${reason}`);
    }
    const expiresIn = Number(json.expires_in);
    return {
      accessToken,
      refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : "",
      expiresAt: this.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000,
      scope: typeof json.scope === "string" ? json.scope : "",
    };
  }

  private prune(): void {
    const now = this.now();
    for (const [state, p] of this.pending) {
      if (now - p.createdAt > STATE_TTL_MS) this.pending.delete(state);
    }
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
  }
}
