import type { Logger } from "../logger.js";
import { backoff, realSocket, type DonationFeed, type IncomingDonation, type SocketFactory } from "./types.js";
import { t } from "../i18n/i18n.js";

/**
 * Streamlabs donations through its Socket API (dev.streamlabs.com/docs/socket-api, read 6 Dec 2026): socket.io at
 * sockets.streamlabs.com with the streamer's Socket API token (streamlabs.com → Settings → API Settings → API
 * Tokens) in the address, event "event", `type: "donation"` with a `message` array of donations. The server is
 * socket.io 2 (Engine.IO 3); CamelBot speaks that framing over Node's WebSocket instead of pulling in an old
 * socket.io client: "0{…}" open, "2"/"3" ping/pong (the client pings), "40" connected, `42["event",{…}]` events.
 */

const SERVER = "wss://sockets.streamlabs.com/socket.io/";

export class Streamlabs implements DonationFeed {
  private ws: WebSocket | undefined;
  private ping: NodeJS.Timeout | undefined;
  private retry: NodeJS.Timeout | undefined;
  private attempt = 0;
  private stopped = true;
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
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.ping);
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
    const ws = (this.d.socket ?? realSocket)(`${SERVER}?token=${encodeURIComponent(token)}&EIO=3&transport=websocket`);
    this.ws = ws;
    ws.onmessage = (e) => this.packet(String(e.data));
    ws.onerror = () => {
      this.lastError = "Could not reach Streamlabs";
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      if (this.connectedAt) this.d.log.info("Streamlabs donations disconnected");
      this.connectedAt = null;
      if (this.stopped || this.ws !== ws) return;
      this.retry = setTimeout(() => this.open(), backoff(this.attempt++));
      this.retry.unref?.();
    };
  }

  private packet(p: string): void {
    if (p.startsWith("0{")) {
      // Engine.IO open: the client must ping within pingInterval.
      let interval = 25_000;
      try {
        interval = Number((JSON.parse(p.slice(1)) as { pingInterval?: number }).pingInterval) || interval;
      } catch {
        /* the default */
      }
      clearInterval(this.ping);
      this.ping = setInterval(() => this.ws?.send("2"), interval);
      this.ping.unref?.();
      return;
    }
    if (p === "40" || p.startsWith("40{") || p.startsWith("40/")) {
      this.connectedAt = this.d.now();
      this.attempt = 0;
      this.lastError = null;
      this.d.log.info("connected to Streamlabs donations");
      return;
    }
    if (p.startsWith("44")) {
      // socket.io refused the connection (a wrong token, mostly).
      this.lastError = "Streamlabs refused the token";
      return;
    }
    if (!p.startsWith("42")) return;
    let name: unknown;
    let data: unknown;
    try {
      [name, data] = JSON.parse(p.slice(2)) as [unknown, unknown];
    } catch {
      return;
    }
    if (name !== "event") return;
    for (const d of donationsIn(data)) {
      this.lastDonationAt = this.d.now();
      this.d.onDonation(d);
    }
  }
}

/** The donations in one Streamlabs "event" (others, like Twitch follows, are left out). */
export function donationsIn(data: unknown): IncomingDonation[] {
  const e = (data ?? {}) as { type?: unknown; for?: unknown; message?: unknown };
  if (e.type !== "donation" || (e.for !== undefined && e.for !== "streamlabs") || !Array.isArray(e.message)) return [];
  return (e.message as Array<Record<string, unknown>>).flatMap((m) => {
    const id = String(m._id ?? m.id ?? "");
    const amount = Number(String(m.amount ?? "").replace(",", "."));
    if (!id || !Number.isFinite(amount) || amount <= 0) return [];
    const sender = String(m.from ?? m.name ?? "").trim() || t("thanks.anonymous");
    return [
      {
        platform: "streamlabs" as const,
        externalId: id,
        sender: sender.slice(0, 40),
        message: typeof m.message === "string" ? m.message.trim().slice(0, 300) : "",
        amount,
        currency: typeof m.currency === "string" && m.currency ? m.currency.toUpperCase() : "USD",
        // Not documented; Streamlabs' test alerts are taken as real unless a flag says otherwise.
        test: m.isTest === true || m.is_test === true,
      },
    ];
  });
}
