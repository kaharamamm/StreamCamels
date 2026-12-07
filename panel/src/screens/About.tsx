import { useEffect, useState } from "react";
import { api } from "../api";

interface About {
  version: string;
  licence: string | null;
  /** How many open-source packages the notices file lists (null: not built yet). */
  parts: number | null;
}

/**
 * The studio's site (MCVC Games), shown as mcvcgames.com. Until that domain points at the site the link opens its
 * GitHub Pages address, which forwards to mcvcgames.com once the domain is set up there.
 */
export const STUDIO_SITE = "https://mcvcgames.github.io/";
/** Ahmet Kadir Zengin's own site. */
const PERSONAL_SITE = "https://ahmetkadirzengin.com/";
/** StreamCamels' code and downloads. */
const SOURCE = "https://github.com/kaharamamm/StreamCamels";

/** Help → About: StreamCamels' version, who made it, its licence and the open-source parts' licences. */
export function AboutPart() {
  const [about, setAbout] = useState<About | null>(null);
  const [reading, setReading] = useState<{ title: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<About>("/api/about")
      .then(setAbout)
      .catch(() => setAbout(null));
  }, []);

  const openNotices = async () => {
    try {
      const r = await api<{ text: string }>("/api/about/notices");
      setReading({ title: "Open-source licences", text: r.text });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <section id="h-about" className="panel panel-pad stack help-part" aria-label="About">
      <h2 className="section-title" style={{ fontSize: 15 }}>
        About
      </h2>
      <div className="about-grid">
        <div className="about-card">
          <img src="/icons/icon-192.png" alt="" width={64} height={64} />
          <div className="stack" style={{ gap: 2 }}>
            <strong className="about-name">StreamCamels</strong>
            <span className="mono muted">Version {about?.version ?? "…"}</span>
            <a href={SOURCE} target="_blank" rel="noreferrer">
              github.com/kaharamamm/
              <wbr />
              StreamCamels
            </a>
          </div>
        </div>

        <div className="about-card">
          <img className="about-logo" src="/brand/mcvc-games.png" alt="MCVC Games logo" width={88} height={88} />
          <div className="stack" style={{ gap: 2 }}>
            <span className="tile-label">Made by</span>
            <strong className="about-name">MCVC Games</strong>
            <a href={STUDIO_SITE} target="_blank" rel="noreferrer">
              mcvcgames.com
            </a>
            <span style={{ color: "var(--text-2)", marginTop: 6 }}>Ahmet Kadir Zengin</span>
            <a href={PERSONAL_SITE} target="_blank" rel="noreferrer">
              ahmetkadirzengin.com
            </a>
          </div>
        </div>

        <div className="about-box">
          <div className="about-head">
            <h3 className="section-title">Licence</h3>
            <span className="muted">MCVC Games License 1.0</span>
            <span className="spacer" />
            <button type="button" className="btn small" disabled={!about?.licence} onClick={() => about?.licence && setReading({ title: "MCVC Games License 1.0", text: about.licence })}>
              Read the licence
            </button>
          </div>
          <ul className="about-terms">
            <li className="yes">Free to use, also on streams that earn money</li>
            <li className="yes">The code is open to read</li>
            <li className="no">No changing, copying or selling it</li>
          </ul>
        </div>

        <div className="about-box">
          <div className="about-head">
            <h3 className="section-title">Open-source parts</h3>
            <span className="spacer" />
            <button type="button" className="btn small" onClick={() => void openNotices()}>
              Their licences
            </button>
          </div>
          <p className="about-text">
            Electron, Node.js, discord.js, React{about?.parts ? ` and ${Math.max(0, about.parts - 3)} more` : " and more"}, each under its own licence.
          </p>
          {error ? <span className="c-warn">{error}</span> : null}
        </div>
      </div>
      <span className="faint" style={{ fontSize: 12 }}>
        © 2026 MCVC Games · Ahmet Kadir Zengin
      </span>

      {reading ? <TextDialog title={reading.title} text={reading.text} onClose={() => setReading(null)} /> : null}
    </section>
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
