import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useLive } from "../../store";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Item {
  id: number;
  name: string;
  enabled: boolean;
  locked: boolean;
  rotated: boolean;
  box: Box;
}
interface Layout {
  scene: string;
  width: number;
  height: number;
  items: Item[];
}
type Mode = "move" | "nw" | "ne" | "sw" | "se";
interface Drag {
  id: number;
  mode: Mode;
  px: number;
  py: number;
  start: Box;
  moved: boolean;
}

const CORNERS: Mode[] = ["nw", "ne", "sw", "se"];

/**
 * The scene's picture with a box per visible source: drag a box to move it, a corner to resize it (keeping its
 * shape), arrow keys to nudge the selected one (Shift: 10 px). Changes go to OBS as you drag, like moving it in OBS.
 * Edges snap to the canvas edges and centre lines.
 */
export function LayoutEditor({ scene, image }: { scene: string; image: string | null }) {
  const { notify } = useLive();
  const [layout, setLayout] = useState<Layout | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastSent = useRef(0);
  const pending = useRef<{ id: number; box: Box } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(() => {
    if (drag.current) return;
    api<Layout>(`/api/obs/layout?scene=${encodeURIComponent(scene)}`)
      .then((l) => !drag.current && setLayout(l))
      .catch((err: Error) => notify(err.message, true));
  }, [scene, notify]);
  useEffect(() => {
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [load]);

  const send = useCallback(
    (id: number, box: Box, now = false) => {
      pending.current = { id, box };
      const go = () => {
        const p = pending.current;
        if (!p) return;
        pending.current = null;
        lastSent.current = Date.now();
        void api("/api/obs/do/source-place", { method: "POST", body: { scene, id: p.id, ...p.box } }).catch((err: Error) => notify(err.message, true));
      };
      window.clearTimeout(timer.current);
      const wait = now ? 0 : Math.max(0, 100 - (Date.now() - lastSent.current));
      if (wait === 0) go();
      else timer.current = window.setTimeout(go, wait);
    },
    [scene, notify],
  );

  const setBox = (id: number, box: Box) => setLayout((l) => (l ? { ...l, items: l.items.map((i) => (i.id === id ? { ...i, box } : i)) } : l));

  /** Canvas pixels per screen pixel. */
  const scale = () => {
    const r = wrap.current?.getBoundingClientRect();
    return r && layout ? layout.width / r.width : 1;
  };

  const snap = (b: Box): Box => {
    if (!layout) return b;
    const near = 12 * (layout.width / 1920);
    const pick = (start: number, size: number, total: number) => {
      for (const [edge, at] of [
        [start, 0],
        [start + size, total],
        [start + size / 2, total / 2],
      ] as Array<[number, number]>)
        if (Math.abs(edge - at) < near) return start + (at - edge);
      return start;
    };
    return { ...b, x: pick(b.x, b.w, layout.width), y: pick(b.y, b.h, layout.height) };
  };

  const onDown = (e: React.PointerEvent, item: Item, mode: Mode) => {
    e.stopPropagation();
    e.preventDefault();
    setSelected(item.id);
    wrap.current?.focus();
    if (item.locked || (mode !== "move" && item.rotated)) return;
    drag.current = { id: item.id, mode, px: e.clientX, py: e.clientY, start: item.box, moved: false };
    wrap.current?.setPointerCapture(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const k = scale();
    const dx = (e.clientX - d.px) * k;
    const dy = (e.clientY - d.py) * k;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 2 * k) return;
    d.moved = true;
    const s = d.start;
    let b: Box;
    if (d.mode === "move") b = snap({ ...s, x: s.x + dx, y: s.y + dy });
    else {
      // The opposite corner stays; the shape stays.
      const west = d.mode === "nw" || d.mode === "sw";
      const north = d.mode === "nw" || d.mode === "ne";
      const fx = west ? s.x + s.w : s.x;
      const fy = north ? s.y + s.h : s.y;
      const px = (west ? s.x : s.x + s.w) + dx;
      const py = (north ? s.y : s.y + s.h) + dy;
      const f = Math.max(16 / Math.max(1, s.w), Math.abs(px - fx) / Math.max(1, s.w), Math.abs(py - fy) / Math.max(1, s.h));
      const w = s.w * f;
      const h = s.h * f;
      b = { x: west ? fx - w : fx, y: north ? fy - h : fy, w, h };
    }
    setBox(d.id, b);
    send(d.id, b);
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      // The last place may still be waiting for the throttle: send it now, then read back what OBS did.
      const p = pending.current;
      if (p) send(p.id, p.box, true);
      window.setTimeout(load, 400);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    const item = layout?.items.find((i) => i.id === selected);
    if (!item || item.locked) return;
    const step = e.shiftKey ? 10 : 1;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = move[e.key];
    if (!m) return;
    e.preventDefault();
    const b = { ...item.box, x: item.box.x + m[0], y: item.box.y + m[1] };
    setBox(item.id, b);
    send(item.id, b);
  };

  const pct = (n: number, of: number) => `${(n / of) * 100}%`;
  const sel = layout?.items.find((i) => i.id === selected) ?? null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div
        ref={wrap}
        className="layout-edit"
        tabIndex={0}
        role="application"
        aria-label={`Move the sources of ${scene}`}
        style={{ aspectRatio: layout ? `${layout.width} / ${layout.height}` : "16 / 9" }}
        onPointerDown={() => setSelected(null)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
      >
        {image ? <img src={image} alt="" draggable={false} /> : null}
        {layout
          ? layout.items
              .filter((i) => i.enabled && i.box.w > 0 && i.box.h > 0)
              .slice()
              .reverse()
              .map((i) => (
                <div
                  key={i.id}
                  className={`layout-box${i.id === selected ? " sel" : ""}${i.locked ? " locked" : ""}`}
                  style={{ left: pct(i.box.x, layout.width), top: pct(i.box.y, layout.height), width: pct(i.box.w, layout.width), height: pct(i.box.h, layout.height) }}
                  onPointerDown={(e) => onDown(e, i, "move")}
                >
                  {/* Full-screen locked layers (game capture, alerts) would only cover the others' names. */}
                  {i.locked && i.box.w >= layout.width * 0.9 && i.box.h >= layout.height * 0.9 ? null : (
                    <span className="layout-name">
                      {i.name}
                      {i.locked ? " · locked" : ""}
                    </span>
                  )}
                  {i.id === selected && !i.locked && !i.rotated ? CORNERS.map((c) => <span key={c} className={`layout-handle ${c}`} onPointerDown={(e) => onDown(e, i, c)} />) : null}
                </div>
              ))
          : null}
      </div>
      <span className="faint" style={{ fontSize: 12 }}>
        {sel
          ? `${sel.name}: ${Math.round(sel.box.w)}×${Math.round(sel.box.h)} at ${Math.round(sel.box.x)}, ${Math.round(sel.box.y)}${sel.rotated ? " · rotated, so it only moves" : ""} · arrow keys nudge it (Shift: 10 px)`
          : "Drag a source to move it, a corner to resize it. Changes show on stream at once. Locked sources (dashed) stay put; unlock them in the list below."}
      </span>
    </div>
  );
}
