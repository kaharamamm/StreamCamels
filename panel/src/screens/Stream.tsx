import { PANEL_HELP } from "../help";
import { useEffect, useRef, useState } from "react";
import { api, type ObsAudio, type ObsSnapshot } from "../api";
import { Confirm, Header, Tile, Toggle, type TileProps, Help, useSentSlider } from "../components";
import { clock, thousands, timeOf } from "../format";
import { useLive, useNow } from "../store";
import { AddSourceDialog, GoLiveDialog } from "./stream/dialogs";
import { Dialog, P, Path, useObsAction, usePreviewMs, useSceneImage } from "./stream/parts";
import { LayoutEditor } from "./stream/LayoutEditor";
import { Overlays } from "./stream/Overlays";
import { ObsSetup } from "./stream/Setup";
import { LiveBitrate } from "./stream/LiveBitrate";
import { FindObsButton, OpenObsButton } from "../obsOpen";
import { SourceDrawer } from "./stream/SourceDrawer";

function SceneCard({ name, obs, onPick, onRename, onDelete }: { name: string; obs: ObsSnapshot; onPick: () => void; onRename: () => void; onDelete: () => void }) {
  const live = name === obs.scene;
  const preview = obs.studio.enabled && name === obs.studio.preview;
  const every = usePreviewMs();
  const image = useSceneImage(name, { width: 320, quality: 60, everyMs: (live || preview) && every > 0 ? 5000 : 0 });
  return (
    <div className={`scene${live ? " on" : ""}${preview ? " preview" : ""}`}>
      <button type="button" className="scene-hit" aria-pressed={live} aria-label={`${obs.studio.enabled ? "Preview" : "Switch to"} ${name}`} onClick={onPick}>
        <span className="thumb">{image ? <img src={image} alt="" /> : null}</span>
      </button>
      <span className="row" style={{ justifyContent: "space-between", width: "100%", gap: 4 }}>
        <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
        <span className="row scene-tools" style={{ gap: 2 }}>
          {live ? <span className="mono c-green" style={{ fontSize: 11, fontWeight: 600 }}>{obs.stream?.active ? "LIVE" : "ON"}</span> : null}
          {preview ? <span className="mono c-amber" style={{ fontSize: 11, fontWeight: 600 }}>PREVIEW</span> : null}
          <button type="button" className="link-btn" aria-label={`Rename ${name}`} title="Rename" onClick={onRename}>
            <Path d={P.edit} size={13} />
          </button>
          <button type="button" className="link-btn" aria-label={`Delete ${name}`} title="Delete" onClick={onDelete}>
            <Path d={P.trash} size={13} />
          </button>
        </span>
      </span>
    </div>
  );
}

function AudioRow({ a, act }: { a: ObsAudio; act: ReturnType<typeof useObsAction> }) {
  const [db, setDb] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [sync, setSync] = useState(String(a.syncMs));
  const [balance, setBalance] = useSentSlider(a.balance, (v) => void act("balance", { name: a.name, balance: v }));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setSync(String(a.syncMs)), [a.syncMs]);
  const shown = db ?? a.db;
  const level = a.muted ? 0 : a.level;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span style={{ fontWeight: 600, color: a.muted ? "var(--muted)" : undefined, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
        <span className="row" style={{ gap: 6 }}>
          <span className="mono" style={{ fontSize: 12, color: "var(--text-2)" }}>
            {a.muted ? "muted" : `${shown <= -100 ? "-∞" : shown.toFixed(1)} dB`}
          </span>
          <button type="button" className="icon-btn small" aria-label={`More for ${a.name}`} aria-expanded={more} onClick={() => setMore((m) => !m)}>
            <Path d={P.more} size={14} />
          </button>
          <button
            type="button"
            className={`icon-btn small${a.muted ? " danger" : ""}`}
            aria-label={`${a.muted ? "Unmute" : "Mute"} ${a.name}`}
            aria-pressed={a.muted}
            onClick={() => void act("mute", { name: a.name, muted: !a.muted })}
          >
            <Path d={a.muted ? P.muted : P.speaker} size={14} />
          </button>
        </span>
      </div>
      <span className="meter" aria-hidden="true">
        <span style={{ width: `${Math.round(level * 100)}%`, background: level > 0.9 ? "var(--red)" : level > 0.75 ? "var(--amber)" : "var(--green)" }} />
      </span>
      <label className="row" style={{ gap: 10 }}>
        <span className="sr-only">{a.name} volume</span>
        <input
          type="range"
          className="slider"
          min={-60}
          max={0}
          step={0.5}
          value={Math.max(-60, Math.min(0, shown))}
          onChange={(e) => {
            const v = Number(e.target.value);
            setDb(v);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => void act("volume", { name: a.name, db: v }).then(() => setDb(null)), 150);
          }}
        />
      </label>
      {more ? (
        <div className="stack" style={{ gap: 8, padding: "8px 10px", borderRadius: 6, background: "var(--inset)" }}>
          <label className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted">Hear it yourself</span>
            <select className="field compact" value={a.monitor} onChange={(e) => void act("monitor", { name: a.name, type: e.target.value })}>
              <option value="none">Off</option>
              <option value="monitor">Only you (not on stream)</option>
              <option value="both">You and the stream</option>
            </select>
          </label>
          <label className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted">Delay (ms)</span>
            <input
              className="field compact mono"
              style={{ width: 90 }}
              inputMode="numeric"
              value={sync}
              onChange={(e) => setSync(e.target.value)}
              onBlur={() => Number(sync) !== a.syncMs && void act("sync", { name: a.name, ms: Number(sync) })}
            />
          </label>
          <label className="row" style={{ justifyContent: "space-between", gap: 10 }}>
            <span className="muted">Balance</span>
            <input type="range" className="slider" min={0} max={1} step={0.05} value={balance} onChange={(e) => setBalance(Number(e.target.value))} />
          </label>
        </div>
      ) : null}
    </div>
  );
}

/** Switches the picture into moving sources (studio mode: the preview scene, like OBS). */
function ArrangeButton({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={on ? "btn small primary" : "btn small"} aria-pressed={on} onClick={() => onChange(!on)}>
      {on ? "Done" : "Move sources"}
    </button>
  );
}

export function Stream() {
  const { live, obs, settings, notify } = useLive();
  const now = useNow();
  const act = useObsAction();
  const mark = () =>
    void api<{ time: string | null }>("/api/markers", { method: "POST", body: {} }).then(
      (r) => notify(r.time ? `Marked at ${r.time}` : "Marked in the recording"),
      (err: Error) => notify(err.message, true),
    );
  const tz = settings?.bot.timezone;
  // "#/stream?tab=overlays" (links from other screens) opens the Overlays tab.
  const [tab, setTab] = useState<"control" | "overlays" | "setup">(() => (new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("tab") === "overlays" ? "overlays" : "control"));
  const [goLive, setGoLive] = useState(false);
  const [ending, setEnding] = useState(false);
  const [adding, setAdding] = useState(false);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  const [sceneDialog, setSceneDialog] = useState<{ mode: "new" | "rename"; name: string; value: string } | null>(null);
  const [deleting, setDeleting] = useState<{ kind: "scene" | "source"; name: string; id?: number } | null>(null);

  const ok = Boolean(obs?.connected);
  // Only on the Control tab, where the pictures show.
  const every = usePreviewMs();
  const program = useSceneImage(ok ? (obs?.scene ?? null) : null, { width: 960, quality: 60, everyMs: every, enabled: tab === "control" });
  const previewImg = useSceneImage(ok && obs?.studio.enabled ? obs.studio.preview : null, { width: 960, quality: 60, everyMs: every, enabled: tab === "control" });


  const s = obs?.stream;
  const streaming = ok && Boolean(s?.active);
  const recording = ok && Boolean(obs?.record?.active);
  const dropped = s && s.total > 0 ? (s.skipped / s.total) * 100 : null;
  const render = obs?.stats && obs.stats.renderTotal > 0 ? (obs.stats.renderSkipped / obs.stats.renderTotal) * 100 : null;
  const target = obs?.output?.bitrate ? obs.output.bitrate.replace(" kbps", "") : null;

  const health: TileProps[] = [
    { label: "Viewers", value: live?.isLive ? thousands(live.viewers) : "—", note: live?.isLive ? `peak ${thousands(live.peak)}` : "offline on Kick" },
    {
      label: "Live for",
      value: live?.isLive && live.startedAt ? clock(now - live.startedAt) : streaming && s ? clock(s.durationMs) : "—",
      note: live?.isLive && live.startedAt ? `since ${timeOf(live.startedAt, tz)}` : streaming ? (s?.reconnecting ? "reconnecting…" : "OBS is sending") : "not live",
      tone: s?.reconnecting ? "red" : undefined,
    },
    {
      label: "Bitrate",
      value: streaming && s ? thousands(s.kbps) : "—",
      note: streaming ? `kbps${target ? ` · target ${thousands(Number(target))}` : ""}` : ok ? "OBS not streaming" : "OBS not connected",
      tone: streaming && s ? (s.kbps > 0 ? "green" : "red") : undefined,
    },
    {
      label: "Dropped",
      value: streaming && dropped !== null ? `${dropped.toFixed(1)}%` : "—",
      note: streaming && s ? `${thousands(s.skipped)} of ${thousands(s.total)} frames` : "network drops",
      tone: streaming && dropped !== null ? (dropped < 1 ? "green" : dropped < 5 ? "warn" : "red") : undefined,
      title: "Frames OBS could not send in time (network)",
    },
    {
      label: "Encoder lag",
      value: ok && render !== null ? `${render.toFixed(1)}%` : "—",
      note: ok && obs?.stats ? `${thousands(obs.stats.renderSkipped)} skipped · ${obs.stats.renderMs} ms/frame` : "rendering",
      tone: ok && render !== null && render >= 1 ? "warn" : undefined,
      title: "Frames skipped because the PC was too busy to draw them",
    },
    {
      label: "OBS",
      value: ok && obs?.stats ? `${Math.round(obs.stats.fps)} fps` : "Off",
      note: ok && obs?.stats ? `CPU ${obs.stats.cpu}% · ${(obs.stats.memoryMb / 1024).toFixed(1)} GB` : (obs?.problem ?? "connecting…"),
      tone: ok ? undefined : "warn",
      title: obs?.problem ?? undefined,
    },
  ];

  const history = obs?.history ?? [];
  const points = streaming && s ? [...history, { at: now, kbps: s.kbps, dropped: 0 }] : history;
  const maxKbps = Math.max(1000, ...points.map((p) => p.kbps), target ? Number(target) * 1.1 : 0);
  const H = 90;

  return (
    <main className="main">
      <Header title="Stream">
        <span className="row" style={{ gap: 8, color: ok ? "var(--muted)" : "var(--warn)" }} title={obs?.problem ?? undefined}>
          <span className="dot" style={{ background: ok ? "var(--green)" : "var(--warn)" }} />
          {ok ? "OBS connected" : "OBS not connected"}
        </span>
      </Header>

      {!ok ? (
        <section className="panel panel-pad row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <span style={{ color: "var(--text-2)" }}>{obs?.problem ?? "Connecting to OBS…"}</span>
          <span className="row">
            <button type="button" className="btn" aria-pressed={tab === "overlays"} onClick={() => setTab(tab === "overlays" ? "control" : "overlays")}>
              {tab === "overlays" ? "Back to stream" : "Overlays"}
            </button>
            {obs?.serverOff ? <FindObsButton className="btn primary" /> : <OpenObsButton className="btn primary" />}
            <button type="button" className="btn" onClick={() => void act("reconnect", {}, "Trying OBS again")}>
              Try again
            </button>
          </span>
        </section>
      ) : (
        <section className="panel controlbar" aria-label="Stream controls">
          {streaming ? (
            <button type="button" className="btn danger" onClick={() => setEnding(true)}>
              End stream
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={() => setGoLive(true)}>
              Go live
            </button>
          )}
          <span className="divider" />
          <button type="button" className="btn" onClick={() => void act("record", { on: !recording }, recording ? "Recording stopped" : "Recording started")}>
            <span className="rec-dot" style={{ background: recording ? "var(--red)" : "transparent" }} />
            {recording ? `Stop recording ${clock(obs?.record?.durationMs ?? 0)}` : "Record"}
          </button>
          {recording ? (
            <button type="button" className="btn" onClick={() => void act("record-pause", { paused: !obs?.record?.paused })}>
              {obs?.record?.paused ? "Resume" : "Pause"}
            </button>
          ) : null}
          {live?.isLive || recording ? (
            <button type="button" className="btn" title="Keep this moment to find it in the video (Statistics lists them)" onClick={mark}>
              Mark moment
            </button>
          ) : null}
          {obs?.replay.available ? (
            <>
              <span className="divider" />
              <Toggle checked={obs.replay.active} onChange={(v) => void act("replay", { action: v ? "start" : "stop" })} label="Replay buffer" />
              {obs.replay.active ? (
                <button type="button" className="btn" onClick={() => void act("replay", { action: "save" }, "Saving the last moments…")}>
                  Save clip
                </button>
              ) : null}
            </>
          ) : null}
          {obs?.virtualCam.available ? (
            <>
              <span className="divider" />
              <Toggle checked={obs.virtualCam.active} onChange={(v) => void act("virtual-cam", { on: v })} label="Virtual camera" />
            </>
          ) : null}
          <span className="divider" />
          <Toggle checked={Boolean(obs?.studio.enabled)} onChange={(v) => void act("studio-mode", { on: v })} label="Studio mode" />
          {obs?.studio.enabled ? (
            <button type="button" className="btn" onClick={() => void act("transition")}>
              Transition →
            </button>
          ) : null}
          <span className="spacer" />
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={tab === "control"} onClick={() => setTab("control")}>
              Control
            </button>
            <button type="button" aria-pressed={tab === "overlays"} onClick={() => setTab("overlays")}>
              Overlays
            </button>
            <button type="button" aria-pressed={tab === "setup"} onClick={() => setTab("setup")}>
              OBS setup
            </button>
          </div>
        </section>
      )}

      {tab === "overlays" ? <Overlays obs={ok ? obs : null} /> : null}

      {ok && obs && tab === "setup" ? <ObsSetup obs={obs} /> : null}

      {tab === "control" ? (
        <div className="split">
          <div className="col-main">
            {ok && obs ? (
              <section className={`previews${obs.studio.enabled ? " two" : ""}`} aria-label="What viewers see">
                {obs.studio.enabled ? (
                  <figure className="preview-box">
                    <span className="row" style={{ justifyContent: "space-between" }}>
                      <span className="preview-label c-amber">PREVIEW · {obs.studio.preview ?? "—"}</span>
                      <ArrangeButton on={arranging} onChange={setArranging} />
                    </span>
                    {arranging && obs.studio.preview ? (
                      <LayoutEditor scene={obs.studio.preview} image={previewImg} />
                    ) : (
                      <span className="preview-img">{previewImg ? <img src={previewImg} alt={`Preview of ${obs.studio.preview}`} /> : null}</span>
                    )}
                  </figure>
                ) : null}
                <figure className="preview-box">
                  <span className="row" style={{ justifyContent: "space-between" }}>
                    <span className={`preview-label ${streaming ? "c-green" : "muted"}`}>
                      {streaming ? "ON AIR" : "PROGRAM"} · {obs.scene}
                    </span>
                    {obs.studio.enabled ? null : <ArrangeButton on={arranging} onChange={setArranging} />}
                  </span>
                  {arranging && !obs.studio.enabled && obs.scene ? (
                    <LayoutEditor scene={obs.scene} image={program} />
                  ) : (
                    <span className="preview-img">{program ? <img src={program} alt={`What OBS sends: ${obs.scene}`} /> : null}</span>
                  )}
                </figure>
              </section>
            ) : null}

            <section className="tiles" aria-label="Stream health">
              {health.map((t) => (
                <Tile key={t.label} {...t} />
              ))}
            </section>

            <section className="panel panel-pad stack" aria-label="Bitrate">
              <div className="row" style={{ flexWrap: "wrap", gap: "8px 16px" }}>
                <h2 className="section-title">Bitrate, last 30 min</h2>
                <span className="legend">
                  <span className="swatch" style={{ background: "var(--green-deep)" }} />
                  kbps sent
                </span>
                <span className="legend">
                  <span className="swatch" style={{ background: "var(--red)" }} />
                  minute with dropped frames
                </span>
                <span className="spacer" />
                {target ? <span className="mono muted">target {thousands(Number(target))}</span> : null}
              </div>
              {points.length ? (
                <>
                  <div className="bars" style={{ gridTemplateColumns: "repeat(31, minmax(0, 1fr))", height: H, gap: 3 }}>
                    {Array.from({ length: Math.max(0, 31 - points.length) }, (_, i) => (
                      <span key={`e${i}`} />
                    ))}
                    {points.slice(-31).map((p, i, arr) => (
                      <span
                        key={p.at}
                        title={`${timeOf(p.at, tz)} · ${thousands(p.kbps)} kbps${p.dropped ? ` · ${p.dropped} dropped` : ""}`}
                        style={{
                          alignSelf: "end",
                          height: Math.max(2, Math.round((p.kbps / maxKbps) * H)),
                          borderRadius: "2px 2px 0 0",
                          background: p.dropped > 0 ? "var(--red)" : i === arr.length - 1 && streaming ? "var(--green)" : "var(--green-deep)",
                        }}
                      />
                    ))}
                  </div>
                  <div className="axis">
                    <span>{timeOf(points[0]!.at, tz)}</span>
                    <span>now</span>
                  </div>
                </>
              ) : (
                <div className="empty">The chart fills while OBS is streaming.</div>
              )}
              {ok ? <LiveBitrate /> : null}
            </section>

            {ok && obs ? (
              <>
                <section className="stack" aria-label="Scenes">
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <h2 className="section-title">
                Scenes <Help entry={PANEL_HELP.scenes} />
              </h2>
                    <span className="row">
                      <span className="muted" style={{ fontSize: 12 }}>
                        {obs.studio.enabled ? "click to preview, then Transition" : "click to switch"}
                      </span>
                      <button type="button" className="btn small" onClick={() => setSceneDialog({ mode: "new", name: "", value: "" })}>
                        <Path d={P.plus} size={14} />
                        New scene
                      </button>
                    </span>
                  </div>
                  <div className="scenes">
                    {obs.scenes.map((name) => (
                      <SceneCard
                        key={name}
                        name={name}
                        obs={obs}
                        onPick={() => {
                          if (obs.studio.enabled) void act("preview", { name });
                          else if (name !== obs.scene) void act("scene", { name });
                        }}
                        onRename={() => setSceneDialog({ mode: "rename", name, value: name })}
                        onDelete={() => setDeleting({ kind: "scene", name })}
                      />
                    ))}
                  </div>
                </section>

                <section className="panel" aria-label={`Sources in ${obs.scene ?? "scene"}`}>
                  <div className="row panel-pad" style={{ justifyContent: "space-between", borderBottom: "1px solid var(--line)" }}>
                    <h2 className="section-title">In {obs.scene}</h2>
                    <button type="button" className="btn small" onClick={() => setAdding(true)}>
                      <Path d={P.plus} size={14} />
                      Add source
                    </button>
                  </div>
                  {obs.sources.length ? (
                    obs.sources.map((src, i) => (
                      <div key={src.id} className="source-row">
                        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                          <span style={{ fontWeight: 600, color: src.enabled ? undefined : "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{src.name}</span>
                          <span className="faint" style={{ fontSize: 12 }}>
                            {src.label}
                          </span>
                        </span>
                        <span className="row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="icon-btn small"
                            aria-label={`${src.enabled ? "Hide" : "Show"} ${src.name}`}
                            aria-pressed={src.enabled}
                            style={{ color: src.enabled ? "var(--green)" : "var(--faint)" }}
                            onClick={() => void act("source", { id: src.id, enabled: !src.enabled })}
                          >
                            <Path d={src.enabled ? P.eyeOn : P.eyeOff} size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn small"
                            aria-label={`${src.locked ? "Unlock" : "Lock"} ${src.name}`}
                            aria-pressed={src.locked}
                            style={{ color: src.locked ? "var(--amber)" : "var(--faint)" }}
                            onClick={() => void act("source-lock", { id: src.id, locked: !src.locked })}
                          >
                            <Path d={src.locked ? P.lock : P.unlock} size={14} />
                          </button>
                          <button type="button" className="icon-btn small" aria-label={`Move ${src.name} up`} disabled={i === 0} onClick={() => void act("source-move", { id: src.id, direction: "up" })}>
                            <Path d={P.up} size={14} />
                          </button>
                          <button type="button" className="icon-btn small" aria-label={`Move ${src.name} down`} disabled={i === obs.sources.length - 1} onClick={() => void act("source-move", { id: src.id, direction: "down" })}>
                            <Path d={P.down} size={14} />
                          </button>
                          {src.kind !== "scene" && src.kind !== "group" ? (
                            <button type="button" className="icon-btn small" aria-label={`Settings of ${src.name}`} onClick={() => setDrawer(src.name)}>
                              <Path d={P.gear} size={14} />
                            </button>
                          ) : null}
                          <button type="button" className="icon-btn small" aria-label={`Remove ${src.name} from this scene`} onClick={() => setDeleting({ kind: "source", name: src.name, id: src.id })}>
                            <Path d={P.trash} size={14} />
                          </button>
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="panel-pad faint">This scene is empty. Add a source.</div>
                  )}
                </section>
              </>
            ) : null}
          </div>

          <div className="col-side">
            <section className="panel panel-pad stack" aria-label="Audio">
              <h2 className="section-title">
                Audio <Help entry={PANEL_HELP.audio} />
              </h2>
              {ok && obs?.audio.length ? obs.audio.map((a) => <AudioRow key={a.name} a={a} act={act} />) : <div className="faint">{ok ? "No audio sources in OBS." : "Needs OBS."}</div>}
            </section>

          </div>
        </div>
      ) : null}

      {goLive && obs ? <GoLiveDialog obs={obs} onClose={() => setGoLive(false)} /> : null}
      {adding && obs ? <AddSourceDialog obs={obs} onClose={() => setAdding(false)} onCreated={(name, pick) => pick && setDrawer(name)} /> : null}
      {drawer ? <SourceDrawer name={drawer} item={obs?.sources.find((x) => x.name === drawer)} onClose={() => setDrawer(null)} /> : null}
      {sceneDialog ? (
        <Dialog title={sceneDialog.mode === "new" ? "New scene" : `Rename "${sceneDialog.name}"`} onClose={() => setSceneDialog(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const v = sceneDialog.value.trim();
              if (!v) return;
              void (sceneDialog.mode === "new" ? act("scene-create", { name: v }, `Scene "${v}" created`) : act("scene-rename", { name: sceneDialog.name, to: v }, "Renamed")).then(
                (done) => done && setSceneDialog(null),
              );
            }}
          >
            <label>
              <span className="label">Scene name</span>
              <input className="field" autoFocus maxLength={80} value={sceneDialog.value} onChange={(e) => setSceneDialog({ ...sceneDialog, value: e.target.value })} />
            </label>
            <div className="row end">
              <button type="button" className="btn" onClick={() => setSceneDialog(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={!sceneDialog.value.trim()}>
                {sceneDialog.mode === "new" ? "Create" : "Rename"}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
      {deleting ? (
        <Confirm
          title={deleting.kind === "scene" ? `Delete scene "${deleting.name}"?` : `Remove "${deleting.name}" from this scene?`}
          text={deleting.kind === "scene" ? "OBS deletes the scene. Sources used in other scenes stay." : "It disappears from this scene; if no other scene uses it, OBS deletes it."}
          action={deleting.kind === "scene" ? "Delete scene" : "Remove"}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const d = deleting;
            setDeleting(null);
            void (d.kind === "scene" ? act("scene-remove", { name: d.name }, "Scene deleted") : act("source-remove", { id: d.id }, "Removed"));
          }}
        />
      ) : null}
      {ending ? (
        <Confirm
          title="End the stream?"
          text="OBS stops sending to Kick right now. Your viewers see the stream end."
          action="End stream"
          onCancel={() => setEnding(false)}
          onConfirm={() => {
            setEnding(false);
            void act("stream-stop", {}, "Stream ended");
          }}
        />
      ) : null}
    </main>
  );
}
