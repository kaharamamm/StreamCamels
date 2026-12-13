import { connect } from "node:net";
import type { Logger } from "../logger.js";
import { type CommandResult, tunnelState, turnOnFunnel, type FunnelResult } from "./tunnel.js";

/**
 * off: Tailscale is signed out, or Funnel is off. elsewhere: the public address leads to another program's port.
 * silent: the address is fine as far as this PC can tell, but a message sent to chat never came back from Kick.
 */
export type LinkProblem = "off" | "elsewhere" | "silent";

export interface LinkView {
  problem: LinkProblem | null;
  /** When Kick's last event came in (since CamelBot's first day), or null. */
  lastAt: number | null;
}

export interface EventLinkDeps {
  run: (args: string[]) => Promise<CommandResult>;
  publicPort: number;
  /** Only the real app repairs the public address; a test copy on another port leaves it alone. */
  main: boolean;
  signedIn: () => boolean;
  lastAt: () => number | null;
  /** Asks Kick again for every event CamelBot needs (Kick drops them after a day of failed deliveries). */
  resubscribe: () => Promise<void>;
  /** A repair for the Activity log. */
  note: (text: string) => void;
  log: Logger;
  now?: () => number;
  /** Tests: whether a program answers on this PC's port. */
  listens?: (port: number) => Promise<boolean>;
}

/** Every 10 minutes, and every minute while something looks wrong (Tailscale often starts after the app). */
const TICK_MS = 60_000;
const CALM_TICKS = 10;
/** Kick sends every chat message back within seconds. */
const ECHO_MS = 90_000;

/**
 * Watches whether Kick's events (chat, follows, subs, stream start) can reach CamelBot. Without them it hears nothing,
 * and nothing else shows it: on 8-12 Dec 2026 the Funnel led to a closed test copy's port and every message was lost.
 */
export class EventLink {
  private problem: LinkProblem | null = null;
  private waitingSince: number | null = null;
  /** The one echo timer (a new one only after the last came back or ran out). */
  private echo: NodeJS.Timeout | null = null;
  /** Events so far: one arriving while echoDue looks at the address cancels the alarm. */
  private arrivals = 0;
  private ticks = 0;
  /** Checks in a row that found the address off: one can be Tailscale answering late. */
  private offChecks = 0;
  /** A test copy while the address leads to another StreamCamels (the real app): hearing nothing is expected then. */
  private lent = false;
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly listeners = new Set<(v: LinkView) => void>();
  private readonly now: () => number;

  constructor(private readonly d: EventLinkDeps) {
    this.now = d.now ?? Date.now;
  }

  start(): void {
    void this.check();
    const t = setInterval(() => {
      this.ticks += 1;
      if (this.problem || this.offChecks || this.ticks % CALM_TICKS === 0) void this.check();
    }, TICK_MS);
    t.unref();
    this.timers.push(t);
  }

  stop(): void {
    for (const t of this.timers.splice(0)) clearInterval(t);
    if (this.echo) clearTimeout(this.echo);
    this.echo = null;
  }

  view(): LinkView {
    return { problem: this.problem, lastAt: this.d.lastAt() };
  }

  subscribe(fn: (v: LinkView) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** An event came in: the link works, whatever was wrong. */
  arrived(): void {
    this.arrivals += 1;
    this.waitingSince = null;
    if (this.echo) clearTimeout(this.echo);
    this.echo = null;
    this.set(null);
  }

  /** A message was posted in the home chat: Kick must send it back as an event. */
  sent(): void {
    if (this.waitingSince !== null) return;
    this.waitingSince = this.now();
    this.echo = setTimeout(() => void this.echoDue(), ECHO_MS);
    this.echo.unref();
  }

  /** Nothing came back in time: look at the address first, and only blame the silence when it is right. */
  async echoDue(): Promise<void> {
    if (this.echo) clearTimeout(this.echo);
    this.echo = null;
    if (this.waitingSince === null) return;
    this.waitingSince = null;
    const seen = this.arrivals;
    await this.check();
    if (this.problem === null && !this.lent && this.arrivals === seen) {
      this.d.log.warn("a message sent to chat never came back from Kick as an event");
      this.set("silent");
      await this.d.resubscribe().catch((err: Error) => this.d.log.warn({ err: err.message }, "event subscription check failed"));
    }
  }

  /** Reads Tailscale's state; an address that leads to a port nobody listens on is put back by itself. */
  async check(): Promise<void> {
    this.lent = false;
    if (!this.d.signedIn()) return this.set(null);
    const s = await tunnelState(this.d.run, this.d.publicPort);
    // No Tailscale: another tunnel may be in use, so only silence counts as a problem.
    if (!s.installed) return this.problem === "silent" ? undefined : this.set(null);
    if (s.port === null) {
      this.offChecks += 1;
      if (this.offChecks >= 2) this.set("off");
      return;
    }
    this.offChecks = 0;
    if (s.funnel) {
      if (this.problem !== "silent") this.set(null);
      return;
    }
    // A test copy never takes the address (turnOnFunnel refuses), so a button to take it would only fail: while the
    // address leads to the real app (running or not), the copy is deaf on purpose and shows no alarm.
    if (!this.d.main) {
      this.lent = true;
      return this.set(null);
    }
    if (!(await (this.d.listens ?? listens)(s.port))) {
      const r = await this.fix();
      if (r.ok) this.d.note(`Kick's events went to port ${s.port}, where nothing listens. Sent them back to CamelBot.`);
      return;
    }
    this.set("elsewhere");
  }

  /** The Fix button: points the public address at CamelBot and asks Kick for its events again. */
  async fix(): Promise<FunnelResult> {
    const r = await turnOnFunnel(this.d.run, this.d.publicPort, this.d.main);
    if (r.ok) {
      this.offChecks = 0;
      this.set(null);
      await this.d.resubscribe().catch((err: Error) => this.d.log.warn({ err: err.message }, "event subscription check failed"));
    } else {
      this.d.log.warn({ error: r.error }, "Funnel not turned on");
      const s = await tunnelState(this.d.run, this.d.publicPort);
      if (s.installed) this.set(s.port !== null ? "elsewhere" : "off");
    }
    return r;
  }

  private set(problem: LinkProblem | null): void {
    if (problem === this.problem) return;
    this.problem = problem;
    if (problem) this.d.log.warn({ problem }, "Kick's events do not reach CamelBot");
    for (const l of this.listeners) l(this.view());
  }
}

/** Whether something on this PC accepts connections on the port. */
export function listens(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect({ host: "127.0.0.1", port, timeout: 1500 });
    const end = (yes: boolean) => {
      s.destroy();
      resolve(yes);
    };
    s.once("connect", () => end(true));
    s.once("error", () => end(false));
    s.once("timeout", () => end(false));
  });
}
