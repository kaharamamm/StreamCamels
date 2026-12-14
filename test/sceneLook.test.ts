import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { SettingsStore } from "../src/settings/settings.js";

describe("scene screens' own look", () => {
  it("starts as the screens were and keeps each screen's choices apart", () => {
    const settings = new SettingsStore(openDatabase(":memory:"));
    const { screens } = settings.get().overlays.scenes;
    expect(screens.starting).toMatchObject({ background: "design", countdown: "l", nowPlaying: false, goal: true, chat: true, latest: true, footer: true });
    expect(screens.brb).toMatchObject({ nowPlaying: true, goal: false });
    expect(screens.ending).toMatchObject({ nowPlaying: false, goal: false });

    const scenes = settings.get().overlays.scenes;
    settings.update("overlays", {
      scenes: { ...scenes, screens: { ...scenes.screens, brb: { ...scenes.screens.brb, background: "picture", file: "media-1.jpg", darken: 60, countdown: "s", chat: false } } },
    });
    const after = settings.get().overlays.scenes.screens;
    expect(after.brb).toMatchObject({ background: "picture", file: "media-1.jpg", darken: 60, countdown: "s", chat: false });
    expect(after.starting).toEqual(screens.starting);
  });

  it("refuses a background file that is not one of the streamer's uploads", () => {
    const settings = new SettingsStore(openDatabase(":memory:"));
    const scenes = settings.get().overlays.scenes;
    expect(() => settings.update("overlays", { scenes: { ...scenes, screens: { ...scenes.screens, starting: { ...scenes.screens.starting, file: "../camelbot.db" } } } })).toThrow();
    expect(() => settings.update("overlays", { scenes: { ...scenes, screens: { ...scenes.screens, starting: { ...scenes.screens.starting, darken: 95 } } } })).toThrow();
  });
});
