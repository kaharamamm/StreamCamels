import type { Logger } from "../logger.js";

/**
 * The health check (owner, 12 Dec 2026: "auto detection and auto fix button … so that they can fix it in the app"):
 * every part the streamer set up is tested, and each problem comes with the repair CamelBot can do itself, or with
 * the place where only they can (signing in, paying for credits).
 */

/** ok: works. problem: set up but broken. off: not in use right now, or could not be tested (shown, never counted). */
export type CheckState = "ok" | "problem" | "off";
export type CheckGroup = "Kick" | "OBS" | "AI" | "Connections" | "StreamCamels";

export interface Check {
  id: string;
  group: CheckGroup;
  title: string;
  state: CheckState;
  detail: string;
  /** The button's label when CamelBot can repair it (POST /api/health/fix/:id). */
  fix?: string;
  /** Where the streamer does it themselves. */
  open?: { label: string; href: string };
}

export interface HealthReport {
  at: number;
  checks: Check[];
}

/** What every screen's notice needs. */
export interface HealthSummary {
  at: number | null;
  problems: Array<{ id: string; title: string; fixable: boolean }>;
}

export interface Probe {
  id: string;
  /** null: this part is not set up, so there is nothing to show. `deep`: also the slower tests (the screen's run). */
  run: (deep: boolean) => Promise<Check | null>;
  /** The repair; returns what it did, or throws why it could not. */
  fix?: () => Promise<string>;
}

export interface HealthDeps {
  probes: Probe[];
  log: Logger;
  now?: () => number;
  /** Repairs safe enough to run on their own when the background check finds them twice in a row. */
  auto?: string[];
  /** Tells the Activity log what a background repair did. */
  note?: (text: string) => void;
}

const PROBE_MS = 20_000;
const FIRST_MS = 2 * 60_000;
const EVERY_MS = 10 * 60_000;

export class Health {
  private last: HealthReport | null = null;
  /** Problems seen by the previous background run: a single run can catch something mid-reconnect. */
  private seenBefore = new Set<string>();
  private shown: HealthSummary = { at: null, problems: [] };
  private readonly listeners = new Set<(s: HealthSummary) => void>();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly now: () => number;

  constructor(private readonly d: HealthDeps) {
    this.now = d.now ?? Date.now;
  }

  /** Runs every check at once; a check that throws or hangs is itself shown as a problem. */
  async report(deep = true): Promise<HealthReport> {
    const checks = await Promise.all(this.d.probes.map((p) => this.runOne(p, deep)));
    const report = { at: this.now(), checks: checks.filter((c): c is Check => c !== null) };
    this.last = report;
    return report;
  }

  private async runOne(p: Probe, deep: boolean): Promise<Check | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p.run(deep),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("it took too long to answer")), PROBE_MS);
          timer.unref();
        }),
      ]);
    } catch (err) {
      this.d.log.warn({ check: p.id, err: (err as Error).message }, "health check failed to run");
      return { id: p.id, group: "StreamCamels", title: p.id, state: "problem", detail: `Could not check: ${(err as Error).message}` };
    } finally {
      clearTimeout(timer);
    }
  }

  /** The screen ran the checks: what it shows is what the notice shows, at once. */
  async check(): Promise<HealthReport> {
    const r = await this.report(true);
    this.publish(r.checks.filter((c) => c.state === "problem"));
    return r;
  }

  async fix(id: string): Promise<{ message: string; report: HealthReport }> {
    const probe = this.d.probes.find((p) => p.id === id);
    if (!probe?.fix) throw new Error("CamelBot cannot repair that one itself.");
    const message = await probe.fix();
    this.d.log.info({ check: id, message }, "health repair");
    return { message, report: await this.check() };
  }

  /** Every problem CamelBot can repair, one after another (some depend on the one before, like Kick's address). */
  async fixAll(): Promise<{ fixed: string[]; failed: Array<{ id: string; error: string }>; report: HealthReport }> {
    const before = this.last ?? (await this.report(true));
    const fixed: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const c of before.checks) {
      const probe = this.d.probes.find((p) => p.id === c.id);
      if (c.state !== "problem" || !probe?.fix) continue;
      try {
        await probe.fix();
        fixed.push(c.id);
      } catch (err) {
        failed.push({ id: c.id, error: (err as Error).message });
      }
    }
    return { fixed, failed, report: await this.check() };
  }

  summary(): HealthSummary {
    return this.shown;
  }

  subscribe(fn: (s: HealthSummary) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The background check: two minutes after the start (everything has connected by then), then every ten. */
  start(): void {
    const first = setTimeout(() => {
      void this.background();
      const t = setInterval(() => void this.background(), EVERY_MS);
      t.unref();
      this.timers.push(t);
    }, FIRST_MS);
    first.unref();
    this.timers.push(first);
  }

  stop(): void {
    for (const t of this.timers.splice(0)) clearTimeout(t);
  }

  async background(): Promise<void> {
    const r = await this.report(false);
    const now = r.checks.filter((c) => c.state === "problem");
    const steady = now.filter((c) => this.seenBefore.has(c.id));
    this.seenBefore = new Set(now.map((c) => c.id));
    for (const c of steady) {
      const probe = this.d.probes.find((p) => p.id === c.id);
      if (!probe?.fix || !this.d.auto?.includes(c.id)) continue;
      try {
        const did = await probe.fix();
        this.d.note?.(`Health check: ${c.title.toLowerCase()} was not working. ${did}`);
        this.seenBefore.delete(c.id);
      } catch (err) {
        this.d.log.warn({ check: c.id, err: (err as Error).message }, "background repair failed");
      }
    }
    this.publish(steady.filter((c) => this.seenBefore.has(c.id)));
  }

  private publish(problems: Check[]): void {
    const next: HealthSummary = { at: this.now(), problems: problems.map((c) => ({ id: c.id, title: c.title, fixable: Boolean(c.fix) })) };
    const same = JSON.stringify(next.problems) === JSON.stringify(this.shown.problems);
    this.shown = next;
    if (!same) for (const l of this.listeners) l(next);
  }
}
