/** Where the window opens: the place it had, as long as that place can still be reached. */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How much of the title bar must show on a screen, so the window can be grabbed and moved. */
const GRAB_WIDTH = 120;
const GRAB_HEIGHT = 34;

/**
 * The saved place when its title bar shows on one of the screens there are now (`areas`: their work areas); null when
 * it does not (a screen was unplugged, turned or moved), and the window then opens in the middle of the main screen.
 */
export function placeOnScreen(saved: { x?: number; y?: number; width: number; height: number } | undefined, areas: Box[]): { x: number; y: number } | null {
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return null;
  const x = saved.x!;
  const y = saved.y!;
  const seen = areas.some((a) => {
    const across = Math.min(x + saved.width, a.x + a.width) - Math.max(x, a.x);
    const down = Math.min(y + GRAB_HEIGHT, a.y + a.height) - Math.max(y, a.y);
    return across >= GRAB_WIDTH && down >= GRAB_HEIGHT / 2;
  });
  return seen ? { x, y } : null;
}
