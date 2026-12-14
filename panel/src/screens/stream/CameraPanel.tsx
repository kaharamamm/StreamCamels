import { useRef, useState } from "react";
import { api, type ObsSnapshot } from "../../api";
import { Help, Toggle } from "../../components";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";
import { Seg } from "../settings/parts";
import { Scaled } from "./Scaled";

type Item = "song" | "channel" | "follower" | "sub" | "goal" | "text";
export interface CameraSettings {
  style: "frame" | "strip";
  items: Item[];
  songFirst: boolean;
  seconds: number;
  text: string;
  thickness: number;
  color: "look" | "accent" | "text" | "custom";
  customColor: string;
  radius: number | null;
}
const ITEMS: Array<[Item, string]> = [
  ["song", "Song playing"],
  ["follower", "Latest follower"],
  ["sub", "Latest sub"],
  ["goal", "Goal"],
  ["channel", "Channel"],
  ["text", "My own line"],
];
const SOURCE = "CamelBot camera frame";

/** Stream → Overlays: the camera frame, alone or with a strip that shows what the streamer picks, and putting it over the camera. */
export function CameraPanel({ obs }: { obs: ObsSnapshot | null }) {
  const { settings, notify } = useLive();
  const c = settings?.overlays.camera;
  const [text, setText] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const colorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = async (patch: Partial<CameraSettings>) => {
    if (!c) return;
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: { camera: { ...c, ...patch } } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const add = async () => {
    try {
      const r = await api<{ camera: string | null }>("/api/overlay/add-to-obs", { method: "POST", body: { kind: "camera" } });
      notify(r.camera ? `Camera frame put over "${r.camera}"` : "Camera frame added; no camera in this scene, so it sits at the top left");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const fit = async () => {
    try {
      const r = await api<{ camera: string }>("/api/overlay/camera/fit", { method: "POST" });
      notify(`Camera frame fitted around "${r.camera}"`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const inScene = obs?.sources.some((s) => s.name === SOURCE) ?? false;
  const inObs = obs?.inputs.some((i) => i.name === SOURCE) ?? false;
  const toggle = (item: Item, on: boolean) => {
    if (!c) return;
    // Kept in the list's own order, so the strip shows them in the order seen here.
    const items = ITEMS.map(([i]) => i).filter((i) => (i === item ? on : c.items.includes(i)));
    void save({ items });
  };

  return (
    <section className="panel panel-pad stack" aria-label="Camera frame">
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <h2 className="section-title">
          Camera frame <Help entry={PANEL_HELP.cameraFrame} />
        </h2>
        <span className="spacer" />
        {inObs ? (
          <button type="button" className="btn" disabled={!obs?.connected} onClick={() => void fit()}>
            Fit to my camera
          </button>
        ) : null}
        <button type="button" className="btn" disabled={!obs?.connected || inScene} onClick={() => void add()}>
          {inScene ? "The frame is in this scene" : "Put it around my camera"}
        </button>
      </div>
      <div className="scene-layout">
        <Scaled src="/overlay/camera.html" width={640} height={424} title="Camera frame preview" />
        <div className="stack" style={{ gap: 12 }}>
          <label className="row" style={{ gap: 8 }}>
            <span className="muted">Thickness</span>
            <select className="field compact" aria-label="Frame thickness" value={c?.thickness ?? 6} onChange={(e) => void save({ thickness: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20].map((n) => (
                <option key={n} value={n}>
                  {n} px
                </option>
              ))}
            </select>
            <span className="muted">Corners</span>
            <select
              className="field compact"
              aria-label="Frame corners"
              value={c?.radius === null || c?.radius === undefined ? "design" : String(c.radius)}
              onChange={(e) => void save({ radius: e.target.value === "design" ? null : Number(e.target.value) })}
            >
              <option value="design">Design's own</option>
              {[0, 4, 8, 12, 16, 24].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? "Square" : `${n} px`}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Seg
              label="Frame colour"
              value={c?.color ?? "look"}
              onChange={(v) => void save({ color: v })}
              options={[
                ["look", "Design's"],
                ["accent", "Main"],
                ["text", "Text"],
                ["custom", "Mine"],
              ]}
            />
            {c?.color === "custom" ? (
              <input
                type="color"
                aria-label="My frame colour"
                value={color ?? c.customColor}
                onChange={(e) => {
                  // Saved once the picking stops (the picker sends every colour it passes through).
                  const v = e.target.value;
                  setColor(v);
                  clearTimeout(colorTimer.current);
                  colorTimer.current = setTimeout(() => {
                    void save({ customColor: v });
                    setColor(null);
                  }, 400);
                }}
              />
            ) : null}
          </div>
          <Seg
            label="Frame style"
            value={c?.style ?? "frame"}
            onChange={(v) => void save({ style: v })}
            options={[
              ["frame", "Frame only"],
              ["strip", "Frame and strip"],
            ]}
          />
          {c?.style === "strip" ? (
            <>
              <span className="muted">The strip shows these in turn:</span>
              <div className="camera-items">
                {ITEMS.map(([item, label]) => (
                  <span key={item} className="row" style={{ gap: 8 }}>
                    <Toggle checked={c.items.includes(item)} onChange={(v) => toggle(item, v)} label="" />
                    <span>{label}</span>
                  </span>
                ))}
              </div>
              {c.items.includes("text") ? (
                <input
                  className="field"
                  maxLength={80}
                  aria-label="My own line"
                  placeholder="!discord · !socials"
                  value={text ?? c.text}
                  onChange={(e) => setText(e.target.value)}
                  onBlur={() => {
                    if (text !== null && text.trim() !== c.text) void save({ text: text.trim() });
                    setText(null);
                  }}
                />
              ) : null}
              {c.items.includes("song") && c.items.length > 1 ? (
                <span className="row" style={{ gap: 8 }}>
                  <Toggle checked={c.songFirst} onChange={(v) => void save({ songFirst: v })} label="" />
                  <span>Only the song while one plays</span>
                </span>
              ) : null}
              <label className="row" style={{ gap: 8 }}>
                <span className="muted">Next one every</span>
                <select className="field compact" value={c.seconds} onChange={(e) => void save({ seconds: Number(e.target.value) })}>
                  {[5, 8, 10, 15, 20, 30, 60].map((s) => (
                    <option key={s} value={s}>
                      {s} s
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}
