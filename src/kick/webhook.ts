import { createPublicKey, verify } from "node:crypto";
import type { Bus } from "../core/bus.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import { chatMessageSchema, type KickEventEnvelope } from "./types.js";

/** Header names Kick sends with every webhook (docs.kick.com/events/webhook-security). Lower-case as Node delivers them. */
export const KICK_HEADERS = {
  messageId: "kick-event-message-id",
  subscriptionId: "kick-event-subscription-id",
  signature: "kick-event-signature",
  timestamp: "kick-event-message-timestamp",
  type: "kick-event-type",
  version: "kick-event-version",
} as const;

/**
 * Kick signs `${messageId}.${timestamp}.${rawBody}` with RSA PKCS#1 v1.5 + SHA-256; the header is standard base64.
 */
export function verifyKickSignature(
  publicKeyPem: string,
  messageId: string,
  timestamp: string,
  rawBody: string,
  signatureB64: string,
): boolean {
  try {
    const key = createPublicKey(publicKeyPem);
    return verify("sha256", Buffer.from(`${messageId}.${timestamp}.${rawBody}`, "utf8"), key, Buffer.from(signatureB64, "base64"));
  } catch {
    return false;
  }
}

/** Kick's webhook public key. Fetched, cached, and re-fetched (at most once a minute) when verification fails, since Kick may rotate it. */
export class KickPublicKey {
  private pem: string | undefined;
  private lastFetchAt = 0;

  constructor(
    private readonly url: string,
    private readonly log: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async get(): Promise<string> {
    return this.pem ?? this.refresh(true);
  }

  /** Returns the current key; re-downloads unless it was fetched under a minute ago (unless `force`). */
  async refresh(force = false): Promise<string> {
    if (!force && this.pem && this.now() - this.lastFetchAt < 60_000) return this.pem;
    this.lastFetchAt = this.now();
    const res = await this.fetchImpl(this.url, { signal: AbortSignal.timeout(15_000) });
    const text = (await res.text()).trim();
    if (!res.ok) throw new Error(`Could not fetch Kick public key: HTTP ${res.status}`);
    const pem = extractPem(text);
    if (!pem) throw new Error("Kick public key response did not contain a PEM key");
    if (pem !== this.pem) this.log.info("Kick webhook public key loaded");
    this.pem = pem;
    return pem;
  }
}

/** The endpoint has returned both raw PEM and JSON { data: { public_key } } over time; accept either. */
function extractPem(text: string): string | undefined {
  if (text.startsWith("-----BEGIN")) return text;
  try {
    const json = JSON.parse(text) as { data?: { public_key?: unknown } };
    const key = json.data?.public_key;
    return typeof key === "string" && key.includes("BEGIN") ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

export interface WebhookResult {
  status: number;
  body: string;
}

type HeaderBag = Record<string, string | string[] | undefined>;

function header(headers: HeaderBag, name: string): string | undefined {
  const v = headers[name];
  return Array.isArray(v) ? v[0] : v;
}

const KEEP_EVENTS_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Receives Kick webhooks: verify signature → drop duplicates → store → publish on the bus.
 * Answers fast; handlers run after the response so Kick never times out on slow features.
 */
export class WebhookInbox {
  constructor(
    private readonly db: Database,
    private readonly publicKey: KickPublicKey,
    private readonly bus: Bus,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  async handle(headers: HeaderBag, rawBody: string): Promise<{ result: WebhookResult; dispatch: () => Promise<void> }> {
    const noop = async () => {};
    const messageId = header(headers, KICK_HEADERS.messageId);
    const timestamp = header(headers, KICK_HEADERS.timestamp);
    const signature = header(headers, KICK_HEADERS.signature);
    const type = header(headers, KICK_HEADERS.type);
    const version = header(headers, KICK_HEADERS.version) ?? "1";
    if (!messageId || !timestamp || !signature || !type) {
      return { result: { status: 400, body: "missing Kick headers" }, dispatch: noop };
    }

    let ok = false;
    try {
      ok = verifyKickSignature(await this.publicKey.get(), messageId, timestamp, rawBody, signature);
      if (!ok) ok = verifyKickSignature(await this.publicKey.refresh(), messageId, timestamp, rawBody, signature);
    } catch (err) {
      this.log.error({ err }, "could not load Kick public key");
      return { result: { status: 503, body: "public key unavailable" }, dispatch: noop };
    }
    if (!ok) {
      this.log.warn({ messageId, type }, "rejected webhook with bad signature");
      return { result: { status: 401, body: "bad signature" }, dispatch: noop };
    }

    // Older than the remembered message ids: a replay of an old delivery, never a real retry. Kick hears "done".
    const sentAt = Date.parse(timestamp);
    if (Number.isFinite(sentAt) && this.now() - sentAt > KEEP_EVENTS_MS - 86_400_000) {
      this.log.warn({ messageId, type }, "ignored a webhook sent long ago");
      return { result: { status: 200, body: "too old" }, dispatch: noop };
    }

    const inserted = this.db
      .prepare(
        "INSERT OR IGNORE INTO webhook_events (message_id, event_type, event_version, received_at, payload) VALUES (?, ?, ?, ?, ?)",
      )
      .run(messageId, type, version, this.now(), rawBody);
    if (Number(inserted.changes) === 0) return { result: { status: 200, body: "duplicate" }, dispatch: noop };

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      this.log.warn({ messageId, type }, "webhook body is not JSON");
      return { result: { status: 200, body: "ignored" }, dispatch: noop };
    }

    const envelope: KickEventEnvelope = {
      messageId,
      subscriptionId: header(headers, KICK_HEADERS.subscriptionId),
      type,
      version,
      timestamp,
      payload,
    };
    const dispatch = async () => {
      await this.bus.emit("kick.event", envelope);
      if (type === "chat.message.sent") {
        const chat = chatMessageSchema.safeParse(payload);
        if (chat.success) await this.bus.emit("kick.chat", chat.data);
        else this.log.warn({ messageId, issues: chat.error.issues }, "chat payload did not match the expected shape");
      }
    };
    return { result: { status: 200, body: "ok" }, dispatch };
  }

  /** Deletes stored deliveries older than two weeks. */
  prune(): number {
    const res = this.db.prepare("DELETE FROM webhook_events WHERE received_at < ?").run(this.now() - KEEP_EVENTS_MS);
    return Number(res.changes);
  }
}
