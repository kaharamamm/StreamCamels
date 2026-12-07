import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { parseGsi } from "../src/dota/gsi.js";
import { parseAccountId, rankText, toSteam64, vanityName } from "../src/dota/ids.js";
import { silentLogger } from "../src/logger.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();
const OD = "https://api.opendota.com/api";
const STEAM = "https://api.steampowered.com";
const MAIN = 98765432;
const SMURF = 87654321;
const FALCON = 123456789;

class EchoAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  readonly seen: string[] = [];
  constructor(public next: (req: AiRequest<unknown>) => Partial<BrainOutput> = () => ({})) {}
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    this.seen.push(req.input);
    const full: BrainOutput = { reply: "efendim", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null, ...this.next(req as AiRequest<unknown>) };
    return { data: req.schema.parse(full), model: "claude-opus-5-5", usage: { inputTokens: 500, outputTokens: 30, cacheReadTokens: 2800, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function harness(ai = new EchoAi()) {
  let n = 0;
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `sent-${++n}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [{ broadcaster_user_id: 1001, slug: "mcvckaharamamm", stream_title: "x", category: { id: 9, name: "Dota 2" }, stream: { is_live: true, viewer_count: 5 } }] }))
    .on("GET", `${OD}/constants/heroes`, () => json({ "2": { id: 2, name: "npc_dota_hero_axe", localized_name: "Axe" }, "74": { id: 74, name: "npc_dota_hero_invoker", localized_name: "Invoker" } }))
    .on("GET", `${OD}/players/`, () => json([]));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false, rng: () => 0 });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  bot.live.startedAt = Date.now() - 3_600_000;
  bot.settings.update("dota", {
    accounts: [
      { id: MAIN, name: "MAIN" },
      { id: SMURF, name: "SMURF" },
    ],
    friends: [{ id: FALCON, name: "FALCON", nickname: "Barış" }],
    reactions: "lines",
  });
  const sent = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  return { bot, fake, ai, sent };
}

const local = { host: "localhost:3000", "x-camelbot": "panel" };

function game(token: string, o: Partial<{ account: number; match: string; state: string; t: number; k: number; d: number; a: number; streak: number; win: string; activity: string; events: unknown[] }> = {}) {
  return {
    auth: { token },
    provider: { name: "Dota 2", appid: 570 },
    map: { matchid: o.match ?? "8000000001", game_state: o.state ?? "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS", game_time: o.t ?? 600, win_team: o.win ?? "none" },
    player: {
      steamid: toSteam64(o.account ?? MAIN),
      name: "camel",
      activity: o.activity ?? "playing",
      kills: o.k ?? 0,
      deaths: o.d ?? 0,
      assists: o.a ?? 0,
      kill_streak: o.streak ?? 0,
      team_name: "radiant",
    },
    hero: { name: "npc_dota_hero_axe", alive: true },
    events: o.events ?? [],
  };
}

async function send(bot: CamelBot, body: unknown) {
  return bot.privateServer.inject({ method: "POST", url: "/dota/gsi", headers: { "content-type": "text/plain" }, payload: JSON.stringify(body) });
}

describe("Dota ids", () => {
  it("reads account ids from numbers, Steam64 ids and profile links", () => {
    expect(parseAccountId("98765432")).toBe(MAIN);
    expect(parseAccountId(toSteam64(MAIN))).toBe(MAIN);
    expect(parseAccountId("https://www.dotabuff.com/players/87654321/matches")).toBe(SMURF);
    expect(parseAccountId("https://www.opendota.com/players/123456789")).toBe(FALCON);
    expect(parseAccountId("https://steamcommunity.com/profiles/76561198083722517/")).toBe(FALCON);
    expect(parseAccountId("hello")).toBeNull();
    expect(vanityName("https://steamcommunity.com/id/camelamamm/")).toBe("camelamamm");
    expect(rankText(63, null)).toBe("Ancient 3");
    expect(rankText(80, 812)).toBe("Immortal #812");
    expect(rankText(null, null)).toBeNull();
  });

  it("knows a spectator's view from a player's", () => {
    expect(parseGsi({ player: { team2: { player0: {} } } }).spectating).toBe(true);
    expect(parseGsi(game("t")).accountId).toBe(MAIN);
  });
});

describe("Dota live game", () => {
  it("only takes data with CamelBot's token and detects the account logged in", async () => {
    const { bot } = harness();
    expect((await send(bot, game("wrong"))).statusCode).toBe(403);
    expect(bot.dota.current()?.name).toBe("MAIN");
    expect((await send(bot, game(bot.dota.token(), { account: SMURF, activity: "menu", match: "0" }))).statusCode).toBe(200);
    expect(bot.dota.current()).toEqual({ id: SMURF, name: "SMURF" });
    expect(bot.dota.accountLine()).toBe("Kral şu an: SMURF · dotabuff.com/players/87654321");
    expect(bot.activity.list({ kinds: ["dota"] })[0]?.text).toBe("Dota: SMURF account");
  });

  it("reacts in chat: small moments with a gap, big moments always, one line per update", async () => {
    const { bot, sent } = harness();
    const t = bot.dota.token();
    await send(bot, game(t, { t: 600 }));
    await send(bot, game(t, { t: 610, d: 1 }));
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toBe("Kral çeşmeyi yine ziyaret etti. Grok'a sorarsanız taktik. [emote:4148076:HaHaa]");
    await send(bot, game(t, { t: 620, d: 2 }));
    await send(bot, game(t, { t: 700, k: 1, d: 2, streak: 1 }));
    await send(bot, game(t, { t: 701, k: 2, d: 2, streak: 2 }));
    await send(bot, game(t, { t: 702, k: 3, d: 2, streak: 3 }));
    await send(bot, game(t, { t: 703, k: 4, d: 2, streak: 4 }));
    await send(bot, game(t, { t: 704, k: 5, d: 2, streak: 5 }));
    await vi.waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent().slice(1)).toEqual(["ULTRA KILL! Dört kişi, tek Kral. [emote:5380971:AURAPULSE]", "RAMPAGE! Beşi de kervana katıldı, taç yerinde. [emote:5380971:AURAPULSE]"]);
    await send(bot, game(t, { t: 900, k: 5, d: 2, streak: 5, events: [{ event_type: "roshan_killed", killed_by_team: "radiant", game_time: 899 }] }));
    await vi.waitFor(() => expect(sent()).toHaveLength(4));
    expect(sent()[3]).toBe("Roshan bizim. Aegis kervanda. [emote:5380971:AURAPULSE]");
  });

  it("stays quiet offline unless told otherwise, and when reactions are off", async () => {
    const { bot, sent } = harness();
    const t = bot.dota.token();
    bot.live.isLive = false;
    await send(bot, game(t, { t: 600 }));
    await send(bot, game(t, { t: 610, d: 1 }));
    bot.settings.update("dota", { reactions: "off" });
    bot.live.isLive = true;
    await send(bot, game(t, { t: 620, d: 2 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent()).toEqual([]);
  });

  it("records a finished game, cheers in chat and counts it in !wl and !sonmaç before OpenDota has it", async () => {
    const { bot, sent } = harness();
    const t = bot.dota.token();
    await send(bot, game(t, { t: 1500, k: 9, d: 3, a: 11 }));
    await send(bot, game(t, { t: 2280, k: 12, d: 3, a: 14, state: "DOTA_GAMERULES_STATE_POST_GAME", win: "radiant" }));
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toBe("Maç bizim! Axe ile 12/3/14. Taç yerinde, kervan yolda. [emote:5380971:AURAPULSE]");
    await vi.waitFor(() => expect(bot.db.prepare("SELECT won, hero, kills FROM dota_matches").all()).toEqual([{ won: 1, hero: "Axe", kills: 12 }]));
    expect(await bot.dota.wlLine()).toBe("Bu yayında (MAIN): 1W 0L");
    expect(await bot.dota.lastGameLine()).toMatch(/^Son maç \(MAIN\): Axe 12\/3\/14, kazandı, 38 dk, 1 dk önce · dotabuff\.com\/matches\/8000000001$/);
    await send(bot, game(t, { t: 2290, k: 12, d: 3, a: 14, state: "DOTA_GAMERULES_STATE_POST_GAME", win: "radiant" }));
    expect(bot.db.prepare("SELECT COUNT(*) AS n FROM dota_matches").get()).toEqual({ n: 1 });
  });

  it("writes big moments with Claude in mix mode and logs the cost as Dota", async () => {
    const ai = new EchoAi((req) => (req.purpose === "dota" ? { reply: "Rampage geldi, karşı takım dağıldı!" } : {}));
    const { bot, sent } = harness(ai);
    bot.settings.update("dota", { reactions: "mix" });
    const t = bot.dota.token();
    await send(bot, game(t, { t: 600 }));
    for (let k = 1; k <= 5; k++) await send(bot, game(t, { t: 600 + k, k, streak: k }));
    await vi.waitFor(() => expect(sent()).toContain("Rampage geldi, karşı takım dağıldı!"));
    expect(ai.seen.at(-1)).toMatch(/ROLE: game[\s\S]*RAMPAGE/);
    expect(bot.db.prepare("SELECT purpose FROM ai_usage").all()).toEqual(expect.arrayContaining([{ purpose: "dota" }]));
  });
});

describe("Dota rank, party and setup", () => {
  it("answers !rank from OpenDota for the account in use, a named account or a friend", async () => {
    const { bot, fake } = harness();
    fake
      .on("GET", `${OD}/players/${MAIN}`, () => json({ profile: { personaname: "camel" }, rank_tier: 63, leaderboard_rank: null }))
      .on("GET", `${OD}/players/${FALCON}`, () => json({ profile: { personaname: "falcon" }, rank_tier: 80, leaderboard_rank: 900 }))
      .on("GET", `${OD}/players/${MAIN}/recentMatches`, () =>
        json([{ match_id: 7, hero_id: 74, start_time: Math.floor(Date.now() / 1000) - 3000, duration: 2000, kills: 3, deaths: 5, assists: 7, player_slot: 130, radiant_win: true }]),
      );
    expect(await bot.dota.rankLine()).toBe("MAIN: Ancient 3 · bu yayında 0W 1L");
    expect(await bot.dota.rankLine("barış")).toBe("FALCON (Barış): Immortal #900");
    expect(await bot.dota.rankLine("nobody")).toBe('"nobody" diye bir hesap bilmiyorum.');
    fake.on("GET", `${OD}/players/${SMURF}`, () => json({ profile: { personaname: "smurf" }, rank_tier: null, leaderboard_rank: null }));
    expect(await bot.dota.rankLine("smurf")).toBe("SMURF: rank görünmüyor (OpenDota'da bu hesabın rankı yok)");
    bot.settings.update("dota", { showAccountName: false });
    expect(await bot.dota.rankLine()).toBe("Kral: Ancient 3 · bu yayında 0W 1L");
  });

  it("knows the party from the patron's order and shows it with nicknames", async () => {
    const ai = new EchoAi((req) => (req.purpose === "order" ? { reply: "Not aldım Kralım.", actions: [{ type: "set_party", target: "falcon", text: null, minutes: null, options: null }] } : {}));
    const { bot, sent } = harness(ai);
    await send(bot, game(bot.dota.token(), { activity: "menu", match: "0" }));
    expect(bot.dota.partyLine()).toBe("Kral MAIN hesapta.");
    await bot.handleChat(chatMessage({ content: "camelbot falconla oynuyorum", message_id: "o-1", senderId: 1001, senderName: "mcvckaharamamm", badges: ["broadcaster"] }));
    await vi.waitFor(() => expect(bot.dota.partyLine()).toBe("Kral MAIN hesapta, FALCON (Barış) ile."));
    expect(sent()).toContain("Not aldım Kralım.");
    expect(bot.dota.setParty(["falcon", "ahmet"])).toMatch(/ahmet arkadaş listesinde yok/);
    expect(bot.dota.setParty([])).toBeUndefined();
    expect(bot.dota.partyLine()).toBe("Kral MAIN hesapta, tek başına.");
    expect(bot.dota.contextLine()).toMatch(/^DOTA: in the Dota menu on MAIN, playing alone$/);
  });

  it("finds friends in the same match live through Steam", async () => {
    const { bot, fake } = harness();
    bot.secrets.set("steamApiKey", "test-key");
    fake
      .on("GET", `${STEAM}/ISteamUser/GetPlayerSummaries/v2/`, () =>
        json({ response: { players: [{ steamid: toSteam64(MAIN), gameid: "570", gameserversteamid: "90000000000000001" }, { steamid: toSteam64(FALCON), gameid: "570" }] } }),
      )
      .on("GET", `${STEAM}/IDOTA2MatchStats_570/GetRealtimeStats/v1/`, () =>
        json({ teams: [{ team_number: 2, players: [{ accountid: MAIN }, { accountid: FALCON }] }, { team_number: 3, players: [{ accountid: 555 }] }] }),
      );
    await send(bot, game(bot.dota.token(), { t: 300 }));
    await bot.dota.pollSteam();
    expect(bot.dota.partyLine()).toBe("Kral MAIN hesapta, FALCON (Barış) ile aynı takımda.");
    expect(bot.dota.status().steam.status).toMatch(/^Live/);
    const call = fake.callsTo("GET", `${STEAM}/IDOTA2MatchStats_570/GetRealtimeStats/v1/`)[0];
    expect(call?.url.searchParams.get("server_steam_id")).toBe("90000000000000001");
  });

  it("installs CamelBot's Dota config and looks up pasted accounts", async () => {
    const { bot, fake } = harness();
    const dir = mkdtempSync(join(tmpdir(), "camel-dota-"));
    dirs.push(dir);
    bot.settings.update("dota", { gamePath: dir });
    type Status = { setup: { installed: boolean; dotaDir: string } };
    expect(((await bot.privateServer.inject({ method: "GET", url: "/api/dota", headers: local })).json() as Status).setup).toMatchObject({ installed: false, dotaDir: dir });
    const res = await bot.privateServer.inject({ method: "POST", url: "/api/dota/install", headers: local, payload: {} });
    expect(res.statusCode).toBe(200);
    const file = join(dir, "cfg", "gamestate_integration", "gamestate_integration_camelbot.cfg");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(bot.dota.token());
    expect(((await bot.privateServer.inject({ method: "GET", url: "/api/dota", headers: local })).json() as Status).setup.installed).toBe(true);

    fake.on("GET", `${OD}/players/${FALCON}`, () => json({ profile: { personaname: "falcondoto" }, rank_tier: 75, leaderboard_rank: null }));
    const look = await bot.privateServer.inject({ method: "POST", url: "/api/dota/lookup", headers: local, payload: { text: "https://www.dotabuff.com/players/123456789" } });
    expect(look.json()).toEqual({ id: FALCON, name: "falcondoto", rank: "Divine 5", public: true });
    expect((await bot.privateServer.inject({ method: "POST", url: "/api/dota/lookup", headers: local, payload: { text: "steamcommunity.com/id/someone" } })).statusCode).toBe(400);
  });
});
