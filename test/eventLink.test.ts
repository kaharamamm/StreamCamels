import { afterAll, describe, expect, it, vi } from "vitest";
import { chatParts, chatPlain } from "../panel/src/emotes.js";
import { CamelBot } from "../src/app.js";
import { EventLink } from "../src/kick/eventLink.js";
import { type CommandResult, turnOnFunnel } from "../src/kick/tunnel.js";
import { silentLogger } from "../src/logger.js";
import { API, chatMessage, FakeFetch, json, testConfig } from "./helpers.js";

const HOST = "pc.tail.ts.net";
const ok = (stdout: string): CommandResult => ({ code: 0, stdout, stderr: "" });

/** A pretend Tailscale whose Funnel leads to `port` (null: off) and moves when told to. */
function tailscale(port: number | null, installed = true) {
  const t = {
    port,
    moves: [] as number[],
    run: async (args: string[]): Promise<CommandResult> => {
      if (!installed) return { code: null, stdout: "", stderr: "" };
      if (args[0] === "status") return ok(JSON.stringify({ BackendState: "Running", Self: { DNSName: `${HOST}.`, CapMap: { funnel: null } } }));
      if (args[1] === "status") {
        return ok(t.port === null ? "{}" : JSON.stringify({ AllowFunnel: { [`${HOST}:443`]: true }, Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${t.port}` } } } } }));
      }
      t.port = Number(args[2]);
      t.moves.push(t.port);
      return ok("");
    },
  };
  return t;
}

function link(t: ReturnType<typeof tailscale>, opts: { main?: boolean; listens?: boolean } = {}) {
  const resubscribe = vi.fn(async () => undefined);
  const notes: string[] = [];
  const l = new EventLink({
    run: t.run,
    publicPort: 3001,
    main: opts.main ?? true,
    signedIn: () => true,
    lastAt: () => null,
    resubscribe,
    note: (x) => notes.push(x),
    log: silentLogger(),
    listens: async () => opts.listens ?? false,
  });
  return { l, resubscribe, notes };
}

describe("Kick's events reach CamelBot", () => {
  it("takes the address back by itself when it leads to a port where nothing listens", async () => {
    const t = tailscale(3201);
    const { l, resubscribe, notes } = link(t);
    await l.check();
    expect(t.port).toBe(3001);
    expect(l.view().problem).toBeNull();
    expect(resubscribe).toHaveBeenCalledOnce();
    expect(notes[0]).toContain("port 3201");
  });

  it("leaves an address another running program uses, and says so until the button is pressed", async () => {
    const t = tailscale(8080);
    const { l } = link(t, { listens: true });
    await l.check();
    expect(t.moves).toEqual([]);
    expect(l.view().problem).toBe("elsewhere");
    expect(await l.fix()).toEqual({ ok: true });
    expect(t.port).toBe(3001);
    expect(l.view().problem).toBeNull();
  });

  it("never lets a test copy take the address from the real app", async () => {
    const t = tailscale(3001);
    expect(await turnOnFunnel(t.run, 3201, false)).toMatchObject({ ok: false, status: 409 });
    expect(t.port).toBe(3001);
    // Nobody has it yet: the copy may use it.
    const free = tailscale(null);
    expect(await turnOnFunnel(free.run, 3201, false)).toEqual({ ok: true });
  });

  it("shows a test copy no alarm while the real app has the address, also when its own message never comes back", async () => {
    const t = tailscale(3001);
    const copy = new EventLink({
      run: t.run,
      publicPort: 3201,
      main: false,
      signedIn: () => true,
      lastAt: () => null,
      resubscribe: vi.fn(async () => undefined),
      note: () => undefined,
      log: silentLogger(),
      listens: async () => true,
    });
    await copy.check();
    expect(copy.view().problem).toBeNull();
    copy.sent();
    await copy.echoDue();
    expect(copy.view().problem).toBeNull();
    expect(t.moves).toEqual([]);
  });

  it("says off only after two checks (Tailscale can answer late), and nothing without Tailscale", async () => {
    const off = link(tailscale(null));
    await off.l.check();
    expect(off.l.view().problem).toBeNull();
    await off.l.check();
    expect(off.l.view().problem).toBe("off");
    const none = link(tailscale(null, false));
    await none.l.check();
    await none.l.check();
    expect(none.l.view().problem).toBeNull();
  });

  it("notices when a sent message never comes back, until any event arrives", async () => {
    const { l, resubscribe } = link(tailscale(3001));
    l.sent();
    l.arrived();
    await l.echoDue();
    expect(l.view().problem).toBeNull();
    l.sent();
    await l.echoDue();
    expect(l.view().problem).toBe("silent");
    expect(resubscribe).toHaveBeenCalledOnce();
    // A check that finds the address right does not hide it.
    await l.check();
    expect(l.view().problem).toBe("silent");
    l.arrived();
    expect(l.view().problem).toBeNull();
    l.stop();
  });
});

const bots: CamelBot[] = [];
afterAll(async () => {
  for (const b of bots) await b.stop();
});

function harness(now = () => Date.now()) {
  const stream = { is_live: false, viewer_count: 0, start_time: "" };
  const fake = new FakeFetch()
    .on("POST", `${API}/chat`, (c) => json({ data: { is_sent: true, message_id: `sent-${c.headers.get("authorization")}` } }))
    .on("GET", `${API}/channels`, () => json({ data: [{ broadcaster_user_id: 1001, slug: "yayinci", stream_title: "t", stream }] }));
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false, now, tailscale: tailscale(null, false).run });
  bots.push(bot);
  const token = { refreshToken: "RT", expiresAt: 9e15, scope: "" };
  bot.tokens.save({ account: "streamer", userId: 1001, username: "Yayinci", accessToken: "KING", ...token });
  bot.tokens.save({ account: "bot", userId: 5005, username: "CamelBot", accessToken: "BOT", ...token });
  const say = (payload: object) => bot.privateServer.inject({ method: "POST", url: "/api/chat/say", headers: { host: "localhost:3000", "x-camelbot": "panel" }, payload });
  return { bot, fake, stream, say };
}

describe("writing in chat from the app", () => {
  it("posts as the streamer, and shows the line once when Kick sends it back", async () => {
    const { bot, fake, say } = harness();
    expect((await say({ text: "selam chat", replyTo: "m-1" })).statusCode).toBe(200);
    const call = fake.callsTo("POST", `${API}/chat`)[0]!;
    expect(call.headers.get("authorization")).toBe("Bearer KING");
    expect(JSON.parse(call.body)).toEqual({ content: "selam chat", type: "user", broadcaster_user_id: 1001, reply_to_message_id: "m-1" });
    await bot.handleChat(chatMessage({ content: "selam chat", message_id: "sent-Bearer KING", senderId: 1001, senderName: "Yayinci" }));
    expect(bot.chatLog.list().map((c) => [c.username, c.bot, c.role])).toEqual([["Yayinci", false, "patron"]]);
  });

  it("posts as CamelBot only when CamelBot is picked", async () => {
    const { bot, fake, say } = harness();
    await say({ text: "ben CamelBot", as: "bot" });
    expect(fake.callsTo("POST", `${API}/chat`)[0]!.headers.get("authorization")).toBe("Bearer BOT");
    expect(bot.chatLog.list()[0]).toMatchObject({ bot: true, content: "ben CamelBot" });
  });
});

describe("CamelBot's moderator badge", () => {
  it("is learned from its own messages, also ones stored before", async () => {
    const { bot } = harness();
    expect(bot.botModerator()).toBeNull();
    const own = (badges: string[]) => chatMessage({ message_id: `b-${badges.length}`, senderId: 5005, senderName: "CamelBot", badges });
    bot.db.prepare("INSERT INTO webhook_events (message_id, event_type, event_version, received_at, payload) VALUES ('w1', 'chat.message.sent', '1', 1, ?)").run(JSON.stringify(own(["moderator"])));
    expect(bot.botModerator()).toBe(true);
    await bot.handleChat(own([]));
    expect(bot.botModerator()).toBe(false);
    await bot.handleChat(own(["moderator"]));
    expect(bot.botModerator()).toBe(true);
    // Its own lines are still never treated as a viewer's.
    expect(bot.chatLog.list()).toEqual([]);
  });
});

describe("stream start and end without Kick's event", () => {
  it("marks them from the minute check, once, and keeps the viewers of every minute", async () => {
    const clock = { t: Date.UTC(2026, 11, 12, 18, 0) };
    const { bot, stream } = harness(() => clock.t);
    const marks = () => (bot.db.prepare("SELECT type FROM stream_events ORDER BY at, id").all() as Array<{ type: string }>).map((r) => r.type);
    const minute = async () => {
      clock.t += 60_000;
      await bot.refreshLive();
    };
    Object.assign(stream, { is_live: true, viewer_count: 10, start_time: new Date(clock.t).toISOString() });
    await minute();
    expect(marks()).toEqual([]);
    stream.viewer_count = 30;
    await minute();
    expect(marks()).toEqual(["live"]);
    await minute();
    expect(bot.db.prepare("SELECT viewers FROM viewer_samples ORDER BY at").all().map((r) => r.viewers)).toEqual([10, 30, 30]);
    // One odd answer does not end the stream.
    stream.is_live = false;
    await minute();
    stream.is_live = true;
    await minute();
    expect(marks()).toEqual(["live"]);
    stream.is_live = false;
    await minute();
    await minute();
    expect(marks()).toEqual(["live", "offline"]);
    await bot.bus.emit("kick.event", { messageId: "x", subscriptionId: "", type: "livestream.status.updated", version: "1", timestamp: "", payload: { is_live: false } });
    expect(marks()).toEqual(["live", "offline"]);
  });
});

describe("Kick's emote codes", () => {
  it("become pictures, and names where there is no room for one", () => {
    expect(chatParts("gg [emote:37226:KEKW] wp")).toEqual([{ text: "gg " }, { emote: "KEKW", src: "https://files.kick.com/emotes/37226/fullsize" }, { text: " wp" }]);
    expect(chatParts("[emoji:5600]")).toEqual([{ emote: "emote", src: "https://files.kick.com/emotes/5600/fullsize" }]);
    expect(chatParts("[emote:x] a [b]")).toEqual([{ text: "[emote:x] a [b]" }]);
    expect(chatPlain("gg [emote:37226:KEKW]")).toBe("gg KEKW");
  });
});
