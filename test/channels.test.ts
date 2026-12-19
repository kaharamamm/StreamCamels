import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { AppLink, type AppInfo } from "../src/core/appLink.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { copySecrets, SecretStore } from "../src/settings/settings.js";
import { SecretBox } from "../src/util/secretBox.js";
import { API, FakeFetch, ID, json, kickHeaders, rsaKeys, testConfig } from "./helpers.js";

const keys = rsaKeys();
const local = { host: "localhost:3000", "x-camelbot": "panel" };
let bot: CamelBot | undefined;
const dirs: string[] = [];

afterEach(async () => {
  await bot?.stop();
  bot = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The app's side of the port: what CamelBot sent. */
function fakePort() {
  const sent: unknown[] = [];
  return { sent, port: { on: () => undefined, postMessage: (m: unknown) => sent.push(m) } };
}

function makeBot(fake: FakeFetch, opts: { link?: AppLink; onRestart?: () => void } = {}): CamelBot {
  fake.on("GET", `${API}/public-key`, () => new Response(keys.publicPem));
  bot = new CamelBot(testConfig(), {
    log: silentLogger(),
    fetchImpl: fake.fetch,
    dbFile: ":memory:",
    ...(opts.link ? { appLink: opts.link } : {}),
    ...(opts.onRestart ? { onRestart: opts.onRestart } : {}),
  });
  return bot;
}

/** Kick's sign-in as `who`, through the real /login and /callback. */
async function signIn(b: CamelBot, account: "streamer" | "bot") {
  const login = await b.privateServer.inject({ method: "GET", url: `/login?account=${account}` });
  const state = new URL(String(login.headers.location)).searchParams.get("state");
  return b.privateServer.inject({ method: "GET", url: `/callback?code=C&state=${state}` });
}

const APP: AppInfo = {
  update: { status: "up-to-date", version: "0.3.0", possible: true, checkedAt: 1 },
  profiles: [
    { id: "main", channel: "mcvckaharamamm", streamer: "mcvckaharamamm", signedIn: true, addedAt: 1 },
    { id: "b2", channel: null, streamer: null, signedIn: false, addedAt: 2 },
  ],
  profile: "main",
};

describe("channels on one PC (owner, 7 Dec 2026)", () => {
  it("keeps a channel's data to its streamer: sign out keeps it, another streamer is sent to a channel of their own", async () => {
    let who = { user_id: 1001, name: "mcvckaharamamm" };
    const fake = new FakeFetch()
      .on("POST", `${ID}/oauth/token`, () => json({ access_token: "AT", refresh_token: "RT", expires_in: 3600 }))
      .on("GET", `${API}/users`, () => json({ data: [who] }));
    const restart = vi.fn();
    const b = makeBot(fake, { onRestart: restart });

    expect((await signIn(b, "streamer")).statusCode).toBe(200);
    expect(b.channelOwner()).toEqual({ userId: 1001, username: "mcvckaharamamm" });

    b.signOut();
    expect(b.tokens.has("streamer")).toBe(false);
    expect(restart).toHaveBeenCalledTimes(1);
    expect(b.channelOwner()?.userId).toBe(1001);

    who = { user_id: 2002, name: "baskayayinci" };
    const other = await signIn(b, "streamer");
    expect(other.statusCode).toBe(400);
    expect(other.body).toContain("add a channel");
    expect(b.tokens.has("streamer")).toBe(false);

    who = { user_id: 1001, name: "mcvckaharamamm" };
    expect((await signIn(b, "streamer")).statusCode).toBe(200);
    expect(b.homeBroadcasterId()).toBe(1001);
  });

  it("takes the owner from a sign-in made before owners were kept", () => {
    const b = makeBot(new FakeFetch());
    b.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    expect(b.channelOwner()).toEqual({ userId: 1001, username: "mcvckaharamamm" });
  });

  it("ignores another channel's follows and subs", async () => {
    const b = makeBot(new FakeFetch());
    b.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    const follow = async (id: string, broadcaster: number, follower: string) => {
      const body = JSON.stringify({ broadcaster: { user_id: broadcaster, username: "x" }, follower: { user_id: 5, username: follower } });
      await b.publicServer.inject({ method: "POST", url: "/webhooks/kick", headers: kickHeaders(keys.privateKey, id, "channel.followed", body), payload: body });
      await new Promise((r) => setTimeout(r, 30));
    };
    await follow("F1", 9999, "elsewhere");
    await follow("F2", 1001, "here");
    const rows = b.db.prepare("SELECT username FROM stream_events WHERE type = 'follow'").all() as Array<{ username: string }>;
    expect(rows.map((r) => r.username)).toEqual(["here"]);
  });

  it("starts an added channel with this PC's keys, not the channel's own", () => {
    const dir = mkdtempSync(join(tmpdir(), "camelbot-channels-"));
    dirs.push(dir);
    const box = new SecretBox("k".repeat(40));
    const first = openDatabase(join(dir, "first.db"));
    const a = new SecretStore(first, box);
    a.set("kickClientId", "client-1");
    a.set("anthropicApiKey", "sk-first");
    a.set("discordBotToken", "discord-first");
    a.set("streamlabsToken", "sl-first");
    first.close();

    const added = openDatabase(join(dir, "added.db"));
    const b = new SecretStore(added, box);
    b.set("anthropicApiKey", "sk-own");
    expect(copySecrets(added, join(dir, "first.db"))).toEqual(["kickClientId"]);
    expect(b.get("kickClientId")).toBe("client-1");
    expect(b.get("anthropicApiKey")).toBe("sk-own");
    expect(b.source("discordBotToken")).toBe("none");
    expect(b.source("streamlabsToken")).toBe("none");
    expect(copySecrets(added, join(dir, "missing.db"))).toEqual([]);
    added.close();
  });
});

describe("the desktop app's part of the panel", () => {
  it("says when there is no app, and does nothing app-only", async () => {
    const b = makeBot(new FakeFetch());
    expect((await b.privateServer.inject({ method: "GET", url: "/api/app", headers: local })).json()).toEqual({ inApp: false });
    expect((await b.privateServer.inject({ method: "POST", url: "/api/app/update/check", headers: local, payload: {} })).statusCode).toBe(409);
  });

  it("passes the panel's asks to the app and checks them first", async () => {
    const { port, sent } = fakePort();
    const link = new AppLink(port);
    const b = makeBot(new FakeFetch(), { link });
    link.receive({ app: APP });
    const got = (await b.privateServer.inject({ method: "GET", url: "/api/app", headers: local })).json() as { inApp: boolean; profile: string };
    expect(got).toMatchObject({ inApp: true, profile: "main" });

    const post = (url: string, payload: object = {}, method: "POST" | "PUT" = "POST") => b.privateServer.inject({ method, url, headers: local, payload });
    expect((await post("/api/app/update/check")).statusCode).toBe(200);
    // Nothing is ready to install yet.
    expect((await post("/api/app/update/install")).statusCode).toBe(409);
    expect((await post("/api/app/channels/switch", { id: "b2" })).statusCode).toBe(200);
    expect((await post("/api/app/channels/switch", { id: "nope" })).statusCode).toBe(404);
    // The open channel and the first one are never removed.
    expect((await post("/api/app/channels/remove", { id: "main" })).statusCode).toBe(409);
    expect((await post("/api/app/channels/remove", { id: "b2" })).statusCode).toBe(200);
    expect((await post("/api/app/channels/add")).statusCode).toBe(200);

    expect(sent).toEqual(
      expect.arrayContaining([
        { update: "check" },
        { profile: "switch", id: "b2" },
        { profile: "remove", id: "b2" },
        { profile: "add" },
      ]),
    );
    expect(sent).not.toContainEqual({ update: "install" });

    link.receive({ app: { ...APP, update: { ...APP.update, status: "ready", available: "0.3.1" } } });
    expect((await post("/api/app/update/install")).statusCode).toBe(200);
    expect(sent).toContainEqual({ update: "install" });
  });

  it("lets the streamer switch off what the app does on its own (users, 19 Dec 2026)", async () => {
    const { port, sent } = fakePort();
    const link = new AppLink(port);
    const b = makeBot(new FakeFetch(), { link });
    link.receive({ app: APP });
    const post = (url: string, payload: object = {}) => b.privateServer.inject({ method: "POST", url, headers: local, payload });

    expect((await post("/api/app/desktop", { startAtLogin: false, closeToTray: false, autoUpdate: false, linux: true })).statusCode).toBe(200);
    // Only the five switches pass, each as on or off.
    expect(sent).toContainEqual({ desktop: { startAtLogin: false, closeToTray: false, autoUpdate: false } });
    expect((await post("/api/app/desktop", { minimizeToTray: "no" })).statusCode).toBe(400);
    expect((await post("/api/app/desktop", {})).statusCode).toBe(400);

    // Download only when a version waits for it.
    expect((await post("/api/app/update/download")).statusCode).toBe(409);
    link.receive({ app: { ...APP, update: { ...APP.update, status: "available", available: "0.3.1" } } });
    expect((await post("/api/app/update/download")).statusCode).toBe(200);
    expect(sent).toContainEqual({ update: "download" });
  });

  it("signs out from the panel and tells the app", async () => {
    const { port, sent } = fakePort();
    const restart = vi.fn();
    const b = makeBot(new FakeFetch(), { link: new AppLink(port), onRestart: restart });
    b.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    b.tokens.save({ account: "bot", userId: 9009, username: "CamelBot", accessToken: "BT", refreshToken: "BR", expiresAt: 9e15, scope: "" });
    expect((await b.privateServer.inject({ method: "POST", url: "/api/kick/sign-out", headers: local, payload: {} })).statusCode).toBe(200);
    await vi.waitFor(() => expect(restart).toHaveBeenCalled());
    expect(b.tokens.has("streamer")).toBe(false);
    expect(b.tokens.has("bot")).toBe(false);
    expect(sent).toContainEqual({ account: { streamer: "mcvckaharamamm", channel: null, signedIn: false } });
  });
});
