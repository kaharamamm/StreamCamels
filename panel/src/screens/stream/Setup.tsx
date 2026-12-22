import { Fragment, useCallback, useEffect, useState } from "react";
import { api, type ObsSnapshot } from "../../api";
import { Help, Toggle } from "../../components";
import { PANEL_HELP } from "../../help";
import { thousands } from "../../format";
import { useLive } from "../../store";
import { useUnsaved } from "../../unsaved";
import { useEdited } from "../../useDraft";
import { useObsAction } from "./parts";
import { GuideButton } from "../../guides";

const BASES = ["1920x1080", "2560x1440", "3840x2160", "1280x720"];
const OUTPUTS = ["1920x1080", "1664x936", "1600x900", "1280x720", "2560x1440", "3840x2160"];
const FPS: Array<[string, number, number]> = [
  ["60", 60, 1],
  ["30", 30, 1],
  ["50", 50, 1],
  ["48", 48, 1],
  ["25", 25, 1],
  ["24", 24, 1],
  ["59.94", 60000, 1001],
  ["29.97", 30000, 1001],
];
const AUDIO_KBPS = [96, 128, 160, 192, 256, 320];
const KICK_MAX = 8000;

interface Field {
  key: string;
  label: string;
  type: "number" | "select" | "bool" | "text";
  options?: Array<[string, string]>;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  hint?: string;
}
type Values = Record<string, unknown>;

interface ObsConfigView {
  profile: string;
  profiles: string[];
  obsVersion: string;
  mode: "Simple" | "Advanced";
  busy: boolean;
  streaming: boolean;
  filesFound: boolean;
  destination: { type: string; service: string | null; server: string | null; keySet: boolean };
  encoder: { id: string; label: string; known: boolean; h264: boolean; fields: Field[]; values: Values; choices: Array<[string, string]>; specs: Record<string, { fields: Field[]; defaults: Values }> };
  video: { baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNum: number; fpsDen: number; scaleType: string; scaleOptions: Array<[string, string]> };
  audio: { sampleRate: number; channels: string; bitrate: number };
  network: { reconnect: boolean; retryDelay: number; maxRetries: number; obsDynamic: boolean; delay: boolean; delaySec: number; autoBitrate: boolean; floor: number };
  recording: { path: string; format: string; formatOptions: Array<[string, string]> };
}

interface Detection {
  at: number;
  pc: { gpus: Array<{ name: string; vendor: string }>; cpu: string; cores: number; threads: number; ramGb: number };
  upload: { mbps: number; samples: number[] };
  plan: { encoderId: string; encoderName: string; width: number; height: number; fps: number; bitrate: number; floor: number; audioBitrate: number; encoderSettings: Values; why: string[] };
}

export interface BitrateView {
  script: "ok" | "missing" | "old";
  scriptPath: string;
  streaming: boolean;
  bitrate: number | null;
  target: number | null;
  auto: boolean;
  floor: number;
  max: number;
  obsDynamic: boolean | null;
  last: { at: number; from: number; to: number; why: string } | null;
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
      <span className="muted">{k}</span>
      <span className="mono" style={{ textAlign: "right", overflowWrap: "anywhere" }}>
        {v}
      </span>
    </div>
  );
}

function Note({ children, tone }: { children: React.ReactNode; tone?: "warn" }) {
  return (
    <span className={tone === "warn" ? "setup-warn" : "faint"} style={{ fontSize: 12 }}>
      {children}
    </span>
  );
}

/** One encoder setting, drawn from the field description CamelBot sends. */
function FieldInput({ f, value, onChange, disabled }: { f: Field; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  if (f.type === "bool")
    return (
      <div className="setup-bool" title={f.hint}>
        <Toggle checked={value === true} onChange={onChange} label={f.label} disabled={disabled} />
      </div>
    );
  const control =
    f.type === "select" ? (
      <select className="field" value={String(value ?? "")} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {(f.options ?? []).some(([o]) => o === String(value ?? "")) ? null : <option value={String(value ?? "")}>{String(value ?? "") || "None"}</option>}
        {(f.options ?? []).map(([o, l]) => (
          <option key={o} value={o}>
            {l}
          </option>
        ))}
      </select>
    ) : f.type === "number" ? (
      <span className="row" style={{ gap: 6 }}>
        <input className="field mono grow" inputMode="numeric" value={String(value ?? "")} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))} />
        {f.unit ? <span className="faint">{f.unit}</span> : null}
      </span>
    ) : (
      <input className="field mono" value={String(value ?? "")} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    );
  return (
    <label title={f.hint}>
      <span className="label">{f.label}</span>
      {control}
    </label>
  );
}

const fpsLabel = (num: number, den: number) => FPS.find(([, n, d]) => n === num && d === den)?.[0] ?? String(Math.round((num / Math.max(1, den)) * 100) / 100);
const presetOf = (v: Values) => String(v.preset ?? v.preset2 ?? v.NVENCPreset2 ?? v.Preset ?? "—").toUpperCase();

/** "Set up OBS for Kick": measures the PC and the line, shows what would change, makes the CamelBot profile. */
function AutoSetup({ cfg, onDone }: { cfg: ObsConfigView; onDone: () => void }) {
  const { notify } = useLive();
  const [det, setDet] = useState<Detection | null>(null);
  const [working, setWorking] = useState<"detect" | "apply" | null>(null);
  const [checks, setChecks] = useState<string[] | null>(null);

  useEffect(() => {
    void api<{ detection: Detection | null }>("/api/obs/auto").then((r) => setDet(r.detection), () => undefined);
  }, []);

  const detect = async () => {
    setWorking("detect");
    setChecks(null);
    try {
      setDet((await api<{ detection: Detection }>("/api/obs/auto/detect", { method: "POST", body: {} })).detection);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setWorking(null);
    }
  };
  const apply = async () => {
    setWorking("apply");
    try {
      const r = await api<{ profile: string; checks: string[] }>("/api/obs/auto/apply", { method: "POST", body: {} });
      setChecks(r.checks);
      notify(r.checks.length ? `OBS switched to "${r.profile}", but some settings did not stick` : `OBS now uses the "${r.profile}" profile`, r.checks.length > 0);
      onDone();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setWorking(null);
    }
  };

  const exists = cfg.profiles.includes("CamelBot");
  const p = det?.plan;
  const v = cfg.video;
  const e = cfg.encoder.values;
  const bitrateNow = Number(e.bitrate ?? e.VBitrate ?? 0);
  const struggleNow = cfg.network.obsDynamic ? "OBS lowers it, as far as 50 kbps" : cfg.network.autoBitrate ? `CamelBot lowers it, not under ${thousands(cfg.network.floor)} kbps` : "Nothing changes";
  const rows: Array<[string, string, string]> = p
    ? [
        ["Encoder", cfg.encoder.label, p.encoderName],
        ["Preset", presetOf(e), presetOf(p.encoderSettings)],
        ["Sent to Kick", `${v.outputWidth}×${v.outputHeight} · ${fpsLabel(v.fpsNum, v.fpsDen)} fps`, `${p.width}×${p.height} · ${p.fps} fps`],
        ["Video bitrate", bitrateNow ? `${thousands(bitrateNow)} kbps` : "—", `${thousands(p.bitrate)} kbps`],
        ["Rate control", String(e.rate_control ?? (cfg.mode === "Simple" ? "CBR" : "—")), "CBR"],
        ["Keyframe every", e.keyint_sec !== undefined ? `${String(e.keyint_sec)} s` : "—", "2 s"],
        ["Audio", `${cfg.audio.bitrate} kbps · ${cfg.audio.sampleRate / 1000} kHz ${cfg.audio.channels}`, `${p.audioBitrate} kbps · 48 kHz Stereo`],
        ["Scaling", v.scaleOptions.find(([s]) => s === v.scaleType)?.[1].split(" (")[0] ?? v.scaleType, "Lanczos"],
        ["When the line struggles", struggleNow, `CamelBot lowers it, not under ${thousands(p.floor)} kbps`],
      ]
    : [];

  return (
    <section className="panel panel-pad stack auto-setup" aria-label="Set up OBS for Kick">
      <div className="row" style={{ justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div className="stack" style={{ gap: 4, maxWidth: 640 }}>
          <h2 className="section-title">
            Set up OBS for Kick <Help entry={PANEL_HELP.obsAuto} />
          </h2>
          <span className="muted">
            Checks this PC and your upload speed, then puts the best settings Kick takes in an OBS profile named CamelBot and switches to it.
            {cfg.profile !== "CamelBot" ? ` Your "${cfg.profile}" profile stays as it is.` : ""}
          </span>
        </div>
        <button type="button" className={det ? "btn" : "btn primary"} disabled={working !== null} onClick={() => void detect()}>
          {working === "detect" ? "Checking… about 20 seconds" : det ? "Check again" : "Check my PC and connection"}
        </button>
      </div>

      {det && p ? (
        <div className="auto-setup-body">
          <div className="stack" style={{ gap: 12 }}>
          <div className="kv">
            <span>This PC</span>
            <span>
              {det.pc.gpus.map((g) => g.name).join(", ") || "No graphics card found"} · {det.pc.cpu} ({det.pc.threads} threads) · {det.pc.ramGb} GB
            </span>
            <span>Upload</span>
            <span>
              <span className="mono">{det.upload.mbps} Mbit/s</span>
              <span className="faint"> (measured {new Date(det.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})</span>
            </span>
          </div>
          <ul className="why">
            {p.why.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {checks && checks.length ? (
            <Note tone="warn">
              OBS did not take everything: {checks.join("; ")}. Open OBS → Settings → Output to look.
            </Note>
          ) : null}
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="btn primary" disabled={working !== null || cfg.busy} onClick={() => void apply()}>
              {working === "apply" ? "Setting up OBS…" : exists ? "Update the CamelBot profile and use it" : "Make the CamelBot profile and use it"}
            </button>
            {cfg.busy ? <Note>Stop streaming and recording first: OBS cannot switch profiles while they run.</Note> : null}
          </div>
          </div>
          <table className="compare">
            <thead>
              <tr>
                <th scope="col">Setting</th>
                <th scope="col">Now in "{cfg.profile}"</th>
                <th scope="col">CamelBot profile</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([k, now, next]) => (
                <tr key={k} className={now === next ? "" : "changed"}>
                  <th scope="row">{k}</th>
                  <td>{now}</td>
                  <td>{next}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function Destination({ cfg, save, reload }: { cfg: ObsConfigView; save: Save; reload: () => void }) {
  const d = cfg.destination;
  const { draft: server, set: setServer, saveDone } = useEdited(d.server ?? "");
  const [key, setKey] = useState("");
  useUnsaved(key !== "");
  return (
    <section className="panel panel-pad stack">
      <h2 className="section-title">Where the stream goes</h2>
      {d.type !== "rtmp_custom" ? <Note>OBS streams to the service "{d.service ?? d.type}". Saving here switches it to Kick's server below.</Note> : null}
      <label>
        <span className="label">Server</span>
        <input className="field mono" value={server} disabled={cfg.streaming} spellCheck={false} onChange={(e) => setServer(e.target.value)} placeholder="rtmps://…" />
      </label>
      <label>
        <span className="label">Stream key {d.keySet ? "· set" : "· not set"}</span>
        <input
          className="field mono"
          type="password"
          autoComplete="off"
          value={key}
          disabled={cfg.streaming}
          onChange={(e) => setKey(e.target.value)}
          placeholder={d.keySet ? "Paste a new key only to change it" : "Paste your Kick stream key"}
        />
      </label>
      <Note>Both are on Kick: Creator dashboard → Settings → Stream URL &amp; Key. The key never leaves this PC and the panel never shows it.</Note>
      <div className="row end">
        <GuideButton id="stream-key" onSaved={reload} />
        <button
          type="button"
          className="btn"
          disabled={cfg.streaming || !server.trim()}
          onClick={() => void save("destination", { server, key }, () => saveDone(server)).then((ok) => ok && setKey(""))}
        >
          Save
        </button>
      </div>
      {cfg.streaming ? <Note>OBS cannot change this while live.</Note> : null}
    </section>
  );
}

function Encoder({ cfg, save }: { cfg: ObsConfigView; save: Save }) {
  const enc = cfg.encoder;
  const { draft, set, saveDone } = useEdited<{ id: string; values: Values }>({ id: enc.id, values: enc.values });
  const { id, values } = draft;
  const spec = id === enc.id ? { fields: enc.fields, defaults: enc.values } : enc.specs[id];
  const fields = spec?.fields ?? enc.fields;
  const pick = (next: string) => {
    const s = next === enc.id ? null : enc.specs[next];
    set({ id: next, values: s ? { ...s.defaults, bitrate: values.bitrate ?? s.defaults.bitrate, VBitrate: values.VBitrate ?? s.defaults.VBitrate } : enc.values });
  };
  const bitrate = Number(values.bitrate ?? values.VBitrate ?? 0);
  const switching = id !== enc.id;
  return (
    <section className="panel panel-pad stack">
      <h2 className="section-title">Encoder</h2>
      <div className="setup-fields">
        <label>
          <span className="label">Output mode</span>
          <select className="field" value={cfg.mode} disabled={cfg.busy} onChange={(e) => void save("mode", { mode: e.target.value })}>
            <option value="Simple">Simple</option>
            <option value="Advanced">Advanced</option>
          </select>
        </label>
        <label>
          <span className="label">Encoder</span>
          <select className="field" value={id} disabled={cfg.busy} onChange={(e) => pick(e.target.value)}>
            {enc.choices.map(([c, l]) => (
              <option key={c} value={c}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {fields.map((f) => (
          <FieldInput key={f.key} f={f} value={values[f.key]} onChange={(v) => set((x) => ({ ...x, values: { ...x.values, [f.key]: v } }))} />
        ))}
      </div>
      {!enc.h264 && !switching ? <Note tone="warn">Kick only takes H.264. Pick an H.264 encoder.</Note> : null}
      {values.rate_control !== undefined && values.rate_control !== "CBR" ? <Note tone="warn">Kick asks for CBR; other rate controls can stutter on stream.</Note> : null}
      {bitrate > KICK_MAX ? <Note tone="warn">Kick takes up to {thousands(KICK_MAX)} kbps; more can be refused.</Note> : null}
      {cfg.mode === "Advanced" && !cfg.filesFound ? <Note tone="warn">CamelBot could not find this profile's folder, so it cannot change these settings.</Note> : null}
      <div className="row end">
        <button type="button" className="btn" disabled={(cfg.busy && switching) || (cfg.mode === "Advanced" && !cfg.filesFound)} onClick={() => void save("encoder", { id, values }, () => saveDone(draft))}>
          {switching ? "Switch encoder" : "Save encoder settings"}
        </button>
      </div>
      {cfg.busy ? <Note>Saved settings apply from the next stream. This stream's bitrate changes on the Control tab.</Note> : null}
    </section>
  );
}

function Video({ cfg, save }: { cfg: ObsConfigView; save: Save }) {
  const v = cfg.video;
  const { draft, set, saveDone } = useEdited({ base: `${v.baseWidth}x${v.baseHeight}`, out: `${v.outputWidth}x${v.outputHeight}`, fps: fpsLabel(v.fpsNum, v.fpsDen), scale: v.scaleType });
  const { base, out, fps, scale } = draft;
  const withCurrent = (list: string[], cur: string) => (list.includes(cur) || !cur ? list : [cur, ...list]);
  const applyVideo = () => {
    const [bw, bh] = base.split("x").map(Number);
    const [ow, oh] = out.split("x").map(Number);
    const f = FPS.find(([l]) => l === fps) ?? ["60", 60, 1];
    void save("video", { baseWidth: bw, baseHeight: bh, outputWidth: ow, outputHeight: oh, fpsNum: f[1], fpsDen: f[2], scaleType: scale }, () => saveDone(draft));
  };
  return (
    <section className="panel panel-pad stack">
      <h2 className="section-title">Video</h2>
      <div className="setup-fields">
        <label>
          <span className="label">Canvas</span>
          <select className="field" value={base} disabled={cfg.busy} onChange={(e) => set({ ...draft, base: e.target.value })}>
            {withCurrent(BASES, base).map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Sent to Kick</span>
          <select className="field" value={out} disabled={cfg.busy} onChange={(e) => set({ ...draft, out: e.target.value })}>
            {withCurrent(OUTPUTS, out).map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">FPS</span>
          <select className="field" value={fps} disabled={cfg.busy} onChange={(e) => set({ ...draft, fps: e.target.value })}>
            {FPS.map(([l]) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Scaling</span>
          <select className="field" value={scale} disabled={cfg.busy} onChange={(e) => set({ ...draft, scale: e.target.value })}>
            {v.scaleOptions.map(([s, l]) => (
              <option key={s} value={s}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="row end">
        <button type="button" className="btn" disabled={cfg.busy || !base} onClick={applyVideo}>
          Save video settings
        </button>
      </div>
      {cfg.busy ? <Note>OBS can only change video while not streaming or recording.</Note> : null}
    </section>
  );
}

function Audio({ cfg, save }: { cfg: ObsConfigView; save: Save }) {
  const { draft: a, set: setA, saveDone } = useEdited(cfg.audio);
  return (
    <section className="panel panel-pad stack">
      <h2 className="section-title">Audio</h2>
      <div className="setup-fields">
        <label>
          <span className="label">Sample rate</span>
          <select className="field" value={a.sampleRate} onChange={(e) => setA({ ...a, sampleRate: Number(e.target.value) })}>
            <option value={48000}>48 kHz</option>
            <option value={44100}>44.1 kHz</option>
          </select>
        </label>
        <label>
          <span className="label">Channels</span>
          <select className="field" value={a.channels} onChange={(e) => setA({ ...a, channels: e.target.value })}>
            <option>Stereo</option>
            <option>Mono</option>
            {["Stereo", "Mono"].includes(a.channels) ? null : <option>{a.channels}</option>}
          </select>
        </label>
        <label>
          <span className="label">Audio bitrate</span>
          <select className="field" value={a.bitrate} onChange={(e) => setA({ ...a, bitrate: Number(e.target.value) })}>
            {(AUDIO_KBPS.includes(a.bitrate) ? AUDIO_KBPS : [a.bitrate, ...AUDIO_KBPS]).map((k) => (
              <option key={k} value={k}>
                {k} kbps
              </option>
            ))}
          </select>
        </label>
      </div>
      <Note>Kick takes stereo at up to 48 kHz; 160 kbps is plenty for voice and game. A new sample rate or channels need OBS restarted.</Note>
      <div className="row end">
        <button type="button" className="btn" onClick={() => void save("audio", a, () => saveDone(a))}>
          Save audio settings
        </button>
      </div>
    </section>
  );
}

/** Puts CamelBot's bitrate script into OBS (or reloads an older copy) with one press. */
export function LoadScriptButton({ b, onDone, small }: { b: BitrateView; onDone?: () => void; small?: boolean }) {
  const { notify } = useLive();
  const [working, setWorking] = useState(false);
  const load = async () => {
    setWorking(true);
    try {
      const r = await api<{ message: string }>("/api/obs/script/load", { method: "POST", body: {} });
      notify(r.message);
      onDone?.();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setWorking(false);
    }
  };
  return (
    <button type="button" className={`btn ${small ? "small" : "primary small"}`} disabled={working || b.streaming} title={b.streaming ? "Works when you are not live" : undefined} onClick={() => void load()}>
      {working ? "Loading…" : b.script === "old" ? "Reload it in OBS" : "Load it into OBS"}
    </button>
  );
}

/** What StreamCamels keeps in OBS: the alerts page (alerts, sounds, videos, read-aloud) and the bitrate script, each with its repair. */
function InObs({ bitrate, onScript }: { bitrate: BitrateView | null; onScript: () => void }) {
  const { notify } = useLive();
  const [alerts, setAlerts] = useState<boolean | null>(null);
  const [fixing, setFixing] = useState(false);
  const look = useCallback(() => void api<{ player: { connected: boolean } }>("/api/sounds").then((r) => setAlerts(r.player.connected), () => undefined), []);
  useEffect(() => {
    look();
    const t = setInterval(look, 5000);
    return () => clearInterval(t);
  }, [look]);
  const fix = async () => {
    setFixing(true);
    try {
      const r = await api<{ did: string }>("/api/sounds/player/fix", { method: "POST", body: {} });
      notify(r.did === "repaired" ? "Fixed: the alerts source had another link; it is back on StreamCamels' page" : r.did === "added" ? "Alerts page added to this scene" : "The alerts page in OBS is reloading");
      setTimeout(look, 2500);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setFixing(false);
    }
  };
  return (
    <section className="panel panel-pad stack" style={{ gap: 10 }}>
      <h2 className="section-title">StreamCamels in OBS</h2>
      <div className="setup-check">
        <span className={`health-mark ${alerts === null ? "off" : alerts ? "ok" : "problem"}`} />
        <span className="stack" style={{ gap: 2 }}>
          <span>Alerts page</span>
          <Note>{alerts === null ? "Checking…" : alerts ? "Plays alerts, sounds, videos and read-aloud." : "Missing or not answering."}</Note>
        </span>
        <button type="button" className={alerts === false ? "btn primary small" : "btn small"} disabled={fixing} onClick={() => void fix()}>
          {fixing ? "Working…" : alerts === false ? "Add or reload it" : "Reload it"}
        </button>
      </div>
      {bitrate ? (
        <div className="setup-check">
          <span className={`health-mark ${bitrate.script === "ok" ? "ok" : "problem"}`} />
          <span className="stack" style={{ gap: 2 }}>
            <span>Bitrate script</span>
            <Note>{bitrate.script === "ok" ? "Running: lowers the bitrate when frames drop." : bitrate.script === "old" ? "OBS runs an older copy. Loading reloads your scenes for a second." : "Not in OBS yet. Loading reloads your scenes for a second."}</Note>
          </span>
          {bitrate.script === "ok" ? <span /> : <LoadScriptButton b={bitrate} onDone={onScript} />}
        </div>
      ) : null}
      <a className="faint" style={{ fontSize: 12 }} href="#/health">
        Health check tests the rest
      </a>
    </section>
  );
}

function Network({ cfg, save }: { cfg: ObsConfigView; save: Save }) {
  const { draft: n, set: setN, saveDone } = useEdited(cfg.network);
  const num = (k: "retryDelay" | "maxRetries" | "delaySec" | "floor") => ({
    value: String(n[k]),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setN({ ...n, [k]: Number(e.target.value.replace(/[^\d]/g, "")) || 0 }),
  });
  return (
    <section className="panel panel-pad stack">
      <h2 className="section-title">
        Network and bitrate <Help entry={PANEL_HELP.liveBitrate} />
      </h2>
      <div className="setup-halves">
      <div className="stack" style={{ gap: 8 }}>
        <Toggle checked={n.autoBitrate} onChange={(v) => setN({ ...n, autoBitrate: v })} label="Lower the bitrate when frames drop, raise it again when the line settles" />
        <label>
          <span className="label">Never lower than</span>
          <span className="row" style={{ gap: 6 }}>
            <input className="field mono grow" inputMode="numeric" {...num("floor")} />
            <span className="faint">kbps</span>
          </span>
        </label>
        <Toggle checked={n.obsDynamic} onChange={(v) => setN({ ...n, obsDynamic: v })} label="OBS's own dynamic bitrate" />
        {n.obsDynamic ? <Note tone="warn">OBS's own one can fall to 50 kbps, which looks blurry{n.autoBitrate ? ", and it fights CamelBot's. Turn one of them off." : "."}</Note> : null}
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <Toggle checked={n.reconnect} onChange={(v) => setN({ ...n, reconnect: v })} label="Reconnect when the connection drops" />
        <div className="setup-fields">
          <label>
            <span className="label">Wait between tries (s)</span>
            <input className="field mono" inputMode="numeric" disabled={!n.reconnect} {...num("retryDelay")} />
          </label>
          <label>
            <span className="label">Tries</span>
            <input className="field mono" inputMode="numeric" disabled={!n.reconnect} {...num("maxRetries")} />
          </label>
        </div>
        <Toggle checked={n.delay} onChange={(v) => setN({ ...n, delay: v })} label="Stream delay" />
        {n.delay ? (
          <label>
            <span className="label">Delay (s)</span>
            <input className="field mono" inputMode="numeric" {...num("delaySec")} />
          </label>
        ) : null}
      </div>
      </div>
      <div className="row end">
        <button type="button" className="btn" onClick={() => void save("network", n, () => saveDone(n))}>
          Save network settings
        </button>
      </div>
    </section>
  );
}

function Recording({ cfg, save }: { cfg: ObsConfigView; save: Save }) {
  const { draft: r, set: setR, saveDone } = useEdited({ path: cfg.recording.path, format: cfg.recording.format });
  return (
    <section className="panel panel-pad stack">
      <h2 className="section-title">Recording</h2>
      <div className="obs-rec-line">
      <label className="grow">
        <span className="label">Folder</span>
        <input className="field mono" value={r.path} spellCheck={false} onChange={(e) => setR({ ...r, path: e.target.value })} />
      </label>
      <label>
        <span className="label">Format</span>
        <select className="field" value={r.format} onChange={(e) => setR({ ...r, format: e.target.value })}>
          {(cfg.recording.formatOptions.some(([f]) => f === r.format) ? cfg.recording.formatOptions : [[r.format, r.format] as [string, string], ...cfg.recording.formatOptions]).map(([f, l]) => (
            <option key={f} value={f}>
              {l}
            </option>
          ))}
        </select>
      </label>
        <button type="button" className="btn" disabled={!r.path.trim()} onClick={() => void save("recording", r, () => saveDone(r))}>
          Save recording settings
        </button>
      </div>
    </section>
  );
}

/** `done` runs once OBS took it, before the settings are read again (a form then follows what OBS made of it). */
type Save = (part: string, body: Record<string, unknown>, done?: () => void) => Promise<boolean>;

/** OBS's own setup: every stream setting of the open profile, the automatic setup, profiles, transitions, stats. */
export function ObsSetup({ obs }: { obs: ObsSnapshot }) {
  const act = useObsAction();
  const { notify } = useLive();
  const busy = Boolean(obs.stream?.active || obs.record?.active);
  const [cfg, setCfg] = useState<ObsConfigView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [bitrate, setBitrate] = useState<BitrateView | null>(null);
  const [duration, setDuration] = useState("");

  const load = useCallback(() => {
    void api<ObsConfigView>("/api/obs/config").then(
      (c) => {
        setCfg(c);
        setProblem(null);
      },
      (err: Error) => setProblem(err.message),
    );
  }, []);
  // Again when the profile changes, or when streaming or recording starts or stops.
  useEffect(load, [load, obs.profiles.current, busy]);
  const getBitrate = useCallback(() => void api<BitrateView>("/api/obs/bitrate").then(setBitrate, () => undefined), []);
  useEffect(() => {
    getBitrate();
    const t = setInterval(getBitrate, 5000);
    return () => clearInterval(t);
  }, [getBitrate]);
  useEffect(() => setDuration(obs.transitions.durationMs ? String(obs.transitions.durationMs) : ""), [obs.transitions.durationMs]);

  const save: Save = async (part, body, done) => {
    try {
      const r = await api<{ message: string }>(`/api/obs/config/${part}`, { method: "POST", body });
      notify(r.message);
      done?.();
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      load();
      return false;
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      {cfg ? <AutoSetup cfg={cfg} onDone={load} /> : problem ? <section className="panel panel-pad muted">{problem}</section> : null}
      <div className="setup-cols">
        <div className="stack setup-col-main">
          {cfg ? (
            // Another profile has its own settings: nothing typed for one may land in the other.
            <Fragment key={obs.profiles.current ?? ""}>
              <Encoder key={cfg.mode} cfg={cfg} save={save} />
              <div className="setup-pair">
                <Video cfg={cfg} save={save} />
                <Audio cfg={cfg} save={save} />
              </div>
              <Network cfg={cfg} save={save} />
              <Recording cfg={cfg} save={save} />
            </Fragment>
          ) : null}
        </div>

        <div className="stack setup-col-side">
          {cfg ? <Destination key={obs.profiles.current ?? ""} cfg={cfg} save={save} reload={load} /> : null}
          <InObs bitrate={bitrate} onScript={getBitrate} />

          <section className="panel panel-pad stack">
            <h2 className="section-title">Profile, scenes and transition</h2>
            <label>
              <span className="label">Profile (output, audio and stream settings)</span>
              <select className="field" value={obs.profiles.current ?? ""} disabled={busy} onChange={(e) => void act("profile", { name: e.target.value }, `Profile "${e.target.value}"`)}>
                {obs.profiles.list.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Scene collection</span>
              <select className="field" value={obs.collections.current ?? ""} disabled={busy} onChange={(e) => void act("collection", { name: e.target.value }, `Scene collection "${e.target.value}"`)}>
                {obs.collections.list.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            {busy ? <Note>Stop streaming and recording to switch these.</Note> : null}
            <div className="row" style={{ gap: 10 }}>
              <label className="grow">
                <span className="label">Transition</span>
                <select className="field" value={obs.transitions.current ?? ""} onChange={(e) => void act("transition-set", { name: e.target.value })}>
                  {obs.transitions.list.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label style={{ width: 120 }}>
                <span className="label">Duration (ms)</span>
                <input
                  className="field mono"
                  inputMode="numeric"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  onBlur={() => duration && Number(duration) !== obs.transitions.durationMs && void act("transition-set", { name: "", durationMs: Number(duration) })}
                />
              </label>
            </div>
          </section>

          <section className="panel panel-pad stack" style={{ gap: 8 }}>
            <h2 className="section-title">OBS</h2>
            <Row k="Version" v={cfg?.obsVersion ? `${cfg.obsVersion} · WebSocket ${obs.version ?? "?"}` : (obs.version ?? "—")} />
            <Row k="Free disk space" v={obs.stats ? `${thousands(obs.stats.diskMb / 1024)} GB` : "—"} />
            <Row k="Memory" v={obs.stats ? `${(obs.stats.memoryMb / 1024).toFixed(1)} GB` : "—"} />
            <Row k="Render time" v={obs.stats ? `${obs.stats.renderMs} ms per frame` : "—"} />
            <Row k="Replay buffer" v={obs.replay.available ? (obs.replay.active ? "running" : "ready") : "off in OBS settings"} />
          </section>
        </div>
      </div>
    </div>
  );
}
