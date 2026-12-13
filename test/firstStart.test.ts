import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { CamelBot } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { type LoginResult, SiteSetup } from "../src/kick/siteLogin.js";
import { type CommandResult, funnelPort, linkIn, tunnelState } from "../src/kick/tunnel.js";
import { registerSetup } from "../src/panel/setup.js";
import { SecretStore } from "../src/settings/settings.js";
import { SecretBox } from "../src/util/secretBox.js";
import { FakeFetch, testConfig } from "./helpers.js";

const HOST = "pc.tail1234.ts.net";
const status = (state = "Running", caps: string[] = ["https://tailscale.com/cap/funnel"]) =>
  JSON.stringify({ BackendState: state, Self: { DNSName: `${HOST}.`, CapMap: Object.fromEntries(caps.map((c) => [c, null])) } });
const funnelOn = (port: number) =>
  JSON.stringify({ AllowFunnel: { [`${HOST}:443`]: true }, Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } } });
const ok = (stdout: string): CommandResult => ({ code: 0, stdout, stderr: "" });

/** A pretend Tailscale: answers status and funnel status, records every command it was asked to run. */
function fakeTailscale(state: { status: string | null; funnel: string; turnOn?: (args: string[]) => CommandResult }) {
  const ran: string[][] = [];
  const run = async (args: string[]): Promise<CommandResult> => {
    ran.push(args);
    if (state.status === null) return { code: null, stdout: "", stderr: "" };
    if (args[0] === "status") return ok(state.status);
    if (args[0] === "funnel" && args[1] === "status") return ok(state.funnel);
    return state.turnOn?.(args) ?? ok("");
  };
  return { run, ran };
}

describe("Tailscale state", () => {
  it("tells not installed, signed out and running apart", async () => {
    expect(await tunnelState(fakeTailscale({ status: null, funnel: "" }).run, 3001)).toEqual({ installed: false, running: false, host: null, allowed: false, funnel: false, port: null });
    expect((await tunnelState(fakeTailscale({ status: "Logged out.", funnel: "" }).run, 3001)).running).toBe(false);
    const on = await tunnelState(fakeTailscale({ status: status(), funnel: funnelOn(3001) }).run, 3001);
    expect(on).toEqual({ installed: true, running: true, host: HOST, allowed: true, funnel: true, port: 3001 });
  });

  it("counts Funnel only when it goes to CamelBot's webhook port", () => {
    expect(funnelPort(funnelOn(3001), HOST)).toBe(3001);
    // Funnel on, but for another program (or another CamelBot on other ports).
    expect(funnelPort(funnelOn(3101), HOST)).toBe(3101);
    expect(funnelPort(JSON.stringify({ Web: JSON.parse(funnelOn(3001)).Web }), HOST)).toBeNull();
    expect(funnelPort("not json", HOST)).toBeNull();
  });

  it("finds the page where the tailnet allows Funnel", () => {
    expect(linkIn("Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=abc123\n")).toBe(
      "https://login.tailscale.com/f/funnel?node=abc123",
    );
    expect(linkIn("error: something else")).toBeNull();
  });
});

describe("first-start screen", () => {
  const server = (t: ReturnType<typeof fakeTailscale>, accounts = { streamer: null as string | null, bot: null as string | null, channel: "" }, obsInstalled = false) => {
    const app = Fastify();
    const secrets = new SecretStore(openDatabase(":memory:"), new SecretBox("k".repeat(40)), {});
    registerSetup(app, { secrets, accounts: () => accounts, botModerator: () => null, main: true, publicPort: 3001, redirectUri: "http://localhost:3000/callback", tailscale: t.run, obsInstalled: async () => obsInstalled });
    return { app, secrets };
  };

  it("tells steps 4 and 5 which keys are saved and whether OBS is on this PC, never the keys", async () => {
    const t = fakeTailscale({ status: status(), funnel: funnelOn(3001) });
    const { app, secrets } = server(t, undefined, true);
    let s = (await app.inject({ method: "GET", url: "/api/setup" })).json();
    expect(s.keys).toEqual({ anthropicApiKey: "none", elevenLabsApiKey: "none" });
    expect(s.obs).toEqual({ installed: true });
    secrets.set("anthropicApiKey", "sk-ant-test-key");
    s = (await app.inject({ method: "GET", url: "/api/setup" })).json();
    expect(s.keys.anthropicApiKey).toBe("panel");
    expect(JSON.stringify(s)).not.toContain("sk-ant-test-key");
    expect((await server(t).app.inject({ method: "GET", url: "/api/setup" })).json().obs).toEqual({ installed: false });
  });

  it("reports each step and is done only with the Kick app and a streamer", async () => {
    const t = fakeTailscale({ status: status(), funnel: funnelOn(3001) });
    const { app, secrets } = server(t, { streamer: "yayinci", bot: null, channel: "yayinci" });
    let s = (await app.inject({ method: "GET", url: "/api/setup" })).json();
    expect(s.tunnel.url).toBe(`https://${HOST}`);
    expect(s.webhookUrl).toBe(`https://${HOST}/webhooks/kick`);
    expect(s.redirectUri).toBe("http://localhost:3000/callback");
    expect(s.kick).toEqual({ clientId: "none", clientSecret: "none" });
    expect(s.done).toBe(false);
    secrets.set("kickClientId", "id");
    secrets.set("kickClientSecret", "secret");
    s = (await app.inject({ method: "GET", url: "/api/setup" })).json();
    expect(s.done).toBe(true);
    expect(JSON.stringify(s)).not.toContain("secret\"");
    // Only reading: nothing but the two status commands ran.
    expect(t.ran.every((a) => a.includes("status"))).toBe(true);
  });

  it("turns Funnel on for the webhook port, or hands back the page that allows it", async () => {
    const tailnet = { status: status(), funnel: "{}" } as Parameters<typeof fakeTailscale>[0];
    tailnet.turnOn = (args) => {
      expect(args).toEqual(["funnel", "--bg", "3001"]);
      tailnet.funnel = funnelOn(3001);
      return ok("Available on the internet");
    };
    const t = fakeTailscale(tailnet);
    expect((await server(t).app.inject({ method: "POST", url: "/api/setup/funnel" })).json()).toEqual({ ok: true });

    const blocked = fakeTailscale({ status: status(), funnel: "{}", turnOn: () => ({ code: 1, stdout: "", stderr: "Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n https://login.tailscale.com/f/funnel?node=x1\n" }) });
    const res = await server(blocked).app.inject({ method: "POST", url: "/api/setup/funnel" });
    expect(res.statusCode).toBe(409);
    expect(res.json().link).toBe("https://login.tailscale.com/f/funnel?node=x1");

    const missing = await server(fakeTailscale({ status: null, funnel: "" })).app.inject({ method: "POST", url: "/api/setup/funnel" });
    expect(missing.statusCode).toBe(409);
    expect(missing.json().error).toMatch(/Install Tailscale/);
  });

  it("on Linux, hands back the command that lets this user turn Funnel on", async () => {
    const app = Fastify();
    const secrets = new SecretStore(openDatabase(":memory:"), new SecretBox("k".repeat(40)), {});
    const denied = "sending serve config: Access denied: serve config denied\n\nUse 'sudo tailscale funnel 3001' or 'sudo tailscale set --operator=$USER' to not require root.\n";
    const t = fakeTailscale({ status: status(), funnel: "{}", turnOn: () => ({ code: 1, stdout: "", stderr: denied }) });
    registerSetup(app, { secrets, accounts: () => ({ streamer: null, bot: null, channel: "" }), botModerator: () => null, main: true, publicPort: 3001, redirectUri: "http://localhost:3000/callback", tailscale: t.run, platform: "linux" });
    const res = await app.inject({ method: "POST", url: "/api/setup/funnel" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ command: "sudo tailscale set --operator=$USER" });
    expect(res.json().error).toMatch(/run sudo tailscale set --operator=\$USER in a terminal/);
  });
});

describe("desktop app mode", () => {
  let bot: CamelBot | null = null;
  afterEach(async () => {
    await bot?.stop();
    bot = null;
  });

  it("opens the panel only in the app's window; overlays and the API stay as they were", async () => {
    bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: new FakeFetch().fetch, dbFile: ":memory:", aiProviders: [], obs: false, appToken: "t0ken" });
    const page = await bot.privateServer.inject({ method: "GET", url: "/", headers: { host: "localhost:3000" } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("StreamCamels opens in its own window");
    const inApp = await bot.privateServer.inject({ method: "GET", url: "/", headers: { host: "localhost:3000", "x-camelbot-app": "t0ken" } });
    expect(inApp.body).not.toContain("opens in its own window");
    const wrong = await bot.privateServer.inject({ method: "GET", url: "/index.html", headers: { host: "localhost:3000", "x-camelbot-app": "guess" } });
    expect(wrong.body).toContain("opens in its own window");
    expect((await bot.privateServer.inject({ method: "GET", url: "/api/about", headers: { host: "localhost:3000" } })).json().licence).toMatch(/^MCVC Games License \d+\.\d+/);
  });
});

describe("kick.com login without a terminal", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("downloads the browser once, then opens one login window and saves what it saw", async () => {
    let installed = false;
    let finishInstall!: () => void;
    let finishLogin!: (r: LoginResult | null) => void;
    const saved: LoginResult[] = [];
    const setup = new SiteSetup({
      log: silentLogger(),
      save: async (r) => {
        saved.push(r);
      },
      installed: async () => installed,
      install: () => new Promise<void>((r) => (finishInstall = () => ((installed = true), r()))),
      login: () => new Promise((r) => (finishLogin = r)),
    });
    expect(await setup.startLogin()).toBe("Download the browser first.");
    expect(setup.startInstall()).toBe(true);
    expect(setup.startInstall()).toBe(false);
    expect((await setup.state()).installing).toBe(true);
    finishInstall();
    await settle();
    expect(await setup.state()).toEqual({ installed: true, installing: false, window: false, error: null });

    expect(await setup.startLogin()).toBeNull();
    expect(await setup.startLogin()).toMatch(/already open/);
    finishLogin({ username: "camelbot", state: "{}" });
    await settle();
    await settle();
    expect(saved).toEqual([{ username: "camelbot", state: "{}" }]);
    expect((await setup.state()).window).toBe(false);
  });

  it("shows why a download failed and saves nothing from a closed window", async () => {
    const saved: LoginResult[] = [];
    const setup = new SiteSetup({
      log: silentLogger(),
      save: async (r) => {
        saved.push(r);
      },
      installed: async () => true,
      install: async () => {
        throw new Error("The browser download failed: no network");
      },
      login: async () => null,
    });
    setup.startInstall();
    await settle();
    expect((await setup.state()).error).toBe("The browser download failed: no network");
    expect(await setup.startLogin()).toBeNull();
    await settle();
    expect(saved).toEqual([]);
  });
});
