import { describe, expect, it, vi } from "vitest";
import { CommandRegistry, parseCommand, type Plugin } from "../src/core/commands.js";
import { silentLogger } from "../src/logger.js";
import { corePlugin } from "../src/plugins/core.js";
import { chatMessage } from "./helpers.js";

function io() {
  return { reply: vi.fn(async (_t: string) => {}), say: vi.fn(async (_t: string) => {}) };
}

describe("parseCommand", () => {
  it("parses names and arguments", () => {
    expect(parseCommand("!Başlık Yeni yayın  başlığı")).toEqual({
      key: "baslik",
      args: ["Yeni", "yayın", "başlığı"],
      argText: "Yeni yayın  başlığı",
    });
    expect(parseCommand("merhaba !ping")).toBeUndefined();
    expect(parseCommand("!")).toBeUndefined();
  });
});

describe("CommandRegistry", () => {
  it("matches Turkish aliases case- and diacritic-insensitively", async () => {
    const reg = new CommandRegistry(silentLogger());
    reg.register(corePlugin);
    for (const content of ["!YARDIM", "!yardım", "!yardim", "!Komutlar"]) {
      const out = io();
      expect(await reg.dispatch(chatMessage({ content, senderId: 1001 }), "patron", out)).toBe("ran");
      expect(out.reply).toHaveBeenCalledWith(expect.stringContaining("!ping"));
    }
  });

  it("answers the patron professionally and others with an edge", async () => {
    const reg = new CommandRegistry(silentLogger());
    reg.register(corePlugin);
    const boss = io();
    await reg.dispatch(chatMessage({ content: "!ping" }), "patron", boss);
    expect(boss.reply.mock.calls[0]?.[0]).toBe("Buradayım Kralım. Tüm sistemler çalışıyor.");
    const viewer = io();
    await reg.dispatch(chatMessage({ content: "!ping" }), "viewer", viewer);
    expect(viewer.reply.mock.calls[0]?.[0]).toMatch(/Pong/);
  });

  it("enforces roles and cooldowns, but never limits the patron", async () => {
    let now = 1_000_000;
    const reg = new CommandRegistry(silentLogger(), () => now);
    const run = vi.fn();
    const plugin: Plugin = {
      name: "t",
      commands: [
        { name: "modonly", description: "", minRole: "moderator", run },
        { name: "slow", description: "", cooldownSeconds: 10, run },
      ],
    };
    reg.register(plugin);

    expect(await reg.dispatch(chatMessage({ content: "!modonly" }), "vip", io())).toBe("forbidden");
    expect(await reg.dispatch(chatMessage({ content: "!modonly" }), "moderator", io())).toBe("ran");

    expect(await reg.dispatch(chatMessage({ content: "!slow" }), "viewer", io())).toBe("ran");
    expect(await reg.dispatch(chatMessage({ content: "!slow", senderId: 3 }), "viewer", io())).toBe("cooldown");
    expect(await reg.dispatch(chatMessage({ content: "!slow", senderId: 1001 }), "patron", io())).toBe("ran");
    now += 10_000;
    expect(await reg.dispatch(chatMessage({ content: "!slow", senderId: 3 }), "viewer", io())).toBe("ran");
  });

  it("lets the patron remove a built-in command, freeing its name for a custom one", async () => {
    const reg = new CommandRegistry(silentLogger());
    const run = vi.fn();
    reg.register({ name: "t", commands: [{ name: "zar", aliases: ["dice"], description: "", run }] });
    const custom = vi.fn(async () => true);
    reg.setFallback(custom);
    let overrides: Record<string, { enabled: boolean; removed?: boolean }> = {};
    reg.setOverrides(() => overrides);

    expect(reg.taken("dice")).toBe(true);
    expect(await reg.dispatch(chatMessage({ content: "!zar" }), "viewer", io())).toBe("ran");
    expect(run).toHaveBeenCalledTimes(1);

    overrides = { zar: { enabled: false, removed: true } };
    expect(reg.all()[0]).toMatchObject({ enabled: false, removed: true });
    expect(reg.available("patron")).toEqual([]);
    expect(reg.taken("zar")).toBe(false);
    expect(reg.taken("dice")).toBe(false);
    // The built-in stays silent; a custom !zar (the fallback) answers instead.
    expect(await reg.dispatch(chatMessage({ content: "!zar" }), "viewer", io())).toBe("ran");
    expect(run).toHaveBeenCalledTimes(1);
    expect(custom).toHaveBeenCalledTimes(1);
  });

  it("refuses duplicate command names across plugins", () => {
    const reg = new CommandRegistry(silentLogger());
    reg.register(corePlugin);
    expect(() =>
      reg.register({ name: "dup", commands: [{ name: "Yardım", description: "", run: () => {} }] }),
    ).toThrow(/already used/);
  });

  it("reports unknown commands and survives a crashing command", async () => {
    const reg = new CommandRegistry(silentLogger());
    reg.register({
      name: "boom",
      commands: [{ name: "boom", description: "", run: () => Promise.reject(new Error("x")) }],
    });
    expect(await reg.dispatch(chatMessage({ content: "!nope" }), "viewer", io())).toBe("unknown");
    expect(await reg.dispatch(chatMessage({ content: "!boom" }), "viewer", io())).toBe("failed");
    expect(await reg.dispatch(chatMessage({ content: "selam" }), "viewer", io())).toBe("not-command");
  });
});
