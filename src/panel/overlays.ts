import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { ChatLog } from "../core/chatLog.js";
import type { EventLog } from "../core/events.js";
import type { ObsBridge } from "../obs/obs.js";
import { EN } from "../i18n/en.js";
import { chatLang, t, type LineKey } from "../i18n/i18n.js";
import { ALERT_TYPES, AlertCenter, type AlertType } from "../overlays/alerts.js";
import { cameraFrameSize } from "../overlays/cameraFrame.js";
import { DESIGN_FILE_EXT, MAX_DESIGN_BYTES, packDesign, unpackDesign } from "../overlays/designFile.js";
import { activeDesign, MEDIA_FILE } from "../overlays/designs.js";
import { money } from "../util/money.js";
import { NO_PACK, type DesignPack } from "../overlays/designPack.js";
import type { SettingsStore } from "../settings/settings.js";
import type { PanelHub } from "./hub.js";
import { attachOverlaySocket } from "./overlaySocket.js";
import { SCENE_SCREENS, type SceneScreen } from "../overlays/sceneSwitch.js";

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
  /** The goal bar's numbers (sent to each overlay page when it connects). */
  goalState?: () => unknown;
  /** What the scene screens show (sent to each overlay page when it connects). */
  sceneState?: () => unknown;
  /** Starts the app's own copy of the countdowns again (the switch when one ends). */
  restartScenes?: (kind: string | null) => void;
  /** The streamer's ElevenLabs key, for "Make with ElevenLabs" (null without one). */
  elevenKey?: () => string | null;
  /** A scene screen's music is on air (true) or not: songs wait meanwhile. */
  holdSongs?: (on: boolean) => void;
  /** This PC's private designs and their pictures (the owner's own; none elsewhere). */
  pack?: DesignPack;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** A scene screen says every 30 s that its music is on air; one silent this long has closed (OBS quit, page gone). */
const MUSIC_CLAIM_MS = 75_000;
/** Going from one scene screen to another, the next one claims before songs come back. */
const MUSIC_RELEASE_MS = 1500;

/** The scene screens' music (scene_starting, scene_brb, scene_ending): kept and made like the alert sounds. */
const MUSIC_KEYS: readonly string[] = ["scene_starting", "scene_brb", "scene_ending"];
/** Each alert's sound, the big donation's own, and the scene screens' music. */
const SOUND_KEYS: readonly string[] = [...ALERT_TYPES, "donation_big", ...MUSIC_KEYS];
/** A sound kept for an alert: uploaded or made ("follow-1765530000000.mp3"); removed with it when replaced. */
const OWN_SOUND = /^[a-z_]+-\d+\.[a-z0-9]+$/;
/** A take made with ElevenLabs, waiting for "Use this" ("draft-follow-1765530000000.mp3"). */
const DRAFT = /^draft-([a-z_]+)-(\d+)\.mp3$/;
/** ElevenLabs' sound-effects model; a short alert costs it a few dozen credits. */
const SFX_MODEL = "eleven_text_to_sound_v3";
/** ElevenLabs' music model (about 450 credits for 30 s); v1 is retired on 31 Jan 2027. */
const MUSIC_MODEL = "music_v2_5";
/** An alert tier's picture or video: what it may be and how big. */
const MEDIA_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm" };
const MAX_MEDIA_BYTES = 30 * 1024 * 1024;

/** Every sound and picture the streamer's designs use (a sound still in use is never deleted with an alert's old one). */
function designFiles(settings: SettingsStore): Set<string> {
  const used = new Set<string>();
  for (const d of settings.get().overlays.designs)
    for (const list of Object.values(d.alerts.kinds))
      for (const t of list ?? []) {
        if (t.sound) used.add(t.sound);
        if (t.media) used.add(t.media.file);
      }
  return used;
}

/** A test alert: StreamCamels' sample of the kind, at an amount when one is given (a tier's), else its usual one. */
function testAlert(type: AlertType, s: ReturnType<SettingsStore["get"]>, big: boolean, amount: number | null) {
  const bigFrom = Math.max(1, s.donations.bigFrom);
  if (amount === null || type === "follow") return AlertCenter.sample(type, s.bot.currency, type === "donation" && big ? bigFrom : 0);
  const n = Math.max(1, Math.round(amount * 100) / 100);
  if (type === "donation") {
    const isBig = big || n >= bigFrom;
    return { ...AlertCenter.sample(type, s.bot.currency, isBig ? bigFrom : 0), amount: n, title: money(n, s.bot.currency), big: isBig };
  }
  return { ...AlertCenter.sample(type, s.bot.currency), amount: Math.round(n) };
}


const SOUND_TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".webm": "audio/webm" };
const MAX_SOUND_BYTES = 5 * 1024 * 1024;
const CAMERA_FRAME = "CamelBot camera frame";

/** The camera frame's width and shadow with the design in use. */
function frameSize(settings: SettingsStore, pack: DesignPack = NO_PACK) {
  const s = settings.get();
  return cameraFrameSize(s.overlays.camera.thickness, s.overlays.shadow, activeDesign(s.overlays.design, s.overlays.designs, pack));
}

/**
 * The chat lines the overlay pages show (overlay.*), in the chat language with their {marks} left in; and the word
 * for an anonymous gifter, which the alert card shows as a name.
 */
const OVERLAY_KEYS = (Object.keys(EN) as LineKey[]).filter((k) => k.startsWith("overlay.") || k === "thanks.anonymous");

/** What the overlay pages need: their look and timing, CamelBot's name, the sound for each alert, their words. */
export function overlayConfig(settings: SettingsStore, pack: DesignPack = NO_PACK) {
  const s = settings.get();
  const { designs, ...rest } = s.overlays;
  return { ...rest, cameraFrame: frameSize(settings, pack), design: activeDesign(s.overlays.design, designs, pack), bigFrom: s.donations.bigFrom, currency: s.bot.currency, botName: s.bot.name, lang: chatLang(), lines: Object.fromEntries(OVERLAY_KEYS.map((k) => [k, t(k)])) };
}

/**
 * On-stream overlays: the alerts page and the chat box (OBS browser sources at /overlay/alerts.html and
 * /overlay/chat.html), their live feed, and the panel's controls for them.
 */
export function registerOverlays(app: FastifyInstance, d: OverlayDeps): void {
  d.alerts.subscribe((a) => d.hub.send("alert", a));
  d.chatLog.subscribe((entry, change) => d.hub.send("chat", { change, entry }));
  // A new frame width or shadow (or a design with another shadow) changes the frame's size in OBS: fitted again.
  let frame = JSON.stringify(frameSize(d.settings, d.pack));
  d.settings.onChange((_s, group) => {
    if (group === "overlays" || group === "bot") d.hub.send("settings", overlayConfig(d.settings, d.pack));
    const now = JSON.stringify(frameSize(d.settings, d.pack));
    if (group !== "overlays" || now === frame) return;
    frame = now;
    if (!d.obs.snapshot().connected || !d.obs.snapshot().inputs.some((i) => i.name === CAMERA_FRAME)) return;
    d.obs.fitCameraFrame(CAMERA_FRAME, frameSize(d.settings, d.pack)).catch((err: Error) => d.activity.add("error", `The camera frame could not be fitted in OBS: ${err.message}`));
  });

  // The panel's design list: this PC's private designs, and the card styles and rooms it has pictures for.
  const pack = d.pack ?? NO_PACK;
  app.get("/api/overlay/pack", async () => ({ designs: pack.designs, looks: pack.looks, rooms: pack.rooms }));

  /** What a page gets first: its settings and the state of what it shows. */
  const firstFrames = (): Array<[string, unknown]> => [
    ["settings", overlayConfig(d.settings, d.pack)],
    ...(d.songState ? [["songs", d.songState()] as [string, unknown]] : []),
    ...(d.goalState ? [["goal", d.goalState()] as [string, unknown]] : []),
    ...(d.sceneState ? [["scene", d.sceneState()] as [string, unknown]] : []),
  ];

  // Pages from before the WebSocket (an OBS cache, a build still open) keep the event stream.
  app.get("/api/overlay/events", (req, reply) => {
    reply.hijack();
    d.hub.add(reply.raw);
    for (const [event, data] of firstFrames()) reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    req.raw.on("close", () => reply.raw.end());
  });

  // The overlay pages' live feed.
  const closeSockets = attachOverlaySocket(app.server, d.hub, d.port, firstFrames);
  app.addHook("onClose", async () => closeSockets());

  app.get<{ Querystring: { limit?: string } }>("/api/overlay/chat", async (req) =>
    d.chatLog.list({ limit: Math.min(30, Math.max(1, Number(req.query.limit ?? 12) || 12)) }).filter((c) => !c.deleted),
  );

  app.get("/api/overlay/alerts", async () => ({
    alerts: d.alerts.list(),
    /** The overlay words in the chat language: what a design's own words replace. */
    lines: overlayConfig(d.settings, d.pack).lines,
    urls: {
      alerts: `http://localhost:${d.port}/overlay/alerts.html`,
      chat: `http://localhost:${d.port}/overlay/chat.html`,
      goal: `http://localhost:${d.port}/overlay/goal.html`,
      camera: `http://localhost:${d.port}/overlay/camera.html`,
      starting: `http://localhost:${d.port}/overlay/scene.html?s=starting`,
      brb: `http://localhost:${d.port}/overlay/scene.html?s=brb`,
      ending: `http://localhost:${d.port}/overlay/scene.html?s=ending`,
    },
  }));

  app.post<{ Body: { type?: string; big?: boolean; amount?: number } }>("/api/overlay/test", async (req, reply) => {
    const type = req.body?.type as AlertType;
    if (!ALERT_TYPES.includes(type)) return reply.code(400).send({ error: "Unknown alert type" });
    const amount = Number.isFinite(Number(req.body?.amount)) && req.body?.amount !== undefined ? Number(req.body.amount) : null;
    const a = d.alerts.push({ ...testAlert(type, d.settings.get(), Boolean(req.body?.big), amount), test: true });
    return a ? { ok: true } : reply.code(409).send({ error: "That alert is switched off." });
  });

  // The alerts editor's own preview: the sample it plays in its page only (nothing goes to OBS).
  app.get<{ Querystring: { type?: string; amount?: string; big?: string } }>("/api/overlay/sample", async (req, reply) => {
    const type = req.query.type as AlertType;
    if (!ALERT_TYPES.includes(type)) return reply.code(400).send({ error: "Unknown alert type" });
    const amount = req.query.amount !== undefined && req.query.amount !== "" && Number.isFinite(Number(req.query.amount)) ? Number(req.query.amount) : null;
    return { ...testAlert(type, d.settings.get(), req.query.big === "1", amount), id: Date.now(), at: Date.now(), test: true };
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
    const type = String(req.body?.type ?? "");
    const ext = extname(String(req.body?.fileName ?? "")).toLowerCase();
    if (!SOUND_KEYS.includes(type)) return reply.code(400).send({ error: "Unknown alert type" });
    if (!SOUND_TYPES[ext]) return reply.code(400).send({ error: "Use an mp3, wav, ogg, m4a or webm file." });
    const bytes = Buffer.from(String(req.body?.data ?? ""), "base64");
    if (!bytes.length || bytes.length > MAX_SOUND_BYTES) return reply.code(400).send({ error: "The file must be under 5 MB." });
    const name = `${type}-${Date.now()}${ext}`;
    mkdirSync(d.soundsDir, { recursive: true });
    writeFileSync(join(d.soundsDir, name), bytes);
    useSound(type, name);
    d.activity.add("system", MUSIC_KEYS.includes(type) ? `New music for the ${type.slice(6)} screen uploaded from the panel` : `New ${type} alert sound uploaded from the panel`);
    return { ok: true, name };
  });

  /** Sets an alert's sound and deletes the one it replaces (if it was the streamer's own). */
  function useSound(type: string, name: string | null): void {
    const sounds = { ...d.settings.get().overlays.sounds };
    const old = sounds[type];
    if (name) sounds[type] = name;
    else delete sounds[type];
    d.settings.update("overlays", { sounds });
    if (old && old !== name && OWN_SOUND.test(old) && !designFiles(d.settings).has(old) && existsSync(join(d.soundsDir, old))) unlinkSync(join(d.soundsDir, old));
  }

  // The alerts editor's own sounds and pictures: kept in a library, picked per tier.
  app.get("/api/overlay/sounds", async () => ({
    files: existsSync(d.soundsDir) ? readdirSync(d.soundsDir).filter((f) => OWN_SOUND.test(f) && !f.startsWith("scene_") && SOUND_TYPES[extname(f).toLowerCase()]).sort() : [],
  }));
  app.post<{ Body: { fileName?: string; data?: string } }>("/api/overlay/library-sound", { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const ext = extname(String(req.body?.fileName ?? "")).toLowerCase();
    if (!SOUND_TYPES[ext]) return reply.code(400).send({ error: "Use an mp3, wav, ogg, m4a or webm file." });
    const bytes = Buffer.from(String(req.body?.data ?? ""), "base64");
    if (!bytes.length || bytes.length > MAX_SOUND_BYTES) return reply.code(400).send({ error: "The file must be under 5 MB." });
    const name = `sound-${Date.now()}${ext}`;
    mkdirSync(d.soundsDir, { recursive: true });
    writeFileSync(join(d.soundsDir, name), bytes);
    d.activity.add("system", "New alert sound uploaded from the panel");
    return { ok: true, name };
  });
  const mediaDir = join(dirname(d.soundsDir), "alert-media");
  app.post<{ Body: { fileName?: string; data?: string } }>("/api/overlay/media", { bodyLimit: Math.ceil(MAX_MEDIA_BYTES * 1.4) }, async (req, reply) => {
    const ext = extname(String(req.body?.fileName ?? "")).toLowerCase();
    if (!MEDIA_TYPES[ext]) return reply.code(400).send({ error: "Use a png, jpg, gif, webp, mp4 or webm file." });
    const bytes = Buffer.from(String(req.body?.data ?? ""), "base64");
    if (!bytes.length || bytes.length > MAX_MEDIA_BYTES) return reply.code(400).send({ error: "The file must be under 30 MB." });
    const name = `media-${Date.now()}${ext === ".jpeg" ? ".jpg" : ext}`;
    mkdirSync(mediaDir, { recursive: true });
    writeFileSync(join(mediaDir, name), bytes);
    d.activity.add("system", "New alert picture or video uploaded from the panel");
    return { ok: true, name };
  });
  app.get<{ Params: { file: string } }>("/alert-media/:file", async (req, reply) => {
    const file = req.params.file;
    if (!MEDIA_FILE.test(file) || !existsSync(join(mediaDir, file))) return reply.code(404).send();
    return reply.type(MEDIA_TYPES[extname(file).toLowerCase()]!).header("cache-control", "public, max-age=31536000, immutable").header("x-content-type-options", "nosniff").send(createReadStream(join(mediaDir, file)));
  });

  // A design as one file, with the pictures, videos and sounds it uses (src/overlays/designFile.ts). Only the
  // streamer's own designs: StreamCamels' and a private pack's are not saved out.
  app.get<{ Querystring: { id?: string } }>("/api/overlay/design-file", async (req, reply) => {
    const design = d.settings.get().overlays.designs.find((x) => x.id === req.query.id);
    if (!design) return reply.code(404).send({ error: "Only your own designs can be saved as a file." });
    const { text, missing } = packDesign(design, (kind, name) => {
      const path = join(kind === "media" ? mediaDir : d.soundsDir, name);
      return existsSync(path) ? readFileSync(path) : null;
    });
    const file = `${design.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "design"}${DESIGN_FILE_EXT}`;
    return reply
      .type("application/json")
      .header("content-disposition", `attachment; filename="design${DESIGN_FILE_EXT}"; filename*=UTF-8''${encodeURIComponent(file)}`)
      .header("x-missing-files", String(missing))
      .send(text);
  });
  app.post<{ Body: { text?: string } }>("/api/overlay/design-file", { bodyLimit: Math.ceil(MAX_DESIGN_BYTES * 1.4) + 1024 * 1024 }, async (req, reply) => {
    const designs = d.settings.get().overlays.designs;
    if (designs.length >= 30) return reply.code(409).send({ error: "You have 30 designs, the most there can be. Delete one first." });
    let unpacked;
    try {
      unpacked = unpackDesign(String(req.body?.text ?? ""), designs.map((x) => x.name), Date.now(), `own-${Date.now().toString(36)}`);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    for (const f of unpacked.files) {
      const dir = f.kind === "media" ? mediaDir : d.soundsDir;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, f.name), f.bytes);
    }
    d.settings.update("overlays", { designs: [...designs, unpacked.design] });
    d.activity.add("system", `Design "${unpacked.design.name}" imported from a file`);
    return { ok: true, id: unpacked.design.id, name: unpacked.design.name, files: unpacked.files.length };
  });

  // "Make with ElevenLabs": one take from the streamer's own description, with their own key. It waits as a draft
  // (playable in the panel) until "Use this"; the last three drafts of each sound are kept.
  app.post<{ Body: { type?: string; prompt?: string; seconds?: number } }>("/api/overlay/sound/make", async (req, reply) => {
    const type = String(req.body?.type ?? "");
    const prompt = String(req.body?.prompt ?? "").trim();
    const music = MUSIC_KEYS.includes(type);
    const seconds = music ? Math.min(120, Math.max(30, Number(req.body?.seconds) || 60)) : Math.min(5, Math.max(0.5, Number(req.body?.seconds) || 1.5));
    if (!SOUND_KEYS.includes(type)) return reply.code(400).send({ error: "Unknown alert type" });
    if (prompt.length < 3 || prompt.length > (music ? 2000 : 450)) return reply.code(400).send({ error: `Describe the ${music ? "music" : "sound"} in 3 to ${music ? 2000 : 450} characters.` });
    const key = d.elevenKey?.();
    if (!key) return reply.code(409).send({ error: "Add your ElevenLabs key under Settings → Keys first." });
    let res: Response;
    try {
      res = music
        ? await (d.fetchImpl ?? fetch)("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", {
            method: "POST",
            headers: { "xi-api-key": key, "content-type": "application/json" },
            body: JSON.stringify({ prompt, music_length_ms: Math.round(seconds * 1000), model_id: MUSIC_MODEL, force_instrumental: true }),
            signal: AbortSignal.timeout(240_000),
          })
        : await (d.fetchImpl ?? fetch)("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128", {
            method: "POST",
            headers: { "xi-api-key": key, "content-type": "application/json" },
            body: JSON.stringify({ text: prompt, duration_seconds: seconds, prompt_influence: 0.5, model_id: SFX_MODEL }),
            signal: AbortSignal.timeout(90_000),
          });
    } catch {
      return reply.code(502).send({ error: "ElevenLabs did not answer. Try again." });
    }
    if (!res.ok) {
      const why = res.status === 401 ? "ElevenLabs refused the key." : music && res.status === 403 ? "Making music needs a paid ElevenLabs plan." : res.status === 402 || res.status === 429 ? "Your ElevenLabs credits or limit ran out." : `ElevenLabs said no (${res.status}).`;
      return reply.code(502).send({ error: why });
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length) return reply.code(502).send({ error: "ElevenLabs sent an empty sound. Try again." });
    mkdirSync(d.soundsDir, { recursive: true });
    const name = `draft-${type}-${Date.now()}.mp3`;
    writeFileSync(join(d.soundsDir, name), bytes);
    const drafts = readdirSync(d.soundsDir)
      .filter((f) => DRAFT.exec(f)?.[1] === type)
      .sort()
      .reverse();
    for (const old of drafts.slice(3)) unlinkSync(join(d.soundsDir, old));
    const credits = Math.round(Number(res.headers.get("character-cost") ?? 0)) || null;
    d.activity.add("system", `${music ? `Music for the ${type.slice(6)} screen` : `A ${type} alert sound`} was made with ElevenLabs${credits ? ` (${credits} credits)` : ""}`);
    return { ok: true, name, credits };
  });

  app.post<{ Body: { type?: string; name?: string; keep?: boolean } }>("/api/overlay/sound/use", async (req, reply) => {
    const type = String(req.body?.type ?? "");
    const m = DRAFT.exec(String(req.body?.name ?? ""));
    if (!SOUND_KEYS.includes(type) || !m || m[1] !== type || !existsSync(join(d.soundsDir, m[0]))) return reply.code(404).send({ error: "That take is gone; make a new one." });
    // For an alert tier: kept in the library, the alert's own sound stays.
    if (req.body?.keep) {
      const kept = `sound-${m[2]}.mp3`;
      renameSync(join(d.soundsDir, m[0]), join(d.soundsDir, kept));
      d.activity.add("system", "New alert sound from ElevenLabs");
      return { ok: true, name: kept };
    }
    const name = `${type}-${m[2]}.mp3`;
    renameSync(join(d.soundsDir, m[0]), join(d.soundsDir, name));
    useSound(type, name);
    d.activity.add("system", MUSIC_KEYS.includes(type) ? `New music for the ${type.slice(6)} screen from ElevenLabs` : `New ${type} alert sound from ElevenLabs`);
    return { ok: true, name };
  });

  app.post<{ Body: { type?: string } }>("/api/overlay/sound/remove", async (req) => {
    useSound(String(req.body?.type ?? ""), null);
    return { ok: true };
  });

  app.get<{ Params: { file: string } }>("/overlay-sounds/:file", async (req, reply) => {
    const file = req.params.file;
    const type = SOUND_TYPES[extname(file).toLowerCase()];
    if (!(OWN_SOUND.test(file) || DRAFT.test(file)) || !type || !existsSync(join(d.soundsDir, file))) return reply.code(404).send();
    return reply.type(type).header("cache-control", "public, max-age=31536000, immutable").header("x-content-type-options", "nosniff").send(createReadStream(join(d.soundsDir, file)));
  });

  // Scene music on air: songs wait while any screen's music plays, and go on once none does.
  const claims = new Map<string, number>();
  const now = () => (d.now ?? Date.now)();
  let release: NodeJS.Timeout | undefined;
  let held = false;
  const settle = () => {
    for (const [kind, at] of claims) if (now() - at > MUSIC_CLAIM_MS) claims.delete(kind);
    const want = claims.size > 0;
    clearTimeout(release);
    if (want && !held) {
      held = true;
      d.holdSongs?.(true);
    } else if (!want && held) {
      release = setTimeout(() => {
        if (claims.size || !held) return;
        held = false;
        d.holdSongs?.(false);
      }, MUSIC_RELEASE_MS);
      release.unref();
    }
  };
  const sweep = setInterval(settle, 15_000);
  sweep.unref();
  app.addHook("onClose", async () => {
    clearInterval(sweep);
    clearTimeout(release);
  });
  app.post<{ Body: { kind?: string; on?: boolean } }>("/api/overlay/scene-music", async (req, reply) => {
    const kind = String(req.body?.kind ?? "");
    if (!Object.hasOwn(SCENE_SCREENS, kind)) return reply.code(400).send({ error: "Unknown scene screen" });
    if (req.body?.on) claims.set(kind, now());
    else claims.delete(kind);
    settle();
    return { ok: true, held };
  });

  // A scene screen asks, when it loads in OBS, whether it is on air already (OBS only says when that changes).
  app.get<{ Querystring: { s?: string } }>("/api/overlay/scene-on-air", async (req) => {
    const kind = req.query.s === "brb" || req.query.s === "ending" ? req.query.s : "starting";
    if (!d.obs.snapshot().connected) return { onAir: null };
    const pages = await d.obs.browsersOnAir().catch(() => null);
    if (!pages) return { onAir: null };
    return { onAir: pages.some((url) => /\/overlay\/scene\.html/.test(url) && (new URL(url, "http://x").searchParams.get("s") ?? "starting") === kind) };
  });

  // The panel's "Start the countdown again": the scene pages restart theirs (one kind, or all).
  app.post<{ Body: { kind?: string } }>("/api/overlay/scene-timer", async (req) => {
    const kind = req.body?.kind && Object.hasOwn(SCENE_SCREENS, req.body.kind) ? req.body.kind : null;
    d.hub.send("sceneTimer", { kind });
    d.restartScenes?.(kind);
    return { ok: true };
  });

  // The camera moved or was resized: the frame goes around it again.
  app.post("/api/overlay/camera/fit", async (_req, reply) => {
    if (!d.obs.snapshot().connected) return reply.code(409).send({ error: "OBS is not connected." });
    try {
      const cam = await d.obs.fitCameraFrame(CAMERA_FRAME, frameSize(d.settings, d.pack));
      if (!cam) return reply.code(409).send({ error: "No scene has both the camera frame and a camera." });
      d.activity.add("obs", `Fitted the camera frame around "${cam}" in OBS`);
      return { ok: true, camera: cam };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  app.post<{ Body: { kind?: string } }>("/api/overlay/add-to-obs", async (req, reply) => {
    const screen = SCENE_SCREENS[req.body?.kind as SceneScreen] as (typeof SCENE_SCREENS)[SceneScreen] | undefined;
    if (screen) {
      try {
        const made = await d.obs.addSceneScreen(screen.scene, screen.source, `http://localhost:${d.port}/overlay/scene.html?s=${String(req.body?.kind)}`);
        d.activity.add("obs", `${made ? "Made" : "Added to"} the OBS scene "${screen.scene}" with the ${screen.scene.toLowerCase()} screen`);
        return { ok: true, scene: screen.scene };
      } catch (err) {
        return reply.code(409).send({ error: (err as Error).message });
      }
    }
    const alerts = req.body?.kind !== "chat" && req.body?.kind !== "goal" && req.body?.kind !== "camera";
    try {
      if (req.body?.kind === "camera") {
        const cam = await d.obs.addCameraFrame(CAMERA_FRAME, `http://localhost:${d.port}/overlay/camera.html`, frameSize(d.settings, d.pack));
        d.activity.add("obs", cam ? `Put the camera frame over "${cam}" in OBS` : "Added the camera frame to OBS");
        return { ok: true, camera: cam };
      }
      if (req.body?.kind === "goal") {
        await d.obs.addBrowserOverlay("CamelBot goal", `http://localhost:${d.port}/overlay/goal.html`, 640, 150, "top-left");
        return { ok: true };
      }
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
