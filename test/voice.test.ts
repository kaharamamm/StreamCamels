import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { readPaidMessage } from "../src/donations/commands.js";
import { BynoGame, bynogameKeyFrom } from "../src/donations/bynogame.js";
import { silentLogger } from "../src/logger.js";
import { spokenLanguage } from "../src/voice/language.js";
import { withSide } from "../src/voice/voices.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();

class QuietAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    const out: BrainOutput = { reply: "Teşekkürler!", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null };
    return { data: req.schema.parse(out), model: "claude-opus-5-5", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
  vi.useRealTimers();
});

function harness(clock = { t: Date.now() }) {
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }))
    .on("POST", "https://api.elevenlabs.io/v1/text-to-speech/", () => new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [new QuietAi()], chatGapMs: 0, obs: false, now: () => clock.t });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  bot.secrets.set("elevenLabsApiKey", "k");
  bot.settings.update("voice", {
    defaultId: "v-camel",
    defaultName: "CamelBot",
    menu: [
      { name: "Büyücü", voiceId: "v-mage", enVoiceId: "v-mage-en", description: "arrogant mage" },
      { name: "Kazıcı", voiceId: "v-dig", enVoiceId: "", description: "gruff digger" },
      { name: "Spiker", voiceId: "v-caster", enVoiceId: "", description: "esports caster" },
    ],
  });
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  const spokenWith = () => fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-speech/").map((c) => c.url.pathname.split("/").pop());
  const kickEvent = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: `${type}-${Math.random()}`, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
  return { bot, fake, posts, spokenWith, kickEvent, clock };
}

describe("CamelBot's voice menu", () => {
  it("finds voices by name, typo or inside a message, and holds a switch while paid ones wait their turn", async () => {
    const { bot, spokenWith, clock } = harness();
    expect(bot.voices.find("kazici")?.name).toBe("Kazıcı");
    expect(bot.voices.find("büyucu")?.name).toBe("Büyücü");
    expect(bot.voices.find("normal")?.isDefault).toBe(true);
    expect(bot.voices.findIn("al sana 100 kicks, kazıcı olsun")?.name).toBe("Kazıcı");
    expect(bot.voices.find("hiçbiri")).toBeNull();

    expect(await bot.voices.request("büyücü", "ali", "points")).toMatchObject({ ok: true, applied: true });
    expect(bot.voices.current()?.name).toBe("Büyücü");
    // Said aloud in the new voice.
    expect(spokenWith()).toEqual(["v-mage"]);
    // Held for 5 minutes: the next paid switch waits.
    const second = await bot.voices.request("kazıcı", "veli", "kicks");
    expect(second).toMatchObject({ ok: true, applied: false, position: 1 });
    expect(bot.voices.current()?.name).toBe("Büyücü");
    expect(await bot.voices.request("kazıcı", "can", "points")).toEqual({ ok: false, code: "same" });
    clock.t += 5 * 60_000 + 1;
    await bot.voices.next();
    expect(bot.voices.current()).toMatchObject({ name: "Kazıcı", by: "veli" });
    // The King and mods switch at once, held or not.
    expect(await bot.voices.request("spiker", "Kral", "king")).toMatchObject({ ok: true, applied: true });
    await bot.voices.reset("mod");
    expect(bot.voices.current()?.isDefault).toBe(true);
  });

  it("goes back to its own voice when the stream ends, and lets a new sub switch once", async () => {
    const { bot, posts, kickEvent, clock } = harness();
    await bot.voices.request("spiker", "Kral", "king");
    bot.live.isLive = false;
    await bot.voices.streamEnded();
    expect(bot.voices.current()?.isDefault).toBe(true);
    bot.live.isLive = true;

    await kickEvent("channel.subscription.new", { subscriber: { user_id: 2002, username: "ali" }, duration: 1 });
    await bot.handleChat(chatMessage({ content: "!sesdeğiştir yokböyle", message_id: "v1", senderId: 2002, senderName: "ali" }));
    expect(posts().at(-1)).toBe('"yokböyle" diye bir sesim yok. !sesler');
    // A wrong name did not spend the switch (6 s later: past the command's per-person cooldown).
    clock.t += 6000;
    await bot.handleChat(chatMessage({ content: "!sesdeğiştir kazıcı", message_id: "v2", senderId: 2002, senderName: "ali" }));
    await vi.waitFor(() => expect(bot.voices.current()?.name).toBe("Kazıcı"));
    await bot.handleChat(chatMessage({ content: "!sesdeğiştir spiker", message_id: "v3", senderId: 3003, senderName: "veli" }));
    expect(posts().at(-1)).toContain("kanal puanı ödülü, KICKs ya da bağış lazım");
  });

  it("switches with KICKs and donations that carry !sesdeğiştir, and only the King can skip what it reads", async () => {
    const { bot, kickEvent } = harness();
    await kickEvent("kicks.gifted", { sender: { username: "zengin" }, gift: { amount: 50, message: "!sesdeğiştir kazıcı" } });
    expect(bot.voices.current()?.isDefault).toBe(true);
    // Naming a voice without the command does nothing extra (owner, 6 Dec 2026).
    await kickEvent("kicks.gifted", { sender: { username: "zengin" }, gift: { amount: 100, message: "kazıcı yap şunu" } });
    expect(bot.voices.current()?.isDefault).toBe(true);
    await kickEvent("kicks.gifted", { sender: { username: "zengin" }, gift: { amount: 100, message: "al sana !sesdegistir kazıcı yap şunu" } });
    await vi.waitFor(() => expect(bot.voices.current()?.name).toBe("Kazıcı"));

    const sent: Array<[string, unknown]> = [];
    vi.spyOn(bot.overlayHub, "send").mockImplementation((e, d) => void sent.push([e, d]));
    await bot.handleChat(chatMessage({ content: "!stop tts", message_id: "s1", senderId: 2002, senderName: "ali" }));
    expect(sent.some(([e]) => e === "tts-skip")).toBe(false);
    await bot.handleChat(chatMessage({ content: "!stop tts", message_id: "s2", senderId: 1001, senderName: "mcvckaharamamm", badges: ["broadcaster"] }));
    expect(sent.some(([e]) => e === "tts-skip")).toBe(true);
  });

  it("reads English lines with a voice's English side and everything else with its Turkish side", async () => {
    const { bot } = harness();
    await bot.voices.request("büyücü", "Kral", "king");
    expect(bot.voices.speakingVoice("What a play, the King is on fire tonight!")).toMatchObject({ name: "Büyücü", voiceId: "v-mage-en", lang: "en" });
    expect(bot.voices.speakingVoice("Kral bu gece çok iyi oynuyor!")).toMatchObject({ voiceId: "v-mage", lang: "tr" });
    expect(bot.voices.speakingVoice("selam kervan nasilsin")).toMatchObject({ voiceId: "v-mage", lang: "tr" });
    expect(bot.voices.speakingVoice("gg")).toMatchObject({ voiceId: "v-mage", lang: "tr" });
    // A voice with only one side reads both languages with it.
    await bot.voices.request("kazıcı", "Kral", "king");
    expect(bot.voices.speakingVoice("Thank you so much for the sub!")).toMatchObject({ voiceId: "v-dig", lang: "en" });
  });

  it("tells Turkish from English, and keeps a voice's sides when one more is kept", () => {
    expect(spokenLanguage("Hello everyone, how are you doing?")).toBe("en");
    expect(spokenLanguage("iş bitti")).toBe("tr");
    expect(spokenLanguage("lol")).toBe("tr");
    expect(spokenLanguage("bu oyun çok iyi ama the King is tired")).toBe("tr");
    expect(withSide({ voiceId: "", enVoiceId: "" }, "en", "E")).toEqual({ voiceId: "E", enVoiceId: "E" });
    expect(withSide({ voiceId: "E", enVoiceId: "E" }, "tr", "T")).toEqual({ voiceId: "T", enVoiceId: "E" });
    expect(withSide({ voiceId: "T", enVoiceId: "" }, "en", "E2")).toEqual({ voiceId: "T", enVoiceId: "E2" });
    expect(withSide({ voiceId: "T", enVoiceId: "E" }, "en", "E3")).toEqual({ voiceId: "T", enVoiceId: "E3" });
  });

  it("keeps read-aloud-only words out of reading without punishing them in chat", async () => {
    const { bot, fake } = harness();
    await bot.handleChat(chatMessage({ content: "amk ne oyun ya", message_id: "c1", senderId: 2002, senderName: "ali" }));
    expect(fake.callsTo("POST", `${API}/moderation/bans`)).toHaveLength(0);
    expect(bot.moderator.hasBannedTerm("amk ne oyun ya")).toBe(true);
    // Short words match whole words only: "sıkıntı" is not "sik".
    expect(bot.moderator.hasBannedTerm("bugün biraz sıkıntı var")).toBe(false);
  });
});

describe("ElevenLabs permissions", () => {
  it("says which permission the key lacks and where to give it", async () => {
    const { bot, fake } = harness();
    fake.on("POST", "https://api.elevenlabs.io/v1/text-to-voice/design", () =>
      json({ detail: { type: "authentication_error", code: "unauthorized", message: "The API key you used is missing the permission voice_generation to execute this operation.", status: "missing_permissions" } }, 401),
    );
    const res = await bot.privateServer.inject({ method: "POST", url: "/api/voice/design", headers: { host: "localhost:3000", "x-camelbot": "panel" }, payload: { description: "A deep raspy Turkish male herald voice, smug" } });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { error: string }).error).toContain('lacks the "Voice Generation" permission');
  });
});

describe("voice samples", () => {
  it("always makes 3 English and 3 Turkish samples, keeps them through a refresh, and keeps one as a voice", async () => {
    const { bot, fake } = harness();
    let n = 0;
    fake.on("POST", "https://api.elevenlabs.io/v1/text-to-voice", (c) => json({ voice_id: `saved-${(JSON.parse(c.body) as { generated_voice_id: string }).generated_voice_id}` }));
    fake.on("POST", "https://api.elevenlabs.io/v1/text-to-voice/design", (c) => {
      const b = JSON.parse(c.body) as { text: string };
      return json({ text: b.text, previews: [1, 2, 3].map(() => ({ generated_voice_id: `gen${++n}`, audio_base_64: Buffer.from("mp3").toString("base64"), media_type: "audio/mpeg", duration_secs: 5 })) });
    });
    const inject = (method: "GET" | "POST", url: string, payload?: object) => bot.privateServer.inject({ method, url, headers: { host: "localhost:3000", "x-camelbot": "panel" }, ...(payload ? { payload } : {}) });
    const made = (await inject("POST", "/api/voice/design", { description: "A gruff, scrappy little male digger, raspy and fast", name: "Kazıcı" })).json() as { try: { id: string; sets: Array<{ lang: string; text: string; previews: Array<{ generatedVoiceId: string }> }> } };
    expect(made.try.sets.map((s) => [s.lang, s.previews.length])).toEqual([["en", 3], ["tr", 3]]);
    expect(made.try.sets[1]!.text).toContain("Ben Kazıcı.");
    const sent = fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-voice/design").map((c) => JSON.parse(c.body) as { seed: number; text: string });
    expect(sent).toHaveLength(2);
    expect(sent[0]!.seed).toBe(sent[1]!.seed);
    expect(sent.every((x) => x.text.length >= 100)).toBe(true);

    // After a "refresh": the samples are still listed and playable.
    const listed = (await inject("GET", "/api/voice")).json() as { samples: Array<{ id: string; name: string }> };
    expect(listed.samples.map((t) => t.name)).toEqual(["Kazıcı"]);
    const audio = await inject("GET", `/api/voice/sample/${made.try.sets[1]!.previews[0]!.generatedVoiceId}.mp3`);
    expect(audio.statusCode).toBe(200);
    expect(audio.body).toBe("mp3");

    // Keeping an English one makes it the English side of the try's voice (Kazıcı is already in the menu: same
    // entry, its Turkish side stays); the other five samples stay, and the voice keeps that sample to play.
    const save = (generatedVoiceId: string) => inject("POST", "/api/voice/save", { tryId: made.try.id, generatedVoiceId });
    const [enSample, trSample] = [made.try.sets[0]!.previews[0]!.generatedVoiceId, made.try.sets[1]!.previews[1]!.generatedVoiceId];
    expect((await save(enSample)).statusCode).toBe(200);
    const kazici = () => bot.settings.get().voice.menu.filter((m) => m.name === "Kazıcı");
    expect(kazici()).toEqual([{ name: "Kazıcı", voiceId: "v-dig", enVoiceId: "saved-gen1", description: "A gruff, scrappy little male digger, raspy and fast" }]);
    expect(bot.settings.get().voice.menu).toHaveLength(3);
    // Then a Turkish one as its Turkish side: still one Kazıcı, never "Kazıcı-TR" and "Kazıcı-EN".
    expect((await save(trSample)).statusCode).toBe(200);
    expect(kazici()).toMatchObject([{ voiceId: "saved-gen5", enVoiceId: "saved-gen1" }]);
    // Keeping a sample saved before reuses that voice: no second voice slot.
    expect((await save(enSample)).statusCode).toBe(200);
    expect(fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-voice").filter((c) => c.url.pathname === "/v1/text-to-voice")).toHaveLength(2);
    const after = (await inject("GET", "/api/voice")).json() as { samples: Array<{ sets: Array<{ previews: unknown[] }>; kept: Array<{ generatedVoiceId: string }> }>; voiceAudio: Record<string, boolean> };
    expect(after.samples).toHaveLength(1);
    expect(after.samples[0]!.sets.map((x) => x.previews.length)).toEqual([3, 3]);
    expect(after.samples[0]!.kept.map((k) => k.generatedVoiceId).sort()).toEqual(["gen1", "gen5"]);
    expect(after.voiceAudio).toMatchObject({ "saved-gen1": true, "saved-gen5": true });
    expect((await inject("GET", "/api/voice/sample/voice-saved-gen1.mp3")).body).toBe("mp3");

    // Try a line: the voice says what the King types (panel only), with the side for that line's language.
    const heard = (await inject("POST", "/api/voice/try", { voiceId: "saved-gen5", text: "Selam kervan, Kazıcı burada!" })).json() as { url: string; lang: string };
    expect(heard.url).toMatch(/^\/overlay-tts\/tts-\d+\.mp3$/);
    expect(heard.lang).toBe("tr");
    expect(fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-speech/saved-gen5")).toHaveLength(1);
    const heardEn = (await inject("POST", "/api/voice/try", { voiceId: "saved-gen5", text: "Hello caravan, what are you looking at?" })).json() as { lang: string };
    expect(heardEn.lang).toBe("en");
    expect(fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-speech/saved-gen1")).toHaveLength(1);

    // Discarding throws a try away.
    const second = (await inject("POST", "/api/voice/design", { description: "A hyped Turkish male esports caster, fast and loud", name: "Spiker" })).json() as { try: { id: string } };
    expect((await inject("POST", "/api/voice/samples/discard", { tryId: second.try.id })).statusCode).toBe(200);
    expect(bot.voiceSamples.list().map((t) => t.name)).toEqual(["Kazıcı"]);
  });

  it("says the King's own lines, and refuses a line ElevenLabs would not take before spending anything", async () => {
    const { bot, fake } = harness();
    fake.on("POST", "https://api.elevenlabs.io/v1/text-to-voice/design", (c) =>
      json({ text: (JSON.parse(c.body) as { text: string }).text, previews: [{ generated_voice_id: `g${Math.random().toString(36).slice(2, 8)}`, audio_base_64: "bXAz", duration_secs: 5 }] }),
    );
    const inject = (payload: object) => bot.privateServer.inject({ method: "POST", url: "/api/voice/design", headers: { host: "localhost:3000", "x-camelbot": "panel" }, payload });
    const en = "Welcome to the caravan. I'm CamelBot. Sit back, grab your water, the King is on stage tonight. Ready? Let's begin.";
    const tr = "Kervana hoş geldin. Ben CamelBot. Arkana yaslan, suyunu al, bu gece sahne Kral'ın.   Hazırsan başlıyoruz, kervan.";
    const made = (await inject({ description: "A deep, cool Turkish voice actor in his twenties", name: "CamelBot", asDefault: true, lines: { en, tr } })).json() as { try: { sets: Array<{ lang: string; text: string }> } };
    expect(made.try.sets.map((s) => s.text)).toEqual([en, tr.replace(/\s+/g, " ")]);
    const sent = fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-voice/design").map((c) => (JSON.parse(c.body) as { text: string }).text);
    expect(sent.sort()).toEqual([en, tr.replace(/\s+/g, " ")].sort());

    const short = await inject({ description: "A deep, cool Turkish voice actor in his twenties", name: "CamelBot", lines: { en, tr: "Selam kervan!" } });
    expect(short.statusCode).toBe(400);
    expect((short.json() as { error: string }).error).toContain("Turkish line needs at least 100 characters");
    expect(fake.callsTo("POST", "https://api.elevenlabs.io/v1/text-to-voice/design")).toHaveLength(2);
  });
});

describe("BynoGame donations", () => {
  class FakeSocket extends EventEmitter {
    connected = true;
    sent: Array<[string, unknown]> = [];
    override emit(event: string, ...args: unknown[]): boolean {
      if (event === "login" || event === "deleteTTS") {
        this.sent.push([event, args[0]]);
        return true;
      }
      return super.emit(event, ...args);
    }
    disconnect() {
      this.connected = false;
      return this;
    }
  }

  it("logs in with the alert key, passes each donation on once, and reads the key from the OBS address", () => {
    const sock = new FakeSocket();
    const got: unknown[] = [];
    const bng = new BynoGame({ key: () => "secret-key-123", onDonation: (d) => got.push(d), log: silentLogger(), now: () => 1, connect: () => sock as never });
    bng.start();
    sock.emit("connect");
    expect(sock.sent).toEqual([["login", { guid: "secret-key-123", type: "alertbox" }]]);
    sock.emit("donate", { donationId: "d1", senderName: "Ahmet", message: "kazıcı olsun", amount: "25,50" });
    sock.emit("donate", { donationId: "d1", senderName: "Ahmet", message: "kazıcı olsun", amount: "25,50" });
    expect(got).toEqual([{ platform: "bynogame", externalId: "d1", sender: "Ahmet", message: "kazıcı olsun", amount: 25.5, currency: "TRY", test: false }]);
    expect(bynogameKeyFrom("https://donate.bynogame.com/stream/abcDEF123_xyz")).toBe("abcDEF123_xyz");
    expect(bynogameKeyFrom("https://example.com/stream/abcDEF123")).toBeNull();
    bng.stop();
  });

  it("thanks donors, counts them in the recap, and switches the voice for a big enough one with the command", async () => {
    const { bot, posts } = harness();
    // A lira streamer, voice switches from ₺20.
    bot.settings.update("bot", { currency: "TRY" });
    bot.settings.update("donations", { voice: { enabled: true, min: 20, minKicks: 100 } });
    const sock = new FakeSocket();
    (bot.bynogame as unknown as { d: { connect: () => unknown } }).d.connect = () => sock;
    bot.secrets.set("bynogameKey", "secret-key-123");
    sock.emit("connect");
    sock.emit("donate", { donationId: "d1", senderName: "Ahmet", message: "selamlar !sesdeğiştir spiker", amount: 30 });
    await vi.waitFor(() => expect(bot.donations.list(0)[0]?.actions.some((a) => a.action === "voice" && a.status === "done")).toBe(true));
    await bot.thanks.flush("donation");
    expect(posts().some((p) => p.includes("@Ahmet"))).toBe(true);
    await vi.waitFor(() => expect(bot.voices.current()?.name).toBe("Spiker"));
    expect(bot.db.prepare("SELECT username, amount FROM stream_events WHERE type = 'donation'").all()).toEqual([{ username: "Ahmet", amount: 30 }]);
  });
});

describe("Commands in a paid message", () => {
  const takes = { voice: (a: string) => (/^derin\b/i.test(a) ? 1 : null), sound: (a: string) => (/^davul\b/i.test(a) ? 1 : null) };
  it("finds each command, keeps the rest of the message for the alert, and ignores names without a command", () => {
    expect(readPaidMessage("Kral harikasın !efekt davul", takes)).toEqual({ requests: [{ action: "sound", arg: "davul" }], text: "Kral harikasın" });
    expect(readPaidMessage("!sesdegistir Derin olsun bu maç !EFEKT davul", takes)).toEqual({
      requests: [
        { action: "voice", arg: "Derin" },
        { action: "sound", arg: "davul" },
      ],
      text: "olsun bu maç",
    });
    expect(readPaidMessage("davul çal Derin olsun", takes)).toEqual({ requests: [], text: "davul çal Derin olsun" });
    // An unknown name: the command goes, the words stay, nothing is asked.
    expect(readPaidMessage("!efekt gitar lütfen", takes)).toEqual({ requests: [], text: "gitar lütfen" });
    // A song request takes the rest of its part.
    expect(readPaidMessage("selam !sr Duman Bu Akşam", takes)).toEqual({ requests: [{ action: "song", arg: "Duman Bu Akşam" }], text: "selam" });
  });
});
