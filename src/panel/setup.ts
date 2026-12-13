import type { FastifyInstance } from "fastify";
import { type CommandResult, runTailscale, tunnelState, turnOnFunnel } from "../kick/tunnel.js";
import type { SecretStore } from "../settings/settings.js";

export interface SetupDeps {
  secrets: SecretStore;
  accounts(): { streamer: string | null; bot: string | null; channel: string };
  /** Whether CamelBot's own account is a moderator here (from its badge in chat); null until it has written once. */
  botModerator(): boolean | null;
  /** The real app, which owns the public address; false for a test copy. */
  main: boolean;
  /** Funnel was just turned on: Kick's events can come again. */
  funnelOn?: () => void;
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

/**
 * The first-start screen: the public webhook address (Tailscale Funnel), the streamer's own Kick app, the sign-ins,
 * then (optional) CamelBot's language, keys and voice, and OBS. Everything here is read-only except "Turn on Funnel",
 * which runs `tailscale funnel --bg <webhook port>`; the keys, settings and voice use their own routes.
 */
export function registerSetup(app: FastifyInstance, d: SetupDeps): void {
  const run = d.tailscale ?? ((args: string[]) => runTailscale(args));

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
      accounts: { ...accounts, botModerator: accounts.bot ? d.botModerator() : null },
      keys: { anthropicApiKey: d.secrets.source("anthropicApiKey"), elevenLabsApiKey: d.secrets.source("elevenLabsApiKey") },
      obs: { installed: d.obsInstalled ? await d.obsInstalled().catch(() => false) : false },
      done: kick.clientId !== "none" && kick.clientSecret !== "none" && Boolean(accounts.streamer),
    };
  });

  app.post("/api/setup/funnel", async (_req, reply) => {
    const r = await turnOnFunnel(run, d.publicPort, d.main, d.platform);
    if (r.ok) {
      d.funnelOn?.();
      return { ok: true };
    }
    const { ok: _ok, status, ...body } = r;
    return reply.code(status).send(body);
  });
}
