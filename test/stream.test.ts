import { afterEach, describe, expect, it } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { silentLogger } from "../src/logger.js";
import { joinNames } from "../src/stream/thanks.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();

class ScriptAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  readonly inputs: string[] = [];
  fail = false;
  constructor(public reply = "Teşekkürler!") {}
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    this.inputs.push(req.input);
    if (this.fail) throw new Error("no credits");
    const full: BrainOutput = { reply: this.reply, actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null };
    return { data: req.schema.parse(full), model: "claude-opus-5-5", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness(ai = new ScriptAi(), clock?: { t: number }) {
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }))
    .on("GET", `${API}/kicks/leaderboard`, () =>
      json({ data: { week: [{ user_id: 1, username: "zengin", gifted_amount: 2500, rank: 1 }, { user_id: 2, username: "cömert", gifted_amount: 900, rank: 2 }], month: [{ user_id: 3, username: "ayınZengini", gifted_amount: 12000, rank: 1 }], lifetime: [] } }),
    );
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false, rng: () => 0, ...(clock ? { now: () => clock.t } : {}) });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  const kickEvent = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: `${type}-${Math.random()}`, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
  return { bot, fake, ai, posts, kickEvent };
}

describe("thanks in chat", () => {
  it("thanks a follow wave in one free line, and big moments with Claude, always naming people", async () => {
    const { bot, ai, posts, kickEvent } = harness();
    await kickEvent("channel.followed", { follower: { username: "ali" } });
    await kickEvent("channel.followed", { follower: { username: "veli" } });
    await bot.thanks.flush("follow");
    expect(posts()).toEqual(["Kervan büyüyor: @ali ve @veli, hoş geldiniz."]);
    expect(ai.inputs).toHaveLength(0);

    await kickEvent("channel.subscription.gifts", { gifter: { username: "cömert" }, giftees: [{}, {}, {}] });
    await kickEvent("channel.subscription.gifts", { gifter: { username: "cömert" }, giftees: [{}, {}] });
    await bot.thanks.flush("gift");
    expect(ai.inputs.at(-1)).toContain("cömert gifted 5 subscriptions");
    expect(ai.inputs.at(-1)).toContain("ROLE: event");
    // Claude's line did not name the gifter, so the name goes in front.
    expect(posts().at(-1)).toBe("@cömert Teşekkürler!");

    ai.fail = true;
    await kickEvent("kicks.gifted", { sender: { username: "zengin" }, gift: { amount: 500, name: "Rage", message: "gg" } });
    await bot.thanks.flush("kicks");
    expect(posts().at(-1)).toBe("@zengin 500 KICKs gönderdi. Kral'ın kesesi doldu, teşekkürler!");
  });

  it("stays quiet when off or offline, and for kinds switched off", async () => {
    const { bot, posts, kickEvent } = harness();
    bot.live.isLive = false;
    await kickEvent("channel.followed", { follower: { username: "ali" } });
    await bot.thanks.flush("follow");
    bot.live.isLive = true;
    bot.settings.update("stream", { thankFollows: false });
    await kickEvent("channel.followed", { follower: { username: "ali" } });
    await bot.thanks.flush("follow");
    bot.settings.update("stream", { thanks: "off", thankFollows: true });
    await kickEvent("channel.subscription.new", { subscriber: { username: "ali" }, duration: 1 });
    await bot.thanks.flush("sub");
    expect(posts()).toEqual([]);
  });

  it("names up to six people, then counts the rest", () => {
    expect(joinNames(["a"])).toBe("@a");
    expect(joinNames(["a", "b", "a"])).toBe("@a ve @b");
    expect(joinNames(["a", "b", "c", "d", "e", "f", "g", "h"])).toBe("@a, @b, @c, @d, @e, @f ve 2 kişi daha");
  });
});

describe("stream recap", () => {
  it("posts the stream's numbers and a sign-off when it ends, and keeps them", async () => {
    const { bot, posts } = harness(new ScriptAi("Kervan dinlenmeye çekiliyor, yarın görüşürüz."));
    const start = Date.now() - 2 * 3_600_000 - 15 * 60_000;
    const ev = bot.db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, ?, ?)");
    ev.run(start, "live", null, null);
    ev.run(start + 1000, "follow", "a", null);
    ev.run(start + 2000, "follow", "b", null);
    ev.run(start + 3000, "gift", "c", 5);
    ev.run(start + 4000, "kicks", "d", 1200);
    const chat = bot.db.prepare("INSERT INTO chat_log (at, user_id, username, content, bot) VALUES (?, ?, ?, 'x', 0)");
    for (let i = 0; i < 4; i++) chat.run(start + 5000 + i, 2002, "ali");
    chat.run(start + 6000, 3003, "veli");
    const game = bot.db.prepare("INSERT INTO dota_matches (match_id, account_id, at, won) VALUES (?, 1, ?, ?)");
    game.run("1", start + 10_000, 1);
    game.run("2", start + 20_000, 0);
    bot.live.peak = 48;
    const recap = await bot.recap.streamEnded();
    expect(recap?.stats).toMatchObject({ minutes: 135, follows: 2, giftedSubs: 5, kicks: 1200, messages: 5, chatters: 2, dota: { wins: 1, losses: 1 }, peakViewers: 48 });
    const said = posts().join(" ");
    expect(said).toContain("Yayın özeti: 2 sa 15 dk · zirve 48 izleyici · 2 takip · 5 hediye abonelik · 1.200 KICKs · Dota 1G 1M · 5 mesaj, 2 kişi · en çok yazan: ali, veli.");
    expect(said).toContain("Kervan dinlenmeye çekiliyor");
    expect(bot.recap.list()[0]?.stats.kicks).toBe(1200);
  });
});

describe("!top", () => {
  it("shows the KICKs leaderboard for the week, the month or all time", async () => {
    const clock = { t: Date.now() };
    const { bot, posts } = harness(new ScriptAi(), clock);
    await bot.handleChat(chatMessage({ content: "!top", message_id: "t1", senderId: 2002, senderName: "ali" }));
    clock.t += 11_000;
    await bot.handleChat(chatMessage({ content: "!top ay", message_id: "t2", senderId: 3003, senderName: "veli" }));
    clock.t += 11_000;
    await bot.handleChat(chatMessage({ content: "!kicks tüm", message_id: "t3", senderId: 4004, senderName: "can" }));
    expect(posts()).toEqual(["KICKs bu hafta: 1) zengin 2.500 · 2) cömert 900", "KICKs bu ay: 1) ayınZengini 12.000", "KICKs sıralaması (tüm zamanlar) boş. İlk sen ol, tarihe geç."]);
  });
});
