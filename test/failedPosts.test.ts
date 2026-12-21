import { ChannelType, PermissionFlagsBits } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { ActivityLog } from "../src/core/activity.js";
import { RecentChat } from "../src/core/recentChat.js";
import { openDatabase } from "../src/db/database.js";
import { Feeds } from "../src/discord/feeds.js";
import { Testers } from "../src/discord/testers.js";
import { KickApiError } from "../src/kick/api.js";
import { ChatSender } from "../src/kick/chatSender.js";
import { silentLogger } from "../src/logger.js";
import { Moderator } from "../src/moderation/moderator.js";
import { GoalBar } from "../src/overlays/goal.js";
import { SettingsStore } from "../src/settings/settings.js";
import { MediaShare } from "../src/sounds/share.js";
import { API, chatMessage, FakeFetch, json, testConfig } from "./helpers.js";

/** Nothing is marked as done before it worked, and nothing is done twice after half of it failed (owner, 21 Dec 2026). */

const down = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });

let bots: CamelBot[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const b of bots) await b.stop();
  bots = [];
});

function app(now: () => number = Date.now) {
  const fake = new FakeFetch()
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "m" } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [{ broadcaster_user_id: 1001, slug: "mcvckaharamamm", stream_title: "x" }] }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false, now });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  return bot;
}

describe("Discord posts that failed", () => {
  function feeds() {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    const sent: string[] = [];
    const state = { clips: [] as unknown[], releases: {} as Record<string, unknown[]>, refuse: "", slow: null as Promise<void> | null };
    const chan = {
      id: "11",
      name: "clips",
      type: ChannelType.GuildText,
      isSendable: () => true,
      send: async (b: { content: string }) => {
        await state.slow;
        if (state.refuse && b.content.includes(state.refuse)) throw new Error("Discord is down");
        sent.push(b.content);
        return {};
      },
    };
    const fetchFake = (async (url: string) => {
      if (url.includes("github.com")) {
        const repo = /repos\/(.+?)\/releases/.exec(url)![1]!;
        if (!state.releases[repo]) throw down();
        return json(state.releases[repo]);
      }
      return json(url.includes("/info") ? { id: 668 } : { data: { clips: state.clips } });
    }) as typeof fetch;
    const f = new Feeds({ db, settings, activity: new ActivityLog(db), log: silentLogger(), now: () => 1, guild: () => ({ channels: { cache: { get: () => chan } } }) as never, kickLink: () => "https://kick.com/x", fetch: fetchFake });
    return { settings, sent, state, f };
  }
  const clip = (id: string) => ({ id, title: id, creator: { username: "FALCON" } });

  it("tries a clip again on the next look when its post failed, and posts the others once", async () => {
    const h = feeds();
    h.settings.update("discord", { language: "en", clips: { enabled: true, channelId: "11" } });
    h.state.clips = [clip("old")];
    await h.f.checkClips();
    h.state.clips = [clip("three"), clip("two"), clip("one"), clip("old")];
    h.state.refuse = "clips/two";
    expect(await h.f.checkClips()).toBe(2);
    expect(await h.f.checkClips()).toBe(0);
    h.state.refuse = "";
    expect(await h.f.checkClips()).toBe(1);
    expect(await h.f.checkClips()).toBe(0);
    expect(h.sent.map((s) => s.split("/").pop())).toEqual(["one", "three", "two"]);
  });

  it("posts a clip once when two looks run at the same time", async () => {
    const h = feeds();
    h.settings.update("discord", { language: "en", clips: { enabled: true, channelId: "11" } });
    h.state.clips = [clip("old")];
    await h.f.checkClips();
    h.state.clips = [clip("one"), clip("old")];
    let go = () => {};
    h.state.slow = new Promise((r) => (go = r));
    const both = [h.f.checkClips(), h.f.checkClips()];
    await new Promise((r) => setTimeout(r, 20));
    go();
    await Promise.all(both);
    expect(h.sent).toHaveLength(1);
  });

  it("still looks at the other products when GitHub cannot be read for one", async () => {
    const h = feeds();
    const p = (repo: string) => ({ name: repo, kind: "app" as const, text: "", link: "", repo: `a/${repo}` });
    h.settings.update("discord", { language: "en", studio: { ...h.settings.get().discord.studio, products: [p("one"), p("two")], releases: true, releasesChannelId: "11" } });
    const rel = (id: number) => ({ id, tag_name: `v${id}`, name: null, body: "", html_url: "https://x", draft: false, prerelease: false });
    h.state.releases = { "a/two": [rel(1)] };
    await h.f.checkReleases();
    h.state.releases = { "a/two": [rel(2), rel(1)] };
    expect(await h.f.checkReleases()).toBe(1);
  });
});

describe("Discord live message", () => {
  function live() {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    const bot = app(() => Date.now());
    const state = { fail: 0, sent: [] as Array<{ nonce?: string }> };
    const chan = {
      id: "7",
      name: "live",
      isSendable: () => true,
      send: async (b: { nonce?: string }) => {
        if (state.fail > 0) {
          state.fail--;
          throw new Error("Discord is down");
        }
        state.sent.push(b);
      },
    };
    vi.spyOn(bot.discord, "guild").mockReturnValue({ channels: { cache: { get: () => chan } }, roles: { cache: { get: () => undefined } } } as never);
    bot.settings.update("discord", { notify: { ...bot.settings.get().discord.notify, enabled: true, channelId: "7" } });
    bot.live.isLive = true;
    return { bot, state };
  }

  it("is tried again every minute when it failed, and posted once", async () => {
    const h = live();
    h.state.fail = 2;
    await expect(h.bot.discord.wentLive()).rejects.toThrow("Discord is down");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.state.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.state.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(h.state.sent).toHaveLength(1);
    // Discord drops a second copy with the same nonce, should the first have arrived after all.
    expect(h.state.sent[0]).toMatchObject({ nonce: expect.any(String), enforceNonce: true });
  });

  it("is given up when the stream ended or a quarter of an hour passed", async () => {
    const ended = live();
    ended.state.fail = 1;
    await expect(ended.bot.discord.wentLive()).rejects.toThrow();
    ended.bot.live.isLive = false;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(ended.state.sent).toHaveLength(0);

    const long = live();
    long.state.fail = 1000;
    await expect(long.bot.discord.wentLive()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    long.state.fail = 0;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(long.state.sent).toHaveLength(0);
  });
});

describe("the sub role of someone who unlinked", () => {
  it("is taken back later when Discord refused or was not connected", async () => {
    const bot = app();
    bot.settings.update("discord", { subRoleId: "900" });
    const roles = new Set(["900"]);
    let fail = true;
    const member = {
      displayName: "Falcon",
      roles: {
        cache: { has: (r: string) => roles.has(r) },
        remove: async (r: string) => {
          if (fail) throw new Error("Discord is down");
          roles.delete(r);
        },
      },
    };
    const g = { members: { me: { roles: { highest: { position: 9 } } }, cache: { get: () => member } } } as Record<string, unknown>;
    g.roles = { cache: { get: () => ({ id: "900", guild: g, position: 1, permissions: { has: () => false } }) } };
    const guild = vi.spyOn(bot.discord, "guild").mockReturnValue(null);
    bot.discord.links.link("111", "Falcon", 3003, "falcon");
    expect(bot.discord.unlink("111")).toBe(true);
    guild.mockReturnValue(g as never);
    await bot.discord.syncAllRoles();
    expect(roles.has("900")).toBe(true);
    fail = false;
    await bot.discord.syncAllRoles();
    expect(roles.has("900")).toBe(false);
    // Done: a role the King gives by hand later stays.
    roles.add("900");
    await bot.discord.syncAllRoles();
    expect(roles.has("900")).toBe(true);
  });
});

describe("a tester request whose role could not be given", () => {
  it("keeps its buttons and stays open, so Approve works on the next press", async () => {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("discord", { language: "en", testers: { enabled: true, roleId: "900", requestsChannelId: "50", welcomeChannelId: "51" } });
    db.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('tester_request:2', '1000', 1000)").run();
    const posts: string[] = [];
    const given = new Set<string>();
    let fail = true;
    const who = {
      id: "2",
      displayName: "FALCON",
      roles: {
        cache: { has: (r: string) => given.has(r) },
        add: async (r: string) => {
          if (fail) throw new Error("Missing Permissions");
          given.add(r);
        },
      },
    };
    const mod = { id: "3", displayName: "Mod", permissions: { has: (p: bigint) => p === PermissionFlagsBits.ModerateMembers }, roles: { cache: { has: () => false } } };
    const guild = { name: "S", members: { cache: new Map<string, unknown>([["2", who], ["3", mod]]), fetch: async () => null }, channels: { cache: new Map([["51", { isSendable: () => true, send: async (b: { content: string }) => void posts.push(b.content) }]]) } };
    const testers = new Testers({ db, settings, activity: new ActivityLog(db), log: silentLogger(), now: () => 1000, guild: () => guild as never, kingId: () => "1", kickOf: () => null });
    const edits: unknown[] = [];
    const told: string[] = [];
    const press = () =>
      testers.handle({
        user: { id: "3" },
        guild,
        isButton: () => true,
        isModalSubmit: () => false,
        customId: "tester:yes:2",
        message: { content: "<@2>", embeds: [] },
        deferUpdate: async () => undefined,
        editReply: async (u: unknown) => void edits.push(u),
        followUp: async (m: { content: string }) => void told.push(m.content),
      } as never);
    const open = () => db.prepare("SELECT 1 FROM kv WHERE key = 'tester_request:2'").get() !== undefined;
    await press();
    expect(told[0]).toContain("Missing Permissions");
    expect([edits.length, open(), posts.length]).toEqual([0, true, 0]);
    fail = false;
    // Two moderators at once: one welcome.
    await Promise.all([press(), press()]);
    expect([edits.length, open(), given.has("900"), posts.length]).toEqual([1, false, true, 1]);
  });
});

describe("chat lines Kick could not take", () => {
  const sender = (answers: Array<Error | null>) => {
    const waits: number[] = [];
    let calls = 0;
    const api = {
      sendChat: async () => {
        const err = answers[calls++];
        if (err) throw err;
        return { is_sent: true, message_id: "m" };
      },
    };
    const s = new ChatSender(api as never, { has: () => false } as never, () => 1, silentLogger(), 0, () => 0, async (ms) => void waits.push(ms));
    return { s, waits, calls: () => calls };
  };

  it("are sent again when they certainly did not arrive", async () => {
    const h = sender([down(), new KickApiError(503, "/chat", ""), null]);
    expect(await h.s.send("The winner is @ali")).toEqual(["m"]);
    expect(h.waits).toEqual([2000, 8000]);
  });

  it("are not sent again when they may have arrived, or Kick refused them", async () => {
    for (const err of [new DOMException("timeout", "TimeoutError"), new KickApiError(500, "/chat", ""), new KickApiError(403, "/chat", ""), Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })]) {
      const h = sender([err as Error, null]);
      await expect(h.s.send("x")).rejects.toBe(err);
      expect(h.calls()).toBe(1);
    }
  });

  it("show on the Activity list when they never got there", async () => {
    const bot = app();
    vi.spyOn(bot.chat, "send").mockRejectedValue(new Error("Kick is down"));
    await expect(bot.say("The winner is @ali")).rejects.toThrow();
    await expect(bot.say("second")).rejects.toThrow();
    const rows = bot.db.prepare("SELECT text FROM activity WHERE kind = 'error'").all() as Array<{ text: string }>;
    expect(rows.map((r) => r.text)).toEqual(["Not posted in chat (Kick is down): The winner is @ali", "Not posted in chat (Kick is down): second"]);
  });
});

describe("a reached goal", () => {
  it("is said again a minute later when chat did not take it, and once it worked never again", async () => {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    settings.update("overlays", { goal: { ...settings.get().overlays.goal, kind: "follows", target: 1 } });
    let now = 1_000_000;
    let fail = true;
    const tried: number[] = [];
    const bar = new GoalBar({
      db,
      now: () => now,
      settings,
      live: () => ({ isLive: true, startedAt: 500_000 }),
      activeSubs: () => 0,
      send: () => undefined,
      say: async () => {
        tried.push(now);
        if (fail) throw new Error("Kick is down");
      },
    });
    const tick = async (ms: number) => {
      now += ms;
      bar.tick();
      await new Promise((r) => setImmediate(r));
    };
    await tick(0);
    db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (600000, 'follow', 'x', NULL)").run();
    await tick(5000);
    await tick(5000);
    expect(tried).toHaveLength(1);
    fail = false;
    await tick(60_000);
    expect(tried).toHaveLength(2);
    await tick(60_000);
    expect(tried).toHaveLength(2);
  });
});

describe("moderation Kick refused", () => {
  function mod(fail: { delete?: boolean; ban?: boolean }) {
    const db = openDatabase(":memory:");
    const said: string[] = [];
    const bans: unknown[] = [];
    const api = {
      deleteMessage: async () => {
        if (fail.delete) throw new Error("404");
      },
      banUser: async (_h: number, u: number, o: { minutes: number }) => {
        if (fail.ban) throw new Error("403");
        bans.push([u, o.minutes]);
      },
    };
    const m = new Moderator({ db, api: api as never, recent: new RecentChat(), homeId: () => 1, botUserId: () => 9, say: async (t) => void said.push(t), log: silentLogger(), now: () => 1_000_000, activity: new ActivityLog(db) });
    m.addTerm("yasakkelime", "slur", "t");
    const log = () => (db.prepare("SELECT action FROM mod_log").all() as Array<{ action: string }>).map((r) => r.action);
    const shown = () => (db.prepare("SELECT text FROM activity").all() as Array<{ text: string }>).map((r) => r.text);
    return { m, said, bans, log, shown, msg: chatMessage({ content: "yasakkelime", message_id: "1", senderId: 2002, senderName: "ali" }) };
  }

  it("still times out when only the delete failed", async () => {
    const h = mod({ delete: true });
    expect(await h.m.check(h.msg, "viewer")).toBe(true);
    expect(h.bans).toEqual([[2002, 10]]);
    expect(h.log()).toEqual(["timeout 10m"]);
    expect(h.shown()[0]).toBe("ali · slur · not deleted (Kick refused) · 10 min timeout");
  });

  it("does not claim a timeout that did not happen", async () => {
    const h = mod({ ban: true });
    expect(await h.m.check(h.msg, "viewer")).toBe(true);
    expect(h.log()).toEqual(["delete+warn"]);
    expect(h.said).toEqual([]);
    expect(h.shown()[0]).toBe("ali · slur · deleted · 10 min timeout failed");
  });
});

describe("a rejected shared video", () => {
  it("says the points are back only when Kick gave them back", async () => {
    for (const back of [true, false]) {
      const db = openDatabase(":memory:");
      const said: string[] = [];
      db.prepare("INSERT INTO sound_plays (kind, sound_id, name, username, source, ref, at, status, detail, start_s, length_s, meta) VALUES ('link', NULL, 'v', 'ali', 'points', 'r1', 1, 'waiting', '', 0, 5, '{}')").run();
      const share = new MediaShare({ db, settings: new SettingsStore(db), activity: new ActivityLog(db), log: silentLogger(), now: () => 1, sounds: {} as never, youtube: {} as never, banned: () => false, reject: async () => back, say: async (t) => void said.push(t) });
      share.reject(1);
      await new Promise((r) => setImmediate(r));
      expect(said).toHaveLength(1);
      expect(/iade edildi/.test(said[0]!)).toBe(back);
    }
  });
});
