import type { ObsSnapshot } from "../obs/obs.js";
import type { Shortcut, ShortcutAction, SettingsStore } from "../settings/settings.js";

/** The scene "Be right back" goes to when its shortcut has no scene of its own (src/panel/overlays.ts SCENE_SCREENS). */
export const BRB_SCENE = "Be right back";

/** What a shortcut does, in the panel's words (Settings → Shortcuts, and Activity). */
export function shortcutName(s: Pick<Shortcut, "action" | "target">): string {
  const target = s.target || "?";
  const names: Record<ShortcutAction, string> = {
    scene: `Switch to ${target}`,
    back: "Back to the scene before",
    brb: `${s.target || BRB_SCENE} on and off`,
    mute: `Mute or unmute ${target}`,
    source: `Show or hide ${target}`,
    record: "Start or stop recording",
    replay: "Save the replay",
    marker: "Stream marker",
    songSkip: "Skip the song",
    songPause: "Pause or play the songs",
    alertSkip: "Skip the alert on screen",
    alertPause: "Pause or play alerts",
    alertReplay: "Replay the last alert",
  };
  return names[s.action];
}

export interface ShortcutDeps {
  settings: SettingsStore;
  obs: {
    snapshot(): ObsSnapshot;
    setMute(name: string, muted: boolean): Promise<void>;
    setSourceEnabled(id: number, enabled: boolean): Promise<void>;
    setRecording(on: boolean): Promise<void>;
    replayBuffer(action: "save"): Promise<void>;
  };
  /** Scene switches go through the effects, so "the scene before" stays right. */
  scenes: { back(): string | null; switchTo(scene: string): Promise<void> };
  songs: { skip(): unknown; pause(): boolean; resume(): boolean; isPaused(): boolean };
  alerts: { waiting(): number | null; setPaused(paused: boolean): void; replayLast(): unknown };
  skipAlert(): void;
  /** Adds a stream marker; a problem in plain words when it could not. */
  marker(): Promise<string | undefined>;
  activity(text: string): void;
}

/** Runs a pressed shortcut and says what happened in Activity ("Shortcut F13: Skip the song"). */
export class ShortcutRunner {
  constructor(private readonly d: ShortcutDeps) {}

  async run(id: string): Promise<void> {
    const s = this.d.settings.get().shortcuts;
    const sc = s.list.find((x) => x.id === id);
    if (!s.on || !sc) return;
    const name = shortcutName(sc);
    try {
      const note = await this.act(sc);
      this.d.activity(`Shortcut ${sc.key}: ${note ?? name}`);
    } catch (err) {
      this.d.activity(`Shortcut ${sc.key}: ${name} did not work (${(err as Error).message})`);
    }
  }

  /** Does it; returns a note when the plain name would not say what happened. */
  private async act(sc: Shortcut): Promise<string | undefined> {
    const snap = () => this.d.obs.snapshot();
    const needObs = () => {
      if (!snap().connected) throw new Error("OBS is not connected");
    };
    switch (sc.action) {
      case "scene": {
        needObs();
        if (!snap().scenes.includes(sc.target)) throw new Error(`OBS has no scene "${sc.target}"`);
        await this.d.scenes.switchTo(sc.target);
        return undefined;
      }
      case "back": {
        needObs();
        const back = this.d.scenes.back();
        if (!back) return "Back to the scene before (no scene before yet)";
        await this.d.scenes.switchTo(back);
        return `Back to ${back}`;
      }
      case "brb": {
        needObs();
        const brb = sc.target || BRB_SCENE;
        if (snap().scene === brb) {
          const back = this.d.scenes.back();
          if (!back || back === brb) return `${brb} stays (no scene before it)`;
          await this.d.scenes.switchTo(back);
          return `${brb} off, back to ${back}`;
        }
        if (!snap().scenes.includes(brb)) throw new Error(`OBS has no scene "${brb}"`);
        await this.d.scenes.switchTo(brb);
        return `${brb} on`;
      }
      case "mute": {
        needObs();
        const input = snap().audio.find((a) => a.name === sc.target);
        if (!input) throw new Error(`OBS has no audio source "${sc.target}"`);
        await this.d.obs.setMute(input.name, !input.muted);
        return `${input.muted ? "Unmuted" : "Muted"} ${input.name}`;
      }
      case "source": {
        needObs();
        const item = snap().sources.find((x) => x.name === sc.target);
        if (!item) throw new Error(`"${sc.target}" is not in the scene on air`);
        await this.d.obs.setSourceEnabled(item.id, !item.enabled);
        return `${item.enabled ? "Hid" : "Showed"} ${item.name}`;
      }
      case "record": {
        needObs();
        const on = Boolean(snap().record?.active);
        await this.d.obs.setRecording(!on);
        return on ? "Recording stopped" : "Recording started";
      }
      case "replay": {
        needObs();
        if (!snap().replay.active) throw new Error("the replay buffer is off in OBS");
        await this.d.obs.replayBuffer("save");
        return undefined;
      }
      case "marker": {
        const problem = await this.d.marker();
        if (problem) throw new Error(problem);
        return undefined;
      }
      case "songSkip":
        return this.d.songs.skip() ? undefined : "Skip the song (nothing playing)";
      case "songPause": {
        const paused = this.d.songs.isPaused();
        if (paused) this.d.songs.resume();
        else this.d.songs.pause();
        return paused ? "Songs play again" : "Songs paused";
      }
      case "alertSkip":
        this.d.skipAlert();
        return undefined;
      case "alertPause": {
        const waiting = this.d.alerts.waiting();
        this.d.alerts.setPaused(waiting === null);
        return waiting === null ? "Alerts paused: new ones wait" : waiting ? `Alerts on again (${waiting} waiting play now)` : "Alerts on again";
      }
      case "alertReplay":
        return this.d.alerts.replayLast() ? undefined : "Replay the last alert (none yet)";
    }
  }
}
