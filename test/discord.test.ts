import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import { buildSystemPrompt, type BrainAction, type BrainOutput } from "../src/brain/persona.js";
import { openDatabase } from "../src/db/database.js";
import { discordToSpeech, loudness, monoToDiscord, wav } from "../src/discord/audio.js";
import { activeServer, channelOrder, compact, distance, heardName, peopleAbove, pick, serverSwitch } from "../src/discord/discord.js";
import { DiscordLinks } from "../src/discord/links.js";
import { t } from "../src/i18n/i18n.js";
import { settingsSchema } from "../src/settings/settings.js";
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

function harness(ai = new EchoAi()) {
  let n = 0;
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `s-${++n}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [{ broadcaster_user_id: 1001, slug: "mcvckaharamamm", stream_title: "x" }] }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.tokens.save({ account: "bot", userId: 9009, username: "CamelBot", accessToken: "BT", refreshToken: "BR", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  return { bot, ai, posts };
}

const action = (type: BrainAction["type"], target: string | null, text: string | null = null, minutes: number | null = null): BrainAction => ({ type, target, text, minutes, options: null });
const king = { name: "Kral", memoryId: 1001, role: "patron" as const };

describe("Discord sound", () => {
  it("turns ElevenLabs' 24 kHz mono into Discord's 48 kHz stereo and back to 16 kHz mono for speech to text", () => {
    const mono = Buffer.alloc(2400 * 2); // 0.1 s
    for (let i = 0; i < 2400; i++) mono.writeInt16LE(i % 2 ? 1000 : -1000, i * 2);
    const discord = monoToDiscord(mono);
    expect(discord.length).toBe(4800 * 4); // 0.1 s at 48 kHz, two channels
    expect(discord.readInt16LE(0)).toBe(discord.readInt16LE(2)); // both sides the same
    const speech = discordToSpeech(discord);
    expect(speech.length).toBe(1600 * 2); // 0.1 s at 16 kHz
    const file = wav(speech);
    expect(file.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(file.readUInt32LE(24)).toBe(16_000);
    expect(file.length).toBe(44 + speech.length);
    expect(loudness(Buffer.alloc(100))).toBe(0);
    expect(loudness(mono)).toBeCloseTo(1000, 0);
  });
});

describe("Discord names", () => {
  it("finds people and channels the way the King says them", () => {
    const members = [{ n: "Ahmet Yılmaz" }, { n: "ahmo" }, { n: "🔊 Oyun-1" }];
    expect(pick(members, "ahmo", (m) => [m.n])?.n).toBe("ahmo");
    expect(pick(members, "@ahmet", (m) => [m.n])?.n).toBe("Ahmet Yılmaz");
    expect(pick(members, "oyun 1", (m) => [m.n])?.n).toBe("🔊 Oyun-1");
    expect(pick(members, "zz", (m) => [m.n])).toBeUndefined();
    expect(compact("Şeker #Çay-2")).toBe("sekercay2");
  });

  it("hears its name even when speech to text spells it a little wrong", () => {
    expect(distance("camelbot", "kamelbot")).toBe(1);
    expect(heardName("Kamel bot, beni Oyun 2'ye taşı", "CamelBot")).toBe(true);
    expect(heardName("camelbot nasılsın", "CamelBot")).toBe(true);
    expect(heardName("bugün maç kaçta", "CamelBot")).toBe(false);
  });
});

describe("Discord servers", () => {
  const servers = [
    { id: "1", ownerId: "9", joinedAt: 300 },
    { id: "2", ownerId: "7", joinedAt: 100 },
    { id: "3", ownerId: "8", joinedAt: 200 },
  ];

  it("is active on the picked server, else its only one, the King's, or the first it joined", () => {
    expect(activeServer(servers, "3", "7")?.id).toBe("3");
    expect(activeServer([servers[0]!], "", null)?.id).toBe("1");
    expect(activeServer(servers, "", "9")?.id).toBe("1");
    expect(activeServer(servers, "", null)?.id).toBe("2");
    // Removed from the picked server: it does not go silent.
    expect(activeServer(servers, "5", "8")?.id).toBe("3");
    expect(activeServer([], "", null)).toBeNull();
  });

  it("keeps each server's live channel, ping and sub role for when it is picked again", () => {
    const s = settingsSchema.shape.discord.parse({ guildId: "1", notify: { enabled: true, channelId: "11", mention: "55" }, subRoleId: "66" });
    const toB = serverSwitch(s, "1", "2");
    expect(toB).toMatchObject({ guildId: "2", notify: { enabled: true, channelId: "", mention: "" }, subRoleId: "" });
    expect(toB.saved?.["1"]).toEqual({ channelId: "11", mention: "55", subRoleId: "66" });
    const onB = settingsSchema.shape.discord.parse({ ...s, ...toB, notify: { ...toB.notify, channelId: "22", mention: "here" } });
    const backToA = serverSwitch(onB, "2", "1");
    expect(backToA).toMatchObject({ guildId: "1", notify: { channelId: "11", mention: "55" }, subRoleId: "66" });
    expect(backToA.saved?.["2"]).toEqual({ channelId: "22", mention: "here", subRoleId: "" });
    // @everyone and @here carry over to a server seen for the first time.
    expect(serverSwitch(onB, "2", "3").notify?.mention).toBe("here");
  });

  it("lists channels the way Discord shows them, category by category", () => {
    const channels = [
      { n: "Camel GO [2]", id: "15", category: 3, voice: true, place: 9 },
      { n: "CamelG [1]", id: "12", category: 4, voice: true, place: 2 },
      { n: "Camel GO [1]", id: "11", category: 3, voice: true, place: 8 },
      { n: "lobi", id: "9", category: null, voice: true, place: 30 },
      { n: "go-chat", id: "100", category: 3, voice: false, place: 40 },
    ];
    expect(channels.sort(channelOrder).map((c) => c.n)).toEqual(["lobi", "go-chat", "Camel GO [1]", "Camel GO [2]", "CamelG [1]"]);
  });

  it("names the people whose role is at or above CamelBot's, but not the King or the owner", () => {
    const members = [
      { id: "k", name: "Kral", top: 15 },
      { id: "me", name: "CamelBot", top: 14 },
      { id: "a", name: "Ahmet", top: 12 },
      { id: "o", name: "Owner", top: 20 },
      { id: "b", name: "Ayşe", top: 14 },
    ];
    expect(peopleAbove(members, { id: "me", top: 14 }, ["k", "o"])).toEqual(["Ayşe"]);
    expect(peopleAbove(members.slice(0, 3), { id: "me", top: 14 }, ["k", null])).toEqual([]);
  });
});

describe("Discord links and Kick subs", () => {
  it("gives unlinked Discord people their own memory number and linked ones their Kick one", () => {
    let now = 1_000_000;
    const links = new DiscordLinks(openDatabase(":memory:"), () => now);
    const a = links.personId("111", "Ahmet");
    const b = links.personId("222", "Mehmet");
    expect(a).toBeLessThan(0);
    expect(b).toBeLessThan(a);
    expect(links.personId("111", "Ahmet")).toBe(a);
    const code = links.newCode("111", "Ahmet");
    expect(code).toMatch(/^\d{6}$/);
    expect(links.redeem("000000")).toBeNull();
    expect(links.redeem(code)).toEqual({ discordId: "111", name: "Ahmet" });
    expect(links.redeem(code)).toBeNull(); // once
    links.link("111", "Ahmet", 3003, "ahmet");
    expect(links.personId("111", "Ahmet")).toBe(3003);
    const old = links.newCode("222", "Mehmet");
    now += 11 * 60_000;
    expect(links.redeem(old)).toBeNull(); // ten minutes
    expect(links.unlink("111")?.kickUsername).toBe("ahmet");
    expect(links.all()).toEqual([]);
  });

  it("knows who subscribes from sub events and the badge in chat", () => {
    let now = 5_000_000;
    const links = new DiscordLinks(openDatabase(":memory:"), () => now);
    expect(links.isSub(1)).toBe(false);
    expect(links.sawChat(1, "a", true)).toBe(true);
    expect(links.isSub(1)).toBe(true);
    now += 1000;
    expect(links.sawChat(1, "a", false)).toBe(true); // the badge is gone: the sub ended
    expect(links.isSub(1)).toBe(false);
    links.subEvent(2, "b", now + 60_000);
    expect(links.isSub(2)).toBe(true);
    now += 120_000;
    expect(links.isSub(2)).toBe(false);
  });
});

describe("Discord conversations and orders", () => {
  it("holds the King's Discord kick for his yes, then runs it where he gave it", async () => {
    const ai = new EchoAi({ reply: "Atıyorum", actions: [action("discord_kick", "ahmet", "spam")] });
    const { bot } = harness(ai);
    const check = vi.spyOn(bot.discord, "check").mockResolvedValue(undefined);
    const run = vi.spyOn(bot.discord, "run").mockResolvedValue(undefined);
    const said: string[] = [];
    const conversation = { who: king, where: "the Discord text channel #genel", voice: false, recent: [], channelId: "c1" };
    await bot.brain.converse({ ...conversation, text: "camelbot ahmeti discorddan at" }, async (l) => void said.push(l));
    expect(check).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    expect(said[0]).toBe("Atıyorum");
    expect(said[1]).toContain(t("king.describe.discordKick", { name: "ahmet" }));
    await bot.brain.converse({ ...conversation, text: t("king.word.yes") }, async (l) => void said.push(l));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: "discord_kick", target: "ahmet" }), { discordChannelId: "c1", discordMessageId: null });
  });

  it("says why instead of pretending when the person is not on the server", async () => {
    const ai = new EchoAi({ reply: "Taşıyorum", actions: [action("discord_move", "kimse", "Oyun 1")] });
    const { bot } = harness(ai);
    vi.spyOn(bot.discord, "check").mockResolvedValue("not there");
    const run = vi.spyOn(bot.discord, "run").mockResolvedValue(undefined);
    const said: string[] = [];
    await bot.brain.converse({ text: "camelbot kimseyi taşı", who: king, where: "Discord voice", voice: true, recent: [] }, async (l) => void said.push(l));
    expect(said).toEqual(["not there"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("answers anyone on Discord but runs no orders for them", async () => {
    const ai = new EchoAi({ reply: "Selam", actions: [action("discord_ban", "kral", "x")] });
    const { bot } = harness(ai);
    const run = vi.spyOn(bot.discord, "run").mockResolvedValue(undefined);
    const said: string[] = [];
    const id = bot.discord.links.personId("777", "Ayşe");
    await bot.brain.converse({ text: "camelbot selam", who: { name: "Ayşe", memoryId: id, role: "viewer" }, where: "the Discord text channel #genel", voice: false, recent: ["Ayşe: hey"] }, async (l) => void said.push(l));
    expect(said).toEqual(["Selam"]);
    expect(run).not.toHaveBeenCalled();
    expect(ai.inputs.at(-1)).toContain("WHERE: the Discord text channel #genel");
    expect(ai.inputs.at(-1)).not.toContain("DISCORD SERVER");
  });

  it("shows the King the Discord server when he orders from Kick chat", async () => {
    const ai = new EchoAi({ reply: "Tamam" });
    const { bot } = harness(ai);
    vi.spyOn(bot.discord, "serverName").mockReturnValue("Kervan");
    vi.spyOn(bot.discord, "context").mockReturnValue('DISCORD SERVER "Kervan" (you: not in a voice channel; listening on):');
    await bot.handleChat(chatMessage({ content: "camelbot ahmeti kanalıma taşı", message_id: "k1", senderId: 1001, senderName: "mcvckaharamamm", badges: ["broadcaster"] }));
    expect(ai.inputs.at(-1)).toContain("WHERE: the Kick chat");
    expect(ai.inputs.at(-1)).toContain('DISCORD SERVER "Kervan"');
  });

  it("knows the Discord orders only while it is on a Discord server", () => {
    const base = { language: "tr", about: "", yes: "evet" };
    expect(buildSystemPrompt("CamelBot", "kanal", undefined, base)).not.toContain("discord_move");
    const withDiscord = buildSystemPrompt("CamelBot", "kanal", undefined, { ...base, discord: "Kervan" });
    expect(withDiscord).toContain("discord_move");
    expect(withDiscord).toContain('Discord server "Kervan"');
  });

  it("links a Kick account with the code from /link and notes the sub badge", async () => {
    const { bot, posts } = harness();
    const code = bot.discord.links.newCode("555", "Ahmet");
    await bot.handleChat(chatMessage({ content: "!bağla 123", message_id: "l1", senderId: 3003, senderName: "ahmet", badges: ["subscriber"] }));
    expect(posts().at(-1)).toBe(t("discord.link.bad", { user: "ahmet" }));
    await bot.handleChat(chatMessage({ content: `!link ${code}`, message_id: "l2", senderId: 3003, senderName: "ahmet", badges: ["subscriber"] }));
    expect(posts().at(-1)).toBe(t("discord.link.done", { user: "ahmet", discord: "Ahmet" }));
    expect(bot.discord.links.byKick(3003)?.discordId).toBe("555");
    expect(bot.discord.links.isSub(3003)).toBe(true);
  });

  it("says Discord is not set up when there is no bot yet", async () => {
    const { bot } = harness();
    const line = await bot.discord.run(action("discord_leave", null), {});
    expect(line).toBe(t("king.notSetUp", { address: line?.split(",")[0] ?? "", what: t("king.feature.discord") }));
    const res = await bot.privateServer.inject({ method: "GET", url: "/api/discord", headers: { host: "localhost:3000" } });
    expect(res.json()).toMatchObject({ state: "off", configured: false, servers: [], server: null });
  });
});
