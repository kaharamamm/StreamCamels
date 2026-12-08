import type { FastifyInstance, FastifyReply } from "fastify";
import type { LiveBitrate } from "../obs/bitrate.js";
import type { ObsConfig } from "../obs/config.js";
import type { ObsHelpers } from "../obs/helpers.js";
import type { ScriptLoader } from "../obs/scripts.js";

export interface ObsSetupDeps {
  config: ObsConfig;
  bitrate: LiveBitrate;
  scripts: ScriptLoader;
  helpers: ObsHelpers;
}

async function answer(reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> {
  try {
    return await fn();
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    return reply.code(409).send({ error: (err as Error).message, ...(typeof code === "string" ? { code } : {}) });
  }
}

/** Stream → OBS setup: every stream setting of OBS's profile, the automatic setup, and the live bitrate. */
export function registerObsSetup(app: FastifyInstance, d: ObsSetupDeps): void {
  app.get("/api/obs/config", async (_req, reply) => answer(reply, () => d.config.read()));

  // One-click setup: the bitrate script, the WebSocket connection, and letting CamelBot open OBS.
  app.post("/api/obs/script/load", async (_req, reply) => answer(reply, async () => ({ message: await d.scripts.load() })));
  app.post("/api/obs/connect-auto", async (_req, reply) => answer(reply, async () => ({ message: await d.helpers.connect() })));
  // Find OBS met an open OBS with its server off: close it, turn the server on, open it again (issue #1).
  app.post("/api/obs/restart", async (_req, reply) => answer(reply, async () => ({ message: await d.helpers.restart() })));

  app.post<{ Params: { part: string }; Body: Record<string, unknown> | undefined }>("/api/obs/config/:part", async (req, reply) => {
    const b = req.body ?? {};
    const s = (k: string) => String(b[k] ?? "");
    const n = (k: string) => Number(b[k]);
    const flag = (k: string) => b[k] === true;
    const c = d.config;
    const parts: Record<string, () => Promise<string>> = {
      destination: () => c.saveDestination(s("server"), s("key")),
      encoder: () => c.saveEncoder(s("id"), b.values && typeof b.values === "object" ? (b.values as Record<string, unknown>) : {}),
      mode: () => c.saveMode(s("mode") === "Advanced" ? "Advanced" : "Simple"),
      video: () =>
        c.saveVideo({ baseWidth: n("baseWidth"), baseHeight: n("baseHeight"), outputWidth: n("outputWidth"), outputHeight: n("outputHeight"), fpsNum: n("fpsNum"), fpsDen: n("fpsDen") || 1, scaleType: s("scaleType") }),
      audio: () => c.saveAudio({ sampleRate: n("sampleRate"), channels: s("channels"), bitrate: n("bitrate") }),
      network: () =>
        c.saveNetwork({
          reconnect: flag("reconnect"),
          retryDelay: n("retryDelay"),
          maxRetries: n("maxRetries"),
          obsDynamic: flag("obsDynamic"),
          delay: flag("delay"),
          delaySec: n("delaySec"),
          autoBitrate: flag("autoBitrate"),
          floor: n("floor"),
        }),
      recording: () => c.saveRecording({ path: s("path"), format: s("format") }),
    };
    const fn = parts[req.params.part];
    if (!fn) return reply.code(404).send({ error: "Unknown OBS setting" });
    return answer(reply, async () => ({ message: await fn() }));
  });

  app.get("/api/obs/auto", async () => ({ detection: d.config.lastDetection() }));
  app.post("/api/obs/auto/detect", async (_req, reply) => answer(reply, async () => ({ detection: await d.config.detect() })));
  app.post("/api/obs/auto/apply", async (_req, reply) => answer(reply, () => d.config.applyDetection()));

  app.get("/api/obs/bitrate", async () => d.bitrate.view());
  app.post<{ Body: { kbps?: number } | undefined }>("/api/obs/bitrate", async (req, reply) => answer(reply, async () => ({ message: d.bitrate.set(Number(req.body?.kbps)) })));
}
