import type { Logger } from "../logger.js";
import { backoff, realSocket, type DonationFeed, type IncomingDonation, type SocketFactory } from "./types.js";
import { t as say } from "../i18n/i18n.js";

/**
 * StreamElements tips through its Astro WebSockets (docs.streamelements.com/websockets, read 6 Dec 2026):
 * wss://astro.streamelements.com, subscribe to "channel.tips" with the channel's JWT token (StreamElements dashboard
 * → avatar → channel → copy the JWT token; the overlay token is tried as "apikey"). The server pings every 30 s and
 * Node's WebSocket answers by itself; a "reconnect" message hands a token to come back with the subscriptions kept.
 */

const SERVER = "wss://astro.streamelements.com/";

export class StreamElements implements DonationFeed {
  private ws: WebSocket | undefined;
  private retry: NodeJS.Timeout | undefined;
  private attempt = 0;
  private stopped = true;
  private reconnectToken: string | null = null;
  private connectedAt: number | null = null;
  private lastDonationAt: number | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly d: {
      token: () => string | undefined;
      onDonation: (d: IncomingDonation) => void;
      log: Logger;
      now: () => number;
      socket?: SocketFactory;
    },
  ) {}

  configured(): boolean {
    return Boolean(this.d.token());
  }

  status() {
    return { configured: this.configured(), connected: this.connectedAt !== null, connectedAt: this.connectedAt, lastDonationAt: this.lastDonationAt, lastError: this.lastError };
  }

  start(): void {
    this.stop();
    if (!this.configured()) return;
    this.stopped = false;
    this.lastError = null;
    this.reconnectToken = null;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    const ws = this.ws;
    this.ws = undefined;
    this.connectedAt = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  }

  private open(): void {
    const token = this.d.token();
    if (!token || this.stopped) return;
    const resume = this.reconnectToken;
    this.reconnectToken = null;
    const ws = (this.d.socket ?? realSocket)(resume ? `${SERVER}?reconnect_token=${encodeURIComponent(resume)}` : SERVER);
    this.ws = ws;
    ws.onmessage = (e) => this.message(String(e.data), token, Boolean(resume));
    ws.onerror = () => {
      this.lastError = "Could not reach StreamElements";
    };
    ws.onclose = () => {
      if (this.connectedAt) this.d.log.info("StreamElements tips disconnected");
      this.connectedAt = null;
      if (this.stopped || this.ws !== ws) return;
      this.retry = setTimeout(() => this.open(), this.reconnectToken ? 0 : backoff(this.attempt++));
      this.retry.unref?.();
    };
  }

  private message(raw: string, token: string, resumed: boolean): void {
    let m: { type?: string; topic?: string; error?: string; data?: Record<string, unknown> };
    try {
      m = JSON.parse(raw) as typeof m;
    } catch {
      return;
    }
    switch (m.type) {
      case "welcome":
        // A resumed connection keeps its subscriptions.
        if (resumed) this.connectedAt = this.d.now();
        else this.ws?.send(JSON.stringify({ type: "subscribe", nonce: "camelbot-tips", data: { topic: "channel.tips", token, token_type: token.split(".").length === 3 ? "jwt" : "apikey" } }));
        return;
      case "response":
        if (m.error) {
          this.lastError = m.error === "err_unauthorized" ? "StreamElements refused the token" : `StreamElements: ${String(m.data?.message ?? m.error)}`;
          this.d.log.warn({ error: m.error }, "StreamElements subscribe refused");
          if (m.error === "err_unauthorized") this.stop();
          return;
        }
        this.connectedAt = this.d.now();
        this.attempt = 0;
        this.lastError = null;
        this.d.log.info("connected to StreamElements tips");
        return;
      case "reconnect":
        this.reconnectToken = typeof m.data?.reconnect_token === "string" ? m.data.reconnect_token : null;
        return;
      case "message": {
        if (m.topic !== "channel.tips") return;
        const d = tipIn(m.data);
        if (!d) return;
        this.lastDonationAt = this.d.now();
        this.d.onDonation(d);
        return;
      }
    }
  }
}

/** One StreamElements tip, or null for one that did not go through. */
export function tipIn(data: unknown): IncomingDonation | null {
  const t = (data ?? {}) as { _id?: unknown; status?: unknown; approved?: unknown; donation?: { user?: { username?: unknown }; message?: unknown; amount?: unknown; currency?: unknown } };
  const id = String(t._id ?? "");
  const amount = Number(t.donation?.amount);
  if (!id || !Number.isFinite(amount) || amount <= 0) return null;
  if (t.status !== undefined && t.status !== "success") return null;
  if (t.approved === "denied" || t.approved === "rejected") return null;
  const sender = typeof t.donation?.user?.username === "string" && t.donation.user.username.trim() ? t.donation.user.username.trim() : say("thanks.anonymous");
  return {
    platform: "streamelements",
    externalId: id,
    sender: sender.slice(0, 40),
    message: typeof t.donation?.message === "string" ? t.donation.message.trim().slice(0, 300) : "",
    amount,
    currency: typeof t.donation?.currency === "string" && t.donation.currency ? t.donation.currency.toUpperCase() : "USD",
    test: false,
  };
}
