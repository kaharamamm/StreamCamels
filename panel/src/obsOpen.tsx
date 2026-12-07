import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useLive } from "./store";

export const OBS_DOWNLOAD = "https://obsproject.com/download";

/** Whether OBS is on this PC (null while asking), and a way to ask again. */
export function useObsInstalled(): [boolean | null, () => void] {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const check = useCallback(() => {
    api<{ installed: boolean }>("/api/obs/installed")
      .then((r) => setInstalled(r.installed))
      .catch(() => setInstalled(null));
  }, []);
  useEffect(check, [check]);
  return [installed, check];
}

const SAID: Record<string, string> = {
  started: "Opening OBS, minimized to the tray…",
  running: "OBS is already open; connecting…",
  "too-soon": "OBS is already opening; give it a few seconds",
  failed: "StreamCamels could not open OBS; open it yourself",
  "not-installed": "OBS is not on this PC",
  unsupported: "StreamCamels opens OBS on Windows and Linux only",
};

/** Open OBS (minimized to the tray), or Download OBS when it is not on this PC (owner, 7 Dec 2026). */
export function OpenObsButton({ className = "btn" }: { className?: string }) {
  const { notify } = useLive();
  const [installed, check] = useObsInstalled();
  const [busy, setBusy] = useState(false);
  if (installed === false) {
    return (
      <a className={className} href={OBS_DOWNLOAD} target="_blank" rel="noreferrer">
        Download OBS
      </a>
    );
  }
  const open = async () => {
    setBusy(true);
    try {
      const r = await api<{ result: string }>("/api/obs/launch", { method: "POST", body: {} });
      notify(SAID[r.result] ?? r.result, r.result === "failed" || r.result === "unsupported");
      if (r.result === "running") void api("/api/obs/do/reconnect", { method: "POST", body: {} }).catch(() => undefined);
      if (r.result === "not-installed") check();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={className} disabled={busy} onClick={() => void open()}>
      Open OBS
    </button>
  );
}
