import { randomInt } from "node:crypto";
import type { Database } from "../db/database.js";

export interface DiscordLink {
  discordId: string;
  discordName: string;
  kickUserId: number;
  kickUsername: string;
  linkedAt: number;
}

interface LinkRow {
  discord_id: string;
  discord_name: string;
  kick_user_id: number;
  kick_username: string;
  linked_at: number;
}

const CODE_MS = 10 * 60_000;
/** A sub badge seen in chat counts this long when no sub event said when the sub ends. */
const BADGE_MS = 35 * 24 * 60 * 60_000;

const toLink = (r: LinkRow): DiscordLink => ({ discordId: r.discord_id, discordName: r.discord_name, kickUserId: r.kick_user_id, kickUsername: r.kick_username, linkedAt: r.linked_at });

/**
 * Discord ↔ Kick accounts and who subscribes on Kick. A person links with /link on Discord (a code) and the code in
 * Kick chat, so only the Kick account's owner can link it. Linked people share one memory; Kick subs get the sub role.
 */
export class DiscordLinks {
  private readonly codes = new Map<string, { discordId: string; name: string; expires: number }>();

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** The number CamelBot's memory and strikes know this person by: their Kick id when linked, else their own (below 0). */
  personId(discordId: string, name: string): number {
    const link = this.of(discordId);
    if (link) return link.kickUserId;
    const row = this.db.prepare("SELECT local_id FROM discord_people WHERE discord_id = ?").get(discordId) as { local_id: number } | undefined;
    if (row) {
      this.db.prepare("UPDATE discord_people SET name = ?, seen_at = ? WHERE discord_id = ?").run(name, this.now(), discordId);
      return row.local_id;
    }
    this.db
      .prepare("INSERT INTO discord_people (local_id, discord_id, name, seen_at) VALUES ((SELECT MIN(0, COALESCE(MIN(local_id), 0)) - 1 FROM discord_people), ?, ?, ?)")
      .run(discordId, name, this.now());
    return (this.db.prepare("SELECT local_id FROM discord_people WHERE discord_id = ?").get(discordId) as { local_id: number }).local_id;
  }

  of(discordId: string): DiscordLink | null {
    const row = this.db.prepare("SELECT * FROM discord_links WHERE discord_id = ?").get(discordId) as LinkRow | undefined;
    return row ? toLink(row) : null;
  }

  byKick(kickUserId: number): DiscordLink | null {
    const row = this.db.prepare("SELECT * FROM discord_links WHERE kick_user_id = ?").get(kickUserId) as LinkRow | undefined;
    return row ? toLink(row) : null;
  }

  all(): DiscordLink[] {
    return (this.db.prepare("SELECT * FROM discord_links ORDER BY linked_at DESC").all() as unknown as LinkRow[]).map(toLink);
  }

  /** Links the two accounts; an older link of either one is replaced. */
  link(discordId: string, discordName: string, kickUserId: number, kickUsername: string): void {
    this.db.prepare("DELETE FROM discord_links WHERE discord_id = ? OR kick_user_id = ?").run(discordId, kickUserId);
    this.db
      .prepare("INSERT INTO discord_links (discord_id, discord_name, kick_user_id, kick_username, linked_at) VALUES (?, ?, ?, ?, ?)")
      .run(discordId, discordName, kickUserId, kickUsername, this.now());
  }

  unlink(discordId: string): DiscordLink | null {
    const link = this.of(discordId);
    if (link) this.db.prepare("DELETE FROM discord_links WHERE discord_id = ?").run(discordId);
    return link;
  }

  /** A six-digit code for /link, good for ten minutes. */
  newCode(discordId: string, name: string): string {
    const now = this.now();
    for (const [code, c] of this.codes) if (c.expires <= now || c.discordId === discordId) this.codes.delete(code);
    let code = "";
    do code = String(randomInt(100_000, 1_000_000));
    while (this.codes.has(code));
    this.codes.set(code, { discordId, name, expires: now + CODE_MS });
    return code;
  }

  /** The Discord account a code from Kick chat belongs to (used once), or null when it is wrong or old. */
  redeem(code: string): { discordId: string; name: string } | null {
    const c = this.codes.get(code.trim());
    if (!c) return null;
    this.codes.delete(code.trim());
    return c.expires > this.now() ? { discordId: c.discordId, name: c.name } : null;
  }

  /** A chat message from this Kick user, with or without the sub badge. True when their sub state changed. */
  sawChat(userId: number, username: string, subBadge: boolean): boolean {
    const before = this.isSub(userId);
    const col = subBadge ? "badge_at" : "no_badge_at";
    this.db
      .prepare(`INSERT INTO kick_subs (user_id, username, ${col}) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, ${col} = excluded.${col}`)
      .run(userId, username, this.now());
    return before !== this.isSub(userId);
  }

  /** A sub, renewal or gifted sub, running until `until` (ms; 0 = unknown, then about a month). */
  subEvent(userId: number, username: string, until: number): void {
    const end = until > this.now() ? until : this.now() + 31 * 24 * 60 * 60_000;
    this.db
      .prepare("INSERT INTO kick_subs (user_id, username, sub_until) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, sub_until = MAX(sub_until, excluded.sub_until)")
      .run(userId, username, end);
  }

  /** Subscribed as far as CamelBot saw: a sub that has not ended, or the badge in their latest chat message. */
  isSub(userId: number): boolean {
    const row = this.db.prepare("SELECT sub_until, badge_at, no_badge_at FROM kick_subs WHERE user_id = ?").get(userId) as
      | { sub_until: number; badge_at: number; no_badge_at: number }
      | undefined;
    if (!row) return false;
    const now = this.now();
    return row.sub_until > now || (row.badge_at > row.no_badge_at && now - row.badge_at < BADGE_MS);
  }
}
