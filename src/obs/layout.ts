/**
 * Where a scene item sits on the OBS canvas, from its transform (obs-websocket's GetSceneItemTransform), and the
 * transform for a new place or size. OBS stores a position for an anchor point (the alignment: OBS_ALIGN_LEFT 1,
 * RIGHT 2, TOP 4, BOTTOM 8, centre when neither), a scale, and either the scaled source or a bounding box.
 * Rotated items are moved but not resized here (their box is drawn unrotated).
 */

export interface ItemTransform {
  positionX: number;
  positionY: number;
  alignment: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  sourceWidth: number;
  sourceHeight: number;
  boundsType: string;
  boundsWidth: number;
  boundsHeight: number;
  cropLeft: number;
  cropRight: number;
  cropTop: number;
  cropBottom: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LEFT = 1;
const RIGHT = 2;
const TOP = 4;
const BOTTOM = 8;

/** How far into the box the anchor sits, 0 (left/top) to 1 (right/bottom). */
export function anchorOf(alignment: number): { ax: number; ay: number } {
  return {
    ax: alignment & LEFT ? 0 : alignment & RIGHT ? 1 : 0.5,
    ay: alignment & TOP ? 0 : alignment & BOTTOM ? 1 : 0.5,
  };
}

const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** Reads obs-websocket's transform object, filling what is missing. */
export function readTransform(raw: Record<string, unknown>): ItemTransform {
  return {
    positionX: num(raw.positionX),
    positionY: num(raw.positionY),
    alignment: num(raw.alignment, 5),
    rotation: num(raw.rotation),
    scaleX: num(raw.scaleX, 1),
    scaleY: num(raw.scaleY, 1),
    sourceWidth: num(raw.sourceWidth),
    sourceHeight: num(raw.sourceHeight),
    boundsType: typeof raw.boundsType === "string" ? raw.boundsType : "OBS_BOUNDS_NONE",
    boundsWidth: num(raw.boundsWidth),
    boundsHeight: num(raw.boundsHeight),
    cropLeft: num(raw.cropLeft),
    cropRight: num(raw.cropRight),
    cropTop: num(raw.cropTop),
    cropBottom: num(raw.cropBottom),
  };
}

/** The item's box on the canvas (before rotation). */
export function boxOf(t: ItemTransform): Box {
  const bounded = t.boundsType !== "OBS_BOUNDS_NONE";
  const w = bounded ? t.boundsWidth : Math.max(0, t.sourceWidth - t.cropLeft - t.cropRight) * Math.abs(t.scaleX);
  const h = bounded ? t.boundsHeight : Math.max(0, t.sourceHeight - t.cropTop - t.cropBottom) * Math.abs(t.scaleY);
  const { ax, ay } = anchorOf(t.alignment);
  return { x: t.positionX - ax * w, y: t.positionY - ay * h, w, h };
}

/**
 * The transform fields that put the item in `to` (canvas pixels). A different size scales the item (or its bounding
 * box) evenly by the width; crop, rotation and alignment stay as they are.
 */
export function placeTo(t: ItemTransform, to: Box): Record<string, number> {
  const cur = boxOf(t);
  const { ax, ay } = anchorOf(t.alignment);
  const out: Record<string, number> = {};
  const resized = cur.w > 0 && Math.abs(to.w - cur.w) > 0.5;
  let w = cur.w;
  let h = cur.h;
  if (resized) {
    const k = to.w / cur.w;
    w = cur.w * k;
    h = cur.h * k;
    if (t.boundsType !== "OBS_BOUNDS_NONE") {
      out.boundsWidth = round2(t.boundsWidth * k);
      out.boundsHeight = round2(t.boundsHeight * k);
    } else {
      out.scaleX = round4(t.scaleX * k);
      out.scaleY = round4(t.scaleY * k);
    }
  }
  out.positionX = round2(to.x + ax * w);
  out.positionY = round2(to.y + ay * h);
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
