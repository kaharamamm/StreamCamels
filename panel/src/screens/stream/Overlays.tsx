import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api, type ObsSnapshot } from "../../api";
import { Help, Toggle, cols, useSentSlider } from "../../components";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";
import { GoalPanel } from "./GoalPanel";
import { CameraPanel } from "./CameraPanel";
import { DesignPanel } from "./DesignPanel";
import { Scaled } from "./Scaled";
import { ScenePanel } from "./ScenePanel";
import { SoundMaker } from "./SoundMaker";

type AlertType = "follow" | "sub" | "gift" | "kicks" | "raid" | "reward" | "donation";
/** Each alert, and the big donation (its own sound; on and off with donations). */
type SoundKey = AlertType | "donation_big";
const TYPES: Array<[SoundKey, string]> = [
  ["follow", "Follow"],
  ["sub", "Sub (new or renewed)"],
  ["gift", "Gifted subs"],
  ["kicks", "KICKs"],
  ["raid", "Raid"],
  ["reward", "Channel-point reward"],
  ["donation", "Donation"],
  ["donation_big", "Big donation"],
];

/** Alerts and chat box on stream: look, sounds, tests, raid, and putting them into OBS. */
export function Overlays({ obs }: { obs: ObsSnapshot | null }) {
  const { settings, notify } = useLive();
  const o = settings?.overlays;
  const [urls, setUrls] = useState<{ alerts: string; chat: string; goal: string; camera: string } | null>(null);
  const [making, setMaking] = useState<SoundKey | null>(null);
  const [raider, setRaider] = useState("");
  const [viewers, setViewers] = useState("");
  const files = useRef<Partial<Record<SoundKey, HTMLInputElement | null>>>({});

  const load = useCallback(() => {
    api<{ urls: { alerts: string; chat: string; goal: string; camera: string } }>("/api/overlay/alerts")
      .then((r) => setUrls(r.urls))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  // The design's Test: one alert, or every one in turn (they queue on the alerts page; switched-off ones are skipped).
  const testAlerts = async (which: string) => {
    const list = which === "all" ? ["follow", "sub", "gift", "kicks", "raid", "reward", "donation", "donation_big"] : [which];
    for (const t of list) {
      const body = t === "donation_big" ? { type: "donation", big: true } : { type: t };
      if (list.length === 1) await post("/api/overlay/test", body);
      else await api("/api/overlay/test", { method: "POST", body }).catch(() => undefined);
    }
  };
  const post = async (path: string, body: unknown, done?: string) => {
    try {
      await api(path, { method: "POST", body });
      if (done) notify(done);
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };
  const set = async (patch: Record<string, unknown>) => {
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: patch });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const upload = (type: SoundKey, file: File) => {
    if (file.size > 5 * 1024 * 1024) return notify("The file must be under 5 MB", true);
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result).split(",")[1] ?? "";
      void post("/api/overlay/sound", { type, fileName: file.name, data }, `New ${type} sound saved`);
    };
    reader.readAsDataURL(file);
  };

  const inScene = new Set(obs?.sources.map((s) => s.name) ?? []);

  return (
    <div className="split">
      <div className="col-main">
        <section className="panel panel-pad stack" aria-label="On stream">
          <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
            <h2 className="section-title">On stream</h2>
            <span className="spacer" />
            <label className="row" style={{ gap: 8 }}>
              <span className="muted">Alert time</span>
              <select className="field compact" value={o?.alertSeconds ?? 3} onChange={(e) => void set({ alertSeconds: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15].map((s) => (
                  <option key={s} value={s}>
                    {s} s
                  </option>
                ))}
              </select>
            </label>
            <label className="row" style={{ gap: 8 }}>
              <span className="muted">Volume</span>
              <AlertVolume saved={o?.volume ?? 0.7} onSend={(volume) => void set({ volume })} />
            </label>
            <label className="row" style={{ gap: 8 }}>
              <span className="muted">Shadow</span>
              <select
                className="field compact"
                aria-label="Shadow under the boxes"
                value={o?.shadow === null || o?.shadow === undefined ? "design" : String(o.shadow)}
                onChange={(e) => void set({ shadow: e.target.value === "design" ? null : Number(e.target.value) })}
              >
                <option value="design">Design's own</option>
                {[0, 1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "None" : `${n} px`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="overlay-previews">
            <figure className="preview-box">
              <span className="preview-label muted">ALERTS · press Test below</span>
              <Scaled src="/overlay/alerts.html?preview=1" width={1920} height={1080} title="Alerts preview" />
            </figure>
            <figure className="preview-box">
              <span className="preview-label muted">CHAT BOX</span>
              <Scaled src="/overlay/chat.html" width={480} height={820} title="Chat box preview" />
            </figure>
          </div>
        </section>

        <DesignPanel onTest={(which) => void testAlerts(which)} />

        <section className="panel" aria-label="Alerts">
          <div className="table-head" style={cols("minmax(0,1.2fr) 70px minmax(0,1.4fr) auto", "minmax(0,1fr) 56px auto")}>
            <span>Alert</span>
            <span>On</span>
            <span className="wide-only">
              Sound <Help entry={PANEL_HELP.alertSounds} />
            </span>
            <span />
          </div>
          {TYPES.map(([type, label]) => {
            const alert: AlertType = type === "donation_big" ? "donation" : type;
            return (
            <Fragment key={type}>
            <div className="table-row" style={cols("minmax(0,1.2fr) 70px minmax(0,1.4fr) auto", "minmax(0,1fr) 56px auto")}>
              <span style={{ fontWeight: 600 }}>{label}</span>
              {type === "donation_big" ? <span /> : <Toggle checked={o?.types[alert] ?? true} onChange={(v) => void set({ types: { ...(o?.types ?? {}), [alert]: v } })} label="" />}
              <span className="row sound-cell" style={{ gap: 6, minWidth: 0 }}>
                <span className={o?.sounds[type] ? "mono" : "faint"} style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {o?.sounds[type] ?? "StreamCamels sound"}
                </span>
                <input
                  ref={(el) => {
                    files.current[type] = el;
                  }}
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                  className="sr-only"
                  aria-label={`Sound for ${label}`}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(type, f);
                    e.target.value = "";
                  }}
                />
                <button type="button" className="btn small" onClick={() => files.current[type]?.click()}>
                  Upload
                </button>
                <button type="button" className="btn small" aria-expanded={making === type} onClick={() => setMaking(making === type ? null : type)}>
                  Make
                </button>
                {o?.sounds[type] ? (
                  <button type="button" className="link-btn" aria-label={`Back to StreamCamels' sound for ${label}`} onClick={() => void post("/api/overlay/sound/remove", { type }, "Back to StreamCamels' own sound")}>
                    ×
                  </button>
                ) : null}
              </span>
              <button type="button" className="btn small" disabled={o ? !o.types[alert] : false} onClick={() => void post("/api/overlay/test", { type: alert, big: type === "donation_big" })}>
                Test
              </button>
            </div>
            {making === type ? <SoundMaker type={type} label={label} onClose={() => setMaking(null)} /> : null}
            </Fragment>
            );
          })}
        </section>

        <GoalPanel preview={<Scaled src="/overlay/goal.html" width={640} height={150} title="Goal bar preview" />} />

        <ScenePanel obs={obs} preview={(src, title) => <Scaled src={src} width={1920} height={1080} title={title} />} />

        <CameraPanel obs={obs} />
      </div>

      <div className="col-side">
        <section className="panel panel-pad stack" aria-label="Put in OBS" style={{ gap: 10 }}>
          <h2 className="section-title">Put in OBS</h2>
          <span className="muted">Adds the overlay to the scene that is on now{obs?.scene ? ` ("${obs.scene}")` : ""}.</span>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn" disabled={!obs?.connected || inScene.has("CamelBot alerts")} onClick={() => void post("/api/overlay/add-to-obs", { kind: "alerts" }, "Alerts added to OBS")}>
              {inScene.has("CamelBot alerts") ? "Alerts are in this scene" : "Add alerts"}
            </button>
            <button type="button" className="btn" disabled={!obs?.connected || inScene.has("CamelBot chat")} onClick={() => void post("/api/overlay/add-to-obs", { kind: "chat" }, "Chat box added to OBS")}>
              {inScene.has("CamelBot chat") ? "Chat box is in this scene" : "Add chat box"}
            </button>
            <button type="button" className="btn" disabled={!obs?.connected || inScene.has("CamelBot goal")} onClick={() => void post("/api/overlay/add-to-obs", { kind: "goal" }, "Goal bar added to OBS")}>
              {inScene.has("CamelBot goal") ? "Goal bar is in this scene" : "Add goal bar"}
            </button>
          </div>
          {urls ? (
            <span className="faint" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
              Or add a Browser source by hand: <span className="mono">{urls.alerts}</span> (1920×1080), <span className="mono">{urls.chat}</span> (480×820), <span className="mono">{urls.goal}</span> (640×150), <span className="mono">{urls.camera}</span> (best added with its own button below, which sizes it around your camera). The scene screens and the camera frame have their own buttons below.
            </span>
          ) : null}
        </section>

        <section className="panel panel-pad stack" aria-label="Raid" style={{ gap: 10 }}>
          <h2 className="section-title">Raid alert</h2>
          <span className="muted">Kick does not report raids to bots, so play it here when someone raids you.</span>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void post("/api/overlay/raid", { who: raider, viewers: Number(viewers) || null }, "Raid alert playing").then((ok) => ok && setRaider(""));
            }}
          >
            <input className="field grow" placeholder="Who raided" aria-label="Who raided" value={raider} onChange={(e) => setRaider(e.target.value)} />
            <input className="field mono" style={{ width: 80 }} inputMode="numeric" placeholder="Viewers" aria-label="Viewers" value={viewers} onChange={(e) => setViewers(e.target.value)} />
            <button type="submit" className="btn primary" disabled={!raider.trim()}>
              Play
            </button>
          </form>
        </section>

        <section className="panel panel-pad stack" aria-label="Chat box" style={{ gap: 10 }}>
          <h2 className="section-title">Chat box</h2>
          <label className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted">Lines shown</span>
            <select className="field compact" value={o?.chatLines ?? 10} onChange={(e) => void set({ chatLines: Number(e.target.value) })}>
              {[5, 6, 8, 10, 12, 15, 20].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted">A line stays for</span>
            <select className="field compact" value={o?.chatSeconds ?? 60} onChange={(e) => void set({ chatSeconds: Number(e.target.value) })}>
              {[
                [30, "30 s"],
                [60, "1 min"],
                [120, "2 min"],
                [300, "5 min"],
                [0, "until pushed out"],
              ].map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </section>

        <section className="panel panel-pad stack" aria-label="Recent alerts" style={{ gap: 8 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 className="section-title">Recent alerts</h2>
            <button type="button" className="btn small" onClick={() => void post("/api/overlay/skip", {})}>
              Skip current
            </button>
          </div>
          <span className="muted">
            Every follow, sub, gift, KICKs gift, donation and raid is on <a href="#/events">Events</a>, with Replay.
          </span>
        </section>
      </div>
    </div>
  );
}

function AlertVolume({ saved, onSend }: { saved: number; onSend: (volume: number) => void }) {
  const [value, change] = useSentSlider(saved, onSend);
  return <input type="range" className="slider" style={{ width: 120 }} min={0} max={1} step={0.05} value={value} onChange={(e) => change(Number(e.target.value))} />;
}
