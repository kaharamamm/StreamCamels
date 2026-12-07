import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Bus } from "../src/core/bus.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { KickApi } from "../src/kick/api.js";
import { ChatSender, splitChatMessage } from "../src/kick/chatSender.js";
import { KickOAuth } from "../src/kick/oauth.js";
import { NotLoggedInError, TokenStore } from "../src/kick/tokens.js";
import type { ChatMessage, KickEventEnvelope } from "../src/kick/types.js";
import { KickPublicKey, verifyKickSignature, WebhookInbox } from "../src/kick/webhook.js";
import { SecretBox } from "../src/util/secretBox.js";
import { API, chatMessage, FakeFetch, ID, json, kickHeaders, rsaKeys, signKick, testConfig } from "./helpers.js";

const log = silentLogger();

function setup(fake: FakeFetch, now = () => 1_000_000) {
  const cfg = testConfig();
  const db = openDatabase(":memory:");
  const oauth = new KickOAuth(cfg.kick, fake.fetch, now);
  const tokens = new TokenStore(db, new SecretBox(cfg.appSecret), oauth, log, now);
  const api = new KickApi(cfg.kick, tokens, log, fake.fetch, async () => {});
  return { cfg, db, oauth, tokens, api };
}

describe("OAuth", () => {
  it("builds a PKCE authorize URL and exchanges the code with the matching verifier", async () => {
    const fake = new FakeFetch().on("POST", `${ID}/oauth/token`, () =>
      json({ access_token: "AT", refresh_token: "RT", expires_in: 3600, scope: "user:read chat:write" }),
    );
    const { oauth } = setup(fake);
    const { url, state } = oauth.createAuthorizeUrl("streamer");
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(`${ID}/oauth/authorize`);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("scope")).toContain("events:subscribe");

    const { account, grant } = await oauth.exchangeCode("CODE", state);
    expect(account).toBe("streamer");
    expect(grant).toMatchObject({ accessToken: "AT", refreshToken: "RT", expiresAt: 1_000_000 + 3_600_000 });

    const sent = new URLSearchParams(fake.calls[0]?.body);
    expect(sent.get("grant_type")).toBe("authorization_code");
    const verifier = sent.get("code_verifier") ?? "";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(u.searchParams.get("code_challenge")).toBe(challenge);
  });

  it("rejects unknown or reused state", async () => {
    const fake = new FakeFetch().on("POST", `${ID}/oauth/token`, () => json({ access_token: "AT" }));
    const { oauth } = setup(fake);
    await expect(oauth.exchangeCode("CODE", "made-up")).rejects.toThrow(/expired or unknown/);
    const { state } = oauth.createAuthorizeUrl("bot");
    await oauth.exchangeCode("CODE", state);
    await expect(oauth.exchangeCode("CODE", state)).rejects.toThrow(/expired or unknown/);
  });

  it("surfaces Kick's error text", async () => {
    const fake = new FakeFetch().on("POST", `${ID}/oauth/token`, () => json({ error: "invalid_grant" }, 400));
    const { oauth } = setup(fake);
    await expect(oauth.refresh("old")).rejects.toThrow(/invalid_grant/);
  });
});

describe("TokenStore", () => {
  it("encrypts at rest, refreshes near expiry exactly once, and keeps the new refresh token", async () => {
    let now = 1_000_000;
    let refreshes = 0;
    const fake = new FakeFetch().on("POST", `${ID}/oauth/token`, async () => {
      refreshes++;
      await new Promise((r) => setTimeout(r, 5));
      return json({ access_token: "AT2", refresh_token: "RT2", expires_in: 3600 });
    });
    const { db, tokens } = setup(fake, () => now);
    tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT1", refreshToken: "RT1", expiresAt: now + 60_000, scope: "" });

    const raw = db.prepare("SELECT access_token, refresh_token FROM kick_tokens").get() as Record<string, string>;
    expect(raw.access_token).not.toContain("AT1");
    expect(raw.refresh_token).not.toContain("RT1");

    const [a, b] = await Promise.all([tokens.accessToken("streamer"), tokens.accessToken("streamer")]);
    expect([a, b]).toEqual(["AT2", "AT2"]);
    expect(refreshes).toBe(1);
    expect(tokens.get("streamer")?.refreshToken).toBe("RT2");

    now += 1000;
    expect(await tokens.accessToken("streamer")).toBe("AT2");
    expect(refreshes).toBe(1);
  });

  it("explains when an account is not logged in", async () => {
    const { tokens } = setup(new FakeFetch());
    await expect(tokens.accessToken("bot")).rejects.toBeInstanceOf(NotLoggedInError);
  });
});

describe("KickApi", () => {
  it("refreshes once on 401 and retries after 429", async () => {
    let chatCalls = 0;
    const fake = new FakeFetch()
      .on("POST", `${ID}/oauth/token`, () => json({ access_token: "FRESH", refresh_token: "RT2", expires_in: 3600 }))
      .on("POST", `${API}/chat`, (call) => {
        chatCalls++;
        if (chatCalls === 1) return new Response("expired", { status: 401 });
        if (chatCalls === 2) return new Response("slow down", { status: 429, headers: { "retry-after": "1" } });
        expect(call.headers.get("authorization")).toBe("Bearer FRESH");
        return json({ data: { is_sent: true, message_id: "m1" } });
      });
    const { tokens, api } = setup(fake);
    tokens.save({ account: "streamer", userId: 1, username: "s", accessToken: "OLD", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    const res = await api.sendChat("streamer", { content: "selam", type: "bot" });
    expect(res.message_id).toBe("m1");
    expect(chatCalls).toBe(3);
  });

  it("sends repeated query params for subscription deletes", async () => {
    const fake = new FakeFetch().on("DELETE", `${API}/events/subscriptions`, () => new Response(null, { status: 204 }));
    const { tokens, api } = setup(fake);
    tokens.save({ account: "streamer", userId: 1, username: "s", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    await api.deleteSubscriptions(["a", "b"]);
    expect(fake.calls[0]?.url.searchParams.getAll("id")).toEqual(["a", "b"]);
  });
});

describe("splitChatMessage", () => {
  it("keeps short text intact and normalises whitespace", () => {
    expect(splitChatMessage("  Merhaba   dünya \n ")).toEqual(["Merhaba dünya"]);
    expect(splitChatMessage("   ")).toEqual([]);
  });

  it("splits long text at spaces within the grapheme limit", () => {
    const words = Array.from({ length: 300 }, (_, i) => `kelime${i}`).join(" ");
    const parts = splitChatMessage(words, 500);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect([...new Intl.Segmenter("tr", { granularity: "grapheme" }).segment(p)].length).toBeLessThanOrEqual(500);
      expect(p.startsWith(" ") || p.endsWith(" ")).toBe(false);
    }
    expect(parts.join(" ")).toBe(words);
  });

  it("respects the byte limit for multi-byte text", () => {
    const camel = "🐪".repeat(600);
    const parts = splitChatMessage(camel, 500, 2048);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(2048);
    expect(parts.join("")).toBe(camel);
  });
});

describe("ChatSender", () => {
  it("speaks as the app bot through the streamer token when no CamelBot account is logged in", async () => {
    const fake = new FakeFetch().on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "m1" } }));
    const { tokens, api } = setup(fake);
    tokens.save({ account: "streamer", userId: 1001, username: "s", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    const sender = new ChatSender(api, tokens, () => 1001, log, 0);
    expect(await sender.send("Selam", { replyToMessageId: "orig" })).toEqual(["m1"]);
    expect(JSON.parse(fake.calls[0]?.body ?? "{}")).toEqual({ content: "Selam", type: "bot", reply_to_message_id: "orig" });
    expect(sender.isOwnMessage("m1")).toBe(true);
  });

  it("speaks as the CamelBot account into the streamer's channel when it is logged in", async () => {
    const fake = new FakeFetch().on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "m2" } }));
    const { tokens, api } = setup(fake);
    tokens.save({ account: "bot", userId: 3003, username: "CamelBot", accessToken: "BOT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    const sender = new ChatSender(api, tokens, () => 1001, log, 0);
    await sender.send("Selam");
    expect(fake.calls[0]?.headers.get("authorization")).toBe("Bearer BOT");
    expect(JSON.parse(fake.calls[0]?.body ?? "{}")).toEqual({ content: "Selam", type: "user", broadcaster_user_id: 1001 });
  });
});

describe("webhooks", () => {
  const keys = rsaKeys();

  it("verifies Kick's signature format and rejects tampering", () => {
    const body = '{"a":1}';
    const sig = signKick(keys.privateKey, "id1", "ts", body);
    expect(verifyKickSignature(keys.publicPem, "id1", "ts", body, sig)).toBe(true);
    expect(verifyKickSignature(keys.publicPem, "id1", "ts", '{"a":2}', sig)).toBe(false);
    expect(verifyKickSignature(keys.publicPem, "id2", "ts", body, sig)).toBe(false);
    expect(verifyKickSignature("not a key", "id1", "ts", body, sig)).toBe(false);
  });

  function inbox(publicKeyBody: () => Response) {
    const fake = new FakeFetch().on("GET", `${API}/public-key`, publicKeyBody);
    const db = openDatabase(":memory:");
    const bus = new Bus(log);
    const events: KickEventEnvelope[] = [];
    const chats: ChatMessage[] = [];
    bus.on("kick.event", (e) => void events.push(e));
    bus.on("kick.chat", (c) => void chats.push(c));
    let t = 0;
    const box = new WebhookInbox(db, new KickPublicKey(`${API}/public-key`, log, fake.fetch, () => (t += 120_000)), bus, log);
    return { box, events, chats, fake, db };
  }

  it("accepts a signed chat event once, publishes it, and ignores the duplicate", async () => {
    const { box, events, chats } = inbox(() => new Response(keys.publicPem));
    const body = JSON.stringify(chatMessage({ content: "!ping" }));
    const headers = kickHeaders(keys.privateKey, "01HMSG", "chat.message.sent", body);

    const first = await box.handle(headers, body);
    expect(first.result).toEqual({ status: 200, body: "ok" });
    await first.dispatch();
    expect(events).toHaveLength(1);
    expect(chats[0]?.content).toBe("!ping");

    const again = await box.handle(headers, body);
    expect(again.result.body).toBe("duplicate");
    await again.dispatch();
    expect(events).toHaveLength(1);
  });

  it("rejects bad signatures and missing headers", async () => {
    const { box } = inbox(() => new Response(keys.publicPem));
    const body = "{}";
    const headers = kickHeaders(keys.privateKey, "01HX", "channel.followed", body);
    expect((await box.handle({ ...headers, "kick-event-signature": signKick(rsaKeys().privateKey, "01HX", "t", body) }, body)).result.status).toBe(401);
    expect((await box.handle({ "kick-event-type": "x" }, body)).result.status).toBe(400);
  });

  it("re-fetches the public key when Kick rotates it", async () => {
    const newKeys = rsaKeys();
    let served = keys.publicPem;
    const { box } = inbox(() => json({ data: { public_key: served } }));
    const body = "{}";
    expect((await box.handle(kickHeaders(keys.privateKey, "a1", "channel.followed", body), body)).result.status).toBe(200);
    served = newKeys.publicPem;
    expect((await box.handle(kickHeaders(newKeys.privateKey, "a2", "channel.followed", body), body)).result.status).toBe(200);
  });

  it("stores events and prunes old ones", async () => {
    const { box, db } = inbox(() => new Response(keys.publicPem));
    const body = "{}";
    await box.handle(kickHeaders(keys.privateKey, "old", "channel.followed", body), body);
    db.prepare("UPDATE webhook_events SET received_at = 0").run();
    expect(box.prune()).toBe(1);
  });
});
