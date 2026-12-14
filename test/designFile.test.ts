import { describe, expect, it } from "vitest";
import { DESIGN_FILE_FORMAT, filesOf, packDesign, unpackDesign } from "../src/overlays/designFile.js";
import { designSchema } from "../src/overlays/designs.js";

const design = designSchema.parse({
  id: "own-a",
  name: "Mavi saat",
  colors: { accent: "#8fb4ff" },
  alerts: {
    kinds: {
      donation: [{ sound: "builtin:donation" }, { from: 50, media: { file: "media-1.gif", place: "screen" }, sound: "sound-7.mp3" }],
      follow: [{ media: { file: "media-1.gif", place: "tile" }, sound: "none" }],
      sub: [{ sound: "sound-8.mp3" }],
    },
  },
});
const bytes: Record<string, Buffer> = { "media-1.gif": Buffer.from("GIF89a-coin"), "sound-7.mp3": Buffer.from("ID3-ding") };

describe("design files", () => {
  it("lists a design's files once each, not StreamCamels' own sounds", () => {
    expect(filesOf(design)).toEqual({ media: ["media-1.gif"], sounds: ["sound-8.mp3", "sound-7.mp3"] }); // in the kinds' order: follow, sub, …, donation
  });

  it("saves the design with its files and reads it back under new names", () => {
    const { text, missing } = packDesign(design, (_kind, name) => bytes[name] ?? null);
    expect(missing).toBe(1); // sound-8.mp3 is gone from this PC
    expect(JSON.parse(text)).toMatchObject({ format: DESIGN_FILE_FORMAT, version: 1, design: { name: "Mavi saat" } });

    const out = unpackDesign(text, ["Mavi saat"], 5000, "own-new");
    expect(out.design).toMatchObject({ id: "own-new", name: "Mavi saat 2", colors: { accent: "#8fb4ff" } });
    expect(out.files.map((f) => [f.kind, f.name, f.bytes.toString()])).toEqual([
      ["media", "media-5000.gif", "GIF89a-coin"],
      ["sound", "sound-5001.mp3", "ID3-ding"],
    ]);
    const k = out.design.alerts.kinds;
    expect(k.donation?.[1]).toMatchObject({ media: { file: "media-5000.gif", place: "screen" }, sound: "sound-5001.mp3" });
    expect(k.donation?.[0]?.sound).toBe("builtin:donation");
    expect(k.follow?.[0]).toMatchObject({ media: { file: "media-5000.gif" }, sound: "none" });
    expect(k.sub?.[0]?.sound).toBeNull(); // its file was not in the design file
  });

  it("reads only settings and media: other files, names and fields are left out", () => {
    const evil = JSON.stringify({
      format: DESIGN_FILE_FORMAT,
      version: 1,
      design: { ...design, script: "alert(1)", alerts: { ...design.alerts, kinds: { follow: [{ media: { file: "../../camelbot.db", place: "card" } }] } } },
      files: { "../../camelbot.db": "AAAA", "run.exe": "TVqQ", "scene_brb-1.mp3": "AAAA", "media-2.html": "PGh0bWw+" },
    });
    expect(() => unpackDesign(evil, [], 1, "own-x")).toThrow("not a StreamCamels design");
    const extra = JSON.stringify({
      format: DESIGN_FILE_FORMAT,
      version: 1,
      design: { ...design, script: "alert(1)" },
      files: { "run.exe": "TVqQ", "media-2.html": "PGh0bWw+", "media-1.gif": "R0lG" },
    });
    const out = unpackDesign(extra, [], 1, "own-x");
    expect(out.design).not.toHaveProperty("script");
    expect(out.files.map((f) => f.name)).toEqual(["media-1.gif"]);
  });

  it("refuses what is not a design, and designs from a newer StreamCamels", () => {
    expect(() => unpackDesign("not json", [], 1, "own-x")).toThrow("not a StreamCamels design");
    expect(() => unpackDesign(JSON.stringify({ format: "other", version: 1, design }), [], 1, "own-x")).toThrow("not a StreamCamels design");
    expect(() => unpackDesign(JSON.stringify({ format: DESIGN_FILE_FORMAT, version: 9, design }), [], 1, "own-x")).toThrow("newer StreamCamels");
  });
});
