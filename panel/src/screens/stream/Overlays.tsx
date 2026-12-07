import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ObsSnapshot } from "../../api";
import { Toggle, cols } from "../../components";
import { useLive } from "../../store";

type AlertType = "follow" | "sub" | "gift" | "kicks" | "raid" | "reward" | "donation";
const TYPES: Array<[AlertType, string]> = [
  ["follow", "Follow"],
  ["sub", "Sub (new or renewed)"],
  ["gift", "Gifted subs"],
  ["kicks", "KICKs"],
  ["raid", "Raid"],
  ["reward", "Channel-point reward"],
  ["donation", "Donation"],
];

/** A page scaled down to fit its box, like OBS shows it (transparent over a dark stage). */
function Scaled({ src, width, height, title }: { src: string; width: number; height: number; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={box} className="overlay-preview" style={{ aspectRatio: `${width} / ${height}` }}>
      <iframe title={title} src={src} width={width} height={height} style={{ transform: `scale(${scale})` }} />
    </div>
  );
}

/** Alerts and chat box on stream: look, sounds, tests, raid, and putting them into OBS. */
export function Overlays({ obs }: { obs: ObsSnapshot | null }) {
  const { settings, notify } = useLive();
  const o = settings?.overlays;
  const [urls, setUrls] = useState<{ alerts: string; chat: string } | null>(null);
  const [raider, setRaider] = useState("");
  const [viewers, setViewers] = useState("");
  const files = useRef<Partial<Record<AlertType, HTMLInputElement | null>>>({});

  const load = useCallback(() => {
    api<{ urls: { alerts: string; chat: string } }>("/api/overlay/alerts")
      .then((r) => setUrls(r.urls))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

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
  const upload = (type: AlertType, file: File) => {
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
        <section className="panel panel-pad stack" aria-label="Look">
          <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
            <h2 className="section-title">Look on stream</h2>
            <div className="seg" role="group" aria-label="Overlay look">
              <button type="button" aria-pressed={o?.theme !== "sand-banner"} onClick={() => void set({ theme: "control-room" })}>
                Control Room
              </button>
              <button type="button" aria-pressed={o?.theme === "sand-banner"} onClick={() => void set({ theme: "sand-banner" })}>
                Sand Banner
              </button>
            </div>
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
              <input type="range" className="slider" style={{ width: 120 }} min={0} max={1} step={0.05} value={o?.volume ?? 0.7} onChange={(e) => void set({ volume: Number(e.target.value) })} />
            </label>
          </div>
          <div className="overlay-previews">
            <figure className="preview-box">
              <span className="preview-label muted">ALERTS · press Test below</span>
              <Scaled src="/overlay/alerts.html" width={1920} height={1080} title="Alerts preview" />
            </figure>
            <figure className="preview-box">
              <span className="preview-label muted">CHAT BOX</span>
              <Scaled src="/overlay/chat.html" width={480} height={820} title="Chat box preview" />
            </figure>
          </div>
        </section>

        <section className="panel" aria-label="Alerts">
          <div className="table-head" style={cols("minmax(0,1.2fr) 70px minmax(0,1.4fr) auto")}>
            <span>Alert</span>
            <span>On</span>
            <span>Sound</span>
            <span />
          </div>
          {TYPES.map(([type, label]) => (
            <div key={type} className="table-row" style={cols("minmax(0,1.2fr) 70px minmax(0,1.4fr) auto")}>
              <span style={{ fontWeight: 600 }}>{label}</span>
              <Toggle checked={o?.types[type] ?? true} onChange={(v) => void set({ types: { ...(o?.types ?? {}), [type]: v } })} label="" />
              <span className="row" style={{ gap: 6, minWidth: 0 }}>
                <span className={o?.sounds[type] ? "mono" : "faint"} style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {o?.sounds[type] ?? "placeholder chime"}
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
                {o?.sounds[type] ? (
                  <button type="button" className="link-btn" aria-label={`Back to the placeholder for ${label}`} onClick={() => void post("/api/overlay/sound/remove", { type }, "Back to the placeholder chime")}>
                    ×
                  </button>
                ) : null}
              </span>
              <button type="button" className="btn small" disabled={o ? !o.types[type] : false} onClick={() => void post("/api/overlay/test", { type })}>
                Test
              </button>
            </div>
          ))}
        </section>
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
          </div>
          {urls ? (
            <span className="faint" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
              Or add a Browser source by hand: <span className="mono">{urls.alerts}</span> (1920×1080), <span className="mono">{urls.chat}</span> (480×820).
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
