import { useEffect, useState } from "react";
import { api } from "../../api";
import { thousands } from "../../format";
import { useLive } from "../../store";
import { LoadScriptButton, type BitrateView } from "./Setup";

const STEP = 500;

/** This stream's bitrate: what the encoder uses now, buttons to change it while live, and the last automatic change. */
export function LiveBitrate() {
  const { notify } = useLive();
  const [b, setB] = useState<BitrateView | null>(null);
  const [value, setValue] = useState("");

  const load = () => void api<BitrateView>("/api/obs/bitrate").then(setB, () => undefined);
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (b?.bitrate && !value) setValue(String(b.bitrate));
  }, [b?.bitrate, value]);

  const set = async (kbps: number) => {
    try {
      const r = await api<{ message: string }>("/api/obs/bitrate", { method: "POST", body: { kbps } });
      notify(r.message);
      setValue(String(kbps));
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  if (!b) return null;
  if (b.script !== "ok")
    return (
      <div className="live-bitrate">
        <span className="setup-warn">To change the bitrate while live, CamelBot's script has to be in OBS once.</span>
        <LoadScriptButton b={b} onDone={load} small />
      </div>
    );
  if (!b.streaming)
    return (
      <div className="live-bitrate faint">
        While live you can change the bitrate here.{" "}
        {b.auto ? `When frames drop, CamelBot lowers it, never under ${thousands(b.floor)} kbps.` : "Automatic lowering is off (OBS setup → Network and bitrate)."}
      </div>
    );
  const now = b.bitrate ?? 0;
  const n = Number(value);
  return (
    <div className="live-bitrate">
      <span className="label">This stream</span>
      <span className="mono">{thousands(now)} kbps</span>
      <span className="row" style={{ gap: 6 }}>
        <button type="button" className="btn small" aria-label={`Lower by ${STEP}`} disabled={now - STEP < 1000} onClick={() => void set(now - STEP)}>
          −{STEP}
        </button>
        <input className="field compact mono" style={{ width: 84 }} inputMode="numeric" aria-label="Bitrate in kbps" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ""))} />
        <button type="button" className="btn small" disabled={!n || n === now} onClick={() => void set(n)}>
          Set
        </button>
        <button type="button" className="btn small" aria-label={`Raise by ${STEP}`} disabled={now + STEP > b.max} onClick={() => void set(now + STEP)}>
          +{STEP}
        </button>
      </span>
      <span className="faint">{b.auto ? `Auto: drops to no less than ${thousands(b.floor)}` : "Auto off"}</span>
      {b.last ? (
        <span className="faint">
          {new Date(b.last.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {b.last.to < b.last.from ? "lowered" : "raised"} to {thousands(b.last.to)}: {b.last.why}
        </span>
      ) : null}
      {b.obsDynamic ? <span className="setup-warn">OBS's own dynamic bitrate is on too; turn it off in OBS setup.</span> : null}
    </div>
  );
}
