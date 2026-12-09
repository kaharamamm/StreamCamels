/**
 * The loading screen's bar: which of the four start steps is running, and how long each took the last time, so the
 * bar can give each step its share and move on by time within it (desktop/loading.html). It reaches a step's end only
 * when the next step starts, and the end of the bar only when the panel is ready.
 */

/** The start steps in order: the app's two, then CamelBot's two (src/app.ts sends those as stages). */
export const LOAD_STEPS = ["Opening your data", "Starting CamelBot", "Connecting to Kick", "Opening the panel"] as const;
/**
 * Before StreamCamels has started once on a PC. Most of a start is CamelBot loading: 4 to 14 seconds in the owner's
 * log (8 Dec 2026). Each start replaces these with its own times.
 */
export const FIRST_TIMES = [300, 8000, 600, 400];

/** What the loading screen gets with every change. */
export interface LoadState {
  /** The line under the bar. */
  text: string;
  /** The running step (0 to count - 1). */
  index: number;
  count: number;
  /** How long each step took the last time (ms): its share of the bar and how fast the bar moves in it. */
  times: number[];
  /** How long the running step has been running (ms) when this was sent. */
  elapsed: number;
}

/** Valid remembered times: one positive number per step, else the first-start times. */
export function usableTimes(saved: unknown): number[] {
  return Array.isArray(saved) && saved.length === LOAD_STEPS.length && saved.every((t) => typeof t === "number" && Number.isFinite(t) && t > 0)
    ? saved.map((t) => Math.min(t, 120_000))
    : [...FIRST_TIMES];
}

export class LoadProgress {
  private index = 0;
  private text: string = LOAD_STEPS[0];
  private started: number[] = [];
  /** The first line of this start: only the app's own start ("Opening your data") is timed for the next one. */
  private opening: string = LOAD_STEPS[0];

  constructor(
    private times: number[],
    private readonly now: () => number = Date.now,
  ) {
    this.started[0] = this.now();
  }

  /** A fresh start from the first step (the app opening, a channel change, Try again), with its own line. */
  begin(text: string = LOAD_STEPS[0]): void {
    this.index = 0;
    this.text = text;
    this.opening = text;
    this.started = [this.now()];
  }

  /**
   * A step's line from the app or CamelBot. A known step moves the bar on to it (never back); another line (CamelBot
   * may say more in a later version) only changes the words.
   */
  set(text: string): void {
    this.text = text;
    const i = (LOAD_STEPS as readonly string[]).indexOf(text);
    if (i <= this.index) return;
    for (let k = this.index + 1; k <= i; k++) this.started[k] = this.now();
    this.index = i;
  }

  state(): LoadState {
    return { text: this.text, index: this.index, count: LOAD_STEPS.length, times: this.times, elapsed: Math.max(0, this.now() - (this.started[this.index] ?? this.now())) };
  }

  /**
   * The panel is ready. Returns how long each step took, to remember for the next start, when this was the app's own
   * start and it went through every step; null otherwise (a channel change spends its first step stopping CamelBot).
   */
  finish(): number[] | null {
    const end = this.now();
    if (this.opening !== LOAD_STEPS[0] || this.index !== LOAD_STEPS.length - 1 || this.started.length !== LOAD_STEPS.length) return null;
    const took = this.started.map((t, i) => Math.max(1, (this.started[i + 1] ?? end) - t));
    this.times = took;
    return took;
  }
}
