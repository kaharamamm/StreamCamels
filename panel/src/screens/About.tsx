import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";

/** The licence's name and version, from its first line (the LICENSE file decides, so a new version needs no code change). */
function licenceName(about: { licence: string | null } | null): string {
  return about?.licence?.split("\n")[0]?.trim() || "MCVC Games License";
}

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
  const foot = useRef<HTMLElement>(null);
  useEffect(() => {
    api<About>("/api/about")
      .then(setAbout)
      .catch(() => setAbout(null));
  }, []);
  // Screens that fill the window (Overview, Chat, the live chat column) stop above the footer: they read --foot.
  useLayoutEffect(() => {
    const el = foot.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--foot", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => watch.disconnect();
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
    <footer className="app-footer" ref={foot}>
      <span className="app-footer-part">
        <strong>StreamCamels</strong>
        <span className="mono">{about?.version ?? "…"}</span>
      </span>
      <span className="app-footer-part">
        <button type="button" disabled={!about?.licence} onClick={() => about?.licence && setReading({ title: licenceName(about), text: about.licence })}>
          <span className="long">{licenceName(about)}</span>
          <span className="short">Licence</span>
        </button>
        <button type="button" onClick={() => void openNotices()}>
          <span className="long">Open-source licences</span>
          <span className="short">Open source</span>
        </button>
        <a className="wide-only" href={SOURCE} target="_blank" rel="noreferrer">
          Source on GitHub
        </a>
      </span>
      <span className="spacer" />
      <span className="app-footer-part">
        <span className="wide-only">© 2026</span>
        <a href={STUDIO_SITE} target="_blank" rel="noreferrer" aria-label="MCVC Games">
          <img className="app-footer-logo" src="/brand/mcvc-games.svg" alt="MCVC Games" width={47} height={18} />
        </a>
        <a className="wide-only" href={PERSONAL_SITE} target="_blank" rel="noreferrer">
          Ahmet Kadir Zengin
        </a>
      </span>

      {reading ? <TextDialog title={reading.title} text={reading.text} onClose={() => setReading(null)} /> : null}
    </footer>
  );
}

/** Help → About: StreamCamels' icon, name and version, who made it, its licence and the open-source parts. */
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
      setReading({ title: `Open-source licences${about?.parts ? ` (${about.parts} parts)` : ""}`, text: r.text });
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
            <img className="about-word" src="/brand/streamcamels-wordmark.svg" alt="StreamCamels" width={220} height={25} />
            <span className="mono muted">Version {about?.version ?? "…"}</span>
            <a href={SOURCE} target="_blank" rel="noreferrer">
              github.com/kaharamamm/
              <wbr />
              StreamCamels
            </a>
          </div>
        </div>

        <div className="about-card studio">
          {/* The studio's logo (the same file as on mcvcgames.com) spells its name. */}
          <img className="about-logo" src="/brand/mcvc-games.svg" alt="MCVC Games" width={122} height={47} />
          {/* The studio and its maker side by side (owner); on a narrow card the maker goes below. */}
          <div className="about-makers">
            <div className="stack" style={{ gap: 2 }}>
              <span className="tile-label">Made by</span>
              <a href={STUDIO_SITE} target="_blank" rel="noreferrer">
                mcvcgames.com
              </a>
            </div>
            <div className="stack" style={{ gap: 2 }}>
              <span style={{ color: "var(--text-2)" }}>Ahmet Kadir Zengin</span>
              <a href={PERSONAL_SITE} target="_blank" rel="noreferrer">
                ahmetkadirzengin.com
              </a>
            </div>
          </div>
        </div>

        <div className="about-box">
          <div className="about-head">
            <h3 className="section-title">Licence</h3>
            <span className="muted">{licenceName(about)}</span>
            <span className="spacer" />
            <button type="button" className="btn small" disabled={!about?.licence} onClick={() => about?.licence && setReading({ title: licenceName(about), text: about.licence })}>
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
            Electron, Node.js, discord.js, React{about?.parts && about.parts > 4 ? ` and ${about.parts - 4} more` : " and more"}, each under its own licence.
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
  // On the page itself, not inside the footer (sticky, with its own small button style) that opened it.
  return createPortal(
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
    </div>,
    document.body,
  );
}
