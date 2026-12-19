import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import type { Config } from "../src/config.js";
import type { ChatMessage } from "../src/kick/types.js";

export const API = "https://api.kick.test/public/v1";
export const ID = "https://id.kick.test";

export function testConfig(): Config {
  return {
    appSecret: "test-secret-".padEnd(48, "x"),
    port: 0,
    publicPort: 0,
    dataDir: ":memory:",
    sharedDir: ":memory:",
    logLevel: "silent",
    botName: "CamelBot",
    language: "tr",
    timezone: "Europe/Istanbul",
    weatherCity: "Ankara",
    ai: {
      anthropicApiKey: undefined,
      model: "claude-haiku-5-5",
      dailyBudgetUsd: 3,
      geminiApiKey: undefined,
      geminiModel: "gemini-test",
    },
    obsPassword: undefined,
    steamApiKey: undefined,
    kick: {
      clientId: "client-id",
      clientSecret: "client-secret",
      redirectUri: "http://localhost:3000/callback",
      channelSlug: "mcvckaharamamm",
      apiBase: API,
      idBase: ID,
    },
  };
}

export function rsaKeys(): { publicPem: string; privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(), privateKey };
}

export function signKick(privateKey: KeyObject, messageId: string, timestamp: string, body: string): string {
  return sign("sha256", Buffer.from(`${messageId}.${timestamp}.${body}`, "utf8"), privateKey).toString("base64");
}

export function kickHeaders(privateKey: KeyObject, messageId: string, type: string, body: string): Record<string, string> {
  // Now: the app ignores deliveries older than the message ids it keeps (13 days), so a fixed date stops working.
  const timestamp = new Date().toISOString();
  return {
    "content-type": "application/json",
    "kick-event-message-id": messageId,
    "kick-event-subscription-id": "sub-1",
    "kick-event-signature": signKick(privateKey, messageId, timestamp, body),
    "kick-event-message-timestamp": timestamp,
    "kick-event-type": type,
    "kick-event-version": "1",
  };
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

export interface FakeCall {
  method: string;
  url: URL;
  headers: Headers;
  body: string;
}

type Handler = (call: FakeCall) => Response | Promise<Response>;

/** Minimal fetch double: register handlers by method + URL prefix, inspect calls afterwards. */
export class FakeFetch {
  readonly calls: FakeCall[] = [];
  private readonly routes: Array<{ method: string; prefix: string; handler: Handler }> = [];

  on(method: string, prefix: string, handler: Handler): this {
    this.routes.unshift({ method, prefix, handler });
    return this;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body === undefined || init.body === null ? "" : String(init.body);
    const call: FakeCall = { method, url, headers: new Headers(init?.headers), body };
    this.calls.push(call);
    const route = this.routes.find((r) => r.method === method && url.toString().startsWith(r.prefix));
    if (!route) return new Response(`no fake route for ${method} ${url}`, { status: 599 });
    return route.handler(call);
  };

  callsTo(method: string, prefix: string): FakeCall[] {
    return this.calls.filter((c) => c.method === method && c.url.toString().startsWith(prefix));
  }
}

export function chatMessage(overrides: Partial<ChatMessage> & { senderId?: number; senderName?: string; badges?: string[] } = {}): ChatMessage {
  const { senderId = 2002, senderName = "izleyici", badges = [], ...rest } = overrides;
  return {
    message_id: "msg-1",
    broadcaster: { user_id: 1001, username: "mcvckaharamamm" },
    sender: {
      user_id: senderId,
      username: senderName,
      identity: { badges: badges.map((type) => ({ type, text: type })) },
    },
    content: "!ping",
    ...rest,
  };
}
