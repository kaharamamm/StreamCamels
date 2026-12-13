import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CamelBot } from "../src/app.js";
import { silentLogger } from "../src/logger.js";
import { loadDesignPack, NO_PACK } from "../src/overlays/designPack.js";
import { activeDesign } from "../src/overlays/designs.js";
import { FakeFetch, testConfig } from "./helpers.js";

// The owner's own designs and their pictures stay on his PC (owner, 13 Dec 2026: "they are just for me").
let dirs: string[] = [];
let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
  bots = [];
});

function pack(room = false): string {
  const shared = mkdtempSync(join(tmpdir(), "camelbot-pack-"));
  dirs.push(shared);
  const dir = join(shared, "design-pack");
  mkdirSync(join(dir, "overlay-art", "kaharamamm"), { recursive: true });
  writeFileSync(join(dir, "overlay-art", "kaharamamm", "pose-follow.webp"), "RIFF");
  if (room) mkdirSync(join(dir, "scene-art", "noir"), { recursive: true });
  const kaharamamm = { id: "kaharamamm", name: "Kaharamamm", look: "kaharamamm", scene: "noir", colors: { accent: "#e4322b" }, radius: 0 };
  // A broken entry is skipped and StreamCamels' own design cannot be replaced from a pack.
  writeFileSync(join(dir, "designs.json"), JSON.stringify([kaharamamm, { id: "Bad id!" }, { id: "streamcamels", name: "Fake" }]));
  return shared;
}

describe("design pack", () => {
  it("is nothing on a PC without one", () => {
    expect(loadDesignPack(join(tmpdir(), "no-such-camelbot-pack"))).toEqual(NO_PACK);
    expect(activeDesign("kaharamamm", [])).toMatchObject({ id: "streamcamels", look: "control-room", scene: "plain" });
  });

  it("offers its designs and only the card styles and rooms it has pictures for", () => {
    const p = loadDesignPack(join(pack(), "design-pack"));
    expect(p.designs.map((d) => d.id)).toEqual(["kaharamamm"]);
    expect(p.looks).toEqual(["control-room", "kaharamamm"]);
    expect(p.rooms).toEqual(["plain"]);
    // No room pictures: the design keeps its cards and the scene screens stay plain.
    expect(activeDesign("kaharamamm", [], p)).toMatchObject({ id: "kaharamamm", look: "kaharamamm", scene: "plain", radius: 0 });
    expect(activeDesign("streamcamels", [], p).name).toBe("StreamCamels");
    expect(loadDesignPack(join(pack(true), "design-pack")).rooms).toEqual(["plain", "noir"]);
  });

  it("serves its pictures to the overlay pages and its designs to the panel", async () => {
    const shared = pack(true);
    const bot = new CamelBot({ ...testConfig(), sharedDir: shared }, { log: silentLogger(), fetchImpl: new FakeFetch().fetch, dbFile: ":memory:", chatGapMs: 0, obs: false });
    bots.push(bot);
    const get = (url: string) => bot.privateServer.inject({ method: "GET", url, headers: { host: "localhost:3000", "x-camelbot": "panel" } });
    expect((await get("/design-pack/overlay-art/kaharamamm/pose-follow.webp")).statusCode).toBe(200);
    expect((await get("/design-pack/designs.json")).statusCode).toBe(404);
    expect((await get("/api/overlay/pack")).json()).toMatchObject({ designs: [{ id: "kaharamamm" }], looks: ["control-room", "kaharamamm"], rooms: ["plain", "noir"] });
  });
});
