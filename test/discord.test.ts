import { ChannelType, Collection, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import { buildSystemPrompt, type BrainAction, type BrainOutput } from "../src/brain/persona.js";
import { openDatabase } from "../src/db/database.js";
import { discordToSpeech, loudness, monoToDiscord, wav } from "../src/discord/audio.js";
import { activeServer, channelOrder, compact, distance, heardName, peopleAbove, pick, serverSwitch } from "../src/discord/discord.js";
import { DiscordLinks } from "../src/discord/links.js";
import { RecentChat } from "../src/core/recentChat.js";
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
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: "discord_kick", target: "ahmet" }), { discordChannelId: "c1", discordMessageId: null, discordUserId: null });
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

/* eslint-disable @typescript-eslint/no-explicit-any -- a stand-in Discord server with only what the orders touch */
function fakeServer() {
  const channels = new Collection<string, any>();
  const members = new Collection<string, any>();
  const roles = new Collection<string, any>();
  const everyone = { id: "g", name: "@everyone", managed: false, position: 0, permissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), setPermissions: vi.fn(async () => undefined) };
  roles.set("g", everyone);
  const g: any = {
    id: "g",
    name: "Kervan",
    afkChannelId: null,
    afkChannel: null,
    afkTimeout: 300,
    systemChannel: null,
    verificationLevel: 1,
    explicitContentFilter: 0,
    defaultMessageNotifications: 0,
    edit: vi.fn(async () => undefined),
    features: [] as string[],
    rulesChannelId: null,
    publicUpdatesChannelId: null,
    fetchOnboarding: vi.fn(async () => ({ prompts: new Collection(), defaultChannels: new Collection() })),
    editOnboarding: vi.fn(async () => undefined),
    channels: { cache: channels, create: vi.fn() },
    members: { cache: members, me: null },
    roles: { cache: roles, everyone },
  };
  const place = (m: any, id: string | null) => {
    if (m.voice.channelId) channels.get(m.voice.channelId)?.members.delete(m.id);
    m.voice.channelId = id;
    m.voice.channel = id ? channels.get(id) : null;
    if (id) channels.get(id).members.set(m.id, m);
  };
  const channel = (id: string, name: string, type: ChannelType, parentId: string | null = null) => {
    const c: any = {
      id,
      name,
      type,
      parentId,
      rawPosition: channels.size,
      guild: g,
      members: new Collection(),
      isThread: () => false,
      isVoiceBased: () => type === ChannelType.GuildVoice,
      isSendable: () => type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement,
      send: vi.fn(async () => ({ pin: vi.fn(async () => undefined) })),
      availableTags: [] as Array<{ id: string; name: string }>,
      threads: { create: vi.fn(async () => undefined) },
      delete: vi.fn(async () => void channels.delete(id)),
      edit: vi.fn(async () => undefined),
      permissionOverwrites: { cache: new Collection(), edit: vi.fn(async () => undefined) },
    };
    Object.defineProperty(c, "parent", { get: () => (c.parentId ? channels.get(c.parentId) : null) });
    channels.set(id, c);
    return c;
  };
  const member = (id: string, name: string, voiceId: string | null = null) => {
    const m: any = { id, displayName: name, nickname: null, user: { bot: false, username: name.toLowerCase(), globalName: name }, voice: { channelId: null } };
    m.voice.setChannel = vi.fn(async (to: any) => place(m, to?.id ?? null));
    members.set(id, m);
    place(m, voiceId);
    return m;
  };
  const role = (id: string, name: string, rights: bigint = 0n) => {
    const r = { id, name, managed: false, position: roles.size, permissions: new PermissionsBitField(rights), setPermissions: vi.fn(async () => undefined), edit: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    roles.set(id, r);
    return r;
  };
  let made = 0;
  g.channels.create = vi.fn(async (o: { name: string; type: ChannelType; parent?: string }) => channel(`new${++made}`, o.name, o.type, o.parent ?? null));
  return { g, channel, member, role, place };
}

function onServer(bot: CamelBot, server: ReturnType<typeof fakeServer>) {
  vi.spyOn(bot.discord, "guild").mockReturnValue(server.g);
  vi.spyOn(bot.discord, "ownerId").mockReturnValue("king");
  // The King moving between voice channels, as Discord's gateway reports it.
  return (from: string | null, to: string | null) => {
    const state = (id: string | null) => ({ id: "king", channelId: id, channel: id ? server.g.channels.cache.get(id) : null, guild: server.g });
    server.place(server.g.members.cache.get("king"), to);
    (bot.discord as unknown as { onVoiceState(b: unknown, a: unknown): void }).onVoiceState(state(from), state(to));
  };
}

describe("Discord server orders", () => {
  it("deletes a category with its channels after his yes, moving the people in it back to where he came from", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const lobby = s.channel("lobby", "Lobby", ChannelType.GuildVoice);
    const dire = s.channel("dire", "Dire", ChannelType.GuildCategory);
    const chat = s.channel("dchat", "dire-chat", ChannelType.GuildText, "dire");
    const voice = s.channel("dvoice", "Dire Voice", ChannelType.GuildVoice, "dire");
    s.member("king", "Kral", "lobby");
    const friend = s.member("f1", "Falcon", "dvoice");
    const kingMoves = onServer(bot, s);
    kingMoves("lobby", "dvoice");

    const order = action("discord_delete_channel", "dire");
    expect(await bot.discord.check(order, { channels: new Set(), roles: new Set() })).toBeUndefined();
    expect(order.options).toEqual(["dire-chat", "Dire Voice"]);
    const asked = await bot.executor.run([order], {});
    expect(asked[0]).toContain(t("king.describe.discordDeleteCategory", { name: "Dire", n: 2 }));
    expect(dire.delete).not.toHaveBeenCalled();
    await bot.executor.confirm(true);
    expect(friend.voice.channelId).toBe("lobby");
    expect(s.g.members.cache.get("king").voice.channelId).toBe("lobby");
    expect(chat.delete).toHaveBeenCalled();
    expect(voice.delete).toHaveBeenCalled();
    expect(dire.delete).toHaveBeenCalled();
    expect(lobby.delete).not.toHaveBeenCalled();
    expect(s.g.channels.cache.has("dire")).toBe(false);
  });

  it("lets one order make a team category and make it private to the team's role", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const team = s.role("r1", "Radiant");
    onServer(bot, s);
    const checked = await bot.executor.precheck([
      action("discord_create_channel", "category", "Radiant"),
      { ...action("discord_channel_access", "radiant", "private"), options: ["Radiant"] },
      action("discord_rename_channel", "nowhere", "x"),
    ]);
    expect(checked.keep.map((a) => a.type)).toEqual(["discord_create_channel", "discord_channel_access"]);
    expect(checked.problems).toHaveLength(1);

    const cat = s.channel("rad", "Radiant", ChannelType.GuildCategory);
    const inside = s.channel("rv", "Radiant Voice", ChannelType.GuildVoice, "rad");
    expect(await bot.discord.run({ ...action("discord_channel_access", "Radiant", "private"), options: ["Radiant"] }, {})).toBeUndefined();
    for (const c of [cat, inside]) {
      expect(c.permissionOverwrites.edit).toHaveBeenCalledWith(s.g.roles.everyone, { ViewChannel: false }, expect.anything());
      expect(c.permissionOverwrites.edit).toHaveBeenCalledWith(team, expect.objectContaining({ ViewChannel: true, Connect: true }), expect.anything());
    }
  });

  it("changes a channel's topic, category and people limit, and a role's name and colour", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const cat = s.channel("games", "Games", ChannelType.GuildCategory);
    const voice = s.channel("v1", "Oyun 1", ChannelType.GuildVoice);
    const role = s.role("r1", "Dire");
    onServer(bot, s);
    await bot.discord.run({ ...action("discord_edit_channel", "oyun 1"), options: ["category: Games", "limit: 5"] }, {});
    expect(voice.edit).toHaveBeenCalledWith(expect.objectContaining({ parent: cat.id, userLimit: 5, lockPermissions: true }));
    await bot.discord.run({ ...action("discord_edit_role", "dire"), options: ["name: Dire Takımı", "renk: #c0392b"] }, {});
    expect(role.edit).toHaveBeenCalledWith(expect.objectContaining({ name: "Dire Takımı", colors: { primaryColor: "#c0392b" } }));
    const unclear = await bot.discord.run({ ...action("discord_edit_channel", "oyun 1"), options: ["colour: red"] }, {});
    expect(unclear).toContain("colour: red");
  });

  it("follows the King to another voice channel unless he told it to stay", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const lobby = s.channel("lobby", "Lobby", ChannelType.GuildVoice);
    const game = s.channel("game", "Game", ChannelType.GuildVoice);
    const afk = s.channel("afk", "AFK", ChannelType.GuildVoice);
    s.g.afkChannelId = "afk";
    s.member("king", "Kral", "lobby");
    const kingMoves = onServer(bot, s);
    let here: any = lobby;
    vi.spyOn(bot.discord.voice, "current").mockImplementation(() => here);
    const join = vi.spyOn(bot.discord, "join").mockImplementation(async (c, why) => void ((here = c), why));

    kingMoves("lobby", "game");
    expect(join).toHaveBeenLastCalledWith(game, "follow");
    kingMoves("game", "afk");
    expect(join).toHaveBeenCalledTimes(1);
    kingMoves("afk", "game");
    expect(join).toHaveBeenCalledTimes(1); // it was not with him in AFK

    await bot.discord.run(action("discord_stay", null, "on"), {});
    kingMoves("game", "lobby");
    expect(join).toHaveBeenCalledTimes(1);
    expect(afk).toBeTruthy();
  });

  it("lets a Discord moderator call it to their own voice channel, and nothing more", async () => {
    const ai = new EchoAi({ reply: "Geliyorum", actions: [action("discord_join", null), action("discord_ban", "ahmet", "x")] });
    const { bot } = harness(ai);
    const s = fakeServer();
    const modRoom = s.channel("m", "Mod Room", ChannelType.GuildVoice);
    s.channel("lobby", "Lobby", ChannelType.GuildVoice);
    s.member("king", "Kral", "lobby");
    s.member("mod1", "Mod", "m");
    onServer(bot, s);
    vi.spyOn(bot.discord, "context").mockReturnValue('DISCORD SERVER "Kervan"');
    const join = vi.spyOn(bot.discord, "join").mockResolvedValue(undefined);
    const run = vi.spyOn(bot.discord, "run");
    const said: string[] = [];
    const who = { name: "Mod", memoryId: bot.discord.links.personId("mod1", "Mod"), role: "moderator" as const };
    await bot.brain.converse({ text: "camelbot kanalıma gel", who, where: "the Discord text channel #genel", voice: false, recent: [], discordUserId: "mod1" }, async (l) => void said.push(l));
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]![0].type).toBe("discord_join");
    expect(join).toHaveBeenCalledWith(modRoom);
    expect(said).toEqual(["Geliyorum"]);
    expect(ai.inputs.at(-1)).toContain("DISCORD SERVER");
  });

  it("lets links through on Discord while the Kick chat keeps its link rule", () => {
    const { bot } = harness();
    const msg = { message_id: "d1", broadcaster: { user_id: 0, username: "" }, sender: { user_id: 4242, username: "ayse", identity: null }, content: "bak https://clips.example/abc" };
    expect(bot.moderator.judge(msg, "viewer", new RecentChat())?.kind).toBe("link");
    expect(bot.moderator.judge(msg, "viewer", new RecentChat(), { links: false })).toBeUndefined();
  });
});

describe("Discord server settings and rights", () => {
  it("changes a role's rights and the server's settings only after his yes", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const mods = s.role("r1", "Mods", PermissionFlagsBits.ManageMessages);
    s.channel("afk", "Uyuyanlar", ChannelType.GuildVoice);
    s.channel("hos", "hoş-geldin", ChannelType.GuildText);
    onServer(bot, s);
    const rights = { ...action("discord_role_rights", "mods"), options: ["+KickMembers", "+ModerateMembers", "-ManageMessages"] };
    const settings = { ...action("discord_server_settings", null), options: ["afk: uyuyanlar", "afk timeout: 900", "system: hoş geldin", "verification: medium"] };
    const checked = await bot.executor.precheck([rights, settings, { ...action("discord_role_rights", "mods"), options: ["+BeGod"] }]);
    expect(checked.keep).toHaveLength(2);
    expect(checked.problems[0]).toContain("+BeGod");
    const asked = await bot.executor.run(checked.keep, {});
    expect(asked[0]).toContain(t("king.describe.discordRoleRights", { name: "Mods", list: "+KickMembers +ModerateMembers -ManageMessages" }));
    expect(mods.setPermissions).not.toHaveBeenCalled();
    expect(s.g.edit).not.toHaveBeenCalled();
    await bot.executor.confirm(true);
    const given = new PermissionsBitField((mods.setPermissions.mock.calls[0] as unknown[])[0] as PermissionsBitField);
    expect(given.has(PermissionFlagsBits.KickMembers) && given.has(PermissionFlagsBits.ModerateMembers)).toBe(true);
    expect(given.has(PermissionFlagsBits.ManageMessages)).toBe(false);
    expect(s.g.edit).toHaveBeenCalledWith(expect.objectContaining({ afkChannel: "afk", afkTimeout: 900, systemChannel: "hos", verificationLevel: 2 }));
  });

  it("shows CamelBot which channels are private, what each role may do and the server's settings", () => {
    const { bot } = harness();
    const s = fakeServer();
    s.role("r1", "Mods", PermissionFlagsBits.KickMembers | PermissionFlagsBits.ManageMessages);
    s.role("r2", "Kick Sub");
    const secret = s.channel("t1", "yönetim", ChannelType.GuildText);
    secret.permissionOverwrites.cache.set("g", { deny: new PermissionsBitField(PermissionFlagsBits.ViewChannel) });
    s.channel("t2", "genel", ChannelType.GuildText);
    onServer(bot, s);
    (bot.discord as unknown as { state: string }).state = "ready";
    const block = bot.discord.context() ?? "";
    expect(block).toContain("#yönetim (private)");
    expect(block).toContain("Text channels: #yönetim (private), #genel\n");
    expect(block).toContain("Mods [KickMembers, ManageMessages]");
    expect(block).toMatch(/Kick Sub(,|$)/m);
    expect(block).toContain("verification Low");
    expect(block).toContain("AFK channel none after 300 s");
  });
});

describe("Saying yes by voice", () => {
  it("takes a spoken yes with its name and more words, but not a mixed or long one", async () => {
    const ai = new EchoAi({ reply: "Siliyorum", actions: [action("discord_delete_channel", "dire")] });
    const { bot } = harness(ai);
    vi.spyOn(bot.discord, "check").mockResolvedValue(undefined);
    const run = vi.spyOn(bot.discord, "run").mockResolvedValue(undefined);
    const spoken: string[] = [];
    const written: string[] = [];
    const voice = { who: king, where: "Discord voice (the voice channel Dota 2)", voice: true, recent: [], discordUserId: "king", write: async (l: string) => void written.push(l) };
    await bot.brain.converse({ ...voice, text: "camelbot dire'yi sil" }, async (l) => void spoken.push(l));
    expect(written[0]).toContain(t("king.describe.discordDeleteChannel", { name: "dire" }));
    // Spoken: only how many wait (the list is in the chat).
    expect(spoken.at(-1)).toMatch(/1 /);
    expect(spoken.at(-1)).not.toContain("dire");

    await bot.brain.converse({ ...voice, text: "CamelBot, onaylıyorum. Evet. Yapma." }, async (l) => void spoken.push(l));
    expect(run).not.toHaveBeenCalled();
    await bot.brain.converse({ ...voice, text: "evet ama önce bütün rolleri bir gözden geçir sonra kanalları da düzelt" }, async (l) => void spoken.push(l));
    expect(run).not.toHaveBeenCalled();
    expect(ai.inputs.at(-1)).toContain("WAITING FOR HIS YES");
    await bot.brain.converse({ ...voice, text: "CamelBot, evet onaylıyorum, yap artık." }, async (l) => void spoken.push(l));
    expect(run).toHaveBeenCalledOnce();
  });

  it("gives a spoken question three minutes", async () => {
    let now = 1_000_000;
    const { bot } = harness();
    (bot.executor as unknown as { now: () => number }).now = () => now;
    vi.spyOn(bot.discord, "run").mockResolvedValue(undefined);
    await bot.executor.run([action("discord_ban", "ahmet", "x")], {});
    now += 150_000;
    expect(bot.executor.hasPending()).toBe(true);
    now += 40_000;
    expect(bot.executor.hasPending()).toBe(false);
  });
});

describe("Building a whole server", () => {
  it("checks a plan without changing anything, then builds it in order without the AI", async () => {
    const ai = new EchoAi();
    const { bot } = harness(ai);
    const s = fakeServer();
    s.channel("old", "eski-kanal", ChannelType.GuildText);
    onServer(bot, s);
    const plan = [
      action("discord_delete_channel", "eski-kanal"),
      action("discord_create_channel", "category", "📌 START HERE"),
      { ...action("discord_create_channel", "text", "📜・rules"), options: ["START HERE"] },
      { ...action("discord_create_channel", "forum", "🏆・showcase"), options: ["START HERE"] },
      { ...action("discord_edit_channel", "showcase"), options: ["tags: Game, Art, App", "topic: Show what you made"] },
      { ...action("discord_say", "rules", "1. Be kind."), options: ["pin"] },
      action("discord_create_channel", "text", "nowhere-channel"),
      { ...action("discord_create_channel", "text", "lost"), options: ["NO SUCH CATEGORY"] },
    ];
    const dry = await bot.discord.runPlan(plan, false);
    expect(dry.steps.map((x) => x.ok)).toEqual([true, true, true, true, true, true, true, true]);
    expect(s.g.channels.create).not.toHaveBeenCalled();

    const done = await bot.discord.runPlan(plan, true);
    expect(done.steps.filter((x) => !x.ok).map((x) => x.n)).toEqual([8]);
    const byName = (n: string) => [...s.g.channels.cache.values()].find((c: any) => c.name === n);
    expect(byName("eski-kanal")).toBeUndefined();
    expect(byName("📜・rules").parentId).toBe(byName("📌 START HERE").id);
    expect(byName("🏆・showcase").type).toBe(ChannelType.GuildForum);
    expect(byName("🏆・showcase").edit).toHaveBeenCalledWith(expect.objectContaining({ availableTags: [{ name: "Game" }, { name: "Art" }, { name: "App" }], topic: "Show what you made" }));
    expect(byName("📜・rules").send).toHaveBeenCalledWith(expect.objectContaining({ content: "1. Be kind." }));
    expect(ai.inputs).toHaveLength(0);
  });

  it("posts in a forum with a title and its tags", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const games = s.channel("f1", "🎮・games", ChannelType.GuildForum);
    games.availableTags = [{ id: "t1", name: "Released" }, { id: "t2", name: "In testing" }];
    onServer(bot, s);
    await bot.discord.run({ ...action("discord_say", "games", "Survive the horde."), options: ["title: Arcanomaly", "tags: In testing"] }, {});
    expect(games.threads.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Arcanomaly", appliedTags: ["t2"], message: expect.objectContaining({ content: "Survive the horde." }) }));
  });

  it("turns on Community only with a rules and an updates channel, and sets the join screen's question", async () => {
    const { bot } = harness();
    const s = fakeServer();
    s.channel("r", "📜・rules", ChannelType.GuildText);
    s.channel("u", "🛡️・mod-updates", ChannelType.GuildText);
    s.channel("gen", "💬・general", ChannelType.GuildText);
    const pings = s.role("p1", "Stream Pings");
    s.g.verificationLevel = 0;
    onServer(bot, s);
    expect(await bot.discord.run({ ...action("discord_server_settings", null), options: ["community: on"] }, {})).toContain("rules");
    expect(s.g.edit).not.toHaveBeenCalled();
    await bot.discord.run({ ...action("discord_server_settings", null), options: ["rules: rules", "updates: mod-updates", "community: on"] }, {});
    expect(s.g.edit).toHaveBeenCalledWith(expect.objectContaining({ features: ["COMMUNITY"], rulesChannel: "r", publicUpdatesChannel: "u", verificationLevel: 1, explicitContentFilter: 2 }));

    await bot.discord.run({ ...action("discord_onboarding", null, "What brings you here?"), options: ["Kaharamamm's streams -> Stream Pings"] }, {});
    const sent = (s.g.editOnboarding.mock.calls[0] as unknown[])[0] as { prompts: Array<{ title: string; options: Array<{ title: string; roles: string[] }> }>; enabled: boolean; defaultChannels: string[] };
    expect(sent.prompts).toEqual([expect.objectContaining({ title: "What brings you here?", options: [{ title: "Kaharamamm's streams", roles: [pings.id] }] })]);
    expect(sent.enabled).toBe(true);
    expect(sent.defaultChannels).toEqual(["r", "u", "gen"]);
  });
});

describe("Server plans: ids, channel links, role order", () => {
  it("names old channels and roles by id, links <#channel> in a message and moves a role above or below another", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const a = s.channel("111111111111111111", "information", ChannelType.GuildCategory);
    s.channel("222222222222222222", "information", ChannelType.GuildCategory);
    const rules = s.channel("333333333333333333", "📜・rules", ChannelType.GuildText);
    const sub = s.role("444444444444444444", "Kick Sub");
    const mods = s.role("555555555555555555", "Moderator");
    const team = s.role("666666666666666666", "MCVC Team");
    onServer(bot, s);
    await bot.discord.run(action("discord_delete_channel", "222222222222222222"), {});
    expect([...s.g.channels.cache.keys()]).toContain(a.id);
    expect([...s.g.channels.cache.keys()]).not.toContain("222222222222222222");

    await bot.discord.run(action("discord_say", "rules", "Read <#rules> first, then <#nowhere>."), {});
    expect(rules.send).toHaveBeenCalledWith(expect.objectContaining({ content: `Read <#${rules.id}> first, then #nowhere.` }));

    // Kick Sub (position 1) goes below Moderator (2): it moves up to just under it.
    await bot.discord.run({ ...action("discord_edit_role", "Kick Sub"), options: ["position: below Moderator"] }, {});
    expect(sub.edit).toHaveBeenCalledWith(expect.objectContaining({ position: mods.position - 1 }));
    // MCVC Team (3) goes above... itself is refused; below Kick Sub (1) moves it to 1.
    await bot.discord.run({ ...action("discord_edit_role", "MCVC Team"), options: ["position: below Kick Sub"] }, {});
    expect(team.edit).toHaveBeenCalledWith(expect.objectContaining({ position: sub.position }));
    expect(await bot.discord.run({ ...action("discord_edit_role", "777777777777777777"), options: ["mention: on"] }, {})).toBeTruthy();
  });
});

describe("Moving a channel above or below another", () => {
  it("lands right next to the other channel whether it moves up or down", async () => {
    const { bot } = harness();
    const s = fakeServer();
    const [a, b, c] = ["announcements", "rules", "links"].map((n, i) => {
      const ch = s.channel(`c${i}`, n, ChannelType.GuildText);
      ch.position = i;
      return ch;
    });
    onServer(bot, s);
    // announcements (0) below rules (1): rules moves up into 0, so announcements takes 1.
    await bot.discord.run({ ...action("discord_edit_channel", "announcements"), options: ["position: below rules"] }, {});
    expect(a!.edit).toHaveBeenCalledWith(expect.objectContaining({ position: 1 }));
    // links (2) above rules (1): takes rules' place.
    await bot.discord.run({ ...action("discord_edit_channel", "links"), options: ["position: above rules"] }, {});
    expect(c!.edit).toHaveBeenCalledWith(expect.objectContaining({ position: 1 }));
    // rules (1) below links (2): moving down, takes links' place.
    await bot.discord.run({ ...action("discord_edit_channel", "rules"), options: ["position: below links"] }, {});
    expect(b!.edit).toHaveBeenCalledWith(expect.objectContaining({ position: 2 }));
  });
});
