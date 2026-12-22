import type { Database } from "../db/database.js";
import type { KickApi } from "../kick/api.js";

/** Finds a Kick user id from a username: first among people seen in chat, then via Kick. */
export class ViewerDirectory {
  constructor(
    private readonly db: Database,
    private readonly api: KickApi,
  ) {}

  async idByUsername(raw: string): Promise<{ userId: number; username: string } | undefined> {
    const name = raw.trim().replace(/^@/, "");
    if (!name) return undefined;
    const row = this.db.prepare("SELECT user_id, username FROM viewers WHERE lower(username) = lower(?) ORDER BY last_seen DESC LIMIT 1").get(name) as
      | { user_id: number; username: string }
      | undefined;
    if (row) return { userId: row.user_id, username: row.username };
    const id = await this.api.userIdBySlug(name).catch(() => undefined);
    return id ? { userId: id, username: name } : undefined;
  }
}
