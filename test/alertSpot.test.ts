import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { SettingsStore } from "../src/settings/settings.js";

describe("where alerts show, the streamer's own", () => {
  it("keeps the design's place and size until the streamer sets one", () => {
    const settings = new SettingsStore(openDatabase(":memory:"));
    expect(settings.get().overlays.alertSpot).toEqual({ place: null, x: 0.5, y: 0.15, size: null });
    settings.update("overlays", { alertSpot: { place: "free", x: 0.74, y: 0.78, size: 0.7 } });
    expect(settings.get().overlays.alertSpot).toEqual({ place: "free", x: 0.74, y: 0.78, size: 0.7 });
    settings.update("overlays", { alertSpot: { place: "bottom-left", x: 0.74, y: 0.78, size: null } });
    expect(settings.get().overlays.alertSpot.place).toBe("bottom-left");
  });

  it("refuses a spot off the screen or a size out of range", () => {
    const settings = new SettingsStore(openDatabase(":memory:"));
    expect(() => settings.update("overlays", { alertSpot: { place: "free", x: 1.4, y: 0.5, size: null } })).toThrow();
    expect(() => settings.update("overlays", { alertSpot: { place: "free", x: 0.5, y: 0.5, size: 3 } })).toThrow();
    expect(() => settings.update("overlays", { alertSpot: { place: "somewhere" as "top", x: 0.5, y: 0.5, size: null } })).toThrow();
  });
});
