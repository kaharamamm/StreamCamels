import { ChannelType, type ForumChannel, type Guild, type GuildBasedChannel } from "discord.js";
import { letters } from "../brain/actions.js";
import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import { tIn, type LineKey, type Vars } from "../i18n/i18n.js";
import type { Logger } from "../logger.js";
import type { Settings, SettingsStore } from "../settings/settings.js";

export interface FeedDeps {
  db: Database;
  settings: SettingsStore;
  activity: ActivityLog;
  log: Logger;
  now: () => number;
  guild: () => Guild | null;
  /** The King's Kick channel link (https://kick.com/<slug>). */
  kickLink: () => string;
  fetch?: typeof fetch;
}

type Product = Settings["discord"]["studio"]["products"][number];

export interface Release {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
}

export interface KickClip {
  id: string;
  title: string;
  creator?: { username?: string };
  created_at?: string;
}

/** Release notes cut to fit a Discord post, at a line end, with a link to the rest. */
export function shortNotes(body: string | null, max: number): { text: string; cut: boolean } {
  const all = (body ?? "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "").trim();
  if (all.length <= max) return { text: all, cut: false };
  const head = all.slice(0, max);
  const end = head.lastIndexOf("\n");
  return { text: (end > max / 2 ? head.slice(0, end) : head).trimEnd() + "\n…", cut: true };
}

/** What is new in a list since the ids seen before, oldest first; null `seen` (first look) = nothing is new. */
export function unseen<T>(list: T[], seen: Array<string | number> | null, id: (x: T) => string | number): T[] {
  if (!seen) return [];
  const known = new Set(seen.map(String));
  return list.filter((x) => !known.has(String(id(x)))).reverse();
}

const isForum = (c: GuildBasedChannel | undefined): c is ForumChannel => c?.type === ChannelType.GuildForum;

/**
 * What runs on the server by itself (owner, 19 Dec 2026: "most of the stuff in here again needs to be auto/dynamic"):
 * the studio's products as forum posts and tags, new GitHub releases (a pre-release as a test build), and new Kick
 * clips. No AI is used. Kick's official API has no clips, so they are read from kick.com's own public clip list (no
 * login), the list its clips page shows.
 */
export class Feeds {
  private kickChannel: { slug: string; id: number } | null = null;
  /** The look going on now, per feed: a second one at the same time would post the same things twice. */
  private readonly looking = new Map<string, Promise<number>>();

  constructor(private readonly d: FeedDeps) {}

  private get fetch(): typeof fetch {
    return this.d.fetch ?? fetch;
  }

  private line(key: LineKey, vars?: Vars): string {
    return tIn(this.d.settings.get().discord.language, key, vars);
  }

  private seen(key: string): Array<string | number> | null {
    const row = this.d.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as Array<string | number>;
    } catch {
      return null;
    }
  }

  private remember(key: string, ids: Array<string | number>): void {
    const at = this.d.now();
    this.d.db.prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, JSON.stringify(ids.slice(-60)), at);
  }

  private once(feed: string, look: () => Promise<number>): Promise<number> {
    const running = this.looking.get(feed);
    if (running) return running;
    const run = look().finally(() => this.looking.delete(feed));
    this.looking.set(feed, run);
    return run;
  }

  /** Remembers what is on the list now, except what could not be posted: the next look tries that again. */
  private rememberPosted(key: string, before: Array<string | number> | null, ids: Array<string | number>, failed: Set<string | number>): void {
    this.remember(key, [...new Set([...(before ?? []), ...ids.filter((id) => !failed.has(id))])]);
  }

  // ── Products ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Every product gets its post in the games or apps forum (made when missing, its text brought up to date when
   * CamelBot wrote it) and a tag in each tag forum. Nothing is deleted: a product taken off the list keeps its post.
   */
  async syncProducts(): Promise<string[]> {
    const g = this.d.guild();
    if (!g) throw new Error("CamelBot is not on your server yet.");
    const s = this.d.settings.get().discord.studio;
    const done: string[] = [];
    for (const p of s.products) {
      const forum = g.channels.cache.get(p.kind === "game" ? s.gamesForumId : s.appsForumId);
      if (!isForum(forum)) {
        done.push(`${p.name}: pick the ${p.kind === "game" ? "games" : "apps"} forum first`);
        continue;
      }
      done.push(await this.post(forum, p));
    }
    for (const id of s.tagForumIds) {
      const forum = g.channels.cache.get(id);
      if (!isForum(forum)) continue;
      const have = new Set(forum.availableTags.map((t) => letters(t.name)));
      const missing = s.products.map((p) => p.name.slice(0, 20)).filter((n) => !have.has(letters(n)));
      if (!missing.length) continue;
      const room = 20 - forum.availableTags.length;
      const add = missing.slice(0, Math.max(0, room));
      if (add.length) {
        await forum.setAvailableTags([...forum.availableTags, ...add.map((name) => ({ name }))], "CamelBot: the studio's products");
        done.push(`#${forum.name}: tags ${add.join(", ")} added`);
      }
      if (add.length < missing.length) done.push(`#${forum.name}: no room for ${missing.slice(add.length).join(", ")} (Discord allows 20 tags)`);
    }
    this.d.activity.add("system", `Discord: studio products synced (${s.products.length})`);
    return done;
  }

  private async post(forum: ForumChannel, p: Product): Promise<string> {
    const content = [p.text.trim(), p.link].filter(Boolean).join("\n\n").slice(0, 2000) || p.name;
    const active = await forum.threads.fetchActive();
    const archived = await forum.threads.fetchArchived({ limit: 100 }).catch(() => null);
    const threads = [...active.threads.values(), ...(archived?.threads.values() ?? [])].filter((t) => t.parentId === forum.id);
    const found = threads.find((t) => letters(t.name) === letters(p.name));
    if (!found) {
      await forum.threads.create({ name: p.name.slice(0, 100), message: { content }, reason: "CamelBot: a studio product" });
      return `${p.name}: post made in #${forum.name}`;
    }
    if (found.ownerId !== forum.client.user.id) return `${p.name}: post already in #${forum.name}`;
    const first = await found.fetchStarterMessage().catch(() => null);
    if (first && first.content !== content) {
      await first.edit({ content });
      return `${p.name}: post text updated`;
    }
    return `${p.name}: post up to date`;
  }

  // ── Releases ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * New GitHub releases of the products' repos: a release in the releases channel, a pre-release as a test build. One
   * whose post failed is not remembered, so the next look tries it again.
   */
  checkReleases(): Promise<number> {
    return this.once("releases", () => this.lookForReleases());
  }

  private async lookForReleases(): Promise<number> {
    const s = this.d.settings.get().discord.studio;
    const g = this.d.guild();
    if (!s.releases || !g || !s.releasesChannelId) return 0;
    let posted = 0;
    for (const p of s.products.filter((x) => x.repo)) {
      // One repo that cannot be read does not hold up the others.
      posted += await this.repoReleases(g, p).catch((err: Error) => (this.d.log.warn({ err: err.message, repo: p.repo }, "GitHub releases not read"), 0));
    }
    return posted;
  }

  private async repoReleases(g: Guild, p: Product): Promise<number> {
    const res = await this.fetch(`https://api.github.com/repos/${p.repo}/releases?per_page=10`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "StreamCamels" } });
    if (!res.ok) {
      this.d.log.warn({ repo: p.repo, status: res.status }, "GitHub releases not read");
      return 0;
    }
    const list = ((await res.json()) as Release[]).filter((r) => !r.draft);
    const key = `gh_seen:${p.repo.toLowerCase()}`;
    const before = this.seen(key);
    const failed = new Set<string | number>();
    let posted = 0;
    for (const r of unseen(list, before, (x) => x.id)) {
      try {
        await this.postRelease(g, p, r);
        posted++;
      } catch (err) {
        failed.add(r.id);
        this.d.log.warn({ err: (err as Error).message, repo: p.repo, release: r.tag_name }, "Discord: release not posted, trying again on the next look");
      }
    }
    this.rememberPosted(key, before, list.map((r) => r.id), failed);
    return posted;
  }

  private async postRelease(g: Guild, p: Product, r: Release): Promise<void> {
    const s = this.d.settings.get().discord.studio;
    const version = r.tag_name;
    const notes = shortNotes(r.body, 1500);
    const more = notes.cut ? `\n${this.line("discord.release.more", { link: r.html_url })}` : "";
    const forum = r.prerelease ? g.channels.cache.get(s.testBuildsForumId) : undefined;
    if (isForum(forum)) {
      const tag = forum.availableTags.find((t) => letters(t.name) === letters(p.name.slice(0, 20)));
      const head = this.line("discord.release.test", { product: p.name, version, link: r.html_url });
      await forum.threads.create({
        name: `${p.name} ${version}`.slice(0, 100),
        message: { content: [head, notes.text + more].filter((x) => x.trim()).join("\n\n").slice(0, 2000) },
        ...(tag ? { appliedTags: [tag.id] } : {}),
        reason: "CamelBot: a new test build",
      });
      this.d.activity.add("system", `Discord: test build ${p.name} ${version} posted in #${forum.name}`);
      return;
    }
    const c = g.channels.cache.get(s.releasesChannelId);
    if (!c?.isSendable()) throw new Error("the releases channel is gone or CamelBot cannot write there");
    const m = p.kind === "game" ? s.gamesMention : s.appsMention;
    const ping = m === "everyone" ? "@everyone" : m === "here" ? "@here" : m ? `<@&${m}>` : "";
    const sent = await c.send({
      content: [ping, this.line("discord.release.post", { product: p.name, version, link: "" }).trim()].filter(Boolean).join(" "),
      embeds: [{ title: (r.name || `${p.name} ${version}`).slice(0, 256), url: r.html_url, description: (notes.text + more).slice(0, 4000) || undefined, color: 0xe4322b }],
      allowedMentions: { parse: m === "everyone" || m === "here" ? ["everyone"] : [], roles: /^\d+$/.test(m) ? [m] : [] },
    });
    // An announcement channel passes it on to the servers that follow it.
    if (c.type === ChannelType.GuildAnnouncement) await sent.crosspost().catch(() => undefined);
    this.d.activity.add("system", `Discord: release ${p.name} ${version} posted in #${"name" in c ? c.name : "?"}`);
  }

  // ── Kick clips ──────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * New clips of the King's Kick channel, posted with their link (Discord shows the clip's title and picture). One
   * whose post failed is tried again on the next look; the others are not posted twice.
   */
  checkClips(): Promise<number> {
    return this.once("clips", () => this.lookForClips());
  }

  private async lookForClips(): Promise<number> {
    const s = this.d.settings.get().discord.clips;
    const g = this.d.guild();
    const slug = this.d.kickLink().replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? "";
    if (!s.enabled || !s.channelId || !g || !slug) return 0;
    const c = g.channels.cache.get(s.channelId);
    if (!c?.isSendable()) return 0;
    const headers = { Accept: "application/json", "User-Agent": "Mozilla/5.0 StreamCamels" };
    if (this.kickChannel?.slug !== slug) {
      const info = await this.fetch(`https://kick.com/api/v2/channels/${slug}/info`, { headers });
      const id = info.ok ? ((await info.json()) as { id?: number }).id : undefined;
      if (typeof id !== "number") throw new Error(`kick.com did not return the channel (${info.status})`);
      this.kickChannel = { slug, id };
    }
    const res = await this.fetch(`https://web.kick.com/api/v1/channels/${this.kickChannel.id}/clips`, { headers });
    if (!res.ok) throw new Error(`kick.com clips answered ${res.status}`);
    const list = ((await res.json()) as { data?: { clips?: KickClip[] } }).data?.clips ?? [];
    const key = `kick_clips_seen:${slug}`;
    const before = this.seen(key);
    const failed = new Set<string | number>();
    let posted = 0;
    for (const clip of unseen(list, before, (x) => x.id)) {
      const link = `https://kick.com/${slug}/clips/${clip.id}`;
      try {
        await c.send({ content: this.line("discord.clip.post", { title: clip.title || clip.id, creator: clip.creator?.username ?? "?", link }), allowedMentions: { parse: [] } });
        posted++;
      } catch (err) {
        failed.add(clip.id);
        this.d.log.warn({ err: (err as Error).message, clip: clip.id }, "Discord: Kick clip not posted, trying again on the next look");
      }
    }
    this.rememberPosted(key, before, list.map((x) => x.id), failed);
    if (posted) this.d.activity.add("system", `Discord: ${posted} new Kick clip${posted === 1 ? "" : "s"} posted`);
    return posted;
  }
}
