import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";
import { atLeast, roleOf } from "../src/core/roles.js";
import { foldTr } from "../src/core/text.js";
import { openDatabase, schemaVersion } from "../src/db/database.js";
import { SecretBox } from "../src/util/secretBox.js";
import { forPronoun } from "../src/brain/pronouns.js";

describe("SecretBox", () => {
  it("round-trips and never stores plain text", () => {
    const box = new SecretBox("a".repeat(40));
    const sealed = box.seal("kick-access-token-123");
    expect(sealed).not.toContain("kick-access-token-123");
    expect(box.open(sealed)).toBe("kick-access-token-123");
  });

  it("rejects tampering and a wrong key", () => {
    const sealed = new SecretBox("a".repeat(40)).seal("secret");
    expect(() => new SecretBox("b".repeat(40)).open(sealed)).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from("other").toString("base64");
    expect(() => new SecretBox("a".repeat(40)).open(parts.join("."))).toThrow();
  });
});

describe("foldTr", () => {
  it("matches Turkish spellings regardless of case and diacritics", () => {
    expect(foldTr("YARDIM")).toBe("yardim");
    expect(foldTr("yardım")).toBe("yardim");
    expect(foldTr("İSTEK")).toBe("istek");
    expect(foldTr("Şarkı")).toBe("sarki");
    expect(foldTr("Göğüs Ölçü")).toBe("gogus olcu");
  });
});

describe("roles", () => {
  const sender = (id: number, ...badges: string[]) => ({
    user_id: id,
    username: "u",
    identity: { badges: badges.map((type) => ({ type, text: type })) },
  });

  it("treats the channel owner as patron and ranks badges", () => {
    expect(roleOf(sender(1), 1)).toBe("patron");
    expect(roleOf(sender(2, "subscriber", "moderator"), 1)).toBe("moderator");
    expect(roleOf(sender(3, "founder"), 1)).toBe("subscriber");
    expect(roleOf(sender(4, "sub_gifter"), 1)).toBe("viewer");
    expect(roleOf({ user_id: 5, username: "x", identity: null }, 1)).toBe("viewer");
  });

  it("compares ranks", () => {
    expect(atLeast("patron", "moderator")).toBe(true);
    expect(atLeast("vip", "moderator")).toBe(false);
  });
});

describe("database", () => {
  it("applies migrations once", () => {
    const db = openDatabase(":memory:");
    expect(schemaVersion(db)).toBe(17);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(["kick_tokens", "kv", "schema_migrations", "viewers", "webhook_events", "stream_recaps", "songs", "playlists", "playlist_songs", "redemptions", "donations", "donation_actions", "sounds", "sound_plays", "events"]),
    );
  });
});

describe("loadConfig", () => {
  it("lists every missing setting", () => {
    try {
      loadConfig({});
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const msg = (err as Error).message;
      expect(msg).toContain("APP_SECRET");
      // The Kick app's keys are optional here: the first-start screen or Settings stores them.
      expect(msg).not.toContain("KICK_CLIENT_ID");
    }
  });

  it("starts without Kick keys and points the redirect at its own port", () => {
    const cfg = loadConfig({ APP_SECRET: "s".repeat(40), PORT: "3100" });
    expect(cfg.kick.clientId).toBe("");
    expect(cfg.kick.clientSecret).toBe("");
    expect(cfg.kick.redirectUri).toBe("http://localhost:3100/callback");
    expect(loadConfig({ APP_SECRET: "s".repeat(40), PORT: "3100", KICK_REDIRECT_URI: "http://localhost:3000/callback" }).kick.redirectUri).toBe(
      "http://localhost:3000/callback",
    );
  });

  it("applies defaults", () => {
    const cfg = loadConfig({ APP_SECRET: "s".repeat(40), KICK_CLIENT_ID: "id", KICK_CLIENT_SECRET: "sec" });
    expect(cfg.port).toBe(3000);
    expect(cfg.publicPort).toBe(3001);
    expect(cfg.kick.channelSlug).toBe("");
    expect(cfg.kick.redirectUri).toBe("http://localhost:3000/callback");
    expect(cfg.ai.model).toBe("claude-opus-5-5");
    expect(cfg.ai.dailyBudgetUsd).toBeUndefined();
  });

  it("treats an empty daily budget as no limit and rejects nonsense", () => {
    const base = { APP_SECRET: "s".repeat(40), KICK_CLIENT_ID: "id", KICK_CLIENT_SECRET: "sec" };
    expect(loadConfig({ ...base, AI_DAILY_BUDGET_USD: "" }).ai.dailyBudgetUsd).toBeUndefined();
    expect(loadConfig({ ...base, AI_DAILY_BUDGET_USD: "2.5" }).ai.dailyBudgetUsd).toBe(2.5);
    expect(() => loadConfig({ ...base, AI_DAILY_BUDGET_USD: "çok" })).toThrow(/AI_DAILY_BUDGET_USD/);
  });
});

describe("he or she (owner, 7 Dec 2026)", () => {
  it("leaves he as it is and turns the bot's own words about the streamer to she", () => {
    const text = 'Answer the King: what he asks, his stream, tell him himself. He is the King; the word "king" in chat stays.';
    expect(forPronoun(text, "he")).toBe(text);
    expect(forPronoun(text, undefined)).toBe(text);
    expect(forPronoun(text, "she")).toBe('Answer the Queen: what she asks, her stream, tell her herself. She is the Queen; the word "king" in chat stays.');
    // Words that only contain he/him/his stay whole.
    expect(forPronoun("the theme, this history, the shepherd", "she")).toBe("the theme, this history, the shepherd");
  });
});
