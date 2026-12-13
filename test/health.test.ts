import { afterAll, describe, expect, it, vi } from "vitest";
import { CamelBot } from "../src/app.js";
import { type Check, Health, type Probe } from "../src/health/health.js";
import { buildProbes, type ProbeDeps } from "../src/health/probes.js";
import type { CommandResult } from "../src/kick/tunnel.js";
import { silentLogger } from "../src/logger.js";
import { SettingsStore } from "../src/settings/settings.js";
import { openDatabase } from "../src/db/database.js";
import { API, FakeFetch, json, testConfig } from "./helpers.js";

const problem = (id: string, fix = true): Probe => ({
  id,
  run: async () => ({ id, group: "Kick", title: id, state: "problem", detail: "broken", ...(fix ? { fix: "Fix" } : {}) }),
  ...(fix ? { fix: vi.fn(async () => `${id} repaired`) } : {}),
});

describe("health check", () => {
  it("shows a check that throws as a problem instead of failing the whole check", async () => {
    const h = new Health({
      log: silentLogger(),
      probes: [
        { id: "a", run: async () => ({ id: "a", group: "OBS", title: "A", state: "ok", detail: "" }) },
        {
          id: "b",
          run: async () => {
            throw new Error("boom");
          },
        },
        { id: "c", run: async () => null },
      ],
    });
    const r = await h.report();
    expect(r.checks.map((c) => [c.id, c.state])).toEqual([
      ["a", "ok"],
      ["b", "problem"],
    ]);
    expect(r.checks[1]!.detail).toContain("boom");
  });

  it("Fix all repairs only what CamelBot can, and the notice shows what is left", async () => {
    const a = problem("a");
    const b = problem("b", false);
    let fixed = false;
    const c: Probe = {
      id: "c",
      run: async () => ({ id: "c", group: "OBS", title: "C", state: fixed ? "ok" : "problem", detail: "", fix: "Fix" }),
      fix: async () => {
        fixed = true;
        return "done";
      },
    };
    const h = new Health({ log: silentLogger(), probes: [a, b, c] });
    const heard: number[] = [];
    h.subscribe((s) => heard.push(s.problems.length));
    await h.check();
    const r = await h.fixAll();
    expect(r.fixed).toEqual(["a", "c"]);
    expect(a.fix).toHaveBeenCalledOnce();
    expect(r.report.checks.find((x) => x.id === "c")!.state).toBe("ok");
    expect(h.summary().problems.map((p) => p.id)).toEqual(["a", "b"]);
    expect(heard).toEqual([3, 2]);
  });

  it("in the background, shows a problem only when two checks in a row find it, and repairs the safe ones by itself", async () => {
    let broken = true;
    const events: Probe = {
      id: "events",
      run: async () => ({ id: "events", group: "Kick", title: "Kick sends your chat and events", state: broken ? "problem" : "ok", detail: "", fix: "Ask Kick again" }),
      fix: vi.fn(async () => {
        broken = false;
        return "Asked again.";
      }),
    };
    const obs = problem("obs");
    const notes: string[] = [];
    const h = new Health({ log: silentLogger(), probes: [events, obs], auto: ["events"], note: (t) => notes.push(t) });
    await h.background();
    expect(h.summary().problems).toEqual([]);
    expect(events.fix).not.toHaveBeenCalled();
    await h.background();
    expect(events.fix).toHaveBeenCalledOnce();
    expect(obs.fix).not.toHaveBeenCalled();
    expect(notes[0]).toContain("Asked again.");
    expect(h.summary().problems.map((p) => p.id)).toEqual(["obs"]);
  });
});

function deps(over: Partial<ProbeDeps> = {}): ProbeDeps {
  return {
    now: () => 10 * 60_000,
    username: (a) => (a === "streamer" ? "Yayinci" : "CamelBot"),
    tryToken: async () => undefined,
    missingEvents: async () => [],
    subscribe: async () => ({ created: [], failed: [] }),
    tunnel: async () => ({ installed: true, running: true, host: "pc.tail.ts.net", allowed: true, funnel: true, port: 3001 }),
    publicPort: 3001,
    main: true,
    link: () => ({ problem: null, lastAt: 7 * 60_000 }),
    fixLink: async () => ({ ok: true }),
    reachable: async () => true,
    botModerator: () => true,
    site: () => ({ configured: false, lastError: null, user: null }),
    obs: () => ({ enabled: true, connected: true, serverOff: false, version: "31.0" }),
    obsInstalled: async () => true,
    openObs: async () => "opened",
    findObs: async () => "found",
    alertsAnswering: () => true,
    fixAlerts: async () => "reloaded",
    claude: () => ({ key: true, paused: false }),
    tryClaude: async () => undefined,
    discord: () => ({ configured: false, state: "off", problem: null, server: null }),
    restartDiscord: async () => undefined,
    feeds: [],
    rewardErrors: () => [],
    syncRewards: async () => undefined,
    databaseCheck: () => "ok",
    unreadableSettings: () => [],
    ...over,
  };
}

async function run(d: ProbeDeps, deep = true): Promise<Record<string, Check>> {
  const out: Record<string, Check> = {};
  for (const p of buildProbes(d)) {
    const c = await p.run(deep);
    if (c) out[c.id] = c;
  }
  return out;
}

describe("the checks", () => {
  it("all pass on a working setup, and leave out what is not set up", async () => {
    const c = await run(deps());
    expect(Object.values(c).filter((x) => x.state !== "ok")).toEqual([]);
    expect(Object.keys(c)).toEqual(["streamer", "events", "address", "reach", "heard", "bot", "obs", "alerts", "claude", "data"]);
    expect(c.heard!.detail).toBe("The last one came 3 min ago.");
  });

  it("finds the address on another program's port and points it back; a test copy leaves it", async () => {
    const tunnel = async () => ({ installed: true, running: true, host: "pc.tail.ts.net", allowed: true, funnel: false, port: 3201 });
    const fixLink = vi.fn(async () => ({ ok: true as const }));
    const real = await run(deps({ tunnel, fixLink }));
    expect(real.address).toMatchObject({ state: "problem", fix: "Point it here" });
    expect(real.address!.detail).toContain("port 3201");
    await buildProbes(deps({ fixLink })).find((p) => p.id === "address")!.fix!();
    expect(fixLink).toHaveBeenCalledOnce();
    const copy = await run(deps({ tunnel, main: false }));
    expect(copy.address).toMatchObject({ state: "off" });
    expect(copy.address!.fix).toBeUndefined();
  });

  it("asks Kick again for missing events, and reports what Kick refused", async () => {
    const c = await run(deps({ missingEvents: async () => ["chat.message.sent", "channel.followed"] }));
    expect(c.events).toMatchObject({ state: "problem", fix: "Ask Kick again" });
    const probe = (subscribe: ProbeDeps["subscribe"]) => buildProbes(deps({ subscribe })).find((p) => p.id === "events")!;
    expect(await probe(async () => ({ created: ["a", "b"], failed: [] })).fix!()).toContain("2 more kinds");
    await expect(probe(async () => ({ created: [], failed: [{ name: "kicks.gifted", error: "403" }] })).fix!()).rejects.toThrow("kicks.gifted");
  });

  it("sends the streamer to sign in when Kick refuses the token, and skips Kick's other checks while signed out", async () => {
    const refused = await run(deps({ tryToken: async () => Promise.reject(new Error("401")) }));
    expect(refused.streamer).toMatchObject({ state: "problem", open: { href: "/login?account=streamer" } });
    const out = await run(deps({ username: () => null }));
    expect(out.streamer).toMatchObject({ state: "problem", open: { label: "Sign in" } });
    expect(out.events).toBeUndefined();
    expect(out.address).toBeUndefined();
  });

  it("tells CamelBot's missing moderator rights apart from not knowing yet", async () => {
    expect((await run(deps({ botModerator: () => false }))).bot).toMatchObject({ state: "problem" });
    expect((await run(deps({ botModerator: () => null }))).bot).toMatchObject({ state: "ok", detail: "Signed in as CamelBot." });
  });

  it("OBS: closed is not a problem, unreachable is; the alerts page is checked only with OBS connected", async () => {
    const closed = await run(deps({ obs: () => ({ enabled: true, connected: false, serverOff: false, version: null }) }));
    expect(closed.obs).toMatchObject({ state: "off", fix: "Open OBS" });
    expect(closed.alerts).toBeUndefined();
    const off = await run(deps({ obs: () => ({ enabled: true, connected: false, serverOff: true, version: null }) }));
    expect(off.obs).toMatchObject({ state: "problem", fix: "Find OBS" });
    expect((await run(deps({ alertsAnswering: () => false }))).alerts).toMatchObject({ state: "problem", fix: "Add or reload it" });
    expect((await run(deps({ obsInstalled: async () => false, obs: () => ({ enabled: true, connected: false, serverOff: false, version: null }) }))).obs!.open!.label).toBe("Download OBS");
  });

  it("tests the Claude key only on the screen, and names a refused key and empty credits", async () => {
    const tryClaude = vi.fn(async () => Promise.reject(new Error("401 invalid x-api-key")));
    expect((await run(deps({ tryClaude }), false)).claude).toMatchObject({ state: "ok" });
    expect(tryClaude).not.toHaveBeenCalled();
    expect((await run(deps({ tryClaude }))).claude).toMatchObject({ state: "problem", detail: "Anthropic refused the key." });
    expect((await run(deps({ claude: () => ({ key: true, paused: true }) }))).claude!.open!.href).toContain("billing");
  });

  it("does not count the outside test as broken when it could not be tried", async () => {
    expect((await run(deps({ reachable: async () => null }))).reach).toMatchObject({ state: "off" });
    expect((await run(deps({ reachable: async () => false }))).reach).toMatchObject({ state: "problem", fix: "Connect again" });
    expect((await run(deps({ reachable: async () => false }), false)).reach).toBeUndefined();
  });

  it("reconnects a donation service and Discord, and retries rewards Kick refused", async () => {
    const restart = vi.fn();
    const c = await run(
      deps({
        feeds: [{ id: "streamlabs", name: "Streamlabs donations", status: () => ({ configured: true, connected: false, lastError: "Streamlabs refused the token" }), restart }],
        discord: () => ({ configured: true, state: "error", problem: "The token was refused.", server: null }),
        rewardErrors: () => [{ title: "Ask the camel", error: "Kick answered 400" }],
      }),
    );
    expect(c.streamlabs).toMatchObject({ state: "problem", detail: "Not connected: Streamlabs refused the token." });
    expect(c.discord).toMatchObject({ state: "problem", detail: "The token was refused." });
    expect(c.rewards!.detail).toContain('"Ask the camel"');
    await buildProbes(deps({ feeds: [{ id: "streamlabs", name: "Streamlabs", status: () => ({ configured: true, connected: false, lastError: null }), restart }] }))
      .find((p) => p.id === "streamlabs")!
      .fix!();
    expect(restart).toHaveBeenCalledOnce();
  });

  it("reports damaged data and settings that went back to their defaults", async () => {
    expect((await run(deps({ databaseCheck: () => "row 4 missing from index" }))).data).toMatchObject({ state: "problem" });
    const lost = (await run(deps({ unreadableSettings: () => ["obs", "talk"] }))).data!;
    expect(lost.state).toBe("problem");
    expect(lost.detail).toContain("obs, talk");
  });
});

describe("unreadable settings", () => {
  it("are remembered when a saved group cannot be read", () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('talk', '{broken', 1), ('obs', ?, 1)").run(JSON.stringify({ port: "not a port" }));
    const s = new SettingsStore(db);
    expect([...s.unreadable].sort()).toEqual(["obs", "talk"]);
    expect(new SettingsStore(openDatabase(":memory:")).unreadable).toEqual([]);
  });
});

const bots: CamelBot[] = [];
afterAll(async () => {
  for (const b of bots) await b.stop();
});

describe("the health check in the app", () => {
  it("finds the address on a closed test copy's port, and Fix all brings Kick's events back", async () => {
    const t = { port: 3201 as number | null };
    const HOST = "pc.tail.ts.net";
    const ts = async (args: string[]): Promise<CommandResult> => {
      const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
      if (args[0] === "status") return ok(JSON.stringify({ BackendState: "Running", Self: { DNSName: `${HOST}.`, CapMap: { funnel: null } } }));
      if (args[1] === "status") return ok(JSON.stringify({ AllowFunnel: { [`${HOST}:443`]: true }, Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${t.port}` } } } } }));
      t.port = Number(args[2]);
      return ok("");
    };
    const subs: string[] = [];
    const fake = new FakeFetch()
      .on("GET", `${API}/events/subscriptions`, () => json({ data: subs.map((e) => ({ id: e, event: e, version: 1, method: "webhook", broadcaster_user_id: 1001 })) }))
      .on("POST", `${API}/events/subscriptions`, (call) => {
        const events = (JSON.parse(call.body) as { events: Array<{ name: string }> }).events;
        subs.push(...events.map((e) => e.name));
        return json({ data: events.map((e) => ({ ...e, subscription_id: e.name })) });
      })
      .on("GET", `${API}/channels`, () => json({ data: [{ broadcaster_user_id: 1001, slug: "yayinci", stream_title: "t", stream: { is_live: false, viewer_count: 0 } }] }));
    const config = { ...testConfig(), publicPort: 3001 };
    const bot = new CamelBot(config, { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false, tailscale: ts, reachable: async () => true });
    bots.push(bot);
    bot.tokens.save({ account: "streamer", userId: 1001, username: "Yayinci", accessToken: "KING", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    const panel = (method: "GET" | "POST", url: string) => bot.privateServer.inject({ method, url, headers: { host: "localhost:3000", "x-camelbot": "panel" }, ...(method === "POST" ? { payload: {} } : {}) });

    const before = (await panel("GET", "/api/health")).json() as { checks: Check[] };
    const state = (r: { checks: Check[] }, id: string) => r.checks.find((c) => c.id === id)?.state;
    expect(state(before, "address")).toBe("problem");
    expect(state(before, "events")).toBe("problem");
    expect(bot.health.summary().problems.map((p) => p.id)).toEqual(["events", "address"]);

    const fixed = (await panel("POST", "/api/health/fix-all")).json() as { fixed: string[]; report: { checks: Check[] } };
    expect(t.port).toBe(3001);
    expect(subs).toContain("chat.message.sent");
    expect(state(fixed.report, "address")).toBe("ok");
    expect(state(fixed.report, "events")).toBe("ok");
    expect(bot.health.summary().problems).toEqual([]);
  });

  it("tests CamelBot's own Kick account with what its sign-in allows", async () => {
    // Kick refuses a user:read + chat:write token on /channels (it needs channel:read) but answers /users.
    const fake = new FakeFetch()
      .on("GET", `${API}/channels`, (call) => (call.headers.get("authorization") === "Bearer BOT" ? new Response(JSON.stringify({ data: {}, message: "Unauthorized" }), { status: 401 }) : json({ data: [{ broadcaster_user_id: 1001, slug: "yayinci", stream_title: "t", stream: { is_live: false, viewer_count: 0 } }] })))
      .on("GET", `${API}/users`, () => json({ data: [{ user_id: 2002, name: "DeveBot" }] }))
      .on("GET", `${API}/events/subscriptions`, () => json({ data: [] }))
      .on("POST", "https://id.kick.com/oauth/token", () => json({ access_token: "BOT", refresh_token: "RT2", expires_in: 3600, scope: "user:read chat:write", token_type: "Bearer" }));
    const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [], chatGapMs: 0, obs: false });
    bots.push(bot);
    bot.tokens.save({ account: "streamer", userId: 1001, username: "Yayinci", accessToken: "KING", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    bot.tokens.save({ account: "bot", userId: 2002, username: "DeveBot", accessToken: "BOT", refreshToken: "RT", expiresAt: 9e15, scope: "user:read chat:write" });
    const report = (await bot.privateServer.inject({ method: "GET", url: "/api/health", headers: { host: "localhost:3000", "x-camelbot": "panel" } })).json() as { checks: Check[] };
    const check = report.checks.find((c) => c.id === "bot");
    expect(check?.state).not.toBe("problem");
    expect(check?.detail ?? "").not.toMatch(/refused/);
    expect(fake.callsTo("GET", `${API}/users`).some((c) => c.headers.get("authorization") === "Bearer BOT")).toBe(true);
  });
});
