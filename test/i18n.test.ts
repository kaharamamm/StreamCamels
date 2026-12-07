import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { AiRouter } from "../src/ai/router.js";
import { migrate } from "../src/db/database.js";
import { ChatLines } from "../src/i18n/chatLines.js";
import { EN } from "../src/i18n/en.js";
import { builtinLines, english, listText, ownerWords, t, useLines, type LineKey } from "../src/i18n/i18n.js";
import { TR } from "../src/i18n/tr.js";
import { silentLogger } from "../src/logger.js";
import { buildSystemPrompt } from "../src/brain/persona.js";
import { failText } from "../src/plugins/songs.js";
import { SettingsStore } from "../src/settings/settings.js";

const marks = (line: string | readonly string[]) => new Set((typeof line === "string" ? [line] : line).join(" ").match(/\{\w+\}/g) ?? []);

function store(language: string) {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const settings = new SettingsStore(db);
  settings.update("bot", { language, name: "DeveBot" });
  return { db, settings, lines: new ChatLines(db, settings, () => 1_000) };
}

/** An AI that "translates" by tagging each English line, and drops a mark from one line on purpose. */
function fakeAi(calls: string[]): AiRouter {
  return {
    async generate(req: { input: string }) {
      calls.push(req.input);
      const asked = JSON.parse(req.input.slice(req.input.indexOf("\n") + 1)) as Record<string, string | string[]>;
      const lines = Object.fromEntries(
        Object.entries(asked).map(([k, v]) => [k, k === "fun.roll.high" ? "Glück gehabt." : Array.isArray(v) ? v.map((x) => `DE ${x}`) : `DE ${v}`]),
      );
      return { data: { lines } };
    },
  } as unknown as AiRouter;
}

afterEach(() => useLines(builtinLines("tr")));

describe("chat language", () => {
  it("has a hand-written Turkish line for every English one, with marks the code fills", () => {
    for (const key of Object.keys(EN) as LineKey[]) {
      const tr = TR[key];
      expect(tr, key).toBeDefined();
      if (Array.isArray(EN[key])) expect(Array.isArray(tr), `${key} keeps its variants`).toBe(true);
      // Each language may leave a mark out, but neither may use one that neither of them has (nothing would fill it).
      const both = new Set([...marks(EN[key]), ...marks(tr), "{bot}"]);
      for (const m of marks(tr)) expect(both.has(m), `${key} ${m}`).toBe(true);
    }
  });

  it("speaks English in an English channel: lines, owner words, lists, capitals and the bot's name", () => {
    useLines(builtinLines("en"));
    expect(t("fun.coin", undefined, () => 0.9)).toBe("Heads.");
    expect(ownerWords({ ownerAddress: "", ownerTitle: "" })).toEqual({ address: "boss", title: "the boss" });
    expect(ownerWords({ ownerAddress: "Sire", ownerTitle: "the Sultan" })).toEqual({ address: "Sire", title: "the Sultan" });
    expect(listText(["@a", "@b", "@c"])).toBe("@a, @b and @c");
    // A line that starts with the owner's words starts its sentence with a capital; a username keeps its own case.
    expect(t("brain.aiDown", { address: "boss" })).toMatch(/^Boss, the AI/);
    expect(t("king.describe.ban", { name: "ali" })).toBe("ali gets banned");
    expect(t("custom.taken", { name: "hi" })).toBe("!hi is one of CamelBot's own commands, pick another name.");
    expect(failText("full", { maxMinutes: 8, perUser: 2, queueMax: 20 })).toBe("the queue is full (20 songs). Wait a bit.");
  });

  it("keeps the panel in English whatever the chat speaks", () => {
    expect(t("songs.fail.off")).toBe("şarkı istekleri şu an kapalı.");
    expect(english("songs.fail.off")).toBe("song requests are off right now.");
    expect(failText("off", { maxMinutes: 8, perUser: 2, queueMax: 20 }, english)).toBe("song requests are off right now.");
  });

  it("lets the King change a line, keeps its marks, and puts the written one back", () => {
    const { lines } = store("tr");
    useLines(lines);
    expect(t("custom.taken", { name: "x" })).toBe("!x zaten DeveBot'un kendi komutu, başka isim seç.");
    lines.set("tr", "info.uptime", "Yayın {time} oldu açılalı.");
    expect(t("info.uptime", { time: "2 saat" })).toBe("Yayın 2 saat oldu açılalı.");
    expect(lines.list("tr").find((l) => l.key === "info.uptime")?.origin).toBe("you");
    expect(() => lines.set("tr", "info.uptime", "Yayın açık.")).toThrow(/\{time\}/);
    expect(() => lines.set("tr", "info.uptime", "Yayın {time} {who} açık.")).toThrow(/\{who\}/);
    // Turkish uses {title} in a thanks line English leaves out: the King may keep it.
    lines.set("tr", "thanks.kicks.one", ["{names} {n} KICKs yolladı, {title} sevindi."]);
    lines.set("tr", "info.uptime", null);
    expect(t("info.uptime", { time: "2 saat" })).toBe("Yayın 2 saatdır açık.");
  });

  it("gives the AI character the chat language, the channel facts and the viewer's own language", () => {
    const de = buildSystemPrompt("CamelBot", "kanal", { address: "Chef", title: "der Chef" }, { language: "de", about: "", yes: "ja" });
    expect(de).toContain("You live in a German Kick chat. Always write in natural, modern German chat language");
    expect(de).toContain("answer that person in their language");
    expect(de).toContain('asks him for "ja" itself');
    expect(de).not.toContain("Ankara");
    expect(de).not.toContain("Atatürk");
    expect(de).toContain("TONE EXAMPLES (in English here; you write in German)");
    // The owner's Turkish channel keeps its facts and its own examples.
    const tr = buildSystemPrompt("CamelBot", "kanal");
    expect(tr).toContain("You live in a Turkish Kick chat.");
    expect(tr).toContain("from Ankara, Turkey");
    expect(tr).toContain("Senden hızlı düşünen bir deveyim");
  });

  it("has the AI translate another language once, in batches, keeping every mark", async () => {
    const { lines } = store("de");
    useLines(lines);
    expect(lines.missing("de")).toBe(Object.keys(EN).length);
    // Before the translation a German chat reads English.
    expect(t("status.ready")).toBe("ready");
    const calls: string[] = [];
    const written = await lines.translate("de", fakeAi(calls), silentLogger());
    expect(calls.length).toBe(Math.ceil(Object.keys(EN).length / 60));
    expect(t("status.ready")).toBe("DE ready");
    expect(t("fun.coin", undefined, () => 0)).toBe("DE Tails.");
    // The line that lost its {n} stays English, and counts as missing.
    expect(written).toBe(Object.keys(EN).length - 1);
    expect(t("fun.roll.high", { n: 6 })).toBe("6. Lucky, I'm surprised.");
    expect(lines.missing("de")).toBe(1);
    // Turkish and English are written by hand: nothing to translate.
    expect(await lines.translate("tr", fakeAi(calls), silentLogger())).toBe(0);
  });
});
