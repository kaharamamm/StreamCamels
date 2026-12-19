import type { FastifyInstance } from "fastify";
import type { AppLink, DesktopChange } from "../core/appLink.js";

const DESKTOP_SWITCHES = ["startAtLogin", "showAtLogin", "minimizeToTray", "closeToTray", "autoUpdate"] as const;
import type { PanelHub } from "./hub.js";

export interface AppRoutesDeps {
  /** Null when CamelBot runs without the desktop app (npm start): no updates or channels then. */
  link: AppLink | null;
  hub: PanelHub;
  signOut(): void;
}

/**
 * The desktop app's part of the panel: StreamCamels updates, the channels on this PC, and signing out of Kick. The app
 * does the work (desktop/main.ts); these routes pass the panel's asks to it and its state back (also live, as "app").
 */
export function registerAppRoutes(app: FastifyInstance, d: AppRoutesDeps): void {
  d.link?.subscribe((info) => d.hub.send("app", info));

  app.get("/api/app", async () => (d.link ? { inApp: true, ...d.link.info } : { inApp: false }));

  const needApp = (reply: import("fastify").FastifyReply) => reply.code(409).send({ error: "Only the StreamCamels app does this." });

  app.post("/api/app/update/check", async (_req, reply) => {
    if (!d.link) return needApp(reply);
    d.link.send({ update: "check" });
    return { ok: true };
  });

  // The app asks first when the stream is live (a restart stops CamelBot for a few seconds).
  app.post("/api/app/update/install", async (_req, reply) => {
    if (!d.link) return needApp(reply);
    if (d.link.info?.update.status !== "ready") return reply.code(409).send({ error: "No update is ready yet." });
    d.link.send({ update: "install" });
    return { ok: true };
  });

  app.post("/api/app/update/download", async (_req, reply) => {
    if (!d.link) return needApp(reply);
    if (d.link.info?.update.status !== "available") return reply.code(409).send({ error: "No new version is waiting." });
    d.link.send({ update: "download" });
    return { ok: true };
  });

  // Settings → Start and close: what the app does on its own on this PC. Only true or false switches pass.
  app.post<{ Body: Record<string, unknown> }>("/api/app/desktop", async (req, reply) => {
    if (!d.link) return needApp(reply);
    const change: DesktopChange = {};
    for (const key of DESKTOP_SWITCHES) {
      const v = req.body?.[key];
      if (v === undefined) continue;
      if (typeof v !== "boolean") return reply.code(400).send({ error: `${key} is on or off` });
      change[key] = v;
    }
    if (!Object.keys(change).length) return reply.code(400).send({ error: "Nothing to change" });
    d.link.send({ desktop: change });
    return { ok: true };
  });

  app.post("/api/app/channels/add", async (_req, reply) => {
    if (!d.link) return needApp(reply);
    d.link.send({ profile: "add" });
    return { ok: true };
  });

  app.post<{ Body: { id?: unknown } }>("/api/app/channels/:action", async (req, reply) => {
    if (!d.link) return needApp(reply);
    const action = (req.params as { action: string }).action;
    const id = req.body?.id;
    if ((action !== "switch" && action !== "remove") || typeof id !== "string") return reply.code(400).send({ error: "Unknown channel" });
    const profiles = d.link.info?.profiles ?? [];
    const target = profiles.find((p) => p.id === id);
    if (!target) return reply.code(404).send({ error: "Unknown channel" });
    if (action === "remove" && (id === d.link.info?.profile || id === profiles[0]?.id)) {
      return reply.code(409).send({ error: id === d.link.info?.profile ? "Open another channel first." : "The first channel stays; sign out instead." });
    }
    d.link.send({ profile: action, id });
    return { ok: true };
  });

  // Kick sign-out works without the app too.
  app.post("/api/kick/sign-out", async () => {
    // Answer first: CamelBot restarts right after.
    setTimeout(() => d.signOut(), 200).unref();
    return { ok: true };
  });
}
