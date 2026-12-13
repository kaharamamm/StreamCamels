import { useState, type ReactNode } from "react";
import { api, type ObsSnapshot } from "../../api";
import { Help } from "../../components";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";
import { Seg } from "../settings/parts";

type Kind = "starting" | "brb" | "ending";
/** The OBS scene and source names the server's button uses (src/panel/overlays.ts SCENE_SCREENS). */
const SCREENS: Array<{ kind: Kind; name: string; scene: string; source: string }> = [
  { kind: "starting", name: "Starting soon", scene: "Starting soon", source: "CamelBot starting soon" },
  { kind: "brb", name: "Be right back", scene: "Be right back", source: "CamelBot be right back" },
  { kind: "ending", name: "Ending", scene: "Ending", source: "CamelBot ending" },
];
const MINUTES = [0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60];

export interface SceneSettings {
  startMinutes: number;
  brbMinutes: number;
  brbText: string;
  nextStream: string;
  footer: string;
  afterStart: string;
  afterBrb: string;
}

/** "When the countdown ends": stay, or switch to one of the other OBS scenes (src/overlays/sceneSwitch.ts). */
function AfterSetting({ label, value, own, obs, onSave }: { label: string; value: string; own: string; obs: ObsSnapshot | null; onSave: (v: string) => void }) {
  const names = (obs?.scenes ?? []).filter((n) => n !== own && !SCREENS.some((sc) => sc.scene === n));
  if (value && !names.includes(value)) names.unshift(value);
  return (
    <label className="editor-field">
      <span className="label">{label}</span>
      <select className="field" value={value} onChange={(e) => onSave(e.target.value)}>
        <option value="">Stay on this scene</option>
        {names.map((n) => (
          <option key={n} value={n}>
            Switch to "{n}"
          </option>
        ))}
      </select>
    </label>
  );
}

/** A text setting saved when the field loses focus. */
function TextSetting({ label, value, max, placeholder, onSave }: { label: string; value: string; max: number; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="editor-field full">
      <span className="label">{label}</span>
      <input
        className="field"
        maxLength={max}
        placeholder={placeholder}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft.trim() !== value) onSave(draft.trim());
          setDraft(null);
        }}
      />
    </label>
  );
}

/** The scene screens on the Overlays tab: previews, making their OBS scenes, countdowns and their words. */
export function ScenePanel({ obs, preview }: { obs: ObsSnapshot | null; preview: (src: string, title: string) => ReactNode }) {
  const { settings, notify } = useLive();
  const s = settings?.overlays.scenes;
  // One preview at a time: each live page holds a connection open, and the browser allows six per site.
  const [show, setShow] = useState<Kind>("starting");
  const shown = SCREENS.find((sc) => sc.kind === show) ?? SCREENS[0]!;
  const post = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, { method: "POST", body });
      notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const save = async (patch: Partial<SceneSettings>) => {
    if (!s) return;
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: { scenes: { ...s, ...patch } } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const ready = (sc: (typeof SCREENS)[number]) => Boolean(obs?.scenes.includes(sc.scene) && obs.inputs.some((i) => i.name === sc.source));

  return (
    <section className="panel panel-pad stack" aria-label="Scene screens">
      <h2 className="section-title">
        Scene screens <Help entry={PANEL_HELP.sceneScreens} />
      </h2>
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <Seg label="Scene screen" value={show} onChange={(v) => setShow(v)} options={SCREENS.map((sc) => [sc.kind, sc.name] as [Kind, string])} />
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          disabled={!obs?.connected || ready(shown)}
          onClick={() => void post("/api/overlay/add-to-obs", { kind: shown.kind }, obs?.scenes.includes(shown.scene) ? `${shown.name} screen added to its scene` : `"${shown.scene}" scene made in OBS`)}
        >
          {ready(shown) ? `"${shown.scene}" is ready in OBS` : obs?.scenes.includes(shown.scene) ? `Add to the "${shown.scene}" scene` : `Make the "${shown.scene}" scene in OBS`}
        </button>
      </div>
      <div className="scene-layout">
      <div key={shown.kind}>{preview(`/overlay/scene.html?s=${shown.kind}`, `${shown.name} preview`)}</div>
      {s ? (
        <div className="goal-form">
          <label className="editor-field">
            <span className="label">Starting soon countdown</span>
            <select className="field" value={s.startMinutes} onChange={(e) => void save({ startMinutes: Number(e.target.value) })}>
              {MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m ? `${m} min` : "No countdown"}
                </option>
              ))}
            </select>
          </label>
          <label className="editor-field">
            <span className="label">Be right back countdown</span>
            <select className="field" value={s.brbMinutes} onChange={(e) => void save({ brbMinutes: Number(e.target.value) })}>
              {MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m ? `${m} min` : "No countdown"}
                </option>
              ))}
            </select>
          </label>
          <AfterSetting label="When Starting soon ends" value={s.afterStart} own="Starting soon" obs={obs} onSave={(v) => void save({ afterStart: v })} />
          <AfterSetting label="When Be right back ends" value={s.afterBrb} own="Be right back" obs={obs} onSave={(v) => void save({ afterBrb: v })} />
          <TextSetting label="Line on Be right back" value={s.brbText} max={140} placeholder="Grabbing a drink, back soon" onSave={(v) => void save({ brbText: v })} />
          <TextSetting label="Next stream (Ending screen)" value={s.nextStream} max={80} placeholder="Saturday, 20:00" onSave={(v) => void save({ nextStream: v })} />
          <TextSetting label="Bottom line on every screen" value={s.footer} max={120} placeholder="!discord · !socials" onSave={(v) => void save({ footer: v })} />
        </div>
      ) : null}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <button type="button" className="btn" onClick={() => void post("/api/overlay/scene-timer", {}, "Countdowns started again")}>
          Start the countdowns again
        </button>
        <span className="muted">They also start by themselves when the scene comes on air.</span>
      </div>
    </section>
  );
}
