import type { Design } from "./designs.js";

/** The info strip's height under the camera (panel/src/overlay/overlay.css .cam-strip). */
export const CAMERA_STRIP = 64;

/** The Kaharamamm look's own shadow under every box (panel/src/overlay/overlay.css --sc-shadow). */
export const LOOK_SHADOW = 4;

/**
 * The camera frame's sizes as OBS draws them: the frame's width around the camera and its shadow (the design's own
 * when not set: Kaharamamm has a hard shadow in its main colour). The browser source is the camera plus these, so the
 * page and the OBS source agree.
 */
export function cameraFrameSize(thickness: number, shadow: number | null, design: Pick<Design, "look">): { thickness: number; shadow: number } {
  return { thickness, shadow: shadow ?? (design.look === "kaharamamm" ? LOOK_SHADOW : 0) };
}

/** The browser source around a camera box: the frame on every side, the shadow right and down, the strip under it. */
export function cameraFrameBox(cam: { x: number; y: number; w: number; h: number }, size: { thickness: number; shadow: number }): { x: number; y: number; width: number; height: number } {
  const t = size.thickness;
  return {
    x: Math.round(cam.x - t),
    y: Math.round(cam.y - t),
    width: Math.max(64, Math.round(cam.w + 2 * t + size.shadow)),
    height: Math.max(64, Math.round(cam.h + 2 * t + size.shadow + CAMERA_STRIP)),
  };
}
