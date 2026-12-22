import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from "fastify";
import type { Logger } from "./logger.js";
import type { KickOAuth } from "./kick/oauth.js";
import type { KickAccount } from "./kick/types.js";
import type { WebhookInbox } from "./kick/webhook.js";
import { hostName, isLocalHost } from "./panel/localHost.js";

export interface StatusInfo {
  streamer?: { username: string; userId: number };
  bot?: { username: string; userId: number };
  channelSlug: string;
  publicPort: number;
}

export interface PrivateServerDeps {
  log: Logger;
  oauth: KickOAuth;
  status(): StatusInfo;
  /** Finishes a Kick login and returns a short human-readable result. */
  completeLogin(code: string, state: string): Promise<{ account: KickAccount; username: string; notes: string[] }>;
  /** Stops CamelBot; StreamCamels starts it again (the panel's Restart, sign-out). With npm start it just stops. */
  restart?: () => void;
  /** The panel is served at "/"; the plain login page then lives at /accounts only. */
  hasPanel?: boolean;
  /** The Kick app's redirect URL (KICK_REDIRECT_URI): the host in it answers too, or a login could never come back. */
  redirectUri?: string;
  /** Run by the desktop app: sign-in ends in the browser, so its pages point back to the app, not to "/". */
  inApp?: boolean;
}

export interface PublicServerDeps {
  log: Logger;
  inbox: WebhookInbox;
}

function hostOf(url: string | undefined): string {
  try {
    return url ? hostName(new URL(url).host).toLowerCase() : "";
  } catch {
    return "";
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;background:#141210;color:#efe6d8}
a{color:#f2c46d}code{background:#2a2420;padding:2px 6px;border-radius:4px}li{margin:4px 0}</style></head>
<body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

/** A web page elsewhere cannot add this header to a request to localhost without a CORS preflight, which never succeeds here. */
export const PANEL_HEADER = "x-camelbot";

/**
 * The only changes that come without the panel's header, by the route's own address: Dota sends its game state (checked
 * by the token in it, src/dota/gsi.ts), and a restart carries its own value of the header (checked in the route).
 */
const NO_PANEL_HEADER = new Set(["/dota/gsi", "/admin/restart"]);

/**
 * Private server: Kick login and status. Listens on 127.0.0.1 only and must never be exposed publicly
 * (anyone who can open /login could connect their own Kick account).
 */
export function buildPrivateServer(deps: PrivateServerDeps): FastifyInstance {
  const app = Fastify({
    loggerInstance: deps.log.child({ server: "private" }) as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }),
    // Live feeds (the panel, the OBS overlays) reconnect at once; without this a restart could wait on them forever
    // (it happened on 3 Dec 2026: an OBS overlay reconnected while CamelBot was closing).
    forceCloseConnections: true,
  });

  // Every request: the Host must be this PC's own name (stops DNS rebinding), and every change needs the panel's header
  // (stops other web pages). Decided on the route the router picked, never on the address as typed: "/%61pi/x" is
  // "/api/x" to the router, and a check on the text let it through (22 Dec 2026).
  const loginHost = hostOf(deps.redirectUri);
  app.addHook("onRequest", async (req, reply) => {
    const route = req.routeOptions.url;
    const backFromLogin = route === "/callback" && loginHost !== "" && hostName(req.headers.host ?? "").toLowerCase() === loginHost;
    if (!isLocalHost(req.headers.host) && !backFromLogin) return reply.code(403).send({ error: "This panel only opens on this PC (localhost)." });
    if (req.method === "GET" || req.method === "HEAD" || !route || NO_PANEL_HEADER.has(route)) return;
    if (req.headers[PANEL_HEADER] !== "panel") return reply.code(403).send({ error: "Missing panel header." });
  });

  // The pid lets the desktop app tell its own CamelBot from another one already on this port (private server only).
  app.get("/health", async () => ({ ok: true, pid: process.pid }));

  // A web page cannot send this custom header to localhost without a CORS preflight, which this server never allows.
  app.post("/admin/restart", async (req, reply) => {
    if (req.headers["x-camelbot"] !== "restart" || !deps.restart) return reply.code(403).send({ error: "forbidden" });
    const restart = deps.restart;
    setTimeout(restart, 100).unref();
    return reply.code(202).send({ restarting: true });
  });

  const accountsPage = async (_req: unknown, reply: import("fastify").FastifyReply) => {
    const s = deps.status();
    const line = (label: string, who?: { username: string }) =>
      `<li>${label}: ${who ? `<b>${escapeHtml(who.username)}</b>` : "not logged in"}</li>`;
    reply.type("text/html").send(
      page(
        "StreamCamels",
        `<ul>${line("Streamer account", s.streamer)}${line("CamelBot account (optional)", s.bot)}
         <li>Channel: <code>${escapeHtml(s.channelSlug)}</code></li>
         <li>Webhook server: <code>http://127.0.0.1:${s.publicPort}/webhooks/kick</code> (exposed with Tailscale Funnel)</li></ul>
         <p><a href="/login?account=streamer">Log in the streamer account</a> · <a href="/login?account=bot">Log in a separate CamelBot account</a></p>`,
      ),
    );
  };
  app.get("/accounts", accountsPage);
  if (!deps.hasPanel) app.get("/", accountsPage);

  app.get<{ Querystring: { account?: string } }>("/login", async (req, reply) => {
    const account: KickAccount = req.query.account === "bot" ? "bot" : "streamer";
    const { url } = deps.oauth.createAuthorizeUrl(account);
    return reply.redirect(url);
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string; error_description?: string } }>(
    "/callback",
    async (req, reply) => {
      reply.type("text/html");
      const back = deps.inApp ? "<p>You can close this tab and go back to StreamCamels.</p>" : `<p><a href="/">Back</a></p>`;
      const { code, state, error, error_description } = req.query;
      if (error || !code || !state) {
        return reply.code(400).send(page("Login failed", `<p>${escapeHtml(error_description ?? error ?? "Missing code or state.")}</p>${back}`));
      }
      try {
        const done = await deps.completeLogin(code, state);
        const notes = done.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("");
        return reply.send(
          page("Logged in", `<p>${escapeHtml(done.account)} account: <b>${escapeHtml(done.username)}</b></p><ul>${notes}</ul>${back}`),
        );
      } catch (err) {
        deps.log.error({ err }, "Kick login failed");
        return reply.code(400).send(page("Login failed", `<p>${escapeHtml((err as Error).message)}</p>${back}`));
      }
    },
  );

  return app;
}

/** Public server: only Kick webhooks and a health check. This is the one port Tailscale Funnel exposes. */
export function buildPublicServer(deps: PublicServerDeps): FastifyInstance {
  const app = Fastify({
    loggerInstance: deps.log.child({ server: "public" }) as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 1024 * 1024,
  });

  // Signatures are computed over the exact bytes Kick sent, so keep the body as a raw string.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));

  app.get("/health", async () => ({ ok: true }));

  app.post("/webhooks/kick", async (req, reply) => {
    const raw = typeof req.body === "string" ? req.body : "";
    const { result, dispatch } = await deps.inbox.handle(req.headers, raw);
    await reply.code(result.status).type("text/plain").send(result.body);
    setImmediate(() => {
      dispatch().catch((err) => deps.log.error({ err }, "webhook dispatch failed"));
    });
  });

  return app;
}
