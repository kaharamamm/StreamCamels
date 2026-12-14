import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ObsSource } from "../../api";
import { P, Path } from "./parts";
import { dropPosition, obsIndex } from "./sourceOrder";

type Act = (action: string, body?: Record<string, unknown>, done?: string) => Promise<boolean>;

const LONG_PRESS_MS = 350;

function Grip() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {[6, 12, 18].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.6} />))}
    </svg>
  );
}

/**
 * The scene's sources on Stream → Control (owner, 14 Dec 2026, approved design page): drag a row by its grip to put it
 * above or below the others (a long press on a phone); the arrows stay for small steps and the keyboard.
 */
export function SourceList({ sources, act, onSettings, onRemove }: { sources: ObsSource[]; act: Act; onSettings: (name: string) => void; onRemove: (src: ObsSource) => void }) {
  // The new order is shown at once and dropped when OBS sends its own list.
  const [order, setOrder] = useState<number[] | null>(null);
  const [drag, setDrag] = useState<{ id: number; from: number; dy: number; to: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const start = useRef<{ y: number; tops: number[]; heights: number[]; timer?: ReturnType<typeof setTimeout>; pointer: number } | null>(null);
  const key = sources.map((s) => s.id).join();
  useEffect(() => setOrder(null), [key]);
  const shown = order ? (order.map((id) => sources.find((s) => s.id === id)).filter(Boolean) as ObsSource[]) : sources;

  const cancel = () => {
    if (start.current?.timer) clearTimeout(start.current.timer);
    start.current = null;
    setDrag(null);
  };
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drag]);

  const begin = (e: ReactPointerEvent<HTMLElement>, i: number) => {
    if (e.button !== 0 || !list.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer tracks: the drag still follows the moves it gets.
    }
    const rows = [...list.current.querySelectorAll<HTMLElement>(".source-row")];
    const at = { y: e.clientY, tops: rows.map((r) => r.offsetTop), heights: rows.map((r) => r.offsetHeight), pointer: e.pointerId } as NonNullable<typeof start.current>;
    start.current = at;
    const id = shown[i]!.id;
    // A mouse drags at once; a finger has to rest on the grip first, so a swipe still scrolls the page.
    if (e.pointerType === "mouse") setDrag({ id, from: i, dy: 0, to: i });
    else at.timer = setTimeout(() => setDrag({ id, from: i, dy: 0, to: i }), LONG_PRESS_MS);
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const s = start.current;
    if (!s || s.pointer !== e.pointerId) return;
    const dy = e.clientY - s.y;
    if (!drag) {
      if (Math.abs(dy) > 8) cancel();
      return;
    }
    setDrag({ ...drag, dy, to: dropPosition(s.tops, s.heights, drag.from, dy) });
  };
  const end = () => {
    const d = drag;
    cancel();
    if (!d || d.to === d.from) return;
    const ids = shown.map((s) => s.id);
    ids.splice(d.from, 1);
    ids.splice(d.to, 0, d.id);
    setOrder(ids);
    void act("source-order", { id: d.id, index: obsIndex(d.to, ids.length) }).then((ok) => !ok && setOrder(null));
  };

  // The drop line: above the row it lands on, or below it when the row moves down.
  const s = start.current;
  const line = drag && s && drag.to !== drag.from ? (drag.to < drag.from ? s.tops[drag.to]! : s.tops[drag.to]! + s.heights[drag.to]!) : null;

  return (
    <div ref={list} className={`source-list${drag ? " dragging" : ""}`}>
      {line !== null ? <div className="source-drop" style={{ top: line - 1 }} /> : null}
      {shown.map((src, i) => (
        <div key={src.id} className={`source-row${drag?.id === src.id ? " lifted" : ""}`} style={drag?.id === src.id ? { transform: `translateY(${drag.dy}px)` } : undefined}>
          <span className="row" style={{ gap: 8, minWidth: 0 }}>
            <span className="source-grip" title="Drag to move (hold on a phone)" onPointerDown={(e) => begin(e, i)} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel}>
              <Grip />
            </span>
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              <span style={{ fontWeight: 600, color: src.enabled ? undefined : "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{src.name}</span>
              <span className="faint" style={{ fontSize: 12 }}>
                {src.label}
              </span>
            </span>
          </span>
          <span className="row" style={{ gap: 4 }}>
            <button
              type="button"
              className="icon-btn small"
              aria-label={`${src.enabled ? "Hide" : "Show"} ${src.name}`}
              aria-pressed={src.enabled}
              style={{ color: src.enabled ? "var(--green)" : "var(--faint)" }}
              onClick={() => void act("source", { id: src.id, enabled: !src.enabled })}
            >
              <Path d={src.enabled ? P.eyeOn : P.eyeOff} size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              aria-label={`${src.locked ? "Unlock" : "Lock"} ${src.name}`}
              aria-pressed={src.locked}
              style={{ color: src.locked ? "var(--amber)" : "var(--faint)" }}
              onClick={() => void act("source-lock", { id: src.id, locked: !src.locked })}
            >
              <Path d={src.locked ? P.lock : P.unlock} size={14} />
            </button>
            <button type="button" className="icon-btn small" aria-label={`Move ${src.name} up`} disabled={i === 0} onClick={() => void act("source-move", { id: src.id, direction: "up" })}>
              <Path d={P.up} size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              aria-label={`Move ${src.name} down`}
              disabled={i === shown.length - 1}
              onClick={() => void act("source-move", { id: src.id, direction: "down" })}
            >
              <Path d={P.down} size={14} />
            </button>
            {src.kind !== "scene" && src.kind !== "group" ? (
              <button type="button" className="icon-btn small" aria-label={`Settings of ${src.name}`} onClick={() => onSettings(src.name)}>
                <Path d={P.gear} size={14} />
              </button>
            ) : null}
            <button type="button" className="icon-btn small" aria-label={`Remove ${src.name} from this scene`} onClick={() => onRemove(src)}>
              <Path d={P.trash} size={14} />
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
