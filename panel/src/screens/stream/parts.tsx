import { useEffect, useState } from "react";
import { api, obsDo, type PreviewRate } from "../../api";
import { useLive } from "../../store";

export const P = {
  eyeOn: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.3 2 12 2 12s3.5 7 10 7c1.9 0 3.6-.6 5-1.5",
  speaker: "M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13",
  muted: "M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6",
  lock: "M6 11h12v9H6zM8 11V7a4 4 0 0 1 8 0v4",
  unlock: "M6 11h12v9H6zM8 11V7a4 4 0 0 1 7.5-2",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7 19.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 14H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.6 1.6 0 0 0 21 10h.1a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.6 1z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  plus: "M12 5v14M5 12h14",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  more: "M5 11h2v2H5zM11 11h2v2h-2zM17 11h2v2h-2z",
  play: "M7 5l12 7-12 7z",
  pause: "M8 5v14M16 5v14",
  restart: "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4",
  stop: "M6 6h12v12H6z",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4",
  camera: "M3 7h12v10H3zM15 10l6-3v10l-6-3",
};

export function Path({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Runs an OBS action and shows a toast on failure (and on success if a message is given). */
export function useObsAction() {
  const { notify } = useLive();
  return async (action: string, body: Record<string, unknown> = {}, done?: string): Promise<boolean> => {
    try {
      await obsDo(action, body);
      if (done) notify(done);
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };
}

const PREVIEW_MS: Record<PreviewRate, number> = { smooth: 500, normal: 1000, slow: 3000, scene: 0 };

/** How often the big live picture refreshes, from Settings → OBS (0 = only when the scene changes). */
export function usePreviewMs(): number {
  const { settings } = useLive();
  return PREVIEW_MS[settings?.obs.preview ?? "normal"];
}

/** A scene image from OBS, refreshed every `everyMs` (0 = once). */
export function useSceneImage(scene: string | null, opts: { width?: number; quality?: number; everyMs?: number; enabled?: boolean } = {}): string | null {
  const [image, setImage] = useState<string | null>(null);
  const { width = 384, quality = 70, everyMs = 0, enabled = true } = opts;
  useEffect(() => {
    if (!scene || !enabled) return;
    let cancelled = false;
    let busy = false;
    const grab = async () => {
      if (busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        const { image: img } = await api<{ image: string }>(`/api/obs/screenshot?name=${encodeURIComponent(scene)}&width=${width}&quality=${quality}`);
        if (!cancelled) setImage(img);
      } catch {
        /* keep the last frame */
      } finally {
        busy = false;
      }
    };
    void grab();
    const t = everyMs > 0 ? setInterval(() => void grab(), everyMs) : undefined;
    return () => {
      cancelled = true;
      if (t) clearInterval(t);
    };
  }, [scene, width, quality, everyMs, enabled]);
  return image;
}

/** Simple centered dialog shell. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>{title}</h2>
          <button type="button" className="link-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
