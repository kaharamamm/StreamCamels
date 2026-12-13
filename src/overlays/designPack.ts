import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { designSchema, LOOKS, SCENE_ROOMS, type Design } from "./designs.js";

/**
 * A private design pack (owner, 13 Dec 2026: "do not show our special created alerts, scenes etc to all the users, they
 * are just for me"): designs and their pictures kept in one PC's data folder, never in the repo or the installer.
 *
 *   <shared data folder>/design-pack/designs.json        designs, read only in the panel like StreamCamels' own
 *   <shared data folder>/design-pack/overlay-art/<look>/ the pictures a card style needs (served at /design-pack/...)
 *   <shared data folder>/design-pack/scene-art/<room>/   the pictures a scene room needs
 *
 * A card style or room whose pictures are missing is not offered, and a design asking for one falls back to Control
 * Room or the plain screens, so a copy without the pack never shows an empty card.
 */
export interface DesignPack {
  /** The folder served at /design-pack/, or null when this PC has no pack. */
  dir: string | null;
  designs: Design[];
  looks: string[];
  rooms: string[];
}

export const NO_PACK: DesignPack = { dir: null, designs: [], looks: ["control-room"], rooms: ["plain"] };

export function loadDesignPack(dir: string): DesignPack {
  if (!existsSync(dir)) return NO_PACK;
  const looks = LOOKS.filter((l) => l === "control-room" || existsSync(join(dir, "overlay-art", l)));
  const rooms = SCENE_ROOMS.filter((r) => r === "plain" || existsSync(join(dir, "scene-art", r)));
  let designs: Design[] = [];
  const file = join(dir, "designs.json");
  if (existsSync(file)) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
      designs = (Array.isArray(raw) ? raw : [])
        .map((d) => designSchema.safeParse(d))
        .flatMap((r) => (r.success ? [r.data] : []))
        .filter((d) => d.id !== "streamcamels");
    } catch {
      designs = [];
    }
  }
  return { dir, designs, looks, rooms };
}

/** A design drawn only with what this PC has: a missing card style or room becomes Control Room or plain. */
export function withinPack(d: Design, pack: DesignPack): Design {
  const look = pack.looks.includes(d.look) ? d.look : "control-room";
  const scene = pack.rooms.includes(d.scene) ? d.scene : "plain";
  return look === d.look && scene === d.scene ? d : { ...d, look, scene };
}
