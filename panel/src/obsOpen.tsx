import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { Confirm } from "./components";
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

/**
 * Find OBS: reads OBS's own WebSocket settings and connects CamelBot (turning the server on while OBS is closed). When
 * OBS is open with its server off, it offers Restart OBS: close, turn the server on, open again (issue #1).
 */
export function FindObsButton({ className = "btn small", label = "Find OBS", busyLabel = "Looking…", onDone }: { className?: string; label?: string; busyLabel?: string; onDone?: () => void }) {
  const { notify } = useLive();
  const [busy, setBusy] = useState<"find" | "restart" | null>(null);
  const [ask, setAsk] = useState(false);
  const find = async () => {
    setBusy("find");
    try {
      const r = await api<{ message: string }>("/api/obs/connect-auto", { method: "POST", body: {} });
      notify(r.message);
      onDone?.();
    } catch (err) {
      if ((err as { body?: { code?: string } }).body?.code === "obs-server-off") setAsk(true);
      else notify((err as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const restart = async () => {
    setAsk(false);
    setBusy("restart");
    try {
      const r = await api<{ message: string }>("/api/obs/restart", { method: "POST", body: {} });
      notify(r.message);
      onDone?.();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <button type="button" className={className} disabled={busy !== null} onClick={() => void find()}>
        {busy === "find" ? busyLabel : busy === "restart" ? "Restarting OBS…" : label}
      </button>
      {ask ? (
        <Confirm
          title="Restart OBS?"
          text="OBS is open, but its WebSocket server is off, so CamelBot cannot reach it. CamelBot closes OBS, turns the server on and opens OBS again, minimized to the tray. If OBS is recording, it asks first: choose No to keep it open."
          action="Restart OBS"
          onCancel={() => setAsk(false)}
          onConfirm={() => void restart()}
        />
      ) : null}
    </>
  );
}
