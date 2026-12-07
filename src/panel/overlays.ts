import { createReadStream, existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { ChatLog } from "../core/chatLog.js";
import type { EventLog } from "../core/events.js";
import type { ObsBridge } from "../obs/obs.js";
import { EN } from "../i18n/en.js";
import { chatLang, ownerWords, t, type LineKey } from "../i18n/i18n.js";
import { ALERT_TYPES, AlertCenter, type AlertType } from "../overlays/alerts.js";
import type { SettingsStore } from "../settings/settings.js";
import type { PanelHub } from "./hub.js";

export interface OverlayDeps {
  port: number;
  hub: PanelHub;
  alerts: AlertCenter;
  chatLog: ChatLog;
  settings: SettingsStore;
  obs: ObsBridge;
  activity: ActivityLog;
  /** A raid played from here is kept on the Events screen. */
  events?: Pick<EventLog, "add">;
  soundsDir: string;
  /** What the song player should be doing (sent to each overlay page when it connects). */
  songState?: () => unknown;
}

const SOUND_TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".webm": "audio/webm" };
const MAX_SOUND_BYTES = 5 * 1024 * 1024;

/** The chat lines the overlay pages show (overlay.*), in the chat language with their {marks} left in. */
const OVERLAY_KEYS = (Object.keys(EN) as LineKey[]).filter((k) => k.startsWith("overlay."));

/** What the overlay pages need: their look and timing, CamelBot's name, the sound for each alert, their words. */
export function overlayConfig(settings: SettingsStore) {
  const s = settings.get();
  return { ...s.overlays, botName: s.bot.name, lang: chatLang(), lines: Object.fromEntries(OVERLAY_KEYS.map((k) => [k, t(k)])) };
}

/**
 * On-stream overlays: the alerts page and the chat box (OBS browser sources at /overlay/alerts.html and
 * /overlay/chat.html), their live feed, and the panel's controls for them.
 */
export function registerOverlays(app: FastifyInstance, d: OverlayDeps): void {
  d.alerts.subscribe((a) => d.hub.send("alert", a));
  d.chatLog.subscribe((entry, change) => d.hub.send("chat", { change, entry }));
  d.settings.onChange((_s, group) => {
    if (group === "overlays" || group === "bot") d.hub.send("settings", overlayConfig(d.settings));
  });

  app.get("/api/overlay/events", (req, reply) => {
    reply.hijack();
    d.hub.add(reply.raw);
    reply.raw.write(`event: settings\ndata: ${JSON.stringify(overlayConfig(d.settings))}\n\n`);
    if (d.songState) reply.raw.write(`event: songs\ndata: ${JSON.stringify(d.songState())}\n\n`);
    req.raw.on("close", () => reply.raw.end());
  });

  app.get<{ Querystring: { limit?: string } }>("/api/overlay/chat", async (req) =>
    d.chatLog.list({ limit: Math.min(30, Math.max(1, Number(req.query.limit ?? 12) || 12)) }).filter((c) => !c.deleted),
  );

  app.get("/api/overlay/alerts", async () => ({
    alerts: d.alerts.list(),
    urls: { alerts: `http://localhost:${d.port}/overlay/alerts.html`, chat: `http://localhost:${d.port}/overlay/chat.html` },
  }));

  app.post<{ Body: { type?: string } }>("/api/overlay/test", async (req, reply) => {
    const type = req.body?.type as AlertType;
    if (!ALERT_TYPES.includes(type)) return reply.code(400).send({ error: "Unknown alert type" });
    const a = d.alerts.push({ ...AlertCenter.sample(type, d.settings.get().bot.currency, ownerWords(d.settings.get().bot).title), test: true });
    return a ? { ok: true } : reply.code(409).send({ error: "That alert is switched off." });
  });

  // Kick's public API has no raid event, so the patron plays it from here.
  app.post<{ Body: { who?: string; viewers?: number } }>("/api/overlay/raid", async (req, reply) => {
    const who = String(req.body?.who ?? "").trim().replace(/^@/, "");
    if (!who) return reply.code(400).send({ error: "Who raided?" });
    const viewers = Number(req.body?.viewers);
    const amount = Number.isFinite(viewers) && viewers > 0 ? Math.round(viewers) : null;
    d.events?.add({ type: "raid", who: who.slice(0, 40), amount });
    const a = d.alerts.push({ type: "raid", who: who.slice(0, 40), amount, message: null, title: null });
    if (!a) return reply.code(409).send({ error: "The raid alert is switched off; the raid is kept in Events." });
    d.activity.add("kick", `Raid alert played for ${who}${a.amount ? ` (${a.amount} viewers)` : ""}`);
    return { ok: true };
  });

  app.post<{ Body: { id?: number } }>("/api/overlay/replay", async (req, reply) => (d.alerts.replay(Number(req.body?.id)) ? { ok: true } : reply.code(404).send({ error: "Not found" })));

  app.post("/api/overlay/skip", async () => {
    d.hub.send("skip", {});
    return { ok: true };
  });

  app.post<{ Body: { type?: string; fileName?: string; data?: string } }>("/api/overlay/sound", { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const type = req.body?.type as AlertType;
    const ext = extname(String(req.body?.fileName ?? "")).toLowerCase();
    if (!ALERT_TYPES.includes(type)) return reply.code(400).send({ error: "Unknown alert type" });
    if (!SOUND_TYPES[ext]) return reply.code(400).send({ error: "Use an mp3, wav, ogg, m4a or webm file." });
    const bytes = Buffer.from(String(req.body?.data ?? ""), "base64");
    if (!bytes.length || bytes.length > MAX_SOUND_BYTES) return reply.code(400).send({ error: "The file must be under 5 MB." });
    const name = `${type}-${Date.now()}${ext}`;
    mkdirSync(d.soundsDir, { recursive: true });
    writeFileSync(join(d.soundsDir, name), bytes);
    const old = d.settings.get().overlays.sounds[type];
    d.settings.update("overlays", { sounds: { ...d.settings.get().overlays.sounds, [type]: name } });
    if (old && /^[a-z]+-\d+\.[a-z0-9]+$/.test(old) && existsSync(join(d.soundsDir, old))) unlinkSync(join(d.soundsDir, old));
    d.activity.add("system", `New ${type} alert sound uploaded from the panel`);
    return { ok: true, name };
  });

  app.post<{ Body: { type?: string } }>("/api/overlay/sound/remove", async (req) => {
    const type = String(req.body?.type ?? "");
    const sounds = { ...d.settings.get().overlays.sounds };
    const old = sounds[type];
    delete sounds[type];
    d.settings.update("overlays", { sounds });
    if (old && /^[a-z]+-\d+\.[a-z0-9]+$/.test(old) && existsSync(join(d.soundsDir, old))) unlinkSync(join(d.soundsDir, old));
    return { ok: true };
  });

  app.get<{ Params: { file: string } }>("/overlay-sounds/:file", async (req, reply) => {
    const file = req.params.file;
    const type = SOUND_TYPES[extname(file).toLowerCase()];
    if (!/^[a-z]+-\d+\.[a-z0-9]+$/.test(file) || !type || !existsSync(join(d.soundsDir, file))) return reply.code(404).send();
    return reply.type(type).header("cache-control", "public, max-age=31536000, immutable").send(createReadStream(join(d.soundsDir, file)));
  });

  app.post<{ Body: { kind?: string } }>("/api/overlay/add-to-obs", async (req, reply) => {
    const alerts = req.body?.kind !== "chat";
    try {
      await d.obs.addBrowserOverlay(
        alerts ? "CamelBot alerts" : "CamelBot chat",
        `http://localhost:${d.port}/overlay/${alerts ? "alerts" : "chat"}.html`,
        alerts ? 1920 : 480,
        alerts ? 1080 : 820,
        alerts ? "fill" : "bottom-left",
      );
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });
}
