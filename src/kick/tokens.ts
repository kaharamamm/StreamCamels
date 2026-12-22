import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { SecretBox } from "../util/secretBox.js";
import type { KickOAuth, TokenGrant } from "./oauth.js";
import type { KickAccount } from "./types.js";

export interface StoredToken extends TokenGrant {
  account: KickAccount;
  userId: number;
  username: string;
}

interface TokenRow {
  account: KickAccount;
  user_id: number;
  username: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  scope: string;
}

/** Refresh a little before expiry so requests never race the deadline. */
const REFRESH_MARGIN_MS = 2 * 60 * 1000;

export class NotLoggedInError extends Error {
  constructor(readonly account: KickAccount) {
    super(`Kick ${account} account is not logged in. Open http://localhost:<PORT>/login?account=${account}`);
  }
}

/** Kick tokens in SQLite, encrypted at rest, refreshed automatically (one refresh at a time per account). */
export class TokenStore {
  private readonly inflight = new Map<KickAccount, Promise<StoredToken>>();

  constructor(
    private readonly db: Database,
    private readonly box: SecretBox,
    private readonly oauth: KickOAuth,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  save(token: StoredToken): void {
    this.db
      .prepare(
        `INSERT INTO kick_tokens (account, user_id, username, access_token, refresh_token, expires_at, scope, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account) DO UPDATE SET
           user_id = excluded.user_id, username = excluded.username,
           access_token = excluded.access_token, refresh_token = excluded.refresh_token,
           expires_at = excluded.expires_at, scope = excluded.scope, updated_at = excluded.updated_at`,
      )
      .run(
        token.account,
        token.userId,
        token.username,
        this.box.seal(token.accessToken),
        this.box.seal(token.refreshToken),
        token.expiresAt,
        token.scope,
        this.now(),
      );
  }

  get(account: KickAccount): StoredToken | undefined {
    const row = this.db.prepare("SELECT * FROM kick_tokens WHERE account = ?").get(account) as TokenRow | undefined;
    if (!row) return undefined;
    return {
      account: row.account,
      userId: row.user_id,
      username: row.username,
      accessToken: this.box.open(row.access_token),
      refreshToken: this.box.open(row.refresh_token),
      expiresAt: row.expires_at,
      scope: row.scope,
    };
  }

  has(account: KickAccount): boolean {
    return this.db.prepare("SELECT 1 AS x FROM kick_tokens WHERE account = ?").get(account) !== undefined;
  }

  remove(account: KickAccount): void {
    this.db.prepare("DELETE FROM kick_tokens WHERE account = ?").run(account);
  }

  /** A valid access token, refreshed first if it is close to expiry or `force` is set (e.g. after a 401). */
  async accessToken(account: KickAccount, opts: { force?: boolean } = {}): Promise<string> {
    const current = this.get(account);
    if (!current) throw new NotLoggedInError(account);
    if (!opts.force && current.expiresAt - this.now() > REFRESH_MARGIN_MS) return current.accessToken;
    return (await this.refresh(account, current)).accessToken;
  }

  private refresh(account: KickAccount, current: StoredToken): Promise<StoredToken> {
    const running = this.inflight.get(account);
    if (running) return running;
    const task = (async () => {
      if (!current.refreshToken) throw new NotLoggedInError(account);
      this.log.debug({ account }, "refreshing Kick token");
      const grant = await this.oauth.refresh(current.refreshToken);
      const next: StoredToken = {
        ...current,
        ...grant,
        refreshToken: grant.refreshToken || current.refreshToken,
      };
      // Signed out, or another account signed in, while Kick was answering: that one stays.
      const now = this.get(account);
      if (!now) throw new NotLoggedInError(account);
      if (now.refreshToken !== current.refreshToken) return now;
      this.save(next);
      return next;
    })().finally(() => this.inflight.delete(account));
    this.inflight.set(account, task);
    return task;
  }
}
