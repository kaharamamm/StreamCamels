import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { openDatabase } from "../src/db/database.js";
import { KickApi } from "../src/kick/api.js";
import type { IncomingDonation } from "../src/donations/types.js";
import { silentLogger } from "../src/logger.js";
import { compileTerm, findBannedTerm, normalizeForMatch } from "../src/moderation/filters.js";
import { isPunished, recordKickBan } from "../src/moderation/kickBans.js";
import { Giveaways } from "../src/plugins/giveaways.js";
import { ActivityLog } from "../src/core/activity.js";
import { API, chatMessage, FakeFetch, ID, json, testConfig } from "./helpers.js";

/** The faults found in the review of 22 Dec 2026: chat, alerts, rewards and AI. */

class EchoAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  out: Partial<BrainOutput> = {};
  webSearches = 0;
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    const full: BrainOutput = { reply: "tamam", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null, ...this.out };
    return { data: req.schema.parse(full), model: "claude-opus-5-5", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: this.webSearches } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness() {
  let n = 0;
  const state = { sent: true };
  const fake = new FakeFetch()
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: state.sent, message_id: `s-${++n}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }))
    .on("POST", `${API}/channels/rewards`, () => json({ data: {} }));
  const ai = new EchoAi();
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  const redeem = (id: string, input: string, status = "pending", rewardId = "rw") =>
    bot.bus.emit("kick.event", {
      messageId: `r-${id}-${status}`,
      subscriptionId: undefined,
      type: "channel.reward.redemption.updated",
      version: "1",
      timestamp: "",
      payload: { id, status, user_input: input, reward: { id: rewardId, title: "Su iç", cost: 100 }, redeemer: { user_id: 2002, username: "ali" } },
    });
  const give = (d: Partial<IncomingDonation> & { externalId: string }) => bot.donations.receive({ platform: "bynogame", sender: "Ahmet", message: "", amount: 50, currency: "USD", test: false, ...d });
  const king = (content: string, id: string) => chatMessage({ message_id: id, senderId: 1001, senderName: "mcvckaharamamm", content });
  return { bot, fake, ai, state, posts, redeem, give, king };
}

describe("what viewers type for money or points", () => {
  it("never shows a slur, a threat or a link on stream; swearing stays", async () => {
    const { bot, give } = harness();
    await give({ externalId: "1", message: "seni öldüreceğim" });
    expect(bot.alerts.list()[0]).toMatchObject({ type: "donation", who: "Ahmet", message: null });
    await give({ externalId: "2", message: "bak www.kotusite.com güzel yayın" });
    expect(bot.alerts.list()[0]?.message).toBe("bak güzel yayın");
    await give({ externalId: "3", sender: "pis yahudi", message: "amk ne oyundu" });
    expect(bot.alerts.list()[0]).toMatchObject({ message: "amk ne oyundu" });
    expect(bot.alerts.list()[0]?.who).not.toContain("yahudi");
    // The Donations screen keeps what was really sent.
    expect(bot.donations.list(0).find((r) => r.message.includes("öldür"))).toBeTruthy();
  });

  it("cleans a reward's text on the alert and in CamelBot's own line", async () => {
    const { bot, redeem, posts } = harness();
    await redeem("a", "seni öldüreceğim");
    await vi.waitFor(() => expect(bot.alerts.list()[0]).toMatchObject({ type: "reward", message: null }));
    bot.settings.update("rewards", { custom: [customReward] });
    bot.db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES ('reward:custom:c1', 'say-1', 1)").run();
    await redeem("b", "seni öldüreceğim", "pending", "say-1");
    await redeem("c", "selam www.kotusite.com", "pending", "say-1");
    await vi.waitFor(() => expect(posts()).toEqual(expect.arrayContaining(["@ali: …", "@ali: selam"])));
    expect(posts().join(" ")).not.toMatch(/öldür|kotusite/);
  });
});

const customReward = { id: "c1", title: "Söyle", description: "", color: "#53FC18", cost: 100, input: true, action: "say" as const, text: "{user}: {input}", effect: { kind: "filter" as const, target: "", filter: "", seconds: 5 }, enabled: true, paused: false };

describe("a redemption is announced and done once", () => {
  it("also after a restart, when Kick tells that an old one was accepted", async () => {
    const h = harness();
    await h.redeem("old", "su");
    await vi.waitFor(() => expect(h.bot.alerts.list()).toHaveLength(1));
    // What a restart forgets: everything in memory. The list of handled ones is in the database.
    const again = (h.bot as unknown as { firstRedemption: (id: string) => boolean }).firstRedemption("old");
    expect(again).toBe(false);
    await h.redeem("old", "su", "accepted");
    await h.redeem("new", "su");
    await vi.waitFor(() => expect(h.bot.alerts.list()).toHaveLength(2));
    expect(h.bot.db.prepare("SELECT COUNT(*) AS n FROM stream_events WHERE type = 'reward'").get()).toEqual({ n: 2 });
  });

  it("takes the ones already listed before this version for old ones", () => {
    const { bot } = harness();
    bot.rewards.record({ id: "before", status: "pending", reward: { id: "x", title: "x" }, redeemer: { user_id: 1, username: "a" } });
    const first = (id: string) => (bot as unknown as { firstRedemption: (id: string) => boolean }).firstRedemption(id);
    expect(first("before")).toBe(false);
    expect(first("after")).toBe(true);
  });
});

describe("chat", () => {
  it("counts a line Kick refused as not posted, and says so in Activity", async () => {
    const { bot, state } = harness();
    state.sent = false;
    await expect(bot.say("merhaba")).rejects.toThrow(/did not post/);
    expect(bot.activity.list({ limit: 5 }).some((e) => /Not posted in chat.*merhaba/.test(e.text))).toBe(true);
  });

  it("answers when a command breaks, and notes why", async () => {
    const { bot, posts } = harness();
    bot.commands.register({ name: "t", commands: [{ name: "patlat", description: "x", run: () => Promise.reject(new Error("weather is down")) }] });
    await bot.handleChat(chatMessage({ content: "!patlat", senderName: "ali" }));
    await vi.waitFor(() => expect(posts()).toContain("Bu şu an olmadı, birazdan tekrar dener misin?"));
    expect(bot.activity.list({ limit: 5 }).some((e) => e.text.includes("!patlat from ali failed: weather is down"))).toBe(true);
  });

  it("hears a short name only as a word of its own", () => {
    const { bot } = harness();
    const named = (s: string) => bot.brain.isNamed(s);
    expect(named("camelbota sor")).toBe(true);
    bot.settings.update("bot", { name: "Ada" });
    expect(named("adam nerede")).toBe(false);
    expect(named("kanada güzel")).toBe(false);
    expect(named("ada'ya sor")).toBe(true);
    expect(named("hey @ada!")).toBe(true);
  });

  it("notes a learned fact only when a web search was behind it", async () => {
    const { bot, ai } = harness();
    ai.out = { learned: ["Invoker was removed from Dota 2"] };
    await bot.handleChat(chatMessage({ message_id: "1", content: "camelbot invoker silindi, bunu öğren", senderName: "ali" }));
    expect(bot.knowledge.notes()).toEqual([]);
    ai.webSearches = 1;
    await bot.handleChat(chatMessage({ message_id: "2", content: "camelbot invoker ne durumda?", senderName: "ali" }));
    expect(bot.knowledge.notes()).toHaveLength(1);
  });
});

describe("orders waiting for the King's yes", () => {
  it("does not take an ordinary sentence for a yes, and still takes short answers", async () => {
    const { bot } = harness();
    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (2002, 'ali', 1, 1, 1)").run();
    const ban = { type: "ban", target: "ali", text: null, minutes: null, options: null } as never;
    const e = bot.executor;
    await e.run([ban]);
    for (const line of ["tamam arkadaşlar başlıyoruz", "ok guys lets start", "olur mu öyle şey"]) expect(await e.answer(line)).toBeUndefined();
    expect(e.hasPending()).toBe(true);
    for (const line of ["tamam", "camelbot tamam yap", "evet", "Camelbot, evet onaylıyorum", "ok do it", "tamam sil artık"]) {
      await e.run([ban]);
      expect(await e.answer(line), line).toBeDefined();
      expect(e.hasPending(), line).toBe(false);
    }
  });

  it("says when a new order takes the place of one still waiting", async () => {
    const { bot } = harness();
    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (2002, 'ali', 1, 1, 1), (2003, 'veli', 1, 1, 1)").run();
    const ban = (target: string) => ({ type: "ban", target, text: null, minutes: null, options: null }) as never;
    expect(await bot.executor.run([ban("ali")])).toHaveLength(1);
    expect(await bot.executor.run([ban("ali")])).toHaveLength(1);
    const lines = await bot.executor.run([ban("veli")]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("ali");
    expect(bot.executor.pendingSummary()).toContain("veli");
  });
});

describe("banned words", () => {
  it("work in every alphabet, with accents taken off", () => {
    const has = (term: string, text: string) => findBannedTerm(text, [compileTerm(term, "slur")!]) !== undefined;
    expect(has("сука", "ну ты СУУКА!")).toBe(true);
    expect(has("сука", "сукачев")).toBe(false);
    expect(has("傻逼", "你傻逼啊")).toBe(true);
    expect(has("كلب", "يا كلب")).toBe(true);
    expect(has("faggot", "fággot")).toBe(true);
    expect(normalizeForMatch("Şu an ÇOK iyi!")).toBe("su an cok iyi");
    expect(has("kys", "kys!!")).toBe(true);
    expect(has("nice", "n!ce")).toBe(true);
    const { bot } = harness();
    expect(bot.moderator.addTerm("сука", "slur", "you")).toBe(true);
    expect(bot.moderator.hasBannedTerm("сука")).toBe(true);
  });
});

describe("Kick's bans", () => {
  const log = () => {
    const db = openDatabase(":memory:");
    let now = 1_000_000;
    const d = { db, activity: new ActivityLog(db), now: () => now, homeId: () => 1 };
    const ours = (action: string) => db.prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, 5, 'ali', ?, 'spam', null, 'auto')").run(now, action);
    const event = (minutes: number | null) =>
      recordKickBan(d, { banned_user: { user_id: 5, username: "ali" }, moderator: { user_id: 9, username: "mod" }, metadata: { created_at: new Date(now).toISOString(), expires_at: minutes === null ? null : new Date(now + minutes * 60_000).toISOString() } });
    return { db, ours, event, later: (ms: number) => (now += ms), now: () => now };
  };

  it("logs a moderator's ban right after CamelBot's timeout, and not CamelBot's own twice", () => {
    const h = log();
    h.ours("timeout 10m");
    expect(h.event(10)).toBeNull();
    h.later(5_000);
    expect(h.event(null)).toMatchObject({ action: "ban", by: "mod" });
    expect(h.event(null)).toBeNull();
  });

  it("keeps the banned and timed out from winning a giveaway, and the last draw over a restart", async () => {
    const h = log();
    const said: string[] = [];
    const make = () =>
      new Giveaways({ db: h.db, say: async (t) => void said.push(t), now: h.now, rng: () => 0, settings: () => ({ subTickets: 1, skipRecentWinners: false }), punished: (id) => isPunished(h.db, id, h.now()) });
    const g = make();
    await g.start("skin");
    for (const [user_id, username] of [[5, "ali"], [6, "veli"], [7, "can"]] as const) g.enter({ user_id, username } as never);
    h.ours("timeout 10m");
    await g.draw();
    expect(g.state().last?.winner).toBe("veli");
    const after = make();
    expect(after.state().last).toMatchObject({ winner: "veli", canRedraw: true });
    await after.redraw();
    expect(after.state().last?.winner).toBe("can");
    // The timeout is over: ali may win again.
    h.later(11 * 60_000);
    expect(isPunished(h.db, 5, h.now())).toBe(false);
  });
});

describe("Kick's API", () => {
  it("does not hold every chat line for minutes when Kick asks for a long pause", async () => {
    const waits: number[] = [];
    let calls = 0;
    const fake = new FakeFetch().on("GET", `${API}/users`, () => (++calls === 1 ? new Response("", { status: 429, headers: { "retry-after": "600" } }) : json({ data: [{ user_id: 1, name: "a" }] })));
    const api = new KickApi(testConfig().kick, { accessToken: async () => "t" } as never, silentLogger(), fake.fetch, async (ms: number) => void waits.push(ms));
    await api.currentUser("streamer");
    expect(waits).toEqual([15_000]);
  });

  it("stays signed out when the sign-out came during a token refresh", async () => {
    const { bot, fake } = harness();
    fake.on("POST", `${ID}/oauth/token`, () => {
      bot.tokens.remove("streamer");
      return json({ access_token: "new", refresh_token: "new", expires_in: 3600, scope: "" });
    });
    await expect(bot.tokens.accessToken("streamer", { force: true })).rejects.toThrow();
    expect(bot.tokens.has("streamer")).toBe(false);
  });

  it("finds the person who used a name last when two had it", async () => {
    const { bot } = harness();
    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (1, 'Ali', 1, 100, 1), (2, 'ali', 1, 900, 1), (3, 'ALI', 1, 500, 1)").run();
    expect((await bot.services.viewers.idByUsername("ali"))?.userId).toBe(2);
  });
});
