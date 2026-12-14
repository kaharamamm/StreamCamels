import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../src/db/database.js";
import { formatAmount } from "../src/donations/donations.js";
import { parseEcb } from "../src/donations/rates.js";
import { StreamElements, tipIn } from "../src/donations/streamelements.js";
import { donationsIn, Streamlabs } from "../src/donations/streamlabs.js";
import type { IncomingDonation, SocketFactory } from "../src/donations/types.js";
import { silentLogger } from "../src/logger.js";
import { SettingsStore } from "../src/settings/settings.js";
import { API, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();
const local = { host: "localhost:3000", "x-camelbot": "panel" };
const ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const ECB_XML = `<gesmes:Envelope><Cube><Cube time='2026-12-04'><Cube currency='USD' rate='1.0500'/><Cube currency='TRY' rate='42.0000'/><Cube currency='GBP' rate='0.8400'/></Cube></Cube></gesmes:Envelope>`;

let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

/** A lira streamer (the owner's install) unless `currency` says otherwise; dollars are the default for a new one. */
function harness(currency: "TRY" | "USD" = "TRY") {
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: `m-${Math.random()}` } }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }))
    .on("GET", ECB, () => new Response(ECB_XML))
    .on("POST", "https://api.elevenlabs.io/v1/text-to-speech/", () => new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  bot.live.isLive = true;
  bot.secrets.set("elevenLabsApiKey", "k");
  bot.settings.update("voice", {
    defaultId: "v-camel",
    defaultName: "CamelBot",
    menu: [
      { name: "Kazıcı", voiceId: "v-dig", enVoiceId: "", description: "gruff digger" },
      { name: "Spiker", voiceId: "v-caster", enVoiceId: "", description: "esports caster" },
    ],
  });
  if (currency === "TRY") {
    bot.settings.update("bot", { currency: "TRY" });
    bot.settings.update("donations", { bigFrom: 250, voice: { enabled: true, min: 20, minKicks: 100 } });
  }
  const give = (d: Partial<IncomingDonation> & { externalId: string }) =>
    bot.donations.receive({ platform: "bynogame", sender: "Ahmet", message: "", amount: 50, currency: "TRY", test: false, ...d });
  const row = (id: number | null) => bot.donations.list(0).find((r) => r.id === id)!;
  const posts = () => fake.callsTo("POST", `${API}/chat`).map((c) => (JSON.parse(c.body) as { content: string }).content);
  return { bot, fake, give, row, posts };
}

describe("Donations from any platform", () => {
  it("handles a donation once: alert, count, thanks, and the voice its command asks for", async () => {
    const { bot, give, row } = harness();
    const id = await give({ externalId: "d1", amount: 150, message: "Kral süper !sesdeğiştir spiker" });
    expect(await give({ externalId: "d1", amount: 150, message: "Kral süper !sesdeğiştir spiker" })).toBeNull();
    expect(bot.voices.current()?.name).toBe("Spiker");
    expect(row(id).actions.map((a) => [a.action, a.status])).toEqual([
      ["alert", "done"],
      ["voice", "done"],
    ]);
    // The command is not part of the message the alert shows.
    expect(bot.alerts.list()[0]).toMatchObject({ type: "donation", who: "Ahmet", amount: 150, title: "₺150", source: "BynoGame", message: "Kral süper", big: false });
    expect(bot.db.prepare("SELECT username, amount FROM stream_events WHERE type = 'donation'").all()).toEqual([{ username: "Ahmet", amount: 150 }]);
    expect(bot.donations.stats(0)).toMatchObject({ total: 150, count: 1, rewardsDone: 1, rewardsTotal: 1, needsYou: 0 });
  });

  it("follows the rules: off, under the price, a banned link, and reading aloud with no command", async () => {
    const { bot, give, row } = harness();
    // Under the voice price (₺20 here).
    const cheap = await give({ externalId: "c1", amount: 10, message: "!sesdeğiştir kazıcı" });
    expect(row(cheap).actions.find((a) => a.action === "voice")).toMatchObject({ status: "skipped", detail: "under ₺20" });
    // Song requests are off by default.
    const song = await give({ externalId: "s1", amount: 500, message: "!sr Duman Bu Akşam" });
    expect(row(song).actions.find((a) => a.action === "song")).toMatchObject({ status: "skipped", detail: "song requests for donations is off" });
    // Reading aloud, when on, needs no command; a link is never read.
    bot.settings.update("donations", { read: { enabled: true, min: 50, minKicks: 250 } });
    // With no alerts page open in OBS nobody would hear it: failed, so the King can try it again.
    const unheard = await give({ externalId: "r0", amount: 60, message: "Kral bu maç senin" });
    expect(row(unheard).actions.find((a) => a.action === "read")).toMatchObject({ status: "failed" });
    bot.sounds.playerEvent({ event: "ready" });
    const read = await give({ externalId: "r1", amount: 60, message: "Kral bu maç senin" });
    expect(row(read).actions.find((a) => a.action === "read")).toMatchObject({ status: "done" });
    const link = await give({ externalId: "r2", amount: 60, message: "bakın www.example.com" });
    expect(row(link).actions.find((a) => a.action === "read")).toMatchObject({ status: "skipped", detail: "has a banned word or a link" });
    // Skipped rewards are not counted as owed; the unheard one is.
    expect(bot.donations.stats(0)).toMatchObject({ rewardsDone: 1, rewardsTotal: 2, needsYou: 1 });
  });

  it("converts other currencies to the King's with the ECB rates, and says when there is no rate", async () => {
    const { bot, give, row } = harness();
    const usd = await give({ platform: "streamlabs", externalId: "u1", amount: 5, currency: "USD", message: "!sesdeğiştir kazıcı" });
    expect(row(usd)).toMatchObject({ worth: 200, label: "Streamlabs" });
    expect(bot.alerts.list()[0]).toMatchObject({ title: "$5", amount: 200, source: "Streamlabs" });
    expect(row(usd).actions.find((a) => a.action === "voice")?.status).toBe("done");
    const odd = await give({ platform: "streamelements", externalId: "x1", amount: 5, currency: "XYZ", message: "!sesdeğiştir spiker" });
    expect(row(odd).actions.find((a) => a.action === "voice")).toMatchObject({ status: "skipped", detail: "no exchange rate for XYZ" });
    expect(formatAmount(5, "USD", 200, "TRY")).toBe("$5 · ₺200");
    expect(formatAmount(150, "TRY", 150, "TRY")).toBe("₺150");
    expect(formatAmount(2.5, "EUR", null, "TRY")).toBe("€2.50");
    expect(formatAmount(1500, "KICKS", null, "TRY")).toBe("1,500 KICKs");
  });

  it("a test donation shows the alert and what it would do, without thanking, counting or rewarding", async () => {
    const { bot, row, posts } = harness();
    const res = await bot.privateServer.inject({ method: "POST", url: "/api/donations/test", headers: local, payload: { amount: 100, message: "deneme !sesdeğiştir spiker" } });
    const id = (res.json() as { id: number }).id;
    expect(bot.alerts.list()[0]).toMatchObject({ type: "donation", test: true, source: "CamelBot test", message: "deneme" });
    expect(row(id).actions).toEqual([expect.objectContaining({ action: "alert", status: "test" }), expect.objectContaining({ action: "voice", status: "test", detail: "would do it" })]);
    expect(bot.voices.current()?.name).not.toBe("Spiker");
    // A voice that is not in the menu is reported, not promised.
    const unknown = await bot.privateServer.inject({ method: "POST", url: "/api/donations/test", headers: local, payload: { amount: 100, message: "!sesdeğiştir ninja" } });
    expect(row((unknown.json() as { id: number }).id).actions.find((a) => a.action === "voice")).toMatchObject({ status: "test", detail: "would not: no voice \"ninja\"" });
    await bot.thanks.flush("donation");
    expect(posts()).toEqual([]);
    expect(bot.donations.stats(0)).toMatchObject({ total: 0, count: 0, rewardsTotal: 0 });
    expect(bot.db.prepare("SELECT COUNT(*) AS n FROM stream_events WHERE type = 'donation'").get()).toEqual({ n: 0 });
  });

  it("tracks a paid song until it plays, and lets the King retry or close one that failed", async () => {
    const { bot, give, row } = harness();
    bot.settings.update("donations", { song: { enabled: true, min: 100, minKicks: 500 } });
    const request = vi.spyOn(bot.songs, "request").mockResolvedValue({ ok: true, position: 2, waitSeconds: 300, song: { title: "Bu Akşam" } as never });
    const id = await give({ externalId: "s1", amount: 100, message: "!sr Duman Bu Akşam" });
    const act = row(id).actions.find((a) => a.action === "song")!;
    expect(act).toMatchObject({ status: "waiting", detail: "#2 · Bu Akşam" });
    expect(request.mock.calls[0]![0]).toMatchObject({ query: "Duman Bu Akşam", source: "donation", redemptionId: `don:${act.id}` });
    // The song queue reports back through the same id when the song starts.
    (bot.songs as unknown as { d: { played: (id: string) => void } }).d.played(`don:${act.id}`);
    expect(row(id).actions.find((a) => a.action === "song")).toMatchObject({ status: "done", detail: "played Bu Akşam" });

    request.mockResolvedValueOnce({ ok: false, code: "notFound" });
    const bad = await give({ externalId: "s2", amount: 120, message: "!sr asdfgh" });
    const failed = row(bad).actions.find((a) => a.action === "song")!;
    expect(failed).toMatchObject({ status: "failed", detail: "song not found" });
    expect(bot.donations.stats(0).needsYou).toBe(1);
    // Retry asks again; this time it plays at once.
    request.mockResolvedValueOnce({ ok: true, position: 0, waitSeconds: 0, song: { title: "Başka" } as never });
    const retry = await bot.privateServer.inject({ method: "POST", url: `/api/donations/actions/${failed.id}/retry`, headers: local });
    expect(retry.statusCode).toBe(200);
    expect(row(bad).actions.find((a) => a.action === "song")).toMatchObject({ status: "done", detail: "playing Başka" });
    // A done one cannot be retried; a failed one can be marked handled.
    expect((await bot.privateServer.inject({ method: "POST", url: `/api/donations/actions/${failed.id}/retry`, headers: local })).statusCode).toBe(409);
    request.mockResolvedValueOnce({ ok: false, code: "full" });
    const third = await give({ externalId: "s3", amount: 120, message: "!sr bir şarkı" });
    const f3 = row(third).actions.find((a) => a.action === "song")!;
    expect((await bot.privateServer.inject({ method: "POST", url: `/api/donations/actions/${f3.id}/handled`, headers: local })).statusCode).toBe(200);
    expect(bot.donations.stats(0).needsYou).toBe(0);
  });

  it("a voice switch or song still waiting when CamelBot stops needs the King after the restart", async () => {
    const { bot, give, row } = harness();
    bot.settings.update("donations", { song: { enabled: true, min: 100, minKicks: 500 } });
    vi.spyOn(bot.songs, "request").mockResolvedValue({ ok: true, position: 3, waitSeconds: 600, song: { title: "Uzun" } as never });
    const id = await give({ externalId: "w1", amount: 100, message: "!sr uzun şarkı" });
    bot.donations.recover();
    expect(row(id).actions.find((a) => a.action === "song")).toMatchObject({ status: "failed", detail: "CamelBot restarted before it happened" });
  });

  it("KICKs go through the same rules, priced in KICKs", async () => {
    const { bot } = harness();
    const kicks = (id: string, amount: number, message: string) =>
      bot.bus.emit("kick.event", { messageId: id, subscriptionId: undefined, type: "kicks.gifted", version: "1", timestamp: "", payload: { sender: { username: "zengin", user_id: 77 }, gift: { amount, name: "Rage", message } } });
    await kicks("k1", 50, "!sesdeğiştir kazıcı");
    await vi.waitFor(() => expect(bot.donations.list(0)).toHaveLength(1));
    expect(bot.donations.list(0)[0]!.actions.find((a) => a.action === "voice")).toMatchObject({ status: "skipped", detail: "under 100 KICKs" });
    await kicks("k2", 100, "!sesdeğiştir kazıcı");
    await vi.waitFor(() => expect(bot.voices.current()?.name).toBe("Kazıcı"));
    expect(bot.donations.stats(0)).toMatchObject({ kicks: 150, kicksCount: 2, total: 0 });
    expect(bot.alerts.list()[0]).toMatchObject({ type: "kicks", amount: 100 });
  });

  it("shows money in dollars by default, and a new currency converts the prices at the day's rate", async () => {
    const { bot, give, row, posts } = harness("USD");
    expect(bot.settings.get().bot.currency).toBe("USD");
    // ₺150 on BynoGame is $3.75 at the test rates (40 lira a dollar); the alert says what was given.
    const id = await give({ externalId: "d1", amount: 150, sender: "Kerem", message: "" });
    expect(row(id)).toMatchObject({ amount: 150, currency: "TRY", worth: 3.75 });
    expect(bot.alerts.list()[0]).toMatchObject({ title: "₺150", amount: 3.75 });
    expect(bot.donations.stats(0)).toMatchObject({ total: 3.75, biggest: { amount: 3.75, sender: "Kerem" } });
    expect(bot.db.prepare("SELECT value_usd FROM donations WHERE id = ?").get(id)).toEqual({ value_usd: 3.75 });
    await bot.thanks.flush("donation");
    // Chat is Turkish: "$3,75".
    expect(posts().at(-1)).toContain("$3,75");
    // Under the dollar voice price ($1 by default).
    const cheap = await give({ externalId: "d2", amount: 20, message: "!sesdeğiştir kazıcı" });
    expect(row(cheap).actions.find((a) => a.action === "voice")).toMatchObject({ status: "skipped", detail: "under $1" });

    // Lira: prices convert (two significant digits) and lira donations show exactly what was given.
    const before = bot.settings.get().donations;
    const res = await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/bot", headers: local, payload: { currency: "TRY" } });
    expect(res.statusCode).toBe(200);
    expect(bot.settings.get().bot.currency).toBe("TRY");
    expect(bot.settings.get().donations).toMatchObject({ alertFrom: 0, bigFrom: before.bigFrom * 40, voice: { min: 40, minKicks: before.voice.minKicks }, read: { min: 80 } });
    expect(row(id).worth).toBe(150);
    // Saving the same currency again changes nothing; an unknown one is refused.
    await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/bot", headers: local, payload: { currency: "TRY", name: "CamelBot" } });
    expect(bot.settings.get().donations.voice.min).toBe(40);
    expect((await bot.privateServer.inject({ method: "PATCH", url: "/api/settings/bot", headers: local, payload: { currency: "XYZ" } })).statusCode).toBe(400);
  });

  it("an install from before keeps lira, its prices and its other settings", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db, 13);
    db.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('fx_rates', ?, 0)").run(JSON.stringify({ date: "2026-12-04", fetchedAt: 0, perEur: { USD: 1.05, TRY: 42 } }));
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('donations', ?, 0)").run(JSON.stringify({ alertFromTry: 5, bigFromTry: 100, voice: { enabled: true, minTry: 20, minKicks: 100 }, read: { enabled: true, minTry: 50, minKicks: 250 } }));
    db.prepare("INSERT INTO donations (platform, external_id, at, sender, message, amount, currency, amount_try, test) VALUES ('bynogame', 'b1', 1, 'Ali', '', 80, 'TRY', 80, 0), ('streamlabs', 's1', 2, 'Bo', '', 5, 'USD', 200, 0)").run();
    migrate(db);
    expect(db.prepare("SELECT external_id, value_usd FROM donations ORDER BY id").all().map((r) => ({ ...r }))).toEqual([
      { external_id: "b1", value_usd: 2 },
      { external_id: "s1", value_usd: 5 },
    ]);
    // The bot group was never saved: its .env name (the seed) stays; lira, Turkish chat and the old defaults (Istanbul,
    // Ankara, "Kralım") are kept, since .env time zone and city are first-run values only now.
    const s = new SettingsStore(db, { bot: { name: "DeveBot", timezone: "Europe/Berlin" } }).get();
    expect(s.bot).toMatchObject({ name: "DeveBot", timezone: "Europe/Istanbul", weatherCity: "Ankara", currency: "TRY", language: "tr", ownerAddress: "Kralım", ownerTitle: "Kral" });
    // Saved prices stay; the rules it never saved keep the old lira defaults (₺50 video, ₺100 media share).
    expect(s.donations).toMatchObject({ alertFrom: 5, bigFrom: 100, voice: { enabled: true, min: 20, minKicks: 100 }, read: { min: 50 }, song: { enabled: false, min: 100 }, video: { min: 50, minKicks: 300 }, share: { min: 100 } });
    // An install that never saved donation prices keeps every old lira default.
    const plain = new DatabaseSync(":memory:");
    migrate(plain, 13);
    plain.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('talk', '{}', 0)").run();
    migrate(plain);
    expect(new SettingsStore(plain).get()).toMatchObject({ bot: { currency: "TRY" }, donations: { alertFrom: 0, bigFrom: 250, voice: { min: 20 }, read: { min: 50 }, song: { min: 100 }, sound: { min: 30 }, video: { min: 50 }, share: { min: 100 } } });
    // A new install starts in dollars and English, with no words or city of its own.
    const fresh = new DatabaseSync(":memory:");
    migrate(fresh);
    expect(new SettingsStore(fresh).get().bot).toMatchObject({ currency: "USD", language: "en", weatherCity: "", ownerAddress: "", ownerTitle: "" });
  });

  it("stores pasted platform tokens without ever sending them back", async () => {
    const { bot } = harness();
    const sockets: FakeSocket[] = [];
    (bot.streamlabs as unknown as { d: { socket: SocketFactory } }).d.socket = (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s as unknown as WebSocket;
    };
    expect((await bot.privateServer.inject({ method: "POST", url: "/api/donations/platform/streamlabs", headers: local, payload: { token: "short" } })).statusCode).toBe(400);
    const token = "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.abcdefghijklmnop";
    const res = await bot.privateServer.inject({ method: "POST", url: "/api/donations/platform/streamlabs", headers: local, payload: { token } });
    expect(res.statusCode).toBe(200);
    expect(sockets[0]?.url).toContain("sockets.streamlabs.com");
    const page = await bot.privateServer.inject({ method: "GET", url: "/api/donations?range=today", headers: local });
    expect(page.body).not.toContain(token);
    expect((page.json() as { platforms: { streamlabs: { configured: boolean } } }).platforms.streamlabs.configured).toBe(true);
    await bot.privateServer.inject({ method: "POST", url: "/api/donations/platform/streamlabs/forget", headers: local });
    expect(bot.secrets.get("streamlabsToken")).toBeUndefined();
    expect(sockets[0]?.closed).toBe(true);
  });
});

class FakeSocket {
  sent: string[] = [];
  closed = false;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.closed = true;
  }
  receive(data: string) {
    this.onmessage?.({ data });
  }
}

describe("Donation platforms", () => {
  it("reads the ECB rates", () => {
    expect(parseEcb(ECB_XML)).toEqual({ date: "2026-12-04", perEur: { USD: 1.05, TRY: 42, GBP: 0.84 } });
    expect(parseEcb("<html>maintenance</html>")).toBeNull();
  });

  it("Streamlabs: speaks socket.io's framing and passes donations on", () => {
    const got: IncomingDonation[] = [];
    let sock: FakeSocket | undefined;
    const sl = new Streamlabs({ token: () => "tok", onDonation: (d) => got.push(d), log: silentLogger(), now: () => 5, socket: (url) => (sock = new FakeSocket(url)) as unknown as WebSocket });
    sl.start();
    expect(sock!.url).toBe("wss://sockets.streamlabs.com/socket.io/?token=tok&EIO=3&transport=websocket");
    sock!.receive('0{"sid":"x","pingInterval":25000,"pingTimeout":60000}');
    sock!.receive("40");
    expect(sl.status()).toMatchObject({ connected: true, connectedAt: 5 });
    sock!.receive(`42["event",{"type":"donation","for":"streamlabs","message":[{"_id":"a1","name":"kerem","amount":"5.00","currency":"usd","message":"gg"}]}]`);
    sock!.receive(`42["event",{"type":"follow","for":"twitch_account","message":[{"name":"x"}]}]`);
    expect(got).toEqual([{ platform: "streamlabs", externalId: "a1", sender: "kerem", message: "gg", amount: 5, currency: "USD", test: false }]);
    sock!.receive("44");
    expect(sl.status().lastError).toBe("Streamlabs refused the token");
    sl.stop();
    expect(sock!.closed).toBe(true);
    expect(donationsIn({ type: "donation", message: [{ _id: "b", amount: "0" }] })).toEqual([]);
  });

  it("StreamElements: subscribes to tips and passes successful ones on", () => {
    const got: IncomingDonation[] = [];
    let sock: FakeSocket | undefined;
    const se = new StreamElements({ token: () => "aaa.bbb.ccc", onDonation: (d) => got.push(d), log: silentLogger(), now: () => 9, socket: (url) => (sock = new FakeSocket(url)) as unknown as WebSocket });
    se.start();
    sock!.receive(JSON.stringify({ type: "welcome" }));
    expect(JSON.parse(sock!.sent[0]!)).toMatchObject({ type: "subscribe", data: { topic: "channel.tips", token: "aaa.bbb.ccc", token_type: "jwt" } });
    sock!.receive(JSON.stringify({ type: "response", nonce: "camelbot-tips", data: { message: "ok" } }));
    expect(se.status().connected).toBe(true);
    sock!.receive(JSON.stringify({ type: "message", topic: "channel.tips", data: { _id: "t1", donation: { user: { username: "elif" }, message: "selam", amount: 10, currency: "eur" }, status: "success" } }));
    expect(got).toEqual([{ platform: "streamelements", externalId: "t1", sender: "elif", message: "selam", amount: 10, currency: "EUR", test: false }]);
    expect(tipIn({ _id: "t2", donation: { amount: 10 }, status: "failed" })).toBeNull();
    sock!.receive(JSON.stringify({ type: "response", error: "err_unauthorized", data: { message: "bad token" } }));
    expect(se.status()).toMatchObject({ connected: false, lastError: "StreamElements refused the token" });
    expect(sock!.closed).toBe(true);
  });
});
