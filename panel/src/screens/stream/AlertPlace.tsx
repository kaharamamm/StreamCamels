import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { api } from "../../api";
import type { Design } from "./DesignPanel";
import { Help } from "../../components";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";

/** The streamer's own alert place and size (settings overlays.alertSpot); null keeps the design's. */
export interface AlertSpot {
  place: string | null;
  x: number;
  y: number;
  size: number | null;
}

const W = 1920;
const H = 1080;
const PLACES: Array<[string, string]> = [
  ["top", "Top"],
  ["top-left", "Top left"],
  ["top-right", "Top right"],
  ["center", "Middle"],
  ["bottom", "Bottom"],
  ["bottom-left", "Bottom left"],
  ["bottom-right", "Bottom right"],
];
const SAMPLES: Array<[string, string]> = [
  ["follow", "Follow"],
  ["sub", "Sub"],
  ["kicks", "KICKs"],
  ["donation", "Donation"],
];
const NONE: AlertSpot = { place: null, x: 0.5, y: 0.15, size: null };
const clamp = (n: number) => Math.min(0.98, Math.max(0.02, n));
/** Near the middle line, the card snaps to it. */
const snap = (n: number) => (Math.abs(n - 0.5) < 0.012 ? 0.5 : n);

/**
 * Where alerts show on stream and how big (owner, 14 Dec 2026: "let us change the position of the alerts and its
 * sizes"): drag the sample card anywhere on a picture of the stream, or pick one of the fixed spots; the size slider
 * beside it. It is the streamer's own, over whichever design is in use, so a built-in design needs no copy for it.
 */
export function AlertPlace() {
  const { settings, notify } = useLive();
  const o = settings?.overlays;
  const saved: AlertSpot = (o as { alertSpot?: AlertSpot } | undefined)?.alertSpot ?? NONE;
  const [draft, setDraft] = useState<AlertSpot>(saved);
  const [kind, setKind] = useState("sub");
  const [pack, setPack] = useState<Design[]>([]);
  const [scale, setScale] = useState(0.4);
  const [guide, setGuide] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const grab = useRef<{ dx: number; dy: number; pointer: number } | null>(null);
  const sizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const savedKey = JSON.stringify(saved);
  useEffect(() => setDraft(saved), [savedKey]);
  useEffect(() => {
    api<{ designs: Design[] }>("/api/overlay/pack")
      .then((p) => setPack(p.designs))
      .catch(() => setPack([]));
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const active = [...(o?.designs ?? []), ...pack].find((d) => d.id === o?.design);
  const designPlace = PLACES.find(([v]) => v === (active?.alerts.place ?? "top"))?.[1] ?? "Top";
  const designSize = Math.round((active?.alerts.size ?? 1) * 100);

  const send = (message: unknown) => frame.current?.contentWindow?.postMessage(message, location.origin);
  const play = async () => {
    try {
      const sample = await api<unknown>(`/api/overlay/sample?type=${kind}`);
      send({ scClear: true, scAlert: sample });
    } catch {
      /* the picture is a nicety */
    }
  };
  useEffect(() => void play(), [kind]);
  // The page shows the spot being changed at once; saving it sends it to OBS's copy too.
  const show = (s: AlertSpot) => {
    setDraft(s);
    send({ scSpot: s });
  };
  const save = async (s: AlertSpot, done?: string) => {
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: { alertSpot: s } });
      send({ scSpot: null });
      if (done) notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  /** The pointer on the stream picture, in the stream's own pixels. */
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const card = () => frame.current?.contentDocument?.querySelector<HTMLElement>(".alert:not(.out)")?.getBoundingClientRect() ?? null;
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    const c = card();
    // On the card, it moves with the pointer from where it was taken; elsewhere it jumps under the pointer.
    const inside = c && p.x >= c.left && p.x <= c.right && p.y >= c.top && p.y <= c.bottom;
    grab.current = { dx: inside ? c.left + c.width / 2 - p.x : 0, dy: inside ? c.top + c.height / 2 - p.y : 0, pointer: e.pointerId };
    if (!inside) move(e);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g || g.pointer !== e.pointerId) return;
    const p = at(e);
    const x = snap(clamp((p.x + g.dx) / W));
    setGuide(x === 0.5);
    show({ ...draft, place: "free", x, y: clamp((p.y + g.dy) / H) });
  };
  const up = () => {
    if (!grab.current) return;
    grab.current = null;
    setGuide(false);
    void save(draft, "Alerts placed");
  };
  const nudge = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const c = card();
    // From a fixed spot, nudging starts where the card is now.
    const from = draft.place === "free" || !c ? draft : { ...draft, x: (c.left + c.width / 2) / W, y: (c.top + c.height / 2) / H };
    const next = { ...from, place: "free", x: clamp(from.x + d[0]!), y: clamp(from.y + d[1]!) };
    show(next);
    void save(next);
  };
  const setSize = (size: number | null) => {
    const next = { ...draft, size };
    show(next);
    clearTimeout(sizeTimer.current);
    sizeTimer.current = setTimeout(() => void save(next), 350);
  };

  const size = Math.round((draft.size ?? active?.alerts.size ?? 1) * 100);
  const own = draft.place !== null || draft.size !== null;

  return (
    <section className="panel" aria-label="Where alerts show">
      <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "6px 12px", alignItems: "baseline", borderBottom: "1px solid var(--line)" }}>
        <h2 className="section-title">
          Where alerts show <Help entry={PANEL_HELP.alertPlace} />
        </h2>
        <span className="muted">Drag the card anywhere on the stream, or use the arrow keys.</span>
        <span className="spacer" />
        <div className="seg small" role="group" aria-label="Sample alert">
          {SAMPLES.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={kind === v} onClick={() => (kind === v ? void play() : setKind(v))}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="panel-pad stack" style={{ gap: 12 }}>
        <div
          ref={box}
          className="spot-stage"
          tabIndex={0}
          role="application"
          aria-label="The stream: drag the alert to where it should show"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={nudge}
        >
          <iframe ref={frame} title="Alert place" src="/overlay/alerts.html?preview=1&hold=1" width={W} height={H} tabIndex={-1} style={{ transform: `scale(${scale})` }} onLoad={() => void play()} />
          <span className="spot-third v" style={{ left: "33.333%" }} />
          <span className="spot-third v" style={{ left: "66.666%" }} />
          <span className="spot-third h" style={{ top: "33.333%" }} />
          <span className="spot-third h" style={{ top: "66.666%" }} />
          {guide ? <span className="spot-guide" /> : null}
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: "10px 18px" }}>
          <label className="row" style={{ gap: 8 }}>
            <span className="muted">Where</span>
            <select
              className="field compact"
              value={draft.place ?? ""}
              onChange={(e) => {
                const next = { ...draft, place: e.target.value || null };
                show(next);
                void save(next);
              }}
            >
              <option value="">The design's ({designPlace})</option>
              {PLACES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
              <option value="free">Where I dragged it</option>
            </select>
          </label>
          <label className="row" style={{ gap: 8 }}>
            <span className="muted">Size</span>
            <input type="range" className="slider" style={{ width: 160 }} min={40} max={160} step={5} value={size} onChange={(e) => setSize(Number(e.target.value) / 100)} />
            <span className="mono">{size}%</span>
          </label>
          {draft.size !== null ? (
            <button type="button" className="btn tiny" onClick={() => setSize(null)}>
              The design's size ({designSize}%)
            </button>
          ) : null}
          <span className="spacer" />
          {own ? (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                show(NONE);
                void save(NONE, "Alerts back to the design's place and size");
              }}
            >
              Back to the design's
            </button>
          ) : null}
        </div>
        <span className="faint small">An alert given its own place or size in the alerts editor below keeps it.</span>
      </div>
    </section>
  );
}
