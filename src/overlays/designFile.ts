import { extname } from "node:path";
import { designSchema, MEDIA_FILE, type Design } from "./designs.js";

/**
 * A design saved as one file (owner, 14 Dec 2026: share designs): its settings and the pictures, videos and sounds
 * its alerts use, so another streamer drops it on their Design list. Reading one only takes settings and media files:
 * the design goes through the same check as a design saved in the panel, and every file gets a new name of ours.
 */
export const DESIGN_FILE_FORMAT = "streamcamels-design";
export const DESIGN_FILE_EXT = ".streamcamels";
const VERSION = 1;
/** A sound in the sounds folder that a design can use (not the scene screens' music, not a draft). */
export const DESIGN_SOUND = /^[a-z_]+-\d+\.(mp3|wav|ogg|m4a|webm)$/;
const MAX_MEDIA = 30 * 1024 * 1024;
const MAX_SOUND = 5 * 1024 * 1024;
/** All of a design's files together; the panel's upload limit is a little above this, for base64. */
export const MAX_DESIGN_BYTES = 150 * 1024 * 1024;

export interface DesignFile {
  format: typeof DESIGN_FILE_FORMAT;
  version: number;
  design: Design;
  files: Record<string, string>;
}

/** The pictures, videos and sounds a design uses (sound files only: StreamCamels' own and "none" travel by name). */
export function filesOf(design: Design): { media: string[]; sounds: string[] } {
  const media = new Set<string>();
  const sounds = new Set<string>();
  for (const list of Object.values(design.alerts.kinds))
    for (const t of list ?? []) {
      if (t.media) media.add(t.media.file);
      if (t.sound && DESIGN_SOUND.test(t.sound)) sounds.add(t.sound);
    }
  return { media: [...media], sounds: [...sounds] };
}

/** The file for a design; `read` gives a file's bytes, or null when it is gone (the tier then has none). */
export function packDesign(design: Design, read: (kind: "media" | "sound", name: string) => Buffer | null): { text: string; missing: number } {
  const files: Record<string, string> = {};
  let missing = 0;
  const { media, sounds } = filesOf(design);
  for (const [kind, names] of [
    ["media", media],
    ["sound", sounds],
  ] as const)
    for (const name of names) {
      const bytes = read(kind, name);
      if (bytes) files[name] = bytes.toString("base64");
      else missing++;
    }
  const file: DesignFile = { format: DESIGN_FILE_FORMAT, version: VERSION, design, files };
  return { text: JSON.stringify(file), missing };
}

export interface UnpackedDesign {
  design: Design;
  /** The files to write, under their new names. */
  files: Array<{ kind: "media" | "sound"; name: string; bytes: Buffer }>;
}

/**
 * Reads a design file: a new id and a name not yet taken, each file under a new name (`stamp` and up), and the tiers
 * pointing at them. Throws an Error with a sentence for the streamer when the file is not a design or is too big.
 */
export function unpackDesign(text: string, takenNames: readonly string[], stamp: number, newId: string): UnpackedDesign {
  const bad = new Error("This file is not a StreamCamels design, or it is damaged.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw bad;
  }
  if (!raw || typeof raw !== "object") throw bad;
  const f = raw as Partial<DesignFile>;
  if (f.format !== DESIGN_FILE_FORMAT || typeof f.version !== "number") throw bad;
  if (f.version > VERSION) throw new Error("This design was saved by a newer StreamCamels. Update StreamCamels first.");
  if (!f.design || typeof f.design !== "object") throw bad;
  const src = f.files && typeof f.files === "object" ? f.files : {};

  // The files: only names a design can use, each within its size; they get new names so nothing here is replaced.
  const rename = new Map<string, string>();
  const files: UnpackedDesign["files"] = [];
  let total = 0;
  let n = stamp;
  for (const [name, data] of Object.entries(src)) {
    const kind = MEDIA_FILE.test(name) ? "media" : DESIGN_SOUND.test(name) ? "sound" : null;
    if (!kind || typeof data !== "string") continue;
    const bytes = Buffer.from(data, "base64");
    if (!bytes.length || bytes.length > (kind === "media" ? MAX_MEDIA : MAX_SOUND)) continue;
    total += bytes.length;
    if (total > MAX_DESIGN_BYTES) throw new Error("This design's files are too big (over 150 MB together).");
    const fresh = `${kind}-${n++}${extname(name).toLowerCase().replace(".jpeg", ".jpg")}`;
    rename.set(name, fresh);
    files.push({ kind, name: fresh, bytes });
  }

  const base =
    String((f.design as { name?: unknown }).name ?? "Imported design")
      .trim()
      .slice(0, 40) || "Imported design";
  let name = base;
  for (let i = 2; takenNames.includes(name); i++) name = `${base.slice(0, 36)} ${i}`;
  const parsed = designSchema.safeParse({ ...f.design, id: newId, name });
  if (!parsed.success) throw bad;
  const design = parsed.data;
  // Each tier points at its file's new name; a file the design file did not carry is dropped from the tier.
  for (const list of Object.values(design.alerts.kinds))
    for (const t of list ?? []) {
      if (t.media) t.media = rename.has(t.media.file) ? { ...t.media, file: rename.get(t.media.file)! } : null;
      if (t.sound && DESIGN_SOUND.test(t.sound)) t.sound = rename.get(t.sound) ?? null;
    }
  // Only the files a tier uses are written.
  const used = new Set(Object.values(design.alerts.kinds).flatMap((l) => (l ?? []).flatMap((t) => [t.media?.file, t.sound])));
  return { design, files: files.filter((x) => used.has(x.name)) };
}
