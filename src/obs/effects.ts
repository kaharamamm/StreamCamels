import { foldTr } from "../core/text.js";
import type { Logger } from "../logger.js";
import type { ItemTransform } from "./layout.js";
import { anchorOf } from "./layout.js";
import type { ObsBridge } from "./obs.js";

export type EffectKind = "scene" | "source" | "filter" | "shake" | "zoom";
export interface Effect {
  kind: EffectKind;
  target: string;
  filter: string;
  seconds: number;
}

type Obs = Pick<ObsBridge, "snapshot" | "setScene" | "placesOf" | "setItemEnabled" | "filterEnabled" | "setFilterEnabled" | "itemOnAir" | "setItemTransform">;

/** The scene the streamer means: the exact name, else one that starts with or contains his words. Ignores case and Turkish letters. */
export function closestScene(said: string, scenes: string[]): string | null {
  const w = foldTr(said).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!w) return null;
  const norm = scenes.map((s) => [s, foldTr(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim()] as const);
  return (
    norm.find(([, n]) => n === w)?.[0] ??
    norm.find(([, n]) => n.startsWith(w))?.[0] ??
    norm.find(([, n]) => n.includes(w) || (n.length >= 3 && w.includes(n)))?.[0] ??
    norm.find(([, n]) => w.split(" ").some((part) => part.length >= 3 && n.split(" ").includes(part)))?.[0] ??
    null
  );
}

const FPS = 30;
const SHAKE_PX = 14;
const ZOOM = 1.25;

/**
 * What happens in OBS on an order or a channel-point reward (owner, 12 Dec 2026): a scene switch now or in a few
 * minutes, and short effects that undo themselves: another scene, a source shown, a filter on, a source shaken or
 * zoomed. One effect runs at a time (the rest wait their turn), so each puts back exactly what it changed.
 */
export class StreamEffects {
  private queue: Promise<void> = Promise.resolve();
  private scheduled: { scene: string; at: number; timer: NodeJS.Timeout } | undefined;
  /** The scene before the last order's switch ("go back"). */
  private previous: string | null = null;
  /** Set while StreamCamels closes: waits end at once, so each effect puts things back before OBS is let go. */
  private stopping = false;
  private readonly wakers = new Set<() => void>();

  constructor(
    private readonly d: {
      obs: Obs;
      log: Logger;
      note: (text: string) => void;
      sleep?: (ms: number) => Promise<void>;
    },
  ) {}

  /** A wait that ends early when StreamCamels closes. */
  private sleep(ms: number): Promise<void> {
    if (this.stopping) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        this.wakers.delete(done);
        resolve();
      };
      this.wakers.add(done);
      void (this.d.sleep ? this.d.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms).unref())).then(done);
    });
  }

  get connected(): boolean {
    return this.d.obs.snapshot().connected;
  }

  scenes(): string[] {
    return this.d.obs.snapshot().scenes;
  }

  /** The previous scene, for "go back". */
  back(): string | null {
    return this.previous && this.scenes().includes(this.previous) ? this.previous : null;
  }

  pending(): { scene: string; at: number } | null {
    return this.scheduled ? { scene: this.scheduled.scene, at: this.scheduled.at } : null;
  }

  /** Switches to a scene now, or after `minutes` (a new order replaces a waiting one). */
  async switchTo(scene: string, minutes = 0, now = Date.now()): Promise<void> {
    this.cancel();
    if (minutes > 0) {
      const ms = Math.min(180, minutes) * 60_000;
      const timer = setTimeout(() => {
        this.scheduled = undefined;
        void this.switchTo(scene).catch((err: Error) => this.d.log.warn({ err: err.message, scene }, "timed scene switch failed"));
      }, ms);
      timer.unref();
      this.scheduled = { scene, at: now + ms, timer };
      this.d.note(`Scene switch to "${scene}" in ${Math.round(ms / 60_000)} min`);
      return;
    }
    const current = this.d.obs.snapshot().scene;
    if (current === scene) return;
    await this.d.obs.setScene(scene, true);
    this.previous = current;
    this.d.note(`Switched to scene "${scene}" on your order`);
  }

  /** Calls off a waiting switch. False when none was waiting. */
  cancel(): boolean {
    if (!this.scheduled) return false;
    clearTimeout(this.scheduled.timer);
    this.scheduled = undefined;
    return true;
  }

  /** Ends every wait so the running effect puts back what it changed; effects still waiting their turn are refused. */
  async stop(): Promise<void> {
    this.cancel();
    this.stopping = true;
    for (const wake of [...this.wakers]) wake();
    await Promise.race([this.queue, new Promise<void>((r) => setTimeout(r, 3000).unref())]);
  }

  /** What is wrong with an effect before it runs (OBS off, the scene or source gone), else null. */
  problem(e: Effect): string | null {
    const snap = this.d.obs.snapshot();
    if (!snap.connected) return "OBS is not connected";
    if (e.kind === "scene") return snap.scenes.includes(e.target) ? null : `No scene "${e.target}" in OBS`;
    if (!snap.inputs.some((i) => i.name === e.target) && !snap.scenes.includes(e.target)) return `No source "${e.target}" in OBS`;
    if (e.kind === "filter" && !e.filter) return "No filter chosen";
    return null;
  }

  /**
   * Runs an effect after the ones before it. Resolves once it shows on stream; rejects when it cannot (nothing was
   * changed then), so a reward is accepted or refunded only when that is known. The undo runs on in the queue.
   */
  run(e: Effect, who: string): Promise<void> {
    const why = this.problem(e);
    if (why) return Promise.reject(new Error(why));
    let started!: () => void;
    let failed!: (err: Error) => void;
    const start = new Promise<void>((resolve, reject) => {
      started = resolve;
      failed = reject;
    });
    this.queue = this.queue
      .then(() => this.play(e, who, started))
      .then(started)
      .catch((err: Error) => {
        failed(err);
        this.d.log.warn({ err: err.message, effect: e.kind }, "reward effect failed");
      });
    return start;
  }

  /** Waits for every queued effect (tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  /** Plays one effect; `started` is called once it shows on stream. Throws before changing anything when it cannot. */
  private async play(e: Effect, who: string, started: () => void): Promise<void> {
    if (this.stopping) throw new Error("StreamCamels is closing");
    if (!this.d.obs.snapshot().connected) throw new Error("OBS is not connected");
    const ms = Math.min(60, Math.max(1, Number.isFinite(e.seconds) ? e.seconds : 5)) * 1000;
    const obs = this.d.obs;
    switch (e.kind) {
      case "scene": {
        const before = obs.snapshot().scene;
        if (before === e.target) throw new Error(`"${e.target}" is already on air`);
        await obs.setScene(e.target, true);
        this.d.note(`${describeEffect(e)} for ${who}`);
        started();
        await this.sleep(ms);
        // Back only if nobody switched elsewhere meanwhile.
        if (before && obs.snapshot().scene === e.target) await obs.setScene(before, true);
        return;
      }
      case "source": {
        // Shown where it is hidden, then hidden again only there: places where it already showed stay as they were.
        const hidden = (await obs.placesOf(e.target)).filter((p) => !p.shown);
        if (!hidden.length) throw new Error(`"${e.target}" is already showing`);
        try {
          for (const p of hidden) await obs.setItemEnabled(p.scene, p.id, true);
          this.d.note(`${describeEffect(e)} for ${who}`);
          started();
          await this.sleep(ms);
        } finally {
          for (const p of hidden) await obs.setItemEnabled(p.scene, p.id, false);
        }
        return;
      }
      case "filter": {
        if (await obs.filterEnabled(e.target, e.filter)) throw new Error(`The filter "${e.filter}" is already on`);
        try {
          await obs.setFilterEnabled(e.target, e.filter, true, true);
          this.d.note(`${describeEffect(e)} for ${who}`);
          started();
          await this.sleep(ms);
        } finally {
          await obs.setFilterEnabled(e.target, e.filter, false, true);
        }
        return;
      }
      case "shake":
      case "zoom": {
        const item = await obs.itemOnAir(e.target);
        if (!item) throw new Error(`"${e.target}" is not in the scene on air`);
        const base = moveFields(item.t, 0, 0, 1);
        this.d.note(`${describeEffect(e)} for ${who}`);
        started();
        try {
          if (e.kind === "shake") {
            const frames = Math.round((ms / 1000) * FPS);
            for (let i = 0; i < frames && !this.stopping; i++) {
              const fade = 1 - i / frames;
              const dx = Math.round((Math.random() * 2 - 1) * SHAKE_PX * fade);
              const dy = Math.round((Math.random() * 2 - 1) * SHAKE_PX * fade);
              await obs.setItemTransform(item.scene, item.id, moveFields(item.t, dx, dy, 1));
              await this.sleep(1000 / FPS);
            }
          } else {
            const steps = 8;
            for (let i = 1; i <= steps; i++) {
              await obs.setItemTransform(item.scene, item.id, moveFields(item.t, 0, 0, 1 + ((ZOOM - 1) * i) / steps));
              await this.sleep(1000 / FPS);
            }
            await this.sleep(ms);
            for (let i = steps - 1; i >= 0; i--) {
              await obs.setItemTransform(item.scene, item.id, moveFields(item.t, 0, 0, 1 + ((ZOOM - 1) * i) / steps));
              await this.sleep(1000 / FPS);
            }
          }
        } finally {
          await obs.setItemTransform(item.scene, item.id, base);
        }
        return;
      }
    }
  }
}

/**
 * The transform fields for an item moved by (dx, dy) and grown by k around its own centre (its scale, or its
 * bounding box when it has one). k = 1 and no move gives back exactly what it was.
 */
export function moveFields(t: ItemTransform, dx: number, dy: number, k: number): Record<string, number> {
  const bounded = t.boundsType !== "OBS_BOUNDS_NONE";
  const w = bounded ? t.boundsWidth : Math.max(0, t.sourceWidth - t.cropLeft - t.cropRight) * Math.abs(t.scaleX);
  const h = bounded ? t.boundsHeight : Math.max(0, t.sourceHeight - t.cropTop - t.cropBottom) * Math.abs(t.scaleY);
  const { ax, ay } = anchorOf(t.alignment);
  // The anchor sits (ax - 0.5) * size away from the centre; growing the size moves it outwards with it.
  const out: Record<string, number> = {
    positionX: t.positionX + (ax - 0.5) * w * (k - 1) + dx,
    positionY: t.positionY + (ay - 0.5) * h * (k - 1) + dy,
  };
  if (bounded) {
    out.boundsWidth = t.boundsWidth * k;
    out.boundsHeight = t.boundsHeight * k;
  } else {
    out.scaleX = t.scaleX * k;
    out.scaleY = t.scaleY * k;
  }
  return out;
}

export function describeEffect(e: Effect): string {
  switch (e.kind) {
    case "scene":
      return `Scene "${e.target}" for ${e.seconds} s`;
    case "source":
      return `"${e.target}" shown for ${e.seconds} s`;
    case "filter":
      return `Filter "${e.filter}" on "${e.target}" for ${e.seconds} s`;
    case "shake":
      return `"${e.target}" shaken for ${e.seconds} s`;
    case "zoom":
      return `"${e.target}" zoomed for ${e.seconds} s`;
  }
}
