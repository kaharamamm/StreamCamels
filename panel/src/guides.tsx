import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api } from "./api";
import { GUIDES, GUIDES_CHECKED, guideById, type CopyValue, type Guide, type GuideStep, type Shot } from "./guideData";
import { SECRET_LABEL, type SecretName, type Source } from "./screens/settings/parts";
import type { SetupState } from "./screens/Setup";
import { useLive } from "./store";

/**
 * Step-by-step guides with pictures for everything set up on another site (keys, the Kick app, the Discord bot).
 * A guide opens in a panel on the right (the whole screen on a phone) from a "Show me how" button or Help.
 */

type Open = (id: Guide["id"], onSaved?: () => void) => void;
const GuideCtx = createContext<{ open: Open }>({ open: () => undefined });
export const useGuide = () => useContext(GuideCtx);

/** Holds the open guide; one for the whole panel. */
export function GuideProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<{ id: Guide["id"]; onSaved?: () => void } | null>(null);
  const open = useCallback<Open>((id, onSaved) => setShown({ id, onSaved }), []);
  const close = useCallback(() => setShown(null), []);
  return (
    <GuideCtx.Provider value={{ open }}>
      {children}
      {shown ? <GuideSheet key={shown.id} guide={guideById(shown.id)} onClose={close} onSaved={shown.onSaved} /> : null}
    </GuideCtx.Provider>
  );
}

/** The button next to a key field or setup step that opens its guide. */
export function GuideButton({ id, onSaved, primary, label = "Show me how" }: { id: Guide["id"]; onSaved?: () => void; primary?: boolean; label?: string }) {
  const { open } = useGuide();
  return (
    <button type="button" className={`btn small${primary ? " primary" : ""}`} onClick={() => open(id, onSaved)}>
      {label}
    </button>
  );
}

/** **These words** in a guide text are button and menu names: shown bold. */
function rich(text: string): ReactNode {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>));
}

const TICK = (
  <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
    <path d="M2.5 6.3l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

interface Status {
  secrets: Partial<Record<SecretName, Source>> | null;
  setup: SetupState | null;
  discord: { invite: string | null; server: object | null } | null;
  stream: { server: string | null; keySet: boolean } | null;
}

/** What the panel knows about a guide's steps: saved keys, the Discord invite, the values to copy. */
function useStatus(guide: Guide): [Status, () => void] {
  const { changed } = useLive();
  const [status, setStatus] = useState<Status>({ secrets: null, setup: null, discord: null, stream: null });
  const set = (patch: Partial<Status>) => setStatus((s) => ({ ...s, ...patch }));
  const load = useCallback(() => {
    if (guide.keys) void api<{ secrets: Record<SecretName, Source> }>("/api/system").then((r) => set({ secrets: r.secrets }), () => undefined);
    if (guide.steps.some((s) => s.copy)) void api<SetupState>("/api/setup").then((r) => set({ setup: r }), () => undefined);
    if (guide.steps.some((s) => s.invite)) void api<{ invite: string | null; server: object | null }>("/api/discord").then((r) => set({ discord: r }), () => undefined);
    // OBS must be connected to read where it streams; without it the stream key just shows as not saved.
    if (guide.streamKey) void api<{ destination: { server: string | null; keySet: boolean } }>("/api/obs/config").then((r) => set({ stream: r.destination }), () => undefined);
  }, [guide]);
  // The bot comes online a few seconds after its token is saved: the invite link follows.
  useEffect(load, [load, changed.discord]);
  return [status, load];
}

function guideSaved(guide: Guide, secrets: Status["secrets"], streamKeySet: boolean | undefined): boolean {
  if (guide.keys) return Boolean(secrets && guide.keys.every((k) => secrets[k] && secrets[k] !== "none"));
  if (guide.streamKey) return Boolean(streamKeySet);
  return false;
}

/** The open guide: its steps with pictures, the paste box and a link to report a changed site. */
function GuideSheet({ guide, onClose, onSaved }: { guide: Guide; onClose: () => void; onSaved?: () => void }) {
  const [status, reload] = useStatus(guide);
  const [zoom, setZoom] = useState<Shot | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (zoom) setZoom(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom, onClose]);

  const saved = guideSaved(guide, status.secrets, status.stream?.keySet);
  const invited = Boolean(status.discord?.server);
  const done = (s: GuideStep) => (s.doneWhen === "saved" ? saved : s.doneWhen === "invited" ? invited : s.doneWhen === "moderator" ? Boolean(status.setup?.accounts.botModerator) : false);
  const now = guide.steps.findIndex((s) => !done(s));
  const report = `https://github.com/kaharamamm/StreamCamels/issues/new?title=${encodeURIComponent(`Guide looks different: ${guide.title}`)}`;

  return (
    <>
      <div className="guide-scrim" onMouseDown={onClose} />
      <aside className="guide" role="dialog" aria-modal="true" aria-label={guide.title}>
        <header className="guide-head">
          <div className="stack" style={{ gap: 4, minWidth: 0 }}>
            <span className="guide-kicker">
              {guide.site} · about {guide.minutes} min
            </span>
            <h2>{guide.title}</h2>
            {guide.note ? <p className="guide-note">{rich(guide.note)}</p> : null}
          </div>
          <button ref={closeBtn} type="button" className="guide-x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>

        <ol className="setup-todo guide-steps">
          {guide.steps.map((s, i) => (
            <li key={s.title} className={done(s) ? "done" : i === now ? "now" : undefined}>
              <span className="setup-todo-mark" aria-hidden="true">
                {done(s) ? TICK : i + 1}
              </span>
              <div className="guide-step">
                <strong>{s.title}</strong>
                <p>{rich(s.text)}</p>
                {s.copy?.map((c) => <CopyRow key={c.value} label={c.label} value={copyValue(c.value, status.setup)} missing={copyMissing(c.value)} />)}
                {s.open || s.invite ? (
                  <div className="guide-acts">
                    {s.open ? (
                      <a className="btn small" href={s.open.url} target="_blank" rel="noreferrer">
                        {s.open.label} ↗
                      </a>
                    ) : null}
                    {s.invite ? <Invite url={status.discord?.invite ?? null} /> : null}
                  </div>
                ) : null}
                {s.save ? (
                  <SaveBox
                    guide={guide}
                    saved={saved}
                    server={status.stream?.server ?? ""}
                    onSaved={() => {
                      reload();
                      onSaved?.();
                    }}
                  />
                ) : null}
                {s.shots ? <Shots shots={s.shots} site={guide.site} onZoom={setZoom} /> : null}
              </div>
            </li>
          ))}
        </ol>

        {guide.trouble ? (
          <details className="guide-trouble">
            <summary>{guide.trouble.title}</summary>
            <p>{rich(guide.trouble.text)}</p>
            {guide.trouble.shots ? <Shots shots={guide.trouble.shots} site={guide.site} onZoom={setZoom} /> : null}
          </details>
        ) : null}

        <footer className="guide-foot">
          <span className="faint">Steps checked {guide.checked ?? GUIDES_CHECKED}.</span>
          <a href={report} target="_blank" rel="noreferrer">
            {guide.site === "StreamCamels" ? "Screen" : "Site"} looks different? Tell us
          </a>
        </footer>
      </aside>
      {zoom ? <Zoom shot={zoom} site={guide.site} onClose={() => setZoom(null)} /> : null}
    </>
  );
}

function copyValue(v: CopyValue, setup: SetupState | null): string | null {
  if (!setup) return null;
  if (v === "redirectUri") return setup.redirectUri;
  if (v === "webhookUrl") return setup.webhookUrl;
  return setup.accounts.bot ? `/mod ${setup.accounts.bot}` : null;
}

function copyMissing(v: CopyValue): string {
  if (v === "webhookUrl") return "after Tailscale is set up (first start, step 1)";
  if (v === "modCommand") return "after CamelBot's own Kick account signs in (first start, step 3)";
  return "…";
}

function CopyRow({ label, value, missing }: { label: string; value: string | null; missing: string }) {
  const { notify } = useLive();
  return (
    <div className="guide-copy">
      <span className="faint">{label}</span>
      <code className={`mono${value ? "" : " faint"}`}>{value ?? missing}</code>
      <button type="button" className="btn small" disabled={!value} onClick={() => value && void navigator.clipboard.writeText(value).then(() => notify("Copied"))}>
        Copy
      </button>
    </div>
  );
}

function Invite({ url }: { url: string | null }) {
  return url ? (
    <a className="btn small primary" href={url} target="_blank" rel="noreferrer">
      Invite CamelBot ↗
    </a>
  ) : (
    <>
      <button type="button" className="btn small" disabled>
        Invite CamelBot
      </button>
      <span className="faint guide-wait">Ready a few seconds after the token is saved.</span>
    </>
  );
}

/** The paste box: the guide's keys (stored encrypted), or OBS's stream server and key. */
function SaveBox({ guide, saved, server, onSaved }: { guide: Guide; saved: boolean; server: string; onSaved: () => void }) {
  const { notify } = useLive();
  const fields: Array<[string, string]> = guide.streamKey ? [["server", "Stream URL"], ["key", "Stream key"]] : (guide.keys ?? []).map((k): [string, string] => [k, SECRET_LABEL[k]]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (guide.streamKey && server) setValues((v) => (v.server === undefined ? { ...v, server } : v));
  }, [guide.streamKey, server]);
  const filled = fields.filter(([k]) => values[k]?.trim());
  const save = async () => {
    setBusy(true);
    try {
      if (guide.streamKey) {
        const r = await api<{ message: string }>("/api/obs/config/destination", { method: "POST", body: { server: values.server ?? "", key: values.key ?? "" } });
        notify(r.message);
      } else {
        for (const [k] of filled) await api(`/api/secrets/${k}`, { method: "PUT", body: { value: values[k]!.trim() } });
        notify(`${filled.map(([, label]) => label).join(" and ")} saved (encrypted)`);
      }
      setValues({});
      onSaved();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="guide-save"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {fields.map(([k, label]) => (
        <label key={k} className="stack" style={{ gap: 4 }}>
          <span className="faint">{label}</span>
          <input
            className="field mono"
            type={k === "server" ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            placeholder={saved && k !== "server" ? "Saved. Paste a new one only to change it" : `Paste your ${label}`}
            value={values[k] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
          />
        </label>
      ))}
      <div className="row" style={{ gap: 10 }}>
        <button type="submit" className="btn primary" disabled={busy || !filled.length}>
          Save
        </button>
        {saved ? <span className="pill p-green">Saved</span> : null}
      </div>
    </form>
  );
}

function Marks({ shot }: { shot: Shot }) {
  return (
    <>
      {shot.marks.map(([x0, y0, x1, y1]) => (
        <span
          key={`${x0},${y0}`}
          className="guide-mark"
          style={{ left: `${(x0 / shot.w) * 100}%`, top: `${(y0 / shot.h) * 100}%`, width: `${((x1 - x0) / shot.w) * 100}%`, height: `${((y1 - y0) / shot.h) * 100}%` }}
        />
      ))}
    </>
  );
}

/** One picture, or two side by side; never shown larger than taken. A click shows it bigger. */
function Shots({ shots, site, onZoom }: { shots: Shot[]; site: string; onZoom: (s: Shot) => void }) {
  return (
    <div className={shots.length > 1 ? "guide-pair" : "guide-one"}>
      {shots.map((s) => (
        <button key={s.src} type="button" className="guide-shot" style={{ "--w": `${s.w}px` } as CSSProperties} aria-label={`${site}: show the picture bigger`} onClick={() => onZoom(s)}>
          <span className="guide-shot-in">
            <img src={s.src} width={s.w} height={s.h} alt="" loading="lazy" draggable={false} />
            <Marks shot={s} />
          </span>
        </button>
      ))}
    </div>
  );
}

function Zoom({ shot, site, onClose }: { shot: Shot; site: string; onClose: () => void }) {
  return (
    <div className="guide-zoom" role="dialog" aria-modal="true" aria-label={`${site} picture`} onClick={onClose}>
      <span className="guide-shot-in" style={{ width: Math.min(shot.w * 1.5, 1600) }}>
        <img src={shot.src} width={shot.w} height={shot.h} alt="" />
        <Marks shot={shot} />
      </span>
    </div>
  );
}

const ORDER: Array<Guide["group"]> = ["Kick", "AI and voice", "Discord", "Games", "Overlays"];

/** Help → Guides: every guide, with Done once its key is saved and To do on what StreamCamels needs. */
export function GuideIndex({ hit }: { hit: (...texts: string[]) => boolean }) {
  const { open } = useGuide();
  const [secrets, setSecrets] = useState<Status["secrets"]>(null);
  const [keySet, setKeySet] = useState<boolean | undefined>(undefined);
  const [moderator, setModerator] = useState(false);
  const load = useCallback(() => {
    void api<SetupState>("/api/setup").then((r) => setModerator(Boolean(r.accounts.botModerator)), () => undefined);
    void api<{ secrets: Record<SecretName, Source> }>("/api/system").then((r) => setSecrets(r.secrets), () => undefined);
    void api<{ destination: { keySet: boolean } }>("/api/obs/config").then((r) => setKeySet(r.destination.keySet), () => setKeySet(undefined));
  }, []);
  useEffect(load, [load]);
  const shown = GUIDES.filter((g) => hit(g.title, g.site, g.group, "guide setup key tutorial how"));
  if (!shown.length) return null;
  return (
    <div className="guide-index">
      {ORDER.map((group) => {
        const list = shown.filter((g) => g.group === group);
        if (!list.length) return null;
        return (
          <div key={group} className="stack" style={{ gap: 8 }}>
            <h3 className="help-group">{group}</h3>
            <div className="guide-cards">
              {list.map((g) => {
                // The stream key is known only while OBS is connected; until then it shows nothing.
                const known = g.keys ? secrets !== null : g.streamKey ? keySet !== undefined : false;
                const isDone = g.id === "mod" ? moderator : known && guideSaved(g, secrets, keySet);
                return (
                  <button key={g.id} type="button" className="guide-card" onClick={() => open(g.id, load)}>
                    <span className="guide-card-top">
                      <strong>{g.title}</strong>
                      {isDone ? <span className="pill p-green">Done</span> : known && g.needed ? <span className="pill p-warn">To do</span> : null}
                    </span>
                    <span className="faint">
                      {g.site} · about {g.minutes} min
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** For Help's search: does any guide match? */
export const guidesMatch = (hit: (...texts: string[]) => boolean) => GUIDES.some((g) => hit(g.title, g.site, g.group, "guide setup key tutorial how"));
