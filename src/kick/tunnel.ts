import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { outsideEnv, which } from "../util/platform.js";

// CamelBot's public webhook address: Tailscale Funnel, read and set through Tailscale's command line.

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
  /** The port on this PC Funnel sends https://host to now, or null when Funnel is off. */
  port: number | null;
}

/** Where Tailscale installs its command line on Windows; on Linux the tailscale command (its apt package). */
function tailscaleExe(): string {
  if (process.platform === "linux") return which("tailscale") ?? "tailscale";
  const installed = join(process.env.ProgramFiles ?? "C:\\Program Files", "Tailscale", "tailscale.exe");
  return existsSync(installed) ? installed : "tailscale";
}

export function runTailscale(args: string[], timeoutMs = 8000): Promise<CommandResult> {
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
  if (status.code === null) return { installed: false, running: false, host: null, allowed: false, funnel: false, port: null };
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
  if (!running || !host) return { installed: true, running, host, allowed, funnel: false, port: null };
  const funnel = await run(["funnel", "status", "--json"]);
  const port = funnelPort(funnel.stdout, host);
  return { installed: true, running, host, allowed, funnel: port === publicPort, port };
}

/** The port on this PC that Funnel sends host:443's "/" to; null when Funnel is off or leads elsewhere. */
export function funnelPort(json: string, host: string): number | null {
  try {
    const j = JSON.parse(json) as { AllowFunnel?: Record<string, boolean>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> };
    const key = `${host}:443`;
    const proxy = j.Web?.[key]?.Handlers?.["/"]?.Proxy ?? "";
    const port = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/?$/.exec(proxy)?.[1];
    return j.AllowFunnel?.[key] && port ? Number(port) : null;
  } catch {
    return null;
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

export type FunnelResult = { ok: true } | { ok: false; status: 409 | 422; error: string; link?: string; command?: string };

/**
 * Points the public address at CamelBot's webhook port. A test copy (`main` false) never takes the address away from
 * the real app: that is how it lost every Kick event from 8 to 12 Dec 2026.
 */
export async function turnOnFunnel(
  run: (args: string[]) => Promise<CommandResult>,
  publicPort: number,
  main: boolean,
  platform: string = process.platform,
): Promise<FunnelResult> {
  const linux = platform === "linux";
  const fail = (status: 409 | 422, error: string, more: { link?: string; command?: string } = {}): FunnelResult => ({ ok: false, status, error, ...more });
  const tunnel = await tunnelState(run, publicPort);
  if (!tunnel.installed) return fail(409, "Install Tailscale first.");
  if (!tunnel.running) {
    return fail(409, linux ? "Sign in to Tailscale first: run sudo tailscale up in a terminal and open the link it shows." : "Open Tailscale and sign in first.");
  }
  if (!main && tunnel.port !== null && tunnel.port !== publicPort) {
    return fail(409, `The public address belongs to the StreamCamels on port ${tunnel.port}. This copy (port ${publicPort}) leaves it there.`);
  }
  const r = await run(["funnel", "--bg", String(publicPort)]);
  if ((await tunnelState(run, publicPort)).funnel) return { ok: true };
  const said = `${r.stdout}\n${r.stderr}`;
  // Funnel not allowed on this tailnet yet: Tailscale prints the admin page that allows it.
  const link = linkIn(said);
  if (link) return fail(409, "Allow Funnel for this PC on Tailscale's page, then press Turn on Funnel again.", { link });
  if (linux && needsOperator(said)) {
    return fail(409, `Tailscale needs your OK once: run ${LINUX_OPERATOR_COMMAND} in a terminal, then press Turn on Funnel again.`, { command: LINUX_OPERATOR_COMMAND });
  }
  return fail(422, (r.stderr || r.stdout).trim().split("\n").pop() || "Tailscale did not turn Funnel on.");
}
