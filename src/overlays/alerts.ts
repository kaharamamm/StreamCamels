import type { SettingsStore } from "../settings/settings.js";
import { t } from "../i18n/i18n.js";
import { money } from "../util/money.js";

export type AlertType = "follow" | "sub" | "gift" | "kicks" | "raid" | "reward" | "donation";
export const ALERT_TYPES: AlertType[] = ["follow", "sub", "gift", "kicks", "raid", "reward", "donation"];

export interface Alert {
  id: number;
  at: number;
  type: AlertType;
  /** Who did it. */
  who: string;
  /** Months (sub), count (gift), KICKs (kicks), viewers (raid), cost (reward), worth in the King's currency (donation). */
  amount: number | null;
  /** Their message (KICKs, donation; commands taken out) or what they typed for a reward. */
  message: string | null;
  /** Reward title; the amount as given ($5, ₺150) for a donation. */
  title: string | null;
  /** Where a donation came from (BynoGame, Streamlabs…). */
  source?: string | null;
  /** The bigger donation alert. */
  big?: boolean;
  test: boolean;
}

const KEEP = 50;

/** On-stream alerts: built from Kick events (and the panel's raid / test buttons), played by the overlay page. */
export class AlertCenter {
  private readonly recent: Alert[] = [];
  private readonly listeners = new Set<(a: Alert) => void>();
  private readonly seenRedemptions = new Set<string>();
  private seq = 0;

  constructor(
    private readonly settings: SettingsStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Plays an alert unless that type is switched off. Returns it (or undefined when off). */
  push(a: Omit<Alert, "id" | "at" | "test"> & { test?: boolean }): Alert | undefined {
    if (!this.settings.get().overlays.types[a.type]) return undefined;
    const alert: Alert = { ...a, id: ++this.seq, at: this.now(), test: a.test ?? false };
    this.recent.unshift(alert);
    this.recent.length = Math.min(this.recent.length, KEEP);
    for (const l of this.listeners) l(alert);
    return alert;
  }

  /** Kick sends a redemption event more than once (pending, then accepted); play it once. */
  firstRedemption(id: string): boolean {
    if (this.seenRedemptions.has(id)) return false;
    this.seenRedemptions.add(id);
    if (this.seenRedemptions.size > 500) this.seenRedemptions.delete(this.seenRedemptions.values().next().value as string);
    return true;
  }

  /** Plays an alert whatever the switches say: a replay the King asked for from Events. */
  show(a: Omit<Alert, "id" | "at" | "test">): Alert {
    const alert: Alert = { ...a, id: ++this.seq, at: this.now(), test: false };
    for (const l of this.listeners) l(alert);
    return alert;
  }

  replay(id: number): Alert | undefined {
    const a = this.recent.find((x) => x.id === id);
    if (!a) return undefined;
    for (const l of this.listeners) l({ ...a, id: ++this.seq, at: this.now() });
    return a;
  }

  list(): Alert[] {
    return this.recent;
  }

  subscribe(listener: (a: Alert) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A believable sample of each kind, for the panel's Test buttons (in the chat language and the King's currency). */
  /**
   * What a test alert shows: plain example wording in the chat language (owner, 13 Dec 2026: "this is an example
   * donation, example kick, test sub"), never a made-up viewer. A big test donation is worth the bigger-alert amount.
   */
  static sample(type: AlertType, currency = "USD", bigFrom = 0): Omit<Alert, "id" | "at" | "test"> {
    const who = t("alerts.sample.who");
    switch (type) {
      case "follow":
        return { type, who, amount: null, message: null, title: null };
      case "sub":
        return { type, who, amount: 3, message: null, title: null };
      case "gift":
        return { type, who, amount: 5, message: null, title: null };
      case "kicks":
        return { type, who, amount: 250, message: t("alerts.sample.kicks"), title: null };
      case "raid":
        return { type, who, amount: 34, message: null, title: null };
      case "reward":
        return { type, who, amount: 500, message: t("alerts.sample.reward"), title: t("alerts.sample.rewardTitle") };
      case "donation": {
        const amount = bigFrom > 0 ? bigFrom : 5;
        return { type, who, amount, message: t(bigFrom > 0 ? "alerts.sample.donationBig" : "alerts.sample.donation"), title: money(amount, currency), source: "Test", big: bigFrom > 0 };
      }
    }
  }

}
