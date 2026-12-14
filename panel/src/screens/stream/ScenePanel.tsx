import { useRef, useState, type ReactNode } from "react";
import { api, type ObsSnapshot } from "../../api";
import { Help, Toggle, useSentSlider } from "../../components";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";
import { Seg } from "../settings/parts";
import { SoundMaker } from "./SoundMaker";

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
  music: { starting: boolean; brb: boolean; ending: boolean };
  musicVolume: number;
  screens: Record<Kind, SceneLook>;
}

/** One screen's background and parts (src/settings/settings.ts sceneLook). */
export interface SceneLook {
  background: "design" | "color" | "picture" | "video";
  color: string;
  file: string | null;
  darken: number;
  countdown: "s" | "m" | "l" | "off";
  nowPlaying: boolean;
  goal: boolean;
  chat: boolean;
  latest: boolean;
  footer: boolean;
}
const MAX_MEDIA = 30 * 1024 * 1024;

function Darken({ saved, onSend }: { saved: number; onSend: (v: number) => void }) {
  const [value, change] = useSentSlider(saved, onSend);
  return (
    <label className="row" style={{ gap: 8 }}>
      <span className="muted">Darken</span>
      <input type="range" className="slider" style={{ width: 140 }} min={0} max={90} step={5} value={value} onChange={(e) => change(Number(e.target.value))} aria-label="Darken the background" />
      <span className="mono faint" style={{ width: 36 }}>
        {value}%
      </span>
    </label>
  );
}

/** A colour saved once picking stops (the picker sends every colour it passes through). */
function ColourPick({ saved, onSave }: { saved: string; onSave: (c: string) => void }) {
  const [c, setC] = useState(saved);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  return (
    <input
      type="color"
      aria-label="Background colour"
      value={c}
      onChange={(e) => {
        const v = e.target.value;
        setC(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => onSave(v), 400);
      }}
    />
  );
}

/**
 * The shown screen's own background and parts (owner, 14 Dec 2026, approved design page): the design's room, a colour,
 * or the streamer's picture or video, and switches for what shows. Fixed spots per design: no free dragging.
 */
function SceneLookEditor({ kind, name, look, starting, onSave }: { kind: Kind; name: string; look: SceneLook; starting: SceneLook; onSave: (patch: Partial<SceneLook>) => void }) {
  const { notify } = useLive();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const media = look.background === "picture" || look.background === "video";
  const upload = (f: File) => {
    if (f.size > MAX_MEDIA) return notify("The file must be under 30 MB", true);
    setBusy(true);
    const reader = new FileReader();
    reader.onload = () =>
      void api<{ name: string }>("/api/overlay/media", { method: "POST", body: { fileName: f.name, data: String(reader.result).split(",")[1] ?? "" } })
        .then((r) => {
          onSave({ file: r.name });
          notify(`New background for ${name} saved`);
        })
        .catch((err: Error) => notify(err.message, true))
        .finally(() => setBusy(false));
    reader.readAsDataURL(f);
  };
  const wrongKind = look.file && (look.background === "video") !== /\.(mp4|webm)$/i.test(look.file);
  const parts: Array<[keyof SceneLook, string]> =
    kind === "ending"
      ? [
          ["chat", "Chat"],
          ["footer", "Bottom line"],
        ]
      : [
          ["nowPlaying", "Now playing"],
          ["goal", "Goal bar"],
          ["chat", "Chat"],
          ["latest", "Latest follower and sub"],
          ["footer", "Bottom line"],
        ];
  return (
    <div className="stack scene-look">
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <span className="label" style={{ minWidth: 96 }}>
          Background
        </span>
        <Seg
          label="Background"
          value={look.background}
          onChange={(v) => onSave({ background: v })}
          options={[
            ["design", "Design's"],
            ["color", "Colour"],
            ["picture", "My picture"],
            ["video", "My video"],
          ]}
        />
        {look.background === "color" ? <ColourPick key={kind} saved={look.color} onSave={(c) => onSave({ color: c })} /> : null}
        {kind !== "starting" ? (
          <>
            <span className="spacer" />
            <button type="button" className="btn small" onClick={() => onSave({ ...starting })}>
              Same as Starting soon
            </button>
          </>
        ) : null}
      </div>
      {media ? (
        <div className="row" style={{ flexWrap: "wrap", gap: 10, paddingLeft: 106 }}>
          <input
            ref={file}
            type="file"
            className="sr-only"
            accept={look.background === "video" ? "video/mp4,video/webm" : "image/png,image/jpeg,image/gif,image/webp"}
            aria-label={`Background for ${name}`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = "";
            }}
          />
          <button type="button" className="btn small" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? "Uploading…" : look.file && !wrongKind ? "Change" : "Upload"}
          </button>
          <span className={look.file && !wrongKind ? "mono faint" : "faint"} style={{ fontSize: 12 }}>
            {look.file && !wrongKind ? look.file : look.background === "video" ? "mp4 or webm, under 30 MB, plays muted" : "png, jpg, gif or webp, under 30 MB"}
          </span>
          <span className="spacer" />
          <Darken key={kind} saved={look.darken} onSend={(v) => onSave({ darken: v })} />
        </div>
      ) : null}
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <span className="label" style={{ minWidth: 96 }}>
          Shows
        </span>
        {kind !== "ending" ? (
          <span className="row" style={{ gap: 8 }}>
            <span className="muted">Countdown</span>
            <Seg
              label="Countdown size"
              value={look.countdown}
              onChange={(v) => onSave({ countdown: v })}
              options={[
                ["s", "S"],
                ["m", "M"],
                ["l", "L"],
                ["off", "Off"],
              ]}
            />
          </span>
        ) : null}
        {parts.map(([k, l]) => (
          <span key={k} className="row" style={{ gap: 6 }}>
            <Toggle checked={Boolean(look[k])} onChange={(v) => onSave({ [k]: v })} label="" />
            <span>{l}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function MusicVolume({ saved, onSend }: { saved: number; onSend: (v: number) => void }) {
  const [value, change] = useSentSlider(saved, onSend);
  return <input type="range" className="slider" style={{ width: 120 }} min={0} max={100} step={5} value={value} onChange={(e) => change(Number(e.target.value))} aria-label="Music volume" />;
}

/**
 * The shown screen's music: on or off, a player to listen to it here, the streamer's own file or one made with
 * ElevenLabs, and back to StreamCamels' own (the files are kept like the alert sounds: overlays.sounds.scene_<kind>).
 */
function SceneMusicRow({ kind, name, on, volume, own, onSave }: { kind: Kind; name: string; on: boolean; volume: number; own: string | undefined; onSave: (patch: Partial<SceneSettings>, on?: boolean) => void }) {
  const { notify } = useLive();
  const file = useRef<HTMLInputElement>(null);
  const [making, setMaking] = useState(false);
  const type = `scene_${kind}`;
  const post = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, { method: "POST", body });
      notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const upload = (f: File) => {
    if (f.size > 5 * 1024 * 1024) return notify("The file must be under 5 MB", true);
    const reader = new FileReader();
    reader.onload = () => void post("/api/overlay/sound", { type, fileName: f.name, data: String(reader.result).split(",")[1] ?? "" }, `New music for ${name} saved`);
    reader.readAsDataURL(f);
  };
  return (
    <div className="stack scene-music">
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <span className="row" style={{ gap: 8 }}>
          <Toggle checked={on} onChange={(v) => onSave({}, v)} label="" />
          <span>Music on {name}</span>
        </span>
        <span className={own ? "mono" : "faint"} style={{ fontSize: 12 }}>
          {own ?? "StreamCamels music"}
        </span>
        <span className="spacer" />
        <label className="row" style={{ gap: 8 }}>
          <span className="muted">Music volume</span>
          <MusicVolume saved={volume} onSend={(v) => onSave({ musicVolume: v })} />
        </label>
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <audio key={own ?? kind} controls loop preload="none" src={own ? `/overlay-sounds/${own}` : `/scene-music/${kind}.ogg`} aria-label={`Music on ${name}`} />
        <input
          ref={file}
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
          className="sr-only"
          aria-label={`Music for ${name}`}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.target.value = "";
          }}
        />
        <button type="button" className="btn small" onClick={() => file.current?.click()}>
          Upload
        </button>
        <button type="button" className="btn small" aria-expanded={making} onClick={() => setMaking(!making)}>
          Make
        </button>
        {own ? (
          <button type="button" className="btn small" onClick={() => void post("/api/overlay/sound/remove", { type }, "Back to StreamCamels' own music")}>
            Use StreamCamels music
          </button>
        ) : null}
      </div>
      {making ? <SoundMaker type={type} label={name} onClose={() => setMaking(false)} /> : null}
    </div>
  );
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
      {s?.screens ? (
        <SceneLookEditor
          key={shown.kind}
          kind={shown.kind}
          name={shown.name}
          look={s.screens[shown.kind]}
          starting={s.screens.starting}
          onSave={(patch) => void save({ screens: { ...s.screens, [shown.kind]: { ...s.screens[shown.kind], ...patch } } })}
        />
      ) : null}
      {s ? (
        <SceneMusicRow
          kind={shown.kind}
          name={shown.name}
          on={s.music?.[shown.kind] ?? true}
          volume={s.musicVolume ?? 50}
          own={settings?.overlays.sounds[`scene_${shown.kind}`]}
          onSave={(patch, on) => void save(on === undefined ? patch : { music: { ...s.music, [shown.kind]: on } })}
        />
      ) : null}
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <button type="button" className="btn" onClick={() => void post("/api/overlay/scene-timer", {}, "Countdowns started again")}>
          Start the countdowns again
        </button>
        <span className="muted">They also start by themselves when the scene comes on air.</span>
      </div>
    </section>
  );
}
