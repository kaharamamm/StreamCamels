import type { ActivityLog } from "../core/activity.js";
import type { ObsBridge } from "../obs/obs.js";
import type { SettingsStore } from "../settings/settings.js";

/** The scene screens' OBS scene and source names, made by the panel's button (src/panel/overlays.ts). */
export const SCENE_SCREENS = {
  starting: { scene: "Starting soon", source: "CamelBot starting soon" },
  brb: { scene: "Be right back", source: "CamelBot be right back" },
  ending: { scene: "Ending", source: "CamelBot ending" },
} as const;
export type SceneScreen = keyof typeof SCENE_SCREENS;

export interface SceneSwitchDeps {
  settings: SettingsStore;
  obs: Pick<ObsBridge, "snapshot" | "subscribe" | "setScene">;
  activity: Pick<ActivityLog, "add">;
  /** Tells the scene pages to play their outro before the switch. */
  send: (event: string, data: unknown) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  now?: () => number;
  /** Keeps when the countdown on air started, so a restart of CamelBot does not start it from the top again. */
  store?: { get(): string | null; set(value: string | null): void };
}

/** OBS away for longer than this was restarted (its pages loaded again), not a blip of its connection. */
const OBS_RESTART_MS = 20_000;

/** How long the pages' outro runs before OBS changes scene. */
export const OUTRO_MS = 1400;

/**
 * Optional switch when a countdown ends (owner, 13 Dec 2026: off by default, the streamer chooses it). Keeps its own
 * copy of the Starting soon and Be right back countdowns, started like the pages' (when the scene comes on air, or
 * with Start the countdowns again); at zero it lets the page play its outro, then switches OBS to the chosen scene.
 */
export class SceneSwitch {
  private timer: unknown;
  private outro: unknown;
  private onAir: SceneScreen | null = null;
  /** When the countdown of the screen on air started (as the pages' did). */
  private since = 0;
  /** No scene seen yet (OBS may connect after CamelBot starts). */
  private first = true;
  /** Since when OBS has given no scene (it is away), else null. */
  private awayAt: number | null = null;
  /** OBS was not running when CamelBot started: its pages start their countdowns from the top. */
  private obsFresh = false;
  private unsubscribe: (() => void) | undefined;
  private readonly set: (fn: () => void, ms: number) => unknown;
  private readonly clear: (t: unknown) => void;

  constructor(private readonly d: SceneSwitchDeps) {
    this.set = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms).unref());
    this.clear = d.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
  }

  private screenOf(scene: string | null | undefined): SceneScreen | null {
    if (scene === SCENE_SCREENS.starting.scene) return "starting";
    if (scene === SCENE_SCREENS.brb.scene) return "brb";
    return null;
  }

  private stopTimers(): void {
    if (this.timer !== undefined) this.clear(this.timer);
    if (this.outro !== undefined) this.clear(this.outro);
    this.timer = this.outro = undefined;
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  /** Starts the countdown of the screen on air again (all screens, or one kind; another kind changes nothing). */
  restart(kind: string | null = null): void {
    if (kind && kind !== this.onAir) return;
    this.since = this.now();
    this.d.store?.set(this.onAir ? JSON.stringify({ kind: this.onAir, since: this.since }) : null);
    this.schedule();
  }

  /** Times the switch for what is left of the countdown on air (none when no scene to switch to is chosen). */
  private schedule(): void {
    this.stopTimers();
    const on = this.onAir;
    if (!on) return;
    const s = this.d.settings.get().overlays.scenes;
    const minutes = on === "starting" ? s.startMinutes : s.brbMinutes;
    const target = on === "starting" ? s.afterStart : s.afterBrb;
    if (!minutes || !target) return;
    this.timer = this.set(() => this.end(on), Math.max(0, this.since + minutes * 60_000 - this.now()));
  }

  private end(kind: SceneScreen): void {
    this.timer = undefined;
    const s = this.d.settings.get().overlays.scenes;
    const target = kind === "starting" ? s.afterStart : s.afterBrb;
    const snap = this.d.obs.snapshot();
    if (!target || this.screenOf(snap.scene) !== kind || !snap.scenes.includes(target)) return;
    this.d.send("sceneOutro", { kind });
    this.outro = this.set(() => {
      this.outro = undefined;
      if (this.screenOf(this.d.obs.snapshot().scene) !== kind) return;
      void this.d.obs.setScene(target, true).then(
        () => this.d.activity.add("obs", `The ${SCENE_SCREENS[kind].scene.toLowerCase()} countdown ended: switched to "${target}"`),
        () => undefined,
      );
    }, OUTRO_MS);
  }

  start(): void {
    const scene = this.d.obs.snapshot().scene;
    if (scene != null) this.onScene(scene);
    this.unsubscribe = this.d.obs.subscribe((snap) => {
      // No scene: OBS is away. Back within a few seconds (a blip), its pages kept counting, so this keeps its
      // countdown too; away longer, OBS itself restarted and its pages start again, so does this.
      if (snap.scene == null) {
        this.awayAt ??= this.now();
        if (this.first && !snap.connected) this.obsFresh = true;
        return;
      }
      const restarted = this.awayAt !== null && this.now() - this.awayAt > OBS_RESTART_MS;
      this.awayAt = null;
      if (restarted) {
        this.onAir = this.screenOf(snap.scene);
        this.restart();
      } else this.onScene(snap.scene);
    });
    // New minutes: the pages start again from the new minutes, so does this. A newly chosen scene to switch to keeps
    // the time already counted (the pages do not start again for it).
    const minutesKey = () => {
      const s = this.d.settings.get().overlays.scenes;
      return `${s.startMinutes}|${s.brbMinutes}`;
    };
    const targetKey = () => {
      const s = this.d.settings.get().overlays.scenes;
      return `${s.afterStart}|${s.afterBrb}`;
    };
    let lastMinutes = minutesKey();
    let lastTarget = targetKey();
    this.d.settings.onChange((_s, group) => {
      if (group !== "overlays") return;
      const m = minutesKey();
      const tk = targetKey();
      if (m !== lastMinutes) this.restart();
      else if (tk !== lastTarget) this.schedule();
      lastMinutes = m;
      lastTarget = tk;
    });
  }

  private onScene(scene: string): void {
    const now = this.screenOf(scene);
    if (!this.first && now === this.onAir) return;
    const first = this.first;
    this.first = false;
    this.onAir = now;
    // The same screen still on air after CamelBot restarted: its countdown goes on from where it was.
    if (now && first && !this.obsFresh) {
      try {
        const saved = JSON.parse(this.d.store?.get() ?? "null") as { kind?: string; since?: number } | null;
        if (saved?.kind === now && typeof saved.since === "number" && this.now() - saved.since < 6 * 3_600_000) {
          this.since = saved.since;
          this.schedule();
          return;
        }
      } catch {
        /* nothing usable saved */
      }
    }
    this.restart();
  }

  stop(): void {
    this.stopTimers();
    this.unsubscribe?.();
  }
}
