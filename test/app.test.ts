import { afterEach, describe, expect, it } from "vitest";
import { CamelBot } from "../src/app.js";
import { silentLogger } from "../src/logger.js";
import { API, chatMessage, FakeFetch, ID, json, kickHeaders, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();
let bot: CamelBot | undefined;

afterEach(async () => {
  await bot?.stop();
  bot = undefined;
});

function makeBot(fake: FakeFetch): CamelBot {
  fake.on("GET", `${API}/public-key`, () => new Response(keys.publicPem));
  bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:" });
  return bot;
}

function loginStreamer(b: CamelBot): void {
  b.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
}

async function deliver(b: CamelBot, messageId: string, payload: unknown): Promise<number> {
  const body = JSON.stringify(payload);
  const res = await b.publicServer.inject({
    method: "POST",
    url: "/webhooks/kick",
    headers: kickHeaders(keys.privateKey, messageId, "chat.message.sent", body),
    payload: body,
  });
  await new Promise((r) => setTimeout(r, 30)); // let the after-response dispatch run
  return res.statusCode;
}

describe("CamelBot end to end", () => {
  it("serves the signed-in streamer's channel, not a fixed one", async () => {
    const fake = new FakeFetch().on("GET", `${API}/channels`, () => json({ data: [{ broadcaster_user_id: 2002, slug: "baska-yayinci" }] }));
    const b = makeBot(fake);
    expect(b.channelSlug()).toBe(testConfig().kick.channelSlug);
    b.tokens.save({ account: "streamer", userId: 2002, username: "Baska_Yayinci", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    expect(b.channelSlug()).toBe("baska_yayinci");
    await (b as unknown as { rememberChannel(n: string): Promise<string> }).rememberChannel("Baska_Yayinci");
    expect(b.channelSlug()).toBe("baska-yayinci");
    expect(b.status().channelSlug).toBe("baska-yayinci");
  });

  it("answers !ping from Kick chat with a reply in the streamer's channel", async () => {
    const fake = new FakeFetch().on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "sent-1" } }));
    const b = makeBot(fake);
    loginStreamer(b);

    expect(await deliver(b, "01A", chatMessage({ message_id: "orig-1", content: "!ping" }))).toBe(200);
    const sent = fake.callsTo("POST", `${API}/chat`);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toMatchObject({ type: "bot", reply_to_message_id: "orig-1" });

    const viewer = b.db.prepare("SELECT username, message_count FROM viewers WHERE user_id = 2002").get();
    expect(viewer).toEqual({ username: "izleyici", message_count: 1 });
  });

  it("ignores other channels and its own messages", async () => {
    const fake = new FakeFetch().on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "sent-1" } }));
    const b = makeBot(fake);
    loginStreamer(b);
    await deliver(b, "01B", chatMessage({ broadcaster: { user_id: 9999, username: "other" } }));
    await deliver(b, "01C", chatMessage({ content: "!ping", message_id: "orig-2" }));
    await deliver(b, "01D", chatMessage({ content: "!ping", message_id: "sent-1" }));
    expect(fake.callsTo("POST", `${API}/chat`)).toHaveLength(1);
  });

  it("only exposes webhooks on the public server and login on the private one", async () => {
    const b = makeBot(new FakeFetch());
    expect((await b.publicServer.inject({ method: "GET", url: "/login" })).statusCode).toBe(404);
    expect((await b.publicServer.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    const login = await b.privateServer.inject({ method: "GET", url: "/login?account=streamer" });
    expect(login.statusCode).toBe(302);
    expect(login.headers.location).toContain(`${ID}/oauth/authorize`);
    expect((await b.privateServer.inject({ method: "POST", url: "/webhooks/kick" })).statusCode).toBe(404);
  });

  it("completes a streamer login, stores the account and subscribes to events", async () => {
    const fake = new FakeFetch()
      .on("POST", `${ID}/oauth/token`, () => json({ access_token: "AT", refresh_token: "RT", expires_in: 3600, scope: "user:read" }))
      .on("GET", `${API}/users`, () => json({ data: [{ user_id: 1001, name: "mcvckaharamamm" }] }))
      .on("GET", `${API}/events/subscriptions`, () =>
        json({ data: [{ id: "s1", event: "chat.message.sent", version: 1, method: "webhook", broadcaster_user_id: 1001 }] }),
      )
      .on("POST", `${API}/events/subscriptions`, (call) => {
        const events = (JSON.parse(call.body) as { events: Array<{ name: string; version: number }> }).events;
        return json({ data: events.map((e) => ({ ...e, subscription_id: `sub-${e.name}` })) });
      });
    const b = makeBot(fake);
    const login = await b.privateServer.inject({ method: "GET", url: "/login?account=streamer" });
    const state = new URL(String(login.headers.location)).searchParams.get("state");

    const res = await b.privateServer.inject({ method: "GET", url: `/callback?code=C&state=${state}` });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("mcvckaharamamm");
    expect(b.homeBroadcasterId()).toBe(1001);

    const created = JSON.parse(fake.callsTo("POST", `${API}/events/subscriptions`)[0]?.body ?? "{}") as { events: Array<{ name: string }>; method: string };
    expect(created.method).toBe("webhook");
    expect(created.events.map((e) => e.name)).not.toContain("chat.message.sent");
    expect(created.events.map((e) => e.name)).toContain("kicks.gifted");
    expect(res.body).toContain("1 already active");
  });

  it("refuses to save the streamer account as the separate bot account", async () => {
    const fake = new FakeFetch()
      .on("POST", `${ID}/oauth/token`, () => json({ access_token: "AT", refresh_token: "RT", expires_in: 3600 }))
      .on("GET", `${API}/users`, () => json({ data: [{ user_id: 1001, name: "mcvckaharamamm" }] }));
    const b = makeBot(fake);
    loginStreamer(b);
    const login = await b.privateServer.inject({ method: "GET", url: "/login?account=bot" });
    const state = new URL(String(login.headers.location)).searchParams.get("state");
    const res = await b.privateServer.inject({ method: "GET", url: `/callback?code=C&state=${state}` });
    expect(res.statusCode).toBe(400);
    expect(b.tokens.has("bot")).toBe(false);
  });
});
