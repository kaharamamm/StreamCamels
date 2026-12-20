import { rewardText } from "../src/kick/api.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { silentLogger } from "../src/logger.js";
import { API, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();

class AnswerAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  inputs: string[] = [];
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    this.inputs.push(req.input);
    const out: BrainOutput = { reply: "Pudge, hook isabet ederse.", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null };
    const data = req.purpose === "songs" ? { safe: true, reason: null } : out;
    return { data: req.schema.parse(data), model: "claude-opus-5-5", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness() {
  let n = 0;
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }))
    .on("POST", `${API}/channels/rewards/redemptions/`, () => json({ data: [] }))
    .on("POST", `${API}/channels/rewards`, (c) => json({ data: { id: `rw-${++n}`, ...(JSON.parse(c.body) as object) } }))
    .on("PATCH", `${API}/channels/rewards/`, () => json({ data: {} }))
    .on("GET", "https://www.youtube.com/results", () => new Response(`<script>var ytInitialData = ${JSON.stringify({ a: [{ videoRenderer: { videoId: "AAAAAAAAAA1", title: { runs: [{ text: "Kuzu Kuzu" }] }, ownerText: { runs: [{ text: "Tarkan" }] }, lengthText: { simpleText: "4:02" } } }] })};</script>`))
    .on("GET", "https://www.youtube.com/watch", (c) => {
      const id = c.url.searchParams.get("v") ?? "AAAAAAAAAA1";
      return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: id, title: `Song ${id}`, author: "Tarkan", lengthSeconds: "242" }, playabilityStatus: { status: "OK", playableInEmbed: true }, microformat: { playerMicroformatRenderer: { isFamilySafe: true } } })};var x;</script>`);
    })
    .on("POST", "https://api.elevenlabs.io/v1/text-to-speech/", () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } }));
  const ai = new AnswerAi();
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  const decided = (what: "accept" | "reject") => fake.callsTo("POST", `${API}/channels/rewards/redemptions/${what}`).flatMap((c) => (JSON.parse(c.body) as { ids: string[] }).ids);
  const redeem = (rewardId: string, id: string, input: string, username = "ali") =>
    bot.bus.emit("kick.event", {
      messageId: `r-${id}`,
      subscriptionId: undefined,
      type: "channel.reward.redemption.updated",
      version: "1",
      timestamp: "",
      payload: { id, status: "pending", user_input: input, reward: { id: rewardId, title: "x", cost: 100 }, redeemer: { user_id: 2002, username } },
    });
  return { bot, fake, ai, posts, decided, redeem };
}

describe("channel-point rewards run by CamelBot", () => {
  it("creates switched-on rewards on Kick, updates them, and keeps text to speech off until a voice is picked", async () => {
    const { bot, fake } = harness();
    bot.settings.update("rewards", { ask: { enabled: true, cost: 250 }, tts: { ...bot.settings.get().rewards.tts, enabled: true } });
    await bot.rewards.sync();
    const created = fake.callsTo("POST", `${API}/channels/rewards`).filter((c) => !c.url.pathname.includes("redemptions")).map((c) => JSON.parse(c.body) as { title: string; cost: number; is_user_input_required: boolean });
    expect(created).toEqual([expect.objectContaining({ title: "Deveye sor", cost: 250, is_user_input_required: true })]);
    expect(bot.rewards.status()).toMatchObject({ ask: { enabled: true, onKick: true }, tts: { enabled: true, onKick: false } });

    bot.settings.update("rewards", { ask: { enabled: false, cost: 300 } });
    await bot.rewards.sync();
    expect(JSON.parse(fake.callsTo("PATCH", `${API}/channels/rewards/`).at(-1)!.body)).toMatchObject({ cost: 300, is_enabled: false });
  });

  it("answers paid questions, counts hero votes, and refunds what it cannot do", async () => {
    const { bot, posts, decided, redeem } = harness();
    bot.settings.update("rewards", { ask: { enabled: true, cost: 300 }, hero: { enabled: true, cost: 1000 } });
    await bot.rewards.sync();
    vi.spyOn(bot.knowledge, "findHero").mockImplementation((t) => (/pud/i.test(t) ? "Pudge" : null));

    await redeem(bot.rewards.kickId("ask")!, "q1", "en iyi offlaner kim?");
    await vi.waitFor(() => expect(decided("accept")).toContain("q1"));
    expect(posts()).toContain("@ali Pudge, hook isabet ederse.");
    await vi.waitFor(() => expect(posts().length).toBeGreaterThan(0));

    await redeem(bot.rewards.kickId("hero")!, "h1", "pudg", "veli");
    await vi.waitFor(() => expect(posts().at(-1)).toBe("@veli oyunu Pudge için verdi. Oylar: Pudge 1"));
    expect(decided("accept")).toContain("h1");
    await redeem(bot.rewards.kickId("hero")!, "h2", "asdfgh", "can");
    await vi.waitFor(() => expect(posts().at(-1)).toBe('@can "asdfgh" diye bir hero bulamadım. Puanın iade edildi.'));
    expect(decided("reject")).toContain("h2");
    expect(bot.rewards.heroVotes()).toEqual([{ hero: "Pudge", votes: 1, voters: ["veli"] }]);
    bot.rewards.resetHeroVotes();
    expect(bot.rewards.heroVotes()).toEqual([]);

    // Not one of CamelBot's rewards: left alone.
    await redeem("someone-elses-reward", "z1", "x");
    expect([...decided("accept"), ...decided("reject")]).not.toContain("z1");
  });

  it("keeps a song paid with points pending until it plays, and refunds it when removed", async () => {
    const { bot, decided, redeem } = harness();
    bot.settings.update("rewards", { song: { enabled: true, cost: 200 } });
    await bot.rewards.sync();
    await redeem(bot.rewards.kickId("song")!, "s1", "kuzu kuzu");
    await vi.waitFor(() => expect(bot.songs.queue()).toHaveLength(1));
    expect([...decided("accept"), ...decided("reject")]).toEqual([]);
    bot.songs.playerEvent({ event: "ready" });
    // Picked is not played: the points are taken once the player reports the song playing.
    const s1 = bot.songs.current()!;
    expect(decided("accept")).toEqual([]);
    bot.songs.playerEvent({ event: "progress", songId: s1.id, at: 1 });
    await vi.waitFor(() => expect(decided("accept")).toContain("s1"));

    // While s1 plays, a second paid request waits in the queue; removing it gives the points back.
    bot.songs.skip();
    bot.songs.playerEvent({ event: "ready" });
    await bot.songs.request({ query: "https://youtu.be/AAAAAAAAAA1", userId: null, username: "you", role: "patron", source: "panel" });
    await redeem(bot.rewards.kickId("song")!, "s2", "https://youtu.be/BBBBBBBBBB2", "veli");
    await vi.waitFor(() => expect(bot.songs.queue().some((q) => q.redemptionId === "s2")).toBe(true));
    bot.songs.remove(bot.songs.queue().find((q) => q.redemptionId === "s2")!.id);
    await vi.waitFor(() => expect(decided("reject")).toContain("s2"));
    expect(decided("accept")).not.toContain("s2");
  });

  it("gives a song's points back when YouTube refuses it before it plays", async () => {
    const { bot, decided, redeem } = harness();
    bot.settings.update("rewards", { song: { enabled: true, cost: 200 } });
    await bot.rewards.sync();
    await redeem(bot.rewards.kickId("song")!, "s9", "kuzu kuzu");
    await vi.waitFor(() => expect(bot.songs.queue()).toHaveLength(1));
    bot.songs.playerEvent({ event: "ready" });
    bot.songs.playerEvent({ event: "error", songId: bot.songs.current()!.id, code: 150 });
    await vi.waitFor(() => expect(decided("reject")).toContain("s9"));
    expect(decided("accept")).not.toContain("s9");
  });

  it("reads messages aloud with the picked voice, and refunds banned words", async () => {
    const { bot, fake, decided, redeem, posts } = harness();
    bot.secrets.set("elevenLabsApiKey", "test-key");
    bot.settings.update("voice", { defaultId: "voice-1", defaultName: "Deve" });
    bot.settings.update("rewards", { tts: { ...bot.settings.get().rewards.tts, enabled: true } });
    await bot.rewards.sync();
    const sent: unknown[] = [];
    vi.spyOn(bot.overlayHub, "send").mockImplementation((event, data) => void sent.push([event, data]));
    // The alerts page is not open in OBS: the points go back before ElevenLabs is asked.
    await redeem(bot.rewards.kickId("tts")!, "t0", "selam Kral");
    await vi.waitFor(() => expect(decided("reject")).toContain("t0"));
    expect(fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-speech/voice-1")).toHaveLength(0);
    bot.sounds.playerEvent({ event: "ready" });
    await redeem(bot.rewards.kickId("tts")!, "t1", "selam Kral, maç nasıl?");
    await vi.waitFor(() => expect(decided("accept")).toContain("t1"));
    const tts = fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-speech/voice-1")[0]!;
    expect(tts.headers.get("xi-api-key")).toBe("test-key");
    expect(JSON.parse(tts.body)).toEqual({ text: "selam Kral, maç nasıl?", model_id: "eleven_flash_v2_5" });
    expect(sent).toContainEqual(["tts", expect.objectContaining({ who: "ali", text: "selam Kral, maç nasıl?", url: expect.stringMatching(/^\/overlay-tts\/tts-\d+\.mp3$/) })]);

    bot.moderator.addTerm("yasakkelime", "slur", "test");
    await redeem(bot.rewards.kickId("tts")!, "t2", "bu yasakkelime içeriyor", "veli");
    await vi.waitFor(() => expect(posts().at(-1)).toBe("@veli bu mesajı yayında okuyamam. Puanın iade edildi."));
    expect(decided("reject")).toContain("t2");

    // Kick refuses the refund (already handled on kick.com…): chat is not told the points are back.
    fake.on("POST", `${API}/channels/rewards/redemptions/reject`, () => json({ data: [{ id: "t3", reason: "ALREADY_ACCEPTED" }] }));
    await redeem(bot.rewards.kickId("tts")!, "t3", "bu da yasakkelime", "can");
    await vi.waitFor(() => expect(posts().at(-1)).toBe("@can bu mesajı yayında okuyamam. Puanını geri vermeyi denedim ama Kick şu an izin vermedi; yayıncı halledecek."));
  });

  it("stops reading aloud at the monthly ElevenLabs limit and gives the points back", async () => {
    const { bot, fake, decided, redeem } = harness();
    bot.secrets.set("elevenLabsApiKey", "test-key");
    bot.settings.update("voice", { defaultId: "voice-1", defaultName: "Deve", monthlyChars: 30 });
    bot.settings.update("rewards", { tts: { ...bot.settings.get().rewards.tts, enabled: true } });
    await bot.rewards.sync();
    bot.sounds.playerEvent({ event: "ready" });
    await redeem(bot.rewards.kickId("tts")!, "m1", "selam Kral, maç nasıl?");
    await vi.waitFor(() => expect(decided("accept")).toContain("m1"));
    expect(bot.speechMeter.report()).toMatchObject({ used: 22, limit: 30 });
    // 22 + 15 would pass 30: ElevenLabs is not asked, the points go back, the King is told once.
    await redeem(bot.rewards.kickId("tts")!, "m2", "bir tane daha!!");
    await vi.waitFor(() => expect(decided("reject")).toContain("m2"));
    expect(fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-speech/voice-1")).toHaveLength(1);
    await redeem(bot.rewards.kickId("tts")!, "m3", "ve bir tane daha");
    await vi.waitFor(() => expect(decided("reject")).toContain("m3"));
    expect(bot.activity.list({ limit: 50 }).filter((a) => a.text.includes("monthly limit reached"))).toHaveLength(1);
    // A higher limit lets it speak again.
    bot.settings.update("voice", { monthlyChars: 1000 });
    await redeem(bot.rewards.kickId("tts")!, "m4", "tekrar konuşuyor");
    await vi.waitFor(() => expect(decided("accept")).toContain("m4"));
  });
});

describe("Channel points screen", () => {
  const own = (over: Record<string, unknown> = {}) => ({ id: "c1", title: "Selam ver", description: "", color: "#53fc18", cost: 100, input: false, action: "manual" as const, text: "", effect: { kind: "shake" as const, target: "", filter: "", seconds: 5 }, enabled: true, paused: false, ...over });

  it("lists every redemption, counts them, and settles CamelBot's own by hand", async () => {
    const { bot, fake, decided, redeem } = harness();
    bot.settings.update("rewards", { custom: [own()] });
    await bot.rewards.sync();
    const mine = bot.rewards.customKickId("c1")!;
    await redeem(mine, "m1", "", "ali");
    await redeem("made-on-kick", "k1", "", "veli");
    await vi.waitFor(() => expect(bot.rewards.recent().map((r) => r.id).sort()).toEqual(["k1", "m1"]));
    // "It waits for me": nothing is decided until the King does.
    expect([...decided("accept"), ...decided("reject")]).toEqual([]);
    expect(bot.rewards.recent().map((r) => [r.id, r.mine, r.status])).toEqual(expect.arrayContaining([["m1", true, "pending"], ["k1", false, "pending"]]));
    expect(bot.rewards.stats(0)).toMatchObject({ redeemed: 2, spent: 200, givenBack: 0, waiting: 1, perReward: { [mine]: 1, "made-on-kick": 1 } });

    await bot.rewards.settleByHand("m1", true);
    expect(decided("accept")).toContain("m1");
    // Kick lets only the app that made a reward settle it.
    fake.on("POST", `${API}/channels/rewards/redemptions/reject`, () => json({ data: [{ id: "k1", reason: "NOT_OWNED" }] }));
    await expect(bot.rewards.settleByHand("k1", false)).rejects.toThrow(/Another app made this reward/);
    expect(bot.rewards.recent().map((r) => [r.id, r.status])).toEqual(expect.arrayContaining([["m1", "accepted"], ["k1", "pending"]]));
    expect(bot.rewards.stats(0)).toMatchObject({ waiting: 0, spent: 200 });

    // A late "pending" from Kick never undoes a decision.
    bot.rewards.record({ id: "m1", status: "pending", reward: { id: mine, title: "Selam ver", cost: 100 }, redeemer: { user_id: 2002, username: "ali" } });
    expect(bot.rewards.recent().find((r) => r.id === "m1")?.status).toBe("accepted");
  });

  it("has CamelBot say the King's line for a reward that says one, and marks it done", async () => {
    const { bot, posts, decided, redeem } = harness();
    bot.settings.update("rewards", { custom: [own({ id: "c2", input: true, action: "say", text: "{user} dedi ki: {input}" })] });
    await bot.rewards.sync();
    await redeem(bot.rewards.customKickId("c2")!, "s1", "merhaba Kral", "ali");
    await vi.waitFor(() => expect(decided("accept")).toContain("s1"));
    expect(posts()).toContain("@ali dedi ki: merhaba Kral");
  });

  it("gives the points back for a stream effect while OBS is closed", async () => {
    const { bot, posts, decided, redeem } = harness();
    bot.settings.update("rewards", { custom: [own({ id: "c3", action: "effect", effect: { kind: "shake", target: "Kamera", filter: "", seconds: 5 } })] });
    await bot.rewards.sync();
    await redeem(bot.rewards.customKickId("c3")!, "e1", "", "ali");
    await vi.waitFor(() => expect(decided("reject")).toContain("e1"));
    await vi.waitFor(() => expect(posts()).toContain("@ali yayın efekti şu an çalışamıyor. Puanın iade edildi."));
  });

  it("sends Kick only what changed, and keeps trying a delete Kick refused", async () => {
    const { bot, fake } = harness();
    bot.settings.update("rewards", { custom: [own()] });
    await bot.rewards.sync();
    const patches = () => fake.callsTo("PATCH", `${API}/channels/rewards/`).length;
    const before = patches();
    await bot.rewards.sync();
    expect(patches()).toBe(before);
    bot.settings.update("rewards", { custom: [own({ cost: 150 })] });
    await bot.rewards.sync();
    expect(patches()).toBe(before + 1);

    const id = bot.rewards.customKickId("c1")!;
    fake.on("DELETE", `${API}/channels/rewards/`, () => new Response("{}", { status: 500 }));
    bot.settings.update("rewards", { custom: [] });
    await bot.rewards.sync();
    // Still known, and shown as left over until Kick deletes it.
    expect(bot.rewards.customKickId("c1")).toBe(id);
    expect(bot.rewards.isLeftover(id)).toBe(true);
    fake.on("DELETE", `${API}/channels/rewards/`, () => new Response(null, { status: 204 }));
    await bot.rewards.sync();
    expect(bot.rewards.customKickId("c1")).toBeNull();
    expect(fake.callsTo("DELETE", `${API}/channels/rewards/${id}`).length).toBe(2);
    expect(bot.rewards.isLeftover(id)).toBe(false);

    // Never a reward CamelBot did not make.
    await expect(bot.rewards.deleteLeftover("made-on-kick")).rejects.toThrow(/did not make/);
    expect(fake.callsTo("DELETE", `${API}/channels/rewards/made-on-kick`)).toEqual([]);
  });
});

describe("Reward text sent to Kick", () => {
  it("uses the typographic apostrophe, which Kick does not turn into &#39;", () => {
    expect(rewardText({ title: "Kral'a hero seç", description: "CamelBot'un sesi", cost: 5 })).toEqual({ title: "Kral’a hero seç", description: "CamelBot’un sesi", cost: 5 });
    const patch: { title?: string; is_enabled: boolean } = { is_enabled: false };
    expect(rewardText(patch)).toEqual({ is_enabled: false });
  });
});
