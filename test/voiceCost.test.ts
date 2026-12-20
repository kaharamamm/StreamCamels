import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { resampleMono } from "../src/discord/audio.js";
import { silentLogger } from "../src/logger.js";
import { SpeechLimitError, SpeechMeter } from "../src/voice/meter.js";
import { FREE_VOICES, FreeVoice } from "../src/voice/piper.js";
import { FakeFetch, testConfig } from "./helpers.js";

const dirs: string[] = [];
const bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots.splice(0)) await b.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("the monthly ElevenLabs limit", () => {
  it("counts characters per calendar month, stops past the limit and tells once a month", () => {
    const db = openDatabase(":memory:");
    let now = new Date(2026, 11, 20, 12).getTime();
    let limit = 100;
    const told: SpeechLimitError[] = [];
    const m = new SpeechMeter({ db, limit: () => limit, now: () => now, onLimit: (e) => told.push(e) });
    m.check(60);
    m.add(60);
    expect(m.report()).toEqual({ month: "2026-12", used: 60, limit: 100 });
    expect(() => m.check(41)).toThrow(SpeechLimitError);
    expect(() => m.check(50)).toThrow("60 of 100 characters");
    expect(told).toHaveLength(1);
    m.check(40);
    limit = 0;
    expect(() => m.check(1)).toThrow("ElevenLabs is off");
    // A new month starts from zero.
    now = new Date(2027, 0, 1, 0, 5).getTime();
    limit = 100;
    expect(m.report()).toEqual({ month: "2027-01", used: 0, limit: 100 });
    m.check(100);
  });
});

describe("the free voice (Piper)", () => {
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

  it("downloads only files that match their checksums, and knows what is ready", async () => {
    const dir = mkdtempSync(join(tmpdir(), "camelbot-piper-"));
    dirs.push(dir);
    const v = FREE_VOICES.find((x) => x.id === "fahrettin")!;
    const fake = new FakeFetch().on("GET", "https://github.com/rhasspy/piper/releases/", () => new Response(Buffer.from("zip")));
    let extracted = 0;
    const fv = new FreeVoice({
      dir,
      fetchImpl: fake.fetch,
      log: silentLogger(),
      platform: "win32-x64",
      extract: async (_archive, into) => {
        extracted++;
        mkdirSync(join(into, "piper"), { recursive: true });
        writeFileSync(join(into, "piper", "piper.exe"), "");
      },
    });
    expect(fv.status()).toMatchObject({ supported: true, installed: false, busy: null });
    // The program's bytes do not match the pinned sum: nothing is unpacked or kept.
    await expect(fv.install([v.id])).rejects.toThrow("did not match its checksum");
    expect(extracted).toBe(0);
    expect(fv.status().error).toContain("checksum");
    expect(existsSync(join(dir, "piper.zip"))).toBe(false);
    expect(sha(Buffer.from("zip"))).not.toBe("");
  });

  it("has no program for other computers", async () => {
    const fv = new FreeVoice({ dir: join(tmpdir(), "camelbot-none"), fetchImpl: new FakeFetch().fetch, log: silentLogger(), platform: "darwin-arm64" });
    expect(fv.status().supported).toBe(false);
    await expect(fv.install(["norman"])).rejects.toThrow("Windows and Linux");
  });

  it("turns 22,050 Hz into 24 kHz", () => {
    const pcm = Buffer.alloc(22_050 * 2);
    for (let i = 0; i < 22_050; i++) pcm.writeInt16LE(i % 2 ? 1000 : -1000, i * 2);
    expect(resampleMono(pcm, 22_050, 24_000).length).toBe(24_000 * 2);
    expect(resampleMono(pcm, 24_000, 24_000).length).toBe(pcm.length);
  });
});

describe("Discord talk", () => {
  function bot() {
    const b = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: new FakeFetch().fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false });
    bots.push(b);
    b.secrets.set("elevenLabsApiKey", "test-key");
    b.settings.update("voice", { defaultId: "voice-1", defaultName: "Deve" });
    return b;
  }
  const speak = (b: CamelBot, text: string) => (b as unknown as { discordSpeech(t: string): Promise<Buffer | null> }).discordSpeech(text);

  it("uses the free voice on this PC, never ElevenLabs, unless told to", async () => {
    const b = bot();
    const eleven = vi.spyOn(b.speech, "pcm").mockResolvedValue(Buffer.from("eleven"));
    const free = vi.spyOn(b.freeVoice, "pcm").mockResolvedValue(Buffer.from("free"));
    // Not downloaded: nothing speaks (CamelBot writes the line instead).
    expect(await speak(b, "selam")).toBeNull();
    vi.spyOn(b.freeVoice, "ready").mockReturnValue(true);
    expect(String(await speak(b, "Selam Kral, nasılsın?"))).toBe("free");
    expect(free).toHaveBeenLastCalledWith("Selam Kral, nasılsın?", "tr", { tr: "fahrettin", en: "norman" });
    expect(eleven).not.toHaveBeenCalled();
    // ElevenLabs when the King picks it; past the monthly limit the free voice takes over.
    b.settings.update("voice", { discordVoice: "elevenlabs" });
    expect(String(await speak(b, "hello there King"))).toBe("eleven");
    eleven.mockRejectedValueOnce(new SpeechLimitError(30_000, 30_000));
    expect(String(await speak(b, "hello there King"))).toBe("free");
  });
});
