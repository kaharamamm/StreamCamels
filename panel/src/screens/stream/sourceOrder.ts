/** The maths of dragging sources into order (SourceList.tsx). No imports, so the server's tests can load it. */

/**
 * Where a dragged row would land: a row it passes moves out of the way once the dragged row's leading edge (its top
 * going up, its bottom going down) is past that row's middle.
 */
export function dropPosition(tops: number[], heights: number[], from: number, dy: number): number {
  const top = tops[from]! + dy;
  const bottom = top + heights[from]!;
  let to = 0;
  for (let i = 0; i < tops.length; i++) if (i !== from && tops[i]! + heights[i]! / 2 < (i < from ? top : bottom)) to++;
  return to;
}

/** A list position (0 = top, drawn over everything) as OBS's scene item index (0 = bottom). */
export const obsIndex = (position: number, count: number): number => Math.max(0, count - 1 - position);
