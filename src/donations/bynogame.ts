import { io, type Socket } from "socket.io-client";
import type { Logger } from "../logger.js";
import type { DonationFeed, IncomingDonation } from "./types.js";
import { t } from "../i18n/i18n.js";

/**
 * BynoGame donations (donate.bynogame.com), the service the owner's viewers donate with. CamelBot listens the way
 * BynoGame's own alert page in OBS does: socket.io to stream.bynogame.net, "login" with the streamer's alert key
 * (the last part of the OBS "Donate" source address), then a "donate" event per donation. Read from BynoGame's
 * alertbox.client.js on 3 Dec 2026; if BynoGame changes it, donations stop reaching CamelBot (the OBS alert keeps
 * working). CamelBot never sends anything but the login (in particular not the alert page's "deleteTTS").
 */

const SERVER = "https://stream.bynogame.net";

export class BynoGame implements DonationFeed {
  private socket: Socket | undefined;
  private connectedAt: number | null = null;
  private lastDonationAt: number | null = null;
  private lastError: string | null = null;
  private lastShape: Record<string, string> | null = null;
  private readonly seen = new Set<string>();

  constructor(
    private readonly d: {
      key: () => string | undefined;
      onDonation: (d: IncomingDonation) => void;
      log: Logger;
      now: () => number;
      /** For tests: a fake socket.io client. */
      connect?: (url: string) => Socket;
    },
  ) {}

  configured(): boolean {
    return Boolean(this.d.key());
  }

  status() {
    return { configured: this.configured(), connected: Boolean(this.socket?.connected), connectedAt: this.connectedAt, lastDonationAt: this.lastDonationAt, lastError: this.lastError, lastShape: this.lastShape };
  }

  /** Connects (or reconnects with a new key). Does nothing without a key. */
  start(): void {
    this.stop();
    const key = this.d.key();
    if (!key) return;
    const socket = this.d.connect ? this.d.connect(SERVER) : io(SERVER, { transports: ["websocket", "polling"], reconnection: true, reconnectionDelayMax: 30_000 });
    this.socket = socket;
    socket.on("connect", () => {
      this.connectedAt = this.d.now();
      this.lastError = null;
      socket.emit("login", { guid: key, type: "alertbox" });
      this.d.log.info("connected to BynoGame donations");
    });
    socket.on("disconnect", (reason: string) => {
      this.connectedAt = null;
      this.d.log.info({ reason }, "BynoGame donations disconnected");
      // Closed by BynoGame's server (an update on their side): socket.io does not reconnect by itself then.
      if (reason === "io server disconnect") setTimeout(() => this.socket === socket && socket.connect(), 5000).unref?.();
    });
    socket.on("connect_error", (err: Error) => {
      this.lastError = err.message;
    });
    socket.on("donate", (raw: unknown) => {
      const x = (raw ?? {}) as { donationId?: unknown; senderName?: unknown; message?: unknown; amount?: unknown; isTest?: unknown; test?: unknown };
      const id = String(x.donationId ?? "");
      // What BynoGame sent, without the message text: the shape tells a test (BynoGame's Test button) from a real one.
      this.lastShape = shapeOf(raw);
      this.d.log.info({ shape: this.lastShape }, "BynoGame donate event");
      // The alert page may get a donation again (a replay from BynoGame's panel); thank it once.
      if (!id || this.seen.has(id)) return;
      this.seen.add(id);
      if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value as string);
      // BynoGame sends a number (seen in its events); text is read either way ("1.500,50", "1.500", "150.00").
      const amount = typeof x.amount === "number" ? x.amount : readAmount(String(x.amount ?? ""));
      if (!Number.isFinite(amount) || amount <= 0) {
        this.d.log.warn({ shape: this.lastShape }, "BynoGame donation without an amount; skipped");
        return;
      }
      this.lastDonationAt = this.d.now();
      this.d.onDonation({
        platform: "bynogame",
        externalId: id,
        sender: typeof x.senderName === "string" && x.senderName.trim() ? x.senderName.trim().slice(0, 40) : t("thanks.anonymous"),
        message: typeof x.message === "string" ? x.message.trim().slice(0, 300) : "",
        amount,
        currency: "TRY",
        // How BynoGame marks its Test button is not known yet (the logged shape will tell); a flag is honoured if sent.
        test: x.isTest === true || x.test === true,
      });
    });
  }

  stop(): void {
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = undefined;
    this.connectedAt = null;
  }
}

/** The alert key in a BynoGame alert address (https://donate.bynogame.com/stream/<key>), or null. */
export function bynogameKeyFrom(url: string): string | null {
  const m = /^https?:\/\/donate\.bynogame\.com\/stream\/([A-Za-z0-9_-]{8,})\/?(?:[?#].*)?$/.exec(url.trim());
  return m?.[1] ?? null;
}

/** Each field of an event with its type and, for short non-text values, the value (names and messages are left out). */
/** "1.500,50" and "1.500" (Turkish thousands marks), "150.00" and "25,5" (one decimal mark). */
export function readAmount(text: string): number {
  const s = text.trim().replace(/\s|₺|TL/gi, "");
  if (s.includes(",")) return Number(s.replace(/\./g, "").replace(",", "."));
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ""));
  return Number(s);
}

function shapeOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return { value: typeof raw };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
    out[k] = /name|message|text/i.test(k) || t === "object" || t === "array" ? t : `${t}: ${String(v).slice(0, 40)}`;
  }
  return out;
}
