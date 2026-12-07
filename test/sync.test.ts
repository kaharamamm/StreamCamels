import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import type { ChangeTopic } from "../src/core/changes.js";
import { reconcileKickBans } from "../src/moderation/kickBans.js";
import { silentLogger } from "../src/logger.js";
import { API, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();
let bots: CamelBot[] = [];
afterEach(async () => {
  for (const b of bots) await b.stop();
  bots = [];
});

function harness() {
  const fake = new FakeFetch()
    .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
    .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "s-1" } }))
    .on("POST", `${API}/moderation/bans`, () => json({ data: {} }))
    .on("GET", `${API}/users`, () => json({ data: [] }))
    .on("GET", `${API}/channels`, () => json({ data: [] }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false });
  bots.push(bot);
  bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
  const kickEvent = (type: string, payload: unknown) => bot.bus.emit("kick.event", { messageId: `${type}-${Math.random()}`, subscriptionId: undefined, type, version: "1", timestamp: "", payload });
  const modLog = () => bot.db.prepare("SELECT user_id AS userId, username, action, reason, detail, by FROM mod_log ORDER BY id").all();
  return { bot, fake, kickEvent, modLog };
}

const banned = (moderator: { user_id: number; username: string }, user: { user_id: number; username: string }, expiresAt: string | null, reason = "spam") => ({
  broadcaster: { user_id: 1001, username: "mcvckaharamamm" },
  moderator,
  banned_user: user,
  metadata: { reason, created_at: "2026-12-02T18:00:00Z", expires_at: expiresAt },
});

describe("bans and timeouts made on kick.com", () => {
  it("records Kick's ban events with who did it, once", async () => {
    const { bot, kickEvent, modLog } = harness();
    await kickEvent("moderation.banned", banned({ user_id: 1001, username: "mcvckaharamamm" }, { user_id: 2002, username: "trol" }, "2026-12-02T18:10:00Z"));
    await kickEvent("moderation.banned", banned({ user_id: 3003, username: "modali" }, { user_id: 4004, username: "spamci" }, null, "reklam"));
    expect(modLog()).toEqual([
      { userId: 2002, username: "trol", action: "timeout 10m", reason: "kick.com", detail: "spam", by: "you" },
      { userId: 4004, username: "spamci", action: "ban", reason: "kick.com", detail: "reklam", by: "modali" },
    ]);
    expect(bot.activity.list({ limit: 5 }).map((a) => a.text)).toContain("spamci · banned on kick.com by modali");

    // CamelBot's own ban (an order) comes back as Kick's event a moment later: not logged twice.
    bot.db.prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, 5005, 'kotu', 'ban', 'order', NULL, 'you')").run(Date.now());
    await kickEvent("moderation.banned", banned({ user_id: 1001, username: "mcvckaharamamm" }, { user_id: 5005, username: "kotu" }, null));
    expect(modLog().filter((r) => (r as { userId: number }).userId === 5005)).toHaveLength(1);
  });

  it("catches up with kick.com's ban list: unbans made there, bans made while CamelBot was off", () => {
    const { bot, modLog } = harness();
    const now = Date.now();
    const add = bot.db.prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'order', NULL, 'you')");
    add.run(now - 60_000, 2002, "affedilen", "ban");
    add.run(now - 60_000, 3003, "halaBanli", "ban");
    add.run(now - 60_000, 6006, "susturulan", "timeout 30m");
    const iso = (t: number) => new Date(t).toISOString();
    const added = reconcileKickBans({ db: bot.db, activity: bot.activity, now: () => now, homeId: () => 1001 }, [
      { banned_user: { id: 3003, username: "halaBanli" }, banned_by: { id: 1001, username: "mcvckaharamamm" }, ban: { banned_at: iso(now - 60_000), permanent: true } },
      { banned_user: { id: 7007, username: "yeniBan" }, banned_by: { id: 8008, username: "modveli" }, ban: { banned_at: iso(now - 120_000), permanent: false, expires_at: iso(now + 600_000) } },
      { banned_user: { id: 9009, username: "suresiDolmus" }, banned_by: { id: 1001, username: "x" }, ban: { banned_at: iso(now - 7_200_000), permanent: false, expires_at: iso(now - 60_000) } },
    ]);
    expect(added).toBe(3);
    const rows = modLog().slice(3);
    expect(rows).toEqual([
      { userId: 2002, username: "affedilen", action: "unban", reason: "kick.com", detail: "lifted on kick.com", by: "kick.com" },
      { userId: 6006, username: "susturulan", action: "unban", reason: "kick.com", detail: "lifted on kick.com", by: "kick.com" },
      { userId: 7007, username: "yeniBan", action: "timeout 12m", reason: "kick.com", detail: null, by: "modveli" },
    ]);
  });

  it("opening the Moderation screen compares with kick.com in the background, at most once a minute", async () => {
    const { bot } = harness();
    vi.spyOn(bot.site, "configured").mockReturnValue(true);
    const list = vi.spyOn(bot.site, "bans").mockResolvedValue([]);
    const get = () => bot.privateServer.inject({ method: "GET", url: "/api/moderation", headers: { host: "localhost:3000" } });
    expect((await get()).statusCode).toBe(200);
    await bot.banSync.settle();
    await get();
    expect(list).toHaveBeenCalledOnce();
  });
});

describe("open panel screens follow changes made in chat", () => {
  it("signals commands and people changes", async () => {
    const { bot } = harness();
    const seen: ChangeTopic[] = [];
    bot.changes.subscribe((t) => seen.push(t));
    bot.customCommands.set("discord", "discord.gg/x", "chat");
    bot.timers.add("Takip etmeyi unutmayın", 20, "chat");
    bot.memory.addNote(2002, "Pudge sever");
    bot.activity.add("mod", "trol · timeout 10m");
    await vi.waitFor(() => expect(new Set(seen)).toEqual(new Set(["commands", "people", "moderation"])));
    // Bursts become one signal per topic.
    expect(seen.filter((t) => t === "commands")).toHaveLength(1);
  });
});
