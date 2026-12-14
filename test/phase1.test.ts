import { afterEach, describe, expect, it } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { silentLogger } from "../src/logger.js";
import { openDatabase } from "../src/db/database.js";
import type { KickApi } from "../src/kick/api.js";
import { compileTerm, containsLink, findBannedTerm, normalizeForMatch } from "../src/moderation/filters.js";
import { RepeatGuard, similarity } from "../src/moderation/repeatGuard.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const API2 = API.replace(/\/v1$/, "/v2");
const keys = rsaKeys();

class ScriptedAi implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  readonly requests: AiRequest<unknown>[] = [];
  /** Optional delay before answering (to let other messages arrive meanwhile). */
  wait: (() => Promise<void>) | undefined;
  constructor(public next: (req: AiRequest<unknown>) => Partial<BrainOutput> | Error) {}
  available() {
    return true;
  }
  async generate<T>(req: AiRequest<T>) {
    this.requests.push(req as AiRequest<unknown>);
    if (this.wait) await this.wait();
    const out = this.next(req as AiRequest<unknown>);
    if (out instanceof Error) throw out;
    const full: BrainOutput = { reply: "tamam", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null, ...out };
    return { data: req.schema.parse(full), model: "claude-haiku-5-5", usage: { inputTokens: 500, outputTokens: 50, cacheReadTokens: 2000, cacheWriteTokens: 0 } };
  }
}

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness(opts: { ai?: ScriptedAi; now?: () => number; live?: boolean; onRestart?: () => void } = {}) {
  let n = 0;
  const slugs: Record<string, number> = { trol: 5005, mod1: 6006 };
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `sent-${++n}` } }))
    .on("DELETE", `${API}/chat/`, () => new Response(null, { status: 204 }))
    .on("POST", `${API}/moderation/bans`, () => json({ data: {}, message: "OK" }))
    .on("DELETE", `${API}/moderation/bans`, () => json({ data: {}, message: "OK" }))
    .on("PATCH", `${API}/channels`, () => new Response(null, { status: 204 }))
    .on("GET", `${API}/channels`, (call) => {
      const slug = call.url.searchParams.get("slug");
      if (slug) return json({ data: slugs[slug] ? [{ broadcaster_user_id: slugs[slug], slug, stream_title: "" }] : [] });
      return json({ data: [{ broadcaster_user_id: 1001, slug: "mcvckaharamamm", stream_title: "Immortal yolu", category: { id: 9, name: "Dota 2" }, stream: { is_live: opts.live ?? true, start_time: "2026-12-02T18:00:00Z" } }] });
    })
    .on("GET", `${API2}/categories`, () => json({ data: [{ id: 26, name: "Just Chatting" }, { id: 9, name: "Dota 2" }], message: "OK", pagination: {} }));
  const bot = new CamelBot(testConfig(), {
    log: silentLogger(),
    fetchImpl: fake.fetch,
    dbFile: ":memory:",
    aiProviders: opts.ai ? [opts.ai] : [],
    chatGapMs: 0,
    rng: () => 0.42,
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.onRestart ? { onRestart: opts.onRestart } : {}),
  });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = opts.live ?? true;
  let id = 0;
  const say = async (content: string, who: { senderId?: number; senderName?: string; badges?: string[] } = {}, extra: Record<string, unknown> = {}) => {
    await bot.handleChat(chatMessage({ content, message_id: `in-${++id}`, ...who, ...extra }));
  };
  const posted = () => fake.callsTo("POST", `${API}/chat`).map((c) => JSON.parse(c.body) as { content: string; reply_to_message_id?: string });
  const bans = () => fake.callsTo("POST", `${API}/moderation/bans`).map((c) => JSON.parse(c.body) as { user_id: number; duration?: number });
  const deletes = () => fake.callsTo("DELETE", `${API}/chat/`).length;
  return { bot, fake, say, posted, bans, deletes };
}

const PATRON = { senderId: 1001, senderName: "mcvckaharamamm", badges: ["broadcaster"] };
const VIEWER = { senderId: 2002, senderName: "izleyici" };
const SUB = { senderId: 3003, senderName: "abone", badges: ["subscriber"] };
const MOD = { senderId: 6006, senderName: "mod1", badges: ["moderator"] };

describe("moderation filters", () => {
  const terms = [compileTerm("nigger", "slur"), compileTerm("pis kürt", "slur"), compileTerm("kys", "threat")].filter((t) => t !== undefined);

  it("sees through leetspeak, repeated letters, spacing and Turkish case", () => {
    expect(findBannedTerm("N1GG3R", terms)?.term).toBe("nigger");
    expect(findBannedTerm("niiiggggerrr lol", terms)?.term).toBe("nigger");
    expect(findBannedTerm("n i g g e r", terms)?.term).toBe("nigger");
    expect(findBannedTerm("PİS KÜRT", terms)?.term).toBe("pis kurt");
    expect(findBannedTerm("git kys", terms)?.kind).toBe("threat");
  });

  it("leaves normal words and ordinary swearing alone", () => {
    for (const ok of ["Niger nehri", "amk bu ne oyun", "siktir git", "kurt gibi oynadı", "keyser"]) {
      expect(findBannedTerm(ok, terms)).toBeUndefined();
    }
  });

  it("detects links but not emotes or numbers", () => {
    for (const link of ["https://x.com/a", "www.site.com", "bak discord.gg/abc", "site.com.tr", "BIT.LY/xyz"]) expect(containsLink(link)).toBe(true);
    for (const text of ["[emote:37226:KEKW]", "3.5k mmr", "a.b", "saat 21.30"]) expect(containsLink(text)).toBe(false);
  });

  it("normalises consistently", () => {
    expect(normalizeForMatch("  Şap!ka  ÇİÇEK ")).toBe("sapika cicek");
  });
});

describe("repeat-question detection", () => {
  const guard = new RepeatGuard({ db: openDatabase(":memory:"), api: {} as KickApi, homeId: () => 1, botName: "CamelBot", log: silentLogger(), now: () => 0 });
  const sim = (a: string, b: string) => similarity(guard.normalize(a), guard.normalize(b));

  it("ignores CamelBot's name, mentions, emotes, punctuation and stretched letters", () => {
    expect(guard.normalize("@CamelBot MMR kaççç??")).toBe("mr kac");
    expect(guard.normalize("camel bot naber [emote:1:KEKW]")).toBe("naber kekw");
    expect(guard.normalize("CamelBot")).toBe("");
  });

  it("treats rewordings as the same question and different questions as different", () => {
    expect(sim("camelbot naber", "naberrr camelbot?")).toBe(1);
    expect(sim("camelbot invoker build ne", "camelbot invoker build ne olmalı")).toBeGreaterThanOrEqual(0.8);
    expect(sim("camelbot pudge iyi mi", "camelbot invoker iyi mi")).toBeLessThan(0.8);
    expect(sim("bugün maçı kazanır mıyız", "bugün maçı kaybeder miyiz")).toBeLessThan(0.8);
  });
});

describe("moderation in chat", () => {
  it("warns, then escalates timeouts for links from non-subs; subs and mods may post links", async () => {
    const h = harness();
    await h.say("bak https://spam.example.com", VIEWER);
    expect(h.deletes()).toBe(1);
    expect(h.bans()).toEqual([]);
    expect(h.posted().at(-1)?.content).toMatch(/link/);
    await h.say("www.spam.com", VIEWER);
    expect(h.bans().at(-1)).toMatchObject({ user_id: 2002, duration: 1 });
    await h.say("spam.com", VIEWER);
    expect(h.bans().at(-1)).toMatchObject({ duration: 10 });

    await h.say("https://ok.com", SUB);
    await h.say("https://ok.com", MOD);
    expect(h.deletes()).toBe(3);
  });

  it("deletes slurs with a 10-minute timeout, 24 hours on a repeat, never touching mods", async () => {
    const h = harness();
    await h.say("sen bir n1gger", VIEWER);
    expect(h.bans().at(-1)).toMatchObject({ user_id: 2002, duration: 10 });
    await h.say("niiigger", VIEWER);
    expect(h.bans().at(-1)).toMatchObject({ duration: 1440 });
    await h.say("faggot", MOD);
    expect(h.bans()).toHaveLength(2);
    const log = h.bot.db.prepare("SELECT action, reason FROM mod_log ORDER BY id").all();
    expect(log).toEqual([
      { action: "timeout 10m", reason: "slur" },
      { action: "timeout 1440m", reason: "slur" },
    ]);
  });

  it("catches repeated spam", async () => {
    const h = harness();
    for (let i = 0; i < 3; i++) await h.say("AAAA SPAM AAAA", VIEWER);
    expect(h.deletes()).toBe(1);
    expect(h.posted().at(-1)?.content).toMatch(/tekrar|Yavaşla/);
  });

  it("lets mods add and remove banned phrases", async () => {
    const h = harness();
    await h.say("!yasak ekle çok kötü söz", MOD);
    await h.say("bu cok kotu soz işte", VIEWER);
    expect(h.deletes()).toBe(1);
    await h.say("!yasak sil çok kötü söz", MOD);
    await h.say("çok kötü söz", SUB);
    expect(h.deletes()).toBe(1);
  });
});

describe("brain", () => {
  it("answers when named, as a threaded reply, and stores what it learned", async () => {
    const ai = new ScriptedAi(() => ({ reply: "@izleyici Pudge mi? Cesaretine hayranım.", remember: ["Pudge oynamayı seviyor"] }));
    const h = harness({ ai });
    await h.say("CamelBot pudge iyi mi", VIEWER);
    const last = h.posted().at(-1);
    expect(last?.content).toBe("Pudge mi? Cesaretine hayranım.");
    expect(last?.reply_to_message_id).toMatch(/^in-/);
    expect(h.bot.memory.get(2002).facts).toEqual(["Pudge oynamayı seviyor"]);
    const input = ai.requests[0]?.input ?? "";
    expect(input).toContain("ROLE: viewer");
    expect(input).toContain('"""CamelBot pudge iyi mi"""');
    expect(ai.requests[0]?.effort).toBe("low");
  });

  it("stays quiet when not addressed, but follows up briefly and answers replies to its own messages", async () => {
    let t = 1_800_000_000_000;
    const ai = new ScriptedAi(() => ({ reply: "efendim" }));
    const h = harness({ ai, now: () => t });
    await h.say("selam millet", VIEWER); // first message ever -> welcome
    expect(ai.requests).toHaveLength(1);
    t += 60_000;
    await h.say("bugün ne oynuyoruz", VIEWER);
    expect(ai.requests).toHaveLength(1);
    await h.say("camelbot naber", VIEWER);
    expect(ai.requests).toHaveLength(2);
    t += 10_000;
    await h.say("cevap versene", VIEWER); // follow-up within 20 s
    expect(ai.requests).toHaveLength(3);
    t += 30_000;
    await h.say("hala orada mısın", VIEWER);
    expect(ai.requests).toHaveLength(3);
    await h.say("evet sana diyorum", VIEWER, { replies_to: { message_id: "sent-1", content: "efendim", sender: { user_id: 1, username: "CamelBot" } } });
    expect(ai.requests).toHaveLength(4);
  });

  it("has no reply limits: every different question gets an answer", async () => {
    const ai = new ScriptedAi(() => ({ reply: "cevap" }));
    const h = harness({ ai, now: () => 1_900_000_000_000 });
    await h.say("!ping", VIEWER); // registers the viewer (no welcome for commands)
    for (const q of ["camelbot pudge iyi mi", "camelbot invoker iyi mi", "camelbot bugün kazanır mıyız", "camelbot saat kaç", "camelbot en iyi carry hangisi"]) {
      await h.say(q, VIEWER);
    }
    expect(h.posted().filter((p) => p.content === "cevap")).toHaveLength(5);
  });

  it("warns, then times out, then bans someone who asks the same thing again and again", async () => {
    let t = 1_900_000_000_000;
    const ai = new ScriptedAi((req) => {
      const task = req.input.slice(req.input.lastIndexOf("TASK:"));
      if (task.includes("Do NOT answer")) return { reply: "Duydum. Bir daha yazarsan susarsın." };
      if (task.includes("has just given them")) return { reply: "10 dakika dinlen." };
      if (task.includes("has just banned")) return { reply: "Güle güle." };
      return { reply: "cevap" };
    });
    const h = harness({ ai, now: () => t });
    await h.say("!ping", VIEWER);
    for (const q of ["camelbot mmr kaç", "CamelBot MMR kaç?"]) {
      await h.say(q, VIEWER);
      t += 31_000;
    }
    expect(h.posted().filter((p) => p.content === "cevap")).toHaveLength(2); // asking twice is fine

    await h.say("camelbot mmr kaççç", VIEWER);
    expect(h.posted().at(-1)?.content).toBe("Duydum. Bir daha yazarsan susarsın.");
    expect(h.bans()).toEqual([]);
    t += 31_000;
    await h.say("camelbot başka bir şey soracağım: en iyi offlaner kim", VIEWER); // a different question is fine
    expect(h.posted().at(-1)?.content).toBe("cevap");
    t += 31_000;

    await h.say("@CamelBot mmr kac", VIEWER);
    expect(h.bans()).toEqual([expect.objectContaining({ user_id: 2002, duration: 10 })]);
    expect(h.posted().at(-1)?.content).toBe("10 dakika dinlen.");

    t += 11 * 60_000; // back from the timeout, still at it
    await h.say("camelbot mmr kaç", VIEWER);
    expect(h.bans()).toHaveLength(2);
    expect(h.bans()[1]).not.toHaveProperty("duration");
    expect(h.posted().at(-1)?.content).toBe("Güle güle.");

    const log = h.bot.db.prepare("SELECT action, reason FROM mod_log ORDER BY id").all();
    expect(log).toEqual([
      { action: "warn", reason: "repeat" },
      { action: "timeout 10m", reason: "repeat" },
      { action: "ban", reason: "repeat" },
    ]);
  });

  it("warns repeaters with a fixed in-character line, never for questions left unanswered, and never checks mods", async () => {
    let t = 1_900_000_000_000;
    // The AI is down: asking again is not repeating (nobody answered), so nobody is punished.
    const down = harness({ now: () => t });
    for (let i = 0; i < 4; i++) {
      await down.say("camelbot selam", VIEWER);
      t += 31_000;
    }
    expect(down.posted().some((p) => /dakika/.test(p.content))).toBe(false);
    const h = harness({ now: () => t, ai: new ScriptedAi((req) => (/same thing/.test(req.input) ? new Error("down for the warning") : { reply: "Selam!" })) });
    await h.say("!ping", VIEWER);
    for (let i = 0; i < 3; i++) {
      await h.say("camelbot selam", VIEWER);
      t += 31_000; // slower than the chat-spam rule (3 identical in 30 s), so this is the repeat rule
    }
    expect(h.posted().at(-1)?.content).toMatch(/10 dakika/);
    for (let i = 0; i < 4; i++) await h.say("camelbot selam", MOD);
    expect(h.bans()).toEqual([]);
  });

  it("welcomes newcomers who arrive together in one shared line", async () => {
    const ai = new ScriptedAi((req) => ({ reply: req.input.includes("NEW CHATTERS") ? "Hoş geldiniz @b @c" : "Hoş geldin a" }));
    ai.wait = () => new Promise((r) => setTimeout(r, 30));
    const h = harness({ ai });
    await Promise.all([
      h.say("selam", { senderId: 7001, senderName: "a" }),
      h.say("merhaba", { senderId: 7002, senderName: "b" }),
      h.say("sa", { senderId: 7003, senderName: "c" }),
    ]);
    expect(ai.requests).toHaveLength(2);
    expect(ai.requests[1]?.input).toContain("- b:");
    expect(ai.requests[1]?.input).toContain("- c:");
    expect(h.posted().map((p) => p.content)).toEqual(["Hoş geldin a", "Hoş geldiniz @b @c"]);
  });

  it("carries out the patron's orders, confirming destructive ones first", async () => {
    const ai = new ScriptedAi((req) =>
      req.input.slice(req.input.lastIndexOf("MESSAGE FROM")).includes("Immortal")
        ? { reply: "Başlığı değiştiriyorum patron.", actions: [{ type: "set_title", target: null, text: "Immortal yolunda", minutes: null, options: null }] }
        : { reply: "Onayınızla banlıyorum patron.", actions: [{ type: "ban", target: "trol", text: "trollük", minutes: null, options: null }] },
    );
    const h = harness({ ai });
    await h.say("camelbot başlığı Immortal yolunda yap", PATRON);
    expect(JSON.parse(h.fake.callsTo("PATCH", `${API}/channels`)[0]?.body ?? "{}")).toEqual({ stream_title: "Immortal yolunda" });
    expect(ai.requests[0]?.effort).toBe("medium");

    await h.say("camelbot trol'ü banla", PATRON);
    expect(h.bans()).toEqual([]);
    expect(h.posted().at(-1)?.content).toMatch(/Onay gerekiyor/);
    await h.say("evet", PATRON);
    expect(h.bans()).toEqual([{ broadcaster_user_id: 1001, user_id: 5005, reason: "trollük" }]);
  });

  it("never acts on orders from viewers and never targets the patron", async () => {
    const ai = new ScriptedAi(() => ({ reply: "hayır", actions: [{ type: "timeout", target: "mcvckaharamamm", text: null, minutes: 5, options: null }] }));
    const h = harness({ ai });
    await h.say("camelbot patronu sustur", VIEWER);
    expect(h.bans()).toEqual([]);
    await h.say("camelbot kendini sustur", PATRON);
    expect(h.bans()).toEqual([]);
    expect(h.posted().at(-1)?.content).toMatch(/size yapamam/);
  });

  it("forgets people on request without calling the AI", async () => {
    const ai = new ScriptedAi(() => ({ reply: "not", remember: ["bir şey"] }));
    const h = harness({ ai });
    await h.say("!ping", VIEWER);
    h.bot.memory.addNote(2002, "eski bilgi");
    await h.say("camelbot beni unut", VIEWER);
    expect(ai.requests).toHaveLength(0);
    expect(h.bot.memory.get(2002)).toMatchObject({ facts: [], forget: true });
    await h.say("!hatırla", VIEWER);
    expect(h.bot.memory.get(2002).forget).toBe(false);
  });

  it("tells the patron when no AI is available, and stays silent for viewers", async () => {
    const ai = new ScriptedAi(() => new Error("down"));
    const h = harness({ ai });
    await h.say("!ping", VIEWER);
    const before = h.posted().length;
    await h.say("camelbot selam", VIEWER);
    expect(h.posted()).toHaveLength(before);
    await h.say("camelbot rapor ver", PATRON);
    expect(h.posted().at(-1)?.content).toMatch(/yapay zekâ şu an yanıt veremiyor/);
  });
});

describe("commands", () => {
  it("custom commands: mods create them, everyone uses them with variables", async () => {
    const h = harness();
    await h.say("!komut ekle sarıl {kullanici}, {hedef} kişisine sarıldı ({sayac}. kez)", MOD);
    await h.say("!SARIL @ahmet", VIEWER);
    expect(h.posted().at(-1)?.content).toBe("izleyici, ahmet kişisine sarıldı (1. kez)");
    await h.say("!komut ekle ping bozuk", MOD);
    expect(h.posted().at(-1)?.content).toMatch(/kendi komutu/);
    await h.say("!komut sil sarıl", MOD);
    const count = h.posted().length;
    await h.say("!sarıl", VIEWER);
    expect(h.posted()).toHaveLength(count);
  });

  it("timers post only while live and after enough chat", async () => {
    let t = 2_000_000_000_000;
    const h = harness({ now: () => t });
    await h.say("!zamanlayıcı ekle 5 Discord: discord.gg/camel", MOD);
    const timers = h.bot.commands.plugins.find((p) => p.name === "timers") as unknown as { tick(): Promise<void> };
    const before = h.posted().length;
    t += 6 * 60_000;
    await timers.tick();
    expect(h.posted()).toHaveLength(before); // nobody chatted
    for (let i = 0; i < 5; i++) await h.say(`mesaj ${i}`, { senderId: 7000 + i, senderName: `u${i}`, badges: ["subscriber"] });
    await timers.tick();
    expect(h.posted().at(-1)?.content).toBe("Discord: discord.gg/camel");
    h.bot.live.isLive = false;
    t += 60 * 60_000;
    const n = h.posted().length;
    await timers.tick();
    expect(h.posted()).toHaveLength(n);
  });

  it("polls collect one vote per person and announce the winner", async () => {
    const h = harness();
    await h.say("!anket Hangi hero? | Pudge | Invoker | Axe", MOD);
    expect(h.posted().at(-1)?.content).toMatch(/1\) Pudge · 2\) Invoker · 3\) Axe/);
    await h.say("1", { senderId: 8001, senderName: "a", badges: ["subscriber"] });
    await h.say("2", { senderId: 8002, senderName: "b", badges: ["subscriber"] });
    await h.say("!oy 2", { senderId: 8003, senderName: "c", badges: ["subscriber"] });
    await h.say("2", { senderId: 8001, senderName: "a", badges: ["subscriber"] }); // changes vote
    await h.say("!anketbitir", MOD);
    expect(h.posted().at(-1)?.content).toMatch(/Invoker: 3 \(%100\).*Kazanan: Invoker/);
  });

  it("fun and info commands", async () => {
    const h = harness();
    await h.say("!zar 1 6", PATRON);
    expect(h.posted().at(-1)?.content).toBe("Zar: 3");
    await h.say("!yazıtura", VIEWER);
    expect(h.posted().at(-1)?.content).toBe("Yazı.");
    await h.say("!kategori just chatting", MOD);
    expect(JSON.parse(h.fake.callsTo("PATCH", `${API}/channels`)[0]?.body ?? "{}")).toEqual({ category_id: 26 });
    await h.say("!kategori", VIEWER);
    expect(h.posted().at(-1)?.content).toBe("Kategori: Just Chatting");
  });

  it("weather from Open-Meteo", async () => {
    const h = harness();
    h.fake
      .on("GET", "https://geocoding-api.open-meteo.com/", () => json({ results: [{ name: "Ankara", latitude: 39.9, longitude: 32.8 }] }))
      .on("GET", "https://api.open-meteo.com/", () => json({ current: { temperature_2m: 4.4, apparent_temperature: 1.2, weather_code: 3, wind_speed_10m: 12 } }));
    await h.say("!hava", VIEWER);
    expect(h.posted().at(-1)?.content).toBe("Ankara: 4°C (hissedilen 1°C), kapalı, rüzgâr 12 km/s.");
  });

  it("status for mods", async () => {
    const ai = new ScriptedAi(() => ({ reply: "x" }));
    const h = harness({ ai });
    await h.say("!durum", MOD);
    expect(h.posted().at(-1)?.content).toMatch(/Model: claude-haiku-5-5 · claude hazır · bugünkü harcama \$0\.000/);
  });
});

describe("offline and always-up", () => {
  it("answers the patron any time but viewers only while live; moderation and commands never sleep", async () => {
    const ai = new ScriptedAi(() => ({ reply: "efendim" }));
    const h = harness({ ai, live: false });
    await h.say("selam", VIEWER); // first message while offline: no welcome
    await h.say("camelbot naber", VIEWER);
    expect(ai.requests).toHaveLength(0);
    await h.say("camelbot naber", PATRON);
    expect(ai.requests).toHaveLength(1);

    await h.say("bak https://spam.example.com", VIEWER);
    expect(h.deletes()).toBe(1);
    const before = h.posted().length;
    await h.say("!zar", VIEWER);
    expect(h.posted()).toHaveLength(before + 1);

    h.bot.live.isLive = true;
    await h.say("camelbot şimdi?", VIEWER);
    expect(ai.requests).toHaveLength(2);
  });

  it("restarts only when asked with the panel's header", async () => {
    let restarted = 0;
    const h = harness({ onRestart: () => restarted++ });
    expect((await h.bot.privateServer.inject({ method: "POST", url: "/admin/restart" })).statusCode).toBe(403);
    const ok = await h.bot.privateServer.inject({ method: "POST", url: "/admin/restart", headers: { "x-camelbot": "restart" } });
    expect(ok.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 150));
    expect(restarted).toBe(1);
  });
});
