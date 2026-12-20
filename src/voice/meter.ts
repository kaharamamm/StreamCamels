import type { Database } from "../db/database.js";
import { kvGet, kvSet } from "../db/kv.js";

/**
 * The ElevenLabs characters CamelBot used this month (owner, 20 Dec 2026: "we can't just spend a lot of money via
 * using ElevenLabs"). What it reads aloud on its own stops at the monthly limit (Settings → Voice); what the King
 * presses himself on the Bot Voice screen is counted but never stopped. Months are the PC's calendar months.
 */

/** Thrown when a line would pass the monthly limit (callers give points and donations back). */
export class SpeechLimitError extends Error {
  constructor(
    readonly used: number,
    readonly limit: number,
  ) {
    super(limit === 0 ? "ElevenLabs is off for CamelBot (monthly limit 0, Settings → Voice)" : `ElevenLabs monthly limit reached (${used.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} characters, Settings → Voice)`);
    this.name = "SpeechLimitError";
  }
}

export interface MeterReport {
  month: string;
  used: number;
  limit: number;
}

export class SpeechMeter {
  constructor(
    private readonly d: {
      db: Database;
      limit: () => number;
      now: () => number;
      /** Told once a month, the first time a line is stopped. */
      onLimit: (e: SpeechLimitError) => void;
    },
  ) {}

  /** "2026-12" for the PC's current month. */
  month(): string {
    const at = new Date(this.d.now());
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`;
  }

  used(): number {
    return Number(kvGet(this.d.db, `tts_chars:${this.month()}`) ?? 0) || 0;
  }

  report(): MeterReport {
    return { month: this.month(), used: this.used(), limit: this.d.limit() };
  }

  /** Throws SpeechLimitError when `chars` more would pass this month's limit. */
  check(chars: number): void {
    const used = this.used();
    const limit = this.d.limit();
    if (used + chars <= limit) return;
    const e = new SpeechLimitError(used, limit);
    const told = `tts_limit_told:${this.month()}`;
    if (!kvGet(this.d.db, told)) {
      kvSet(this.d.db, told, "1", this.d.now());
      this.d.onLimit(e);
    }
    throw e;
  }

  add(chars: number): void {
    if (chars <= 0) return;
    kvSet(this.d.db, `tts_chars:${this.month()}`, String(this.used() + chars), this.d.now());
  }
}
