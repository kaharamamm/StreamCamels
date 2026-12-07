/** A donation or KICKs gift as each platform reports it, before CamelBot counts and handles it. */

export type DonationPlatform = "bynogame" | "streamlabs" | "streamelements" | "kicks" | "camelbot";

export const PLATFORM_LABEL: Record<DonationPlatform, string> = {
  bynogame: "BynoGame",
  streamlabs: "Streamlabs",
  streamelements: "StreamElements",
  kicks: "KICKs",
  camelbot: "CamelBot test",
};

export interface IncomingDonation {
  platform: DonationPlatform;
  /** The platform's own id, so a repeat of the same donation is handled once. */
  externalId: string;
  sender: string;
  /** Kick user id (KICKs only). */
  userId?: number | null;
  message: string;
  amount: number;
  /** ISO code ("TRY", "USD"); "KICKS" for KICKs. */
  currency: string;
  /** The KICKs gift's name ("Rage Quit"), shown in Activity. */
  gift?: string | null;
  /** A test from the platform's own Test button or CamelBot's: alert only, never thanked, counted or rewarded. */
  test: boolean;
}

/** A live connection to one donation platform. */
export interface DonationFeed {
  configured(): boolean;
  status(): { configured: boolean; connected: boolean; connectedAt: number | null; lastDonationAt: number | null; lastError: string | null };
  start(): void;
  stop(): void;
}

/** The WebSocket the feeds use (Node's own; tests pass a fake). */
export type SocketFactory = (url: string) => WebSocket;

export const realSocket: SocketFactory = (url) => new WebSocket(url);

/** Waits 1, 2, 4 … 30 s between reconnects. */
export function backoff(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
}
