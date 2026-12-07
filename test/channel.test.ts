import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { similarity, slugCandidates, slugOf } from "../src/kick/otherChannels.js";
import { silentLogger } from "../src/logger.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();

class EchoAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  readonly inputs: string[] = [];
  constructor(public out: Partial<BrainOutput> = {}) {}
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    this.inputs.push(req.input);
    const full: BrainOutput = { reply: "tamam", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null, ...this.out };
    return { data: req.schema.parse(full), model: "claude-opus-5-5", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

const CHANNELS = [
  { broadcaster_user_id: 1001, slug: "mcvckaharamamm", stream_title: "Immortal yolu", channel_description: "Develerin Kralı. Discord: discord.gg/kervan", category: { id: 9, name: "Dota 2" }, active_subscribers_count: 150, active_gifted_subscribers_count: 30, canceled_subscribers_count: 25, stream: { is_live: true, viewer_count: 48, key: "super-secret-stream-key", url: "rtmps://stream.kick.com/secret", custom_tags: ["türkçe", "dota"], language: "tr" } },
  { broadcaster_user_id: 5005, slug: "falcondoto", stream_title: "x" },
  { broadcaster_user_id: 6006, slug: "falcontv", stream_title: "y" },
];

function harness(ai = new EchoAi(), withBot = true) {
  let n = 0;
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `s-${++n}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, (c) => {
      const slugs = c.url.searchParams.getAll("slug");
      return json({ data: slugs.length ? CHANNELS.filter((ch) => slugs.includes(ch.slug)) : [CHANNELS[0]] });
    })
    .on("GET", `${API}/channels/rewards`, () => json({ data: [{ id: "r1", title: "Su iç", cost: 500, is_enabled: true }, { id: "r2", title: "Kapalı", cost: 9, is_enabled: false }] }))
    .on("GET", `${API}/kicks/leaderboard`, () => json({ data: { week: [{ user_id: 1, username: "zengin", gifted_amount: 2500, rank: 1 }], month: [], lifetime: [{ user_id: 1, username: "zengin", gifted_amount: 9000, rank: 1 }] } }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  if (withBot) bot.tokens.save({ account: "bot", userId: 9009, username: "CamelBot", accessToken: "BT", refreshToken: "BR", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  bot.live.startedAt = Date.now() - 3_600_000;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => ({ ...(JSON.parse(c.body) as { content: string; broadcaster_user_id?: number }), bearer: c.headers.get("authorization") }));
  return { bot, fake, ai, posts };
}

const king = (content: string, id: string) => chatMessage({ content, message_id: id, senderId: 1001, senderName: "mcvckaharamamm", badges: ["broadcaster"] });

describe("posting in another channel", () => {
  it("reads channel names the way Kick writes them and tries close variants", () => {
    expect(slugOf("@FalconDoto")).toBe("falcondoto");
    expect(slugOf("https://kick.com/Falcon_Doto/videos")).toBe("falcon_doto");
    expect(slugOf("Şeytan Çocuk")).toBe("seytancocuk");
    expect(slugCandidates("falcon", ["FalconDoto", "unrelated"])).toEqual(expect.arrayContaining(["falcon", "falcontv", "falcondoto"]));
    expect(slugCandidates("falcon", ["FalconDoto", "unrelated"])).not.toContain("unrelated");
    expect(slugCandidates("Falcon_Doto", [])).toEqual(expect.arrayContaining(["falcon_doto", "falcondoto"]));
    expect(similarity("falcondoto", "falcondota")).toBeGreaterThan(0.85);
  });

  it("goes to the exact channel and says it as CamelBot", async () => {
    const ai = new EchoAi({ reply: "Hemen Kralım.", actions: [{ type: "say_in_channel", target: "falcondoto", text: "Selam falcondoto, Kral'ın selamı var!", minutes: null, options: null }] });
    const { bot, posts } = harness(ai);
    await bot.handleChat(king("camelbot falcondoto kanalına git selam ver", "o1"));
    await vi.waitFor(() => expect(posts().some((p) => p.broadcaster_user_id === 5005)).toBe(true));
    const there = posts().find((p) => p.broadcaster_user_id === 5005)!;
    expect(there).toMatchObject({ content: "Selam falcondoto, Kral'ın selamı var!", type: "user" });
    expect(there.bearer).toBe("Bearer BT");
    expect(posts().map((p) => p.content)).toContain("Kralım, kick.com/falcondoto kanalına yazdım.");
  });

  it("takes the closest channel when the name is not exact, and refuses without a CamelBot account", async () => {
    const { bot, posts } = harness();
    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (5005, 'FalconDoto', 1, 1, 3)").run();
    expect(await bot.sayInChannel("falcon doto", "selam")).toBe("Kralım, kick.com/falcondoto kanalına yazdım.");
    expect(await bot.sayInChannel("falkon", "selam")).toMatch(/^Kralım, kick\.com\/falcon(doto|tv) kanalına yazdım \(en yakın eşleşme\)\.$/);
    expect(await bot.sayInChannel("hiçyokböylebiri", "selam")).toBe('Kralım, "hiçyokböylebiri" diye ya da ona yakın bir kanal bulamadım.');
    expect(await bot.sayInChannel("mcvckaharamamm", "buradayım")).toBe("Kralım, o zaten bizim kanal; buraya yazdım.");
    expect(posts().filter((p) => p.broadcaster_user_id !== 5005 && p.broadcaster_user_id !== 6006).map((p) => p.content)).toContain("buradayım");

    const noBot = harness(new EchoAi(), false);
    expect(await noBot.bot.sayInChannel("falcondoto", "selam")).toMatch(/ayrı CamelBot hesabı gerekiyor/);
    expect(noBot.posts()).toEqual([]);
  });
});

describe("channel knowledge", () => {
  it("knows the King's channel, never the stream key, and only adds it when asked about the channel", async () => {
    const ai = new EchoAi();
    const { bot } = harness(ai);
    const event = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: `${type}-${Math.random()}`, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
    await event("channel.followed", { follower: { username: "yeniTakipci" } });
    await event("channel.subscription.gifts", { gifter: { username: "cömert" }, giftees: [{}, {}] });
    bot.customCommands.set("discord", "discord.gg/kervan", "you");
    await bot.channelInfo.refresh();
    const text = bot.channelInfo.text();
    expect(text).toContain("CHANNEL kick.com/mcvckaharamamm");
    expect(text).toContain("About: Develerin Kralı. Discord: discord.gg/kervan");
    expect(text).toContain("Subscribers: 150 active (30 of them gifted), 25 canceled.");
    expect(text).toContain("KICKs leaderboard (Kick): this week zengin 2,500");
    expect(text).toContain('Channel-point rewards: "Su iç" 500.');
    expect(text).toContain("Latest followers: yeniTakipci.");
    expect(text).toContain("Top sub gifters (30 days): cömert 2.");
    expect(text).toContain("!discord → discord.gg/kervan");
    expect(text).not.toMatch(/super-secret|rtmps/);

    await bot.handleChat(chatMessage({ content: "camelbot kaç abone var kanalda?", message_id: "c1", senderId: 2002, senderName: "ali" }));
    expect(ai.inputs.at(-1)).toContain("Subscribers: 150 active");
    await bot.handleChat(chatMessage({ content: "camelbot invoker nasıl oynanır", message_id: "c2", senderId: 3003, senderName: "veli" }));
    expect(ai.inputs.at(-1)).not.toContain("CHANNEL kick.com");
    const res = await bot.privateServer.inject({ method: "GET", url: "/api/channel/info", headers: { host: "localhost:3000" } });
    expect((res.json() as { text: string }).text).not.toContain("secret");
  });
});

describe("emotes", () => {
  it("adds the emote Claude picked, and keeps emote codes out of the stream title", async () => {
    const ai = new EchoAi({ reply: "Hemen Kralım.", emote: "KEKW", actions: [{ type: "set_title", target: null, text: "[emote:37226:KEKW] atan adam", minutes: null, options: null }] });
    const { bot, fake, posts } = harness(ai);
    fake.on("PATCH", `${API}/channels`, () => new Response(null, { status: 204 }));
    await bot.handleChat(king("camelbot yayın başlığını [emote:37226:KEKW] atan adam yap", "e1"));
    await vi.waitFor(() => expect(fake.callsTo("PATCH", `${API}/channels`)).toHaveLength(1));
    expect(JSON.parse(fake.callsTo("PATCH", `${API}/channels`)[0]!.body)).toEqual({ stream_title: "KEKW atan adam" });
    expect(posts().map((p) => p.content)).toContain("Hemen Kralım. [emote:37226:KEKW]");

    ai.out = { reply: "Olur.", emote: "BöyleBirEmoteYok" };
    await bot.handleChat(chatMessage({ content: "camelbot selam", message_id: "e2", senderId: 2002, senderName: "ali" }));
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain("Olur."));
  });
});

describe("moderator tools through CamelBot's kick.com login", () => {
  it("switches chat modes, clears chat and runs a gamba from the King's orders", async () => {
    const ai = new EchoAi();
    const { bot, posts } = harness(ai);
    const mode = vi.spyOn(bot.site, "setChatMode").mockResolvedValue();
    const clear = vi.spyOn(bot.site, "clearChat").mockResolvedValue();
    const create = vi.spyOn(bot.site, "createPrediction").mockResolvedValue();
    const latest = vi.spyOn(bot.site, "latestPrediction").mockResolvedValue({ id: "p1", title: "Kazanır mıyız?", state: "ACTIVE", outcomes: [{ id: "o1", title: "Evet" }, { id: "o2", title: "Hayır" }] });
    const update = vi.spyOn(bot.site, "updatePrediction").mockResolvedValue();
    const order = async (actions: BrainOutput["actions"], id: string) => {
      ai.out = { reply: "Emredersiniz Kralım.", actions };
      await bot.handleChat(king(`camelbot ${id}`, id));
    };
    const act = (type: BrainOutput["actions"][number]["type"], over: Partial<BrainOutput["actions"][number]> = {}) => ({ type, target: null, text: null, minutes: null, options: null, ...over });

    await order([act("chat_mode", { target: "emotes", text: "on" })], "m1");
    expect(mode).toHaveBeenLastCalledWith("emotes", true, null);
    await order([act("chat_mode", { target: "slow", text: "on", minutes: 15 })], "m2");
    expect(mode).toHaveBeenLastCalledWith("slow", true, 15);
    await order([act("chat_mode", { target: "takipçi", text: "off" })], "m3");
    expect(mode).toHaveBeenLastCalledWith("followers", false, null);
    await order([act("clear_chat")], "m4");
    expect(clear).toHaveBeenCalledOnce();
    await order([act("start_prediction", { text: "Bu maçı [emote:37226:KEKW] kazanır mıyız?", options: ["Evet", "Hayır"], minutes: 3 })], "m5");
    expect(create).toHaveBeenLastCalledWith("Bu maçı KEKW kazanır mıyız?", ["Evet", "Hayır"], 3);
    await order([act("end_prediction", { target: "evet" })], "m6");
    expect(update).toHaveBeenLastCalledWith("p1", { state: "RESOLVED", winning_outcome_id: "o1" });
    await order([act("end_prediction", { text: "cancel" })], "m7");
    expect(update).toHaveBeenLastCalledWith("p1", { state: "CANCELLED" });
    await order([act("end_prediction", { target: "belki" })], "m8");
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain('Kralım, "belki" seçeneklerde yok (Evet / Hayır).'));
    latest.mockResolvedValue(null);
    await order([act("end_prediction", { target: "evet" })], "m9");
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain("Kralım, şu an açık bir gamba yok."));
    mode.mockRejectedValue(new (await import("../src/kick/site.js")).SiteError("CamelBot's kick.com login has expired; log it in again in Settings → System → Mod tools."));
    await order([act("chat_mode", { target: "subs", text: "on" })], "m10");
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain("Kralım, olmadı: CamelBot's kick.com login has expired; log it in again in Settings → System → Mod tools."));
  });

  it("runs Kick's own polls, pins and unpins, deletes a user's messages and sets the 18+ label", async () => {
    const ai = new EchoAi();
    const { bot, fake, posts } = harness(ai);
    fake.on("DELETE", `${API}/chat/`, () => new Response(null, { status: 204 }));
    vi.spyOn(bot.site, "configured").mockReturnValue(true);
    const poll = vi.spyOn(bot.site, "createPoll").mockResolvedValue();
    vi.spyOn(bot.site, "currentPoll").mockResolvedValue({ title: "Hangi hero?" });
    const delPoll = vi.spyOn(bot.site, "deletePoll").mockResolvedValue();
    const msg = (id: string, userId: number, username: string, content: string) => ({ id, content, created_at: "2026-12-02T15:00:00Z", sender: { id: userId, username, slug: username.toLowerCase() } });
    vi.spyOn(bot.site, "userMessages").mockImplementation(async (userId) =>
      userId === 9009 ? fake.callsTo("POST", `${API}/chat`).map((c, i) => msg(`s-${i + 1}`, 9009, "CamelBot", (JSON.parse(c.body) as { content: string }).content)).reverse() : userId === 2002 ? [msg("k2", 2002, "ali", "son mesaj")] : [],
    );
    const pin = vi.spyOn(bot.site, "pinMessage").mockResolvedValue();
    const unpin = vi.spyOn(bot.site, "unpinMessage").mockResolvedValue();
    const mature = vi.spyOn(bot.site, "setMature").mockResolvedValue();
    const order = async (actions: BrainOutput["actions"], id: string) => {
      ai.out = { reply: "Emredersiniz Kralım.", actions };
      await bot.handleChat(king(`camelbot ${id}`, id));
    };
    const act = (type: BrainOutput["actions"][number]["type"], over: Partial<BrainOutput["actions"][number]> = {}) => ({ type, target: null, text: null, minutes: null, options: null, ...over });
    await bot.handleChat(chatMessage({ content: "selam", message_id: "a1", senderId: 2002, senderName: "ali" }));
    await bot.handleChat(chatMessage({ content: "spam spam", message_id: "a2", senderId: 2002, senderName: "ali" }));
    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (3003, 'veli', 1, 1, 0)").run();

    // Up to 5 minutes: Kick's own poll. Longer: CamelBot's chat poll; ending it ends that one first.
    await order([act("start_poll", { text: "Hangi hero?", options: ["Pudge", "Invoker", "Meepo"], minutes: 3 })], "p1");
    expect(poll).toHaveBeenLastCalledWith("Hangi hero?", ["Pudge", "Invoker", "Meepo"], 180);
    await order([act("start_poll", { text: "Akşam ne oynayalım?", options: ["Dota", "CS"], minutes: 10 })], "p2");
    await vi.waitFor(() => expect(posts().some((p) => p.content.startsWith("Anket: Akşam ne oynayalım?"))).toBe(true));
    expect(poll).toHaveBeenCalledOnce();
    await order([act("end_poll")], "p3");
    await vi.waitFor(() => expect(posts().some((p) => p.content.startsWith("Anket bitti"))).toBe(true));
    expect(delPoll).not.toHaveBeenCalled();
    await order([act("end_poll")], "p4");
    expect(delPoll).toHaveBeenCalledOnce();

    // Deleting: the user's latest messages from the chat log, newest first; none left = says so.
    await order([act("delete_messages", { target: "ali", minutes: 2 })], "d1");
    await vi.waitFor(() => expect(fake.callsTo("DELETE", `${API}/chat/`).map((c) => c.url.pathname.split("/").pop())).toEqual(["a2", "a1"]));
    expect(bot.db.prepare("SELECT action FROM mod_log WHERE username = 'ali'").get()).toEqual({ action: "2 messages deleted" });
    await order([act("delete_messages", { target: "veli" })], "d2");
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain("Kralım, veli adlı kişinin silinecek mesajı yok."));

    // Pinning someone's latest message, or CamelBot's own announcement; then unpinning.
    await order([act("pin_message", { target: "ali" })], "n1");
    expect(pin).toHaveBeenLastCalledWith(expect.objectContaining({ id: "k2" }), 1200);
    await order([act("pin_message", { text: "Turnuva 20:00'de!", minutes: 5 })], "n2");
    await vi.waitFor(() => expect(pin).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(pin.mock.calls[1]).toEqual([expect.objectContaining({ content: "Turnuva 20:00'de!", sender: expect.objectContaining({ id: 9009 }) }), 300]);
    await order([act("pin_message", { target: "veli" })], "n3");
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain("Kralım, veli bu kanalda yakın zamanda yazmamış."));
    await order([act("unpin_message")], "n4");
    expect(unpin).toHaveBeenCalledOnce();

    await order([act("set_mature", { text: "on" })], "x1");
    expect(mature).toHaveBeenLastCalledWith(true);
    await order([act("set_mature", { text: "kapat" })], "x2");
    expect(mature).toHaveBeenLastCalledWith(false);
  });

  it("says at once when the person to ban is unknown, and keeps timeouts within Kick's 7 days", async () => {
    const ai = new EchoAi({ reply: "Emredersiniz Kralım.", actions: [{ type: "ban", target: "yokboylebiri", text: null, minutes: null, options: null }] });
    const { bot, posts } = harness(ai);
    await bot.handleChat(king("camelbot yokboylebiri'yi banla", "u1"));
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toContain("Kralım, yokboylebiri adında birini bulamadım."));
    expect(posts().some((p) => p.content.startsWith("Onay gerekiyor"))).toBe(false);
    expect(posts().map((p) => p.content)).not.toContain("Emredersiniz Kralım.");
    expect(bot.executor.hasPending()).toBe(false);

    bot.db.prepare("INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (2002, 'ali', 1, 1, 1)").run();
    ai.out = { reply: "Tamam.", actions: [{ type: "timeout", target: "ali", text: null, minutes: 43_200, options: null }] };
    await bot.handleChat(king("camelbot ali'ye 30 gün timeout", "u2"));
    await vi.waitFor(() => expect(bot.executor.pendingSummary()).toBe("ali 10080 dakika susturulacak"));
    await bot.handleChat(king("iptal", "u3"));

    ai.out = { reply: "Siliyorum Kralım.", actions: [{ type: "remove_command", target: "yokkomut", text: null, minutes: null, options: null }, { type: "remove_timer", target: "99", text: null, minutes: null, options: null }] };
    await bot.handleChat(king("camelbot !yokkomut ve 99 numaralı zamanlayıcıyı sil", "u4"));
    await vi.waitFor(() => expect(posts().map((p) => p.content)).toEqual(expect.arrayContaining(["Kralım, !yokkomut diye bir komut yok.", "Kralım, #99 numaralı zamanlayıcı yok."])));
    expect(posts().map((p) => p.content)).not.toContain("Siliyorum Kralım.");
    expect(bot.executor.hasPending()).toBe(false);
  });

  it("sends Kick's flat chat-mode fields and refuses to report a change Kick did not make", async () => {
    const { bot } = harness();
    const site = bot.site as unknown as { call: (m: string, p: string, b?: unknown) => Promise<unknown> };
    const sent: unknown[] = [];
    let answer: Record<string, unknown> = {};
    vi.spyOn(site, "call").mockImplementation(async (_m, _p, body) => {
      sent.push(body);
      return { data: { settings: answer } };
    });
    answer = { slow_mode: true };
    await bot.site.setChatMode("slow", true, 5);
    answer = { followers_mode: true };
    await bot.site.setChatMode("followers", true, 10);
    answer = { emotes_mode: false };
    await bot.site.setChatMode("emotes", false);
    answer = { subscribers_mode: true };
    await bot.site.setChatMode("subs", true);
    expect(sent).toEqual([{ slow_mode: true, message_interval: 5 }, { followers_mode: true, following_min_duration: 10 }, { emotes_mode: false }, { subscribers_mode: true }]);
    answer = { emotes_mode: false };
    await expect(bot.site.setChatMode("emotes", true)).rejects.toThrow(/did not apply/);
  });

  it("says plainly when CamelBot is not logged in to kick.com", async () => {
    const { bot } = harness();
    expect(bot.site.configured()).toBe(false);
    await expect(bot.site.clearChat()).rejects.toThrow(/not logged in to kick\.com/);
  });
});
