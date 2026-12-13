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
}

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

  /** Starts the countdown of the screen on air again (all screens, or one kind). */
  restart(kind: string | null = null): void {
    this.stopTimers();
    const on = this.onAir;
    if (!on || (kind && kind !== on)) return;
    const s = this.d.settings.get().overlays.scenes;
    const minutes = on === "starting" ? s.startMinutes : s.brbMinutes;
    const target = on === "starting" ? s.afterStart : s.afterBrb;
    if (!minutes || !target) return;
    this.timer = this.set(() => this.end(on, target), minutes * 60_000);
  }

  private end(kind: SceneScreen, target: string): void {
    this.timer = undefined;
    const snap = this.d.obs.snapshot();
    if (this.screenOf(snap.scene) !== kind || !snap.scenes.includes(target)) return;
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
    this.onAir = this.screenOf(this.d.obs.snapshot().scene);
    this.restart();
    this.unsubscribe = this.d.obs.subscribe((snap) => {
      const now = this.screenOf(snap.scene);
      if (now === this.onAir) return;
      this.onAir = now;
      this.restart();
    });
    // New minutes or a new scene to switch to: the pages start again from the new minutes, so does this.
    const key = () => {
      const s = this.d.settings.get().overlays.scenes;
      return [s.startMinutes, s.brbMinutes, s.afterStart, s.afterBrb].join("|");
    };
    let last = key();
    this.d.settings.onChange((_s, group) => {
      if (group !== "overlays" || key() === last) return;
      last = key();
      this.restart();
    });
  }

  stop(): void {
    this.stopTimers();
    this.unsubscribe?.();
  }
}
