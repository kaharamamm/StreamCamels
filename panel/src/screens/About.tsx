import { useEffect, useState } from "react";
import { api } from "../api";

interface About {
  version: string;
  licence: string | null;
  /** How many open-source packages the notices file lists (null: not built yet). */
  parts: number | null;
}

/** The studio's site (MCVC Games). */
const STUDIO_SITE = "https://mcvcgames.com/";
/** Ahmet Kadir Zengin's own site. */
const PERSONAL_SITE = "https://ahmetkadirzengin.com/";
/** StreamCamels' code and downloads. */
const SOURCE = "https://github.com/kaharamamm/StreamCamels";

/**
 * The line at the bottom of every page: StreamCamels' version, its licence and the open-source parts' licences (each
 * opens to read), the code, and who made it. It sits after the page, never over it.
 */
export function Footer() {
  const [about, setAbout] = useState<About | null>(null);
  const [reading, setReading] = useState<{ title: string; text: string } | null>(null);
  useEffect(() => {
    api<About>("/api/about")
      .then(setAbout)
      .catch(() => setAbout(null));
  }, []);

  const openNotices = async () => {
    try {
      const r = await api<{ text: string }>("/api/about/notices");
      setReading({ title: `Open-source licences${about?.parts ? ` (${about.parts} parts)` : ""}`, text: r.text });
    } catch (err) {
      setReading({ title: "Open-source licences", text: (err as Error).message });
    }
  };

  return (
    <footer className="app-footer">
      <span className="app-footer-part">
        <strong>StreamCamels</strong>
        <span className="mono">{about?.version ?? "…"}</span>
      </span>
      <span className="app-footer-part">
        <button type="button" disabled={!about?.licence} onClick={() => about?.licence && setReading({ title: "MCVC Games License 1.0", text: about.licence })}>
          MCVC Games License 1.0
        </button>
        <button type="button" onClick={() => void openNotices()}>
          Open-source licences
        </button>
        <a href={SOURCE} target="_blank" rel="noreferrer">
          Source on GitHub
        </a>
      </span>
      <span className="spacer" />
      <span className="app-footer-part">
        <span>© 2026</span>
        <a href={STUDIO_SITE} target="_blank" rel="noreferrer" aria-label="MCVC Games">
          <img className="app-footer-logo" src="/brand/mcvc-games.svg" alt="MCVC Games" width={47} height={18} />
        </a>
        <a href={PERSONAL_SITE} target="_blank" rel="noreferrer">
          Ahmet Kadir Zengin
        </a>
      </span>

      {reading ? <TextDialog title={reading.title} text={reading.text} onClose={() => setReading(null)} /> : null}
    </footer>
  );
}

/** A long text (a licence) to read, closed with Esc, the button or a click outside. */
function TextDialog({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" role="dialog" aria-modal="true" aria-label={title}>
        <div className="row">
          <h2>{title}</h2>
          <span className="spacer" />
          <button type="button" className="btn small" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
        <pre className="about-licence">{text}</pre>
      </div>
    </div>
  );
}
