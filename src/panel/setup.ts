import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { SecretStore } from "../settings/settings.js";
import { outsideEnv, which } from "../util/platform.js";

export interface SetupDeps {
  secrets: SecretStore;
  accounts(): { streamer: string | null; bot: string | null; channel: string };
  /** The webhook server's port, the one Tailscale Funnel exposes. */
  publicPort: number;
  /** The Kick app's redirect URL (CamelBot's /callback on this PC). */
  redirectUri: string;
  /** Runs the Tailscale command line (tests replace it). */
  tailscale?: (args: string[]) => Promise<CommandResult>;
  /** Whether OBS is on this PC (step 5). */
  obsInstalled?: () => Promise<boolean>;
  /** Tests: the system the messages are for (default: this PC's). */
  platform?: string;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** What the first-start screen shows for the public webhook address. */
export interface TunnelState {
  installed: boolean;
  /** Tailscale is signed in and connected. */
  running: boolean;
  /** This PC's Tailscale name (pc.tailnet.ts.net), when signed in. */
  host: string | null;
  /** The tailnet lets this PC use Funnel. */
  allowed: boolean;
  /** Funnel sends https://host to CamelBot's webhook port. */
  funnel: boolean;
}

/** Where Tailscale installs its command line on Windows; on Linux the tailscale command (its apt package). */
function tailscaleExe(): string {
  if (process.platform === "linux") return which("tailscale") ?? "tailscale";
  const installed = join(process.env.ProgramFiles ?? "C:\\Program Files", "Tailscale", "tailscale.exe");
  return existsSync(installed) ? installed : "tailscale";
}

function runTailscale(args: string[], timeoutMs = 8000): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(tailscaleExe(), args, { timeout: timeoutMs, windowsHide: true, env: outsideEnv() }, (err, stdout, stderr) => {
      const e = err as { code?: string | number } | null;
      // Not installed: no command to run.
      if (e?.code === "ENOENT") return resolve({ code: null, stdout: "", stderr: "" });
      resolve({ code: e ? (typeof e.code === "number" ? e.code : -1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/** Reads Tailscale's state and Funnel config (both read-only). */
export async function tunnelState(run: (args: string[]) => Promise<CommandResult>, publicPort: number): Promise<TunnelState> {
  const status = await run(["status", "--json"]);
  if (status.code === null) return { installed: false, running: false, host: null, allowed: false, funnel: false };
  let host: string | null = null;
  let running = false;
  let allowed = false;
  try {
    const j = JSON.parse(status.stdout) as { BackendState?: string; Self?: { DNSName?: string; CapMap?: Record<string, unknown> } };
    running = j.BackendState === "Running";
    host = j.Self?.DNSName?.replace(/\.$/, "") || null;
    allowed = Boolean(j.Self?.CapMap && Object.keys(j.Self.CapMap).some((k) => k === "funnel" || k.includes("/cap/funnel")));
  } catch {
    // Signed out or stopped: Tailscale answers with text, not JSON.
  }
  if (!running || !host) return { installed: true, running, host, allowed, funnel: false };
  const funnel = await run(["funnel", "status", "--json"]);
  return { installed: true, running, host, allowed, funnel: funnelServes(funnel.stdout, host, publicPort) };
}

/** True when Funnel is on for host:443 and its "/" goes to CamelBot's webhook port. */
export function funnelServes(json: string, host: string, publicPort: number): boolean {
  try {
    const j = JSON.parse(json) as { AllowFunnel?: Record<string, boolean>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> };
    const key = `${host}:443`;
    const proxy = j.Web?.[key]?.Handlers?.["/"]?.Proxy ?? "";
    return Boolean(j.AllowFunnel?.[key]) && new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${publicPort}/?$`).test(proxy);
  } catch {
    return false;
  }
}

/** Linux: Tailscale lets only root, or the user named its operator, change Funnel. */
export const LINUX_OPERATOR_COMMAND = "sudo tailscale set --operator=$USER";

/** Tailscale refused because this Linux user is not its operator ("Access denied", "--operator" in its hint). */
export function needsOperator(text: string): boolean {
  return /access denied|--operator|permission denied|must be root/i.test(text);
}

/** The first link in Tailscale's output (where the tailnet's admin allows Funnel). */
export function linkIn(text: string): string | null {
  return /https:\/\/login\.tailscale\.com\/\S+/.exec(text)?.[0] ?? null;
}

/**
 * The first-start screen: the public webhook address (Tailscale Funnel), the streamer's own Kick app, the sign-ins,
 * then (optional) CamelBot's language, keys and voice, and OBS. Everything here is read-only except "Turn on Funnel",
 * which runs `tailscale funnel --bg <webhook port>`; the keys, settings and voice use their own routes.
 */
export function registerSetup(app: FastifyInstance, d: SetupDeps): void {
  const run = d.tailscale ?? ((args: string[]) => runTailscale(args));
  const linux = (d.platform ?? process.platform) === "linux";

  app.get("/api/setup", async () => {
    const tunnel = await tunnelState(run, d.publicPort);
    const url = tunnel.funnel && tunnel.host ? `https://${tunnel.host}` : null;
    const kick = { clientId: d.secrets.source("kickClientId"), clientSecret: d.secrets.source("kickClientSecret") };
    const accounts = d.accounts();
    return {
      tunnel: { ...tunnel, url },
      redirectUri: d.redirectUri,
      webhookUrl: url ? `${url}/webhooks/kick` : null,
      kick,
      accounts,
      keys: { anthropicApiKey: d.secrets.source("anthropicApiKey"), elevenLabsApiKey: d.secrets.source("elevenLabsApiKey") },
      obs: { installed: d.obsInstalled ? await d.obsInstalled().catch(() => false) : false },
      done: kick.clientId !== "none" && kick.clientSecret !== "none" && Boolean(accounts.streamer),
    };
  });

  app.post("/api/setup/funnel", async (_req, reply) => {
    const tunnel = await tunnelState(run, d.publicPort);
    if (!tunnel.installed) return reply.code(409).send({ error: "Install Tailscale first." });
    if (!tunnel.running) {
      return reply.code(409).send({ error: linux ? "Sign in to Tailscale first: run sudo tailscale up in a terminal and open the link it shows." : "Open Tailscale and sign in first." });
    }
    const r = await run(["funnel", "--bg", String(d.publicPort)]);
    const after = await tunnelState(run, d.publicPort);
    if (after.funnel) return { ok: true };
    // Funnel not allowed on this tailnet yet: Tailscale prints the admin page that allows it.
    const link = linkIn(`${r.stdout}\n${r.stderr}`);
    if (link) return reply.code(409).send({ error: "Allow Funnel for this PC on Tailscale's page, then press Turn on Funnel again.", link });
    const said = `${r.stdout}\n${r.stderr}`;
    if (linux && needsOperator(said)) {
      return reply.code(409).send({ error: `Tailscale needs your OK once: run ${LINUX_OPERATOR_COMMAND} in a terminal, then press Turn on Funnel again.`, command: LINUX_OPERATOR_COMMAND });
    }
    return reply.code(422).send({ error: (r.stderr || r.stdout).trim().split("\n").pop() || "Tailscale did not turn Funnel on." });
  });
}
