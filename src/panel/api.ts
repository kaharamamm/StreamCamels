import { existsSync } from "node:fs";
import { join } from "node:path";
import fastifyStatic from "@fastify/static";
import { registerSetup } from "./setup.js";
import { registerAppRoutes } from "./appInfo.js";
import type { AppLink } from "../core/appLink.js";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { ActivityKind, ActivityLog } from "../core/activity.js";
import type { EventLog } from "../core/events.js";
import type { ChatFilter, ChatLog } from "../core/chatLog.js";
import type { LiveState } from "../core/liveState.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { KickApi } from "../kick/api.js";
import type { ObsBridge } from "../obs/obs.js";
import type { ObsConfig } from "../obs/config.js";
import type { LiveBitrate } from "../obs/bitrate.js";
import type { ObsHelpers } from "../obs/helpers.js";
import type { ScriptLoader } from "../obs/scripts.js";
import type { LaunchOption } from "../dota/launchOption.js";
import type { DotaSettingsCopy } from "../dota/dotaSettings.js";
import { registerObsSetup } from "./obsSetup.js";
import { convertPrices } from "../settings/currency.js";
import { SETTINGS_GROUPS, settingsSchema, type SecretName, type SecretStore, type SettingsGroup, type SettingsStore } from "../settings/settings.js";
import { monthKey, startOfDay } from "../util/time.js";
import { registerAiUsage } from "./aiUsage.js";
import { registerModeration } from "./moderation.js";
import { registerOverlays } from "./overlays.js";
import { registerEvents } from "./events.js";
import { registerCommands } from "./commands.js";
import { registerPeople } from "./people.js";
import { registerSystem } from "./system.js";
import { registerDota } from "./dota.js";
import type { DotaService } from "../dota/dota.js";
import type { DotaKnowledge } from "../dota/knowledge/kb.js";
import type { ChannelInfo } from "../core/channelInfo.js";
import type { KickSite } from "../kick/site.js";
import type { OpenDota } from "../dota/opendota.js";
import type { SteamWeb } from "../dota/steam.js";
import type { MemoryStore } from "../brain/memory.js";
import type { CommandRegistry } from "../core/commands.js";
import type { CustomCommands } from "../plugins/customCommands.js";
import type { Polls } from "../plugins/polls.js";
import type { Giveaways } from "../plugins/giveaways.js";
import type { Markers } from "../stream/markers.js";
import type { GoalBar } from "../overlays/goal.js";
import type { SceneInfo } from "../overlays/scenes.js";
import type { SceneSwitch } from "../overlays/sceneSwitch.js";
import type { StreamEffects } from "../obs/effects.js";
import { registerStreamTools } from "./streamTools.js";
import type { TimerStore } from "../plugins/timers.js";
import type { AlertCenter } from "../overlays/alerts.js";
import type { Moderator } from "../moderation/moderator.js";
import { isLocalHost } from "./localHost.js";
import type { PanelHub } from "./hub.js";
import type { Changes } from "../core/changes.js";
import type { KickBanSync } from "../moderation/kickBans.js";
import type { StreamRecap } from "../stream/recap.js";
import type { Playlists } from "../songs/playlists.js";
import type { SongQueue } from "../songs/songs.js";
import { registerSongs } from "./songs.js";
import type { Rewards } from "../rewards/rewards.js";
import type { Speech } from "../rewards/speech.js";
import { registerRewards } from "./rewards.js";
import { registerVoice } from "./voice.js";
import type { VoiceBox } from "../voice/voices.js";
import type { BynoGame } from "../donations/bynogame.js";
import type { Donations } from "../donations/donations.js";
import type { Rates } from "../donations/rates.js";
import type { StreamElements } from "../donations/streamelements.js";
import type { Streamlabs } from "../donations/streamlabs.js";
import { registerDonations } from "./donations.js";
import { registerSounds } from "./sounds.js";
import { registerEarnings } from "./earnings.js";
import { Earnings } from "../earnings/earnings.js";
import type { EventLink } from "../kick/eventLink.js";
import type { Health } from "../health/health.js";
import type { CommandResult } from "../kick/tunnel.js";
import { Stats } from "../stats/stats.js";
import { registerStats } from "./stats.js";
import type { MediaShare } from "../sounds/share.js";
import type { Sounds } from "../sounds/sounds.js";
import type { SampleStore } from "../voice/samples.js";
import type { SpeechMeter } from "../voice/meter.js";
import type { FreeVoice } from "../voice/piper.js";
import { moderationSince, tokenBuckets, usageBetween, usageForDays } from "./usage.js";
import type { ChatLines } from "../i18n/chatLines.js";
import { registerLines } from "./lines.js";
import { registerDiscord } from "./discord.js";
import type { DiscordBot } from "../discord/discord.js";
import { overlayConfig } from "./overlays.js";
import type { DesignPack } from "../overlays/designPack.js";
import { SiteSetup, type SiteTools } from "../kick/siteLogin.js";

export interface PanelContext {
  port: number;
  /** Built panel files (vite build output). Missing in tests and before the first build. */
  panelDir: string | undefined;
  /** Set when the desktop app (StreamCamels) runs CamelBot: the panel page opens only in its window, which sends this token. */
  appToken?: string;
  db: Database;
  log: Logger;
  hub: PanelHub;
  changes: Changes;
  banSync: KickBanSync;
  recap: StreamRecap;
  songs: SongQueue;
  playlists: Playlists;
  rewards: Rewards;
  speech: Speech;
  ttsDir: string;
  voices: VoiceBox;
  bynogame: BynoGame;
  streamlabs: Streamlabs;
  streamelements: StreamElements;
  donations: Donations;
  rates: Rates;
  sounds: Sounds;
  share: MediaShare;
  spoken: () => Array<{ at: number; who: string; text: string; voice: string; lang: "tr" | "en" }>;
  skipSpeech: () => void;
  voiceSamples: SampleStore;
  speechMeter: SpeechMeter;
  freeVoice: FreeVoice;
  settings: SettingsStore;
  secrets: SecretStore;
  activity: ActivityLog;
  events: EventLog;
  chatLog: ChatLog;
  live: LiveState;
  obs: ObsBridge;
  obsConfig: ObsConfig;
  liveBitrate: LiveBitrate;
  obsScripts: ScriptLoader;
  obsHelpers: ObsHelpers;
  launchOption: LaunchOption;
  dotaSettings: DotaSettingsCopy;
  api: KickApi;
  now: () => number;
  accounts(): { streamer: string | null; bot: string | null; channel: string };
  aiProviders(): Array<{ name: string; available: boolean }>;
  /** CamelBot's chat lines in every language, and the AI translation of a language's missing ones (false: no AI). */
  lines: ChatLines;
  translateLines(lang: string): boolean;
  say(text: string, replyToMessageId?: string): Promise<void>;
  /** The King's own line, from his Kick account. */
  sayAsStreamer(text: string, replyToMessageId?: string): Promise<void>;
  /** Whether Kick's events reach this PC. */
  eventLink: EventLink;
  health: Health;
  botModerator(): boolean | null;
  tailscale: (args: string[]) => Promise<CommandResult>;
  /** The real app, which owns the public address (not a test copy). */
  ownsAddress: boolean;
  /** The streamer's Kick user id (= the channel). */
  homeId(): number | undefined;
  /** The patron, for private talk. */
  patron(): { userId: number; username: string } | undefined;
  talk(text: string, patron: { userId: number; username: string }): Promise<{ reply: string; lines: string[]; confirm: string | null }>;
  confirm(yes: boolean): Promise<string[]>;
  launchObs(): Promise<string>;
  /** Whether OBS is on this PC (for Open OBS or Download OBS). */
  obsInstalled(): Promise<boolean>;
  /** The desktop app (updates, channels); null without it. */
  appLink: AppLink | null;
  /** Signs out of Kick on this PC and restarts CamelBot. */
  signOut(): void;
  moderator: Moderator;
  alerts: AlertCenter;
  overlayHub: PanelHub;
  /** This PC's private designs and their pictures (the owner's own; none elsewhere). */
  designPack: DesignPack;
  soundsDir: string;
  fetchImpl: typeof fetch;
  memory: MemoryStore;
  registry: CommandRegistry;
  customCommands: CustomCommands;
  timers: TimerStore;
  polls: Polls;
  giveaways: Giveaways;
  markers: Markers;
  goal: GoalBar;
  scenes: SceneInfo;
  sceneSwitch?: SceneSwitch;
  effects: StreamEffects;
  dataDir: string;
  sharedDir: string;
  projectRoot: string;
  publicPort: number;
  /** The Kick app's redirect URL, shown on the first-start screen. */
  redirectUri: string;
  dota: DotaService;
  opendota: OpenDota;
  steam: SteamWeb;
  knowledge: DotaKnowledge;
  channelInfo: ChannelInfo;
  site: KickSite;
  /** Tests replace the browser download and the login window. */
  siteTools?: SiteTools;
  discord: DiscordBot;
}

const SECRET_NAMES: SecretName[] = ["anthropicApiKey", "geminiApiKey", "obsPassword", "steamApiKey", "elevenLabsApiKey", "discordBotToken", "groqApiKey", "kickClientId", "kickClientSecret"];
const ACTIVITY_KINDS: ActivityKind[] = ["system", "order", "ai", "reply", "welcome", "repeat", "mod", "kick", "timer", "obs", "dota", "error"];

/** A web page elsewhere cannot add this header to a request to localhost without a CORS preflight, which never succeeds here. */
export const PANEL_HEADER = "x-camelbot";
/** Sent by the desktop app's window with the token it gave CamelBot at start. */
export const APP_HEADER = "x-camelbot-app";

/**
 * The panel: its built files at "/", its JSON API under /api and live updates at /api/events.
 * Only for this PC: the Host must be localhost/127.0.0.1 (stops DNS rebinding) and every change must carry the
 * panel's header (stops other web pages from posting to it).
 */
export async function registerPanel(app: FastifyInstance, ctx: PanelContext): Promise<void> {

  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    if (!isLocalHost(req.headers.host)) return reply.code(403).send({ error: "This panel only opens on this PC (localhost)." });
    if (req.method !== "GET" && req.headers[PANEL_HEADER] !== "panel") return reply.code(403).send({ error: "Missing panel header." });
  });

  // The desktop app replaces the browser panel: a browser gets a pointer to the app instead (overlays stay open).
  if (ctx.appToken) {
    const token = ctx.appToken;
    app.addHook("onRequest", async (req, reply) => {
      const path = req.url.split("?")[0];
      if (path !== "/" && path !== "/index.html") return;
      if (req.headers[APP_HEADER] === token) return;
      reply
        .type("text/html")
        .send(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>StreamCamels</title><style>body{font:16px/1.5 system-ui,sans-serif;background:#0D0F12;color:#E6EAF0;display:grid;place-items:center;min-height:90vh;margin:0}</style></head><body><p>StreamCamels opens in its own window: the StreamCamels icon in the Start menu or the taskbar tray.</p></body></html>`,
        );
    });
  }

  if (ctx.panelDir && existsSync(join(ctx.panelDir, "index.html"))) {
    await app.register(fastifyStatic, { root: ctx.panelDir, prefix: "/", index: ["index.html"], wildcard: true });
  }
  // The pictures of this PC's private designs (src/overlays/designPack.ts), for the overlay pages.
  if (ctx.designPack.dir) {
    void app.register(fastifyStatic, { root: ctx.designPack.dir, prefix: "/design-pack/", decorateReply: false, index: false, allowedPath: (path) => /^\/(overlay-art|scene-art)\//.test(path) });
  }

  wireHub(ctx);

  app.get("/api/events", (req, reply) => {
    reply.hijack();
    ctx.hub.add(reply.raw);
    // system: the PC CamelBot runs on, so the panel names the right menus and folders (Windows or Linux).
    const hello = { live: ctx.live.view(), obs: ctx.obs.snapshot(), settings: ctx.settings.get(), link: ctx.eventLink.view(), health: ctx.health.summary(), system: process.platform === "linux" ? "linux" : "windows", alertsWaiting: ctx.alerts.waiting() };
    reply.raw.write(`event: hello\ndata: ${JSON.stringify(hello)}\n\n`);
    req.raw.on("close", () => reply.raw.end());
  });

  app.get("/api/overview", async () => overview(ctx));

  app.get("/api/settings", async () => ({
    settings: ctx.settings.get(),
    secrets: Object.fromEntries(SECRET_NAMES.map((n) => [n, ctx.secrets.source(n)])),
  }));

  // Global shortcuts (src/core/shortcuts.ts): while the panel waits for a new key, the app lets the keys go.
  app.post<{ Body: { on?: boolean } }>("/api/shortcuts/capture", async (req) => {
    ctx.appLink?.send({ shortcutsPaused: req.body?.on === true });
    return { ok: true, inApp: Boolean(ctx.appLink) };
  });
  // Pausing alerts (a shortcut, or the panel's Resume): new alerts wait and play in order afterwards.
  app.post<{ Body: { paused?: boolean } }>("/api/overlay/alerts-paused", async (req) => {
    const paused = req.body?.paused === true;
    const waiting = ctx.alerts.waiting();
    ctx.alerts.setPaused(paused);
    if (paused !== (waiting !== null)) ctx.activity.add("system", paused ? "Alerts paused from the panel: new ones wait" : `Alerts on again from the panel${waiting ? ` (${waiting} waiting play now)` : ""}`);
    return { ok: true, waiting: ctx.alerts.waiting() };
  });

  app.patch<{ Params: { group: string } }>("/api/settings/:group", async (req, reply) => {
    const group = req.params.group as SettingsGroup;
    if (!SETTINGS_GROUPS.includes(group)) return reply.code(404).send({ error: "Unknown settings group" });
    try {
      // A new currency converts the donation prices first, at the day's rate (checked before anything changes).
      const from = ctx.settings.get().bot.currency;
      const to = group === "bot" ? settingsSchema.shape.bot.parse({ ...ctx.settings.get().bot, ...(req.body ?? {}) }).currency : from;
      if (to !== from) {
        const rate = await ctx.rates.rate(from, to);
        if (rate === null) return reply.code(409).send({ error: `No exchange rate from ${from} to ${to} yet (the European Central Bank's rates could not be read). Try again in a minute.` });
        ctx.settings.update("donations", convertPrices(ctx.settings.get().donations, rate));
        ctx.activity.add("system", `Currency changed from ${from} to ${to}; donation prices converted at the day's rate`);
      }
      const saved = ctx.settings.update(group, (req.body ?? {}) as never);
      return { [group]: saved };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof z.ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : (err as Error).message });
    }
  });

  app.put<{ Params: { name: string }; Body: { value?: string | null } }>("/api/secrets/:name", async (req, reply) => {
    const name = req.params.name as SecretName;
    if (!SECRET_NAMES.includes(name)) return reply.code(404).send({ error: "Unknown secret" });
    ctx.secrets.set(name, req.body?.value ?? null);
    ctx.activity.add("system", `${name} ${req.body?.value ? "changed" : "removed"} from the panel`);
    return { [name]: ctx.secrets.source(name) };
  });

  app.get<{ Querystring: { filter?: string; q?: string; before?: string; limit?: string } }>("/api/chat", async (req) =>
    ctx.chatLog.list({
      filter: (req.query.filter as ChatFilter) ?? "all",
      ...(req.query.q ? { q: req.query.q } : {}),
      ...(req.query.before ? { before: Number(req.query.before) } : {}),
      limit: Number(req.query.limit ?? 100),
      botName: ctx.settings.get().bot.name,
    }),
  );

  // From the King's own account unless CamelBot is picked (owner, 12 Dec 2026).
  app.post<{ Body: { text?: string; replyTo?: string; as?: "you" | "bot" } }>("/api/chat/say", async (req, reply) => {
    const text = (req.body?.text ?? "").trim();
    if (!text) return reply.code(400).send({ error: "Write something first." });
    const post = req.body?.as === "bot" ? ctx.say : ctx.sayAsStreamer;
    await post(text.slice(0, 500), req.body?.replyTo || undefined);
    return { ok: true };
  });

  // The health check: every part, its state and its repair (owner, 12 Dec 2026).
  app.get("/api/health", async () => ctx.health.check());
  app.post<{ Params: { id: string } }>("/api/health/fix/:id", async (req, reply) => {
    try {
      const r = await ctx.health.fix(req.params.id);
      ctx.activity.add("system", `Health check: ${r.message}`);
      return r;
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message, report: await ctx.health.report(true) });
    }
  });
  app.post("/api/health/fix-all", async () => {
    const r = await ctx.health.fixAll();
    if (r.fixed.length || r.failed.length) ctx.activity.add("system", `Health check: ${r.fixed.length} repaired${r.failed.length ? `, ${r.failed.length} could not be` : ""}`);
    return r;
  });

  app.post("/api/kick-link/fix", async (_req, reply) => {
    const r = await ctx.eventLink.fix();
    if (r.ok) return { ok: true };
    const { ok: _ok, status, ...body } = r;
    return reply.code(status).send(body);
  });

  registerChatActions(app, ctx);

  app.get<{ Querystring: { kinds?: string; q?: string; before?: string; limit?: string } }>("/api/activity", async (req) => {
    const kinds = (req.query.kinds ?? "").split(",").filter((k): k is ActivityKind => ACTIVITY_KINDS.includes(k as ActivityKind));
    return ctx.activity.list({
      kinds,
      ...(req.query.q ? { q: req.query.q } : {}),
      ...(req.query.before ? { before: Number(req.query.before) } : {}),
      limit: Number(req.query.limit ?? 100),
    });
  });

  app.post<{ Body: { title?: string } }>("/api/stream/title", async (req, reply) => {
    const title = (req.body?.title ?? "").trim();
    if (!title) return reply.code(400).send({ error: "The title can't be empty." });
    await ctx.api.updateChannel({ stream_title: title.slice(0, 140) });
    ctx.live.title = title.slice(0, 140);
    ctx.activity.add("order", `Title changed from the panel: "${title.slice(0, 140)}"`);
    void ctx.live.refresh();
    return { ok: true };
  });

  app.get<{ Querystring: { q?: string } }>("/api/stream/categories", async (req) => {
    const q = (req.query.q ?? "").trim();
    if (q.length < 3) return [];
    return (await ctx.api.searchCategories(q)).slice(0, 12).map((c) => ({ id: c.id, name: c.name }));
  });

  app.post<{ Body: { id?: number; name?: string } }>("/api/stream/category", async (req, reply) => {
    const id = Number(req.body?.id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: "Pick a category." });
    await ctx.api.updateChannel({ category_id: id });
    if (req.body?.name) ctx.live.category = req.body.name;
    ctx.activity.add("order", `Category changed from the panel: ${req.body?.name ?? id}`);
    void ctx.live.refresh();
    return { ok: true };
  });

  registerObs(app, ctx);
  registerAiUsage(app, { db: ctx.db, settings: ctx.settings, secrets: ctx.secrets, now: ctx.now, providers: ctx.aiProviders });
  registerOverlays(app, { port: ctx.port, hub: ctx.overlayHub, alerts: ctx.alerts, chatLog: ctx.chatLog, settings: ctx.settings, obs: ctx.obs, activity: ctx.activity, events: ctx.events, soundsDir: ctx.soundsDir, songState: () => ctx.songs.state(), goalState: () => ctx.goal.state(), sceneState: () => ctx.scenes.state(), restartScenes: (kind) => ctx.sceneSwitch?.restart(kind), elevenKey: () => ctx.secrets.get("elevenLabsApiKey") ?? null, holdSongs: (on) => ctx.songs.hold(on), pack: ctx.designPack, fetchImpl: ctx.fetchImpl });
  registerEvents(app, {
    events: ctx.events,
    alerts: ctx.alerts,
    rates: ctx.rates,
    settings: ctx.settings,
    now: ctx.now,
    since: () => streamWindow(ctx),
    startOfToday: () => startOfDay(ctx.now(), ctx.settings.get().bot.timezone),
  });
  registerRewards(app, { api: ctx.api, since: () => streamWindow(ctx), rewards: ctx.rewards, speech: ctx.speech, settings: ctx.settings, ttsDir: ctx.ttsDir });
  registerVoice(app, { voices: ctx.voices, speech: ctx.speech, settings: ctx.settings, secrets: ctx.secrets, obs: ctx.obs, activity: ctx.activity, spoken: ctx.spoken, skipSpeech: ctx.skipSpeech, samples: ctx.voiceSamples, meter: ctx.speechMeter, freeVoice: ctx.freeVoice });
  registerDonations(app, {
    donations: ctx.donations,
    rates: ctx.rates,
    feeds: { bynogame: ctx.bynogame, streamlabs: ctx.streamlabs, streamelements: ctx.streamelements },
    settings: ctx.settings,
    secrets: ctx.secrets,
    obs: ctx.obs,
    activity: ctx.activity,
    now: ctx.now,
    since: () => streamWindow(ctx),
    startOfToday: () => startOfDay(ctx.now(), ctx.settings.get().bot.timezone),
  });
  const earnings = new Earnings({
    db: ctx.db,
    now: ctx.now,
    timezone: () => ctx.settings.get().bot.timezone,
    rates: () => ctx.settings.get().earnings,
    currency: () => ctx.settings.get().bot.currency,
    usdRate: () => ctx.rates.rate("USD", ctx.settings.get().bot.currency).catch(() => null),
    liveSince: () => ctx.live.view().startedAt ?? null,
    blerpRewards: () => ctx.settings.get().sounds.blerpRewards,
  });
  registerEarnings(app, { earnings, ratesDate: () => ctx.rates.date() });
  registerStats(
    app,
    new Stats({
      db: ctx.db,
      now: ctx.now,
      earnings,
      live: () => ctx.live.view(),
      activeSubs: () => ctx.channelInfo.activeSubs(),
      hasSubscribers: () => ctx.channelInfo.hasSubscribers(),
      kickCheckedAt: () => ctx.channelInfo.checkedAt(),
    }),
    { db: ctx.db, now: ctx.now, refreshKick: () => ctx.channelInfo.refresh() },
  );
  registerSounds(app, {
    sounds: ctx.sounds,
    share: ctx.share,
    rewards: ctx.rewards,
    settings: ctx.settings,
    activity: ctx.activity,
    obs: ctx.obs,
    port: ctx.port,
    patron: () => ctx.patron(),
    since: () => streamWindow(ctx),
  });
  registerObsSetup(app, { config: ctx.obsConfig, bitrate: ctx.liveBitrate, scripts: ctx.obsScripts, helpers: ctx.obsHelpers });
  registerDiscord(app, ctx.discord);
  registerLines(app, { lines: ctx.lines, settings: ctx.settings, translate: (lang) => ctx.translateLines(lang), changed: () => ctx.overlayHub.send("settings", overlayConfig(ctx.settings, ctx.designPack)) });
  registerSongs(app, { songs: ctx.songs, playlists: ctx.playlists, settings: ctx.settings, obs: ctx.obs, activity: ctx.activity, overlayHub: ctx.overlayHub, port: ctx.port, patron: () => ctx.patron() });
  registerModeration(app, { db: ctx.db, api: ctx.api, moderator: ctx.moderator, settings: ctx.settings, activity: ctx.activity, homeId: ctx.homeId, now: ctx.now, banSync: ctx.banSync });
  registerPeople(app, { db: ctx.db, memory: ctx.memory, chatLog: ctx.chatLog, settings: ctx.settings, activity: ctx.activity, homeId: ctx.homeId, now: ctx.now, banSync: ctx.banSync });
  registerCommands(app, { registry: ctx.registry, custom: ctx.customCommands, timers: ctx.timers, polls: ctx.polls, settings: ctx.settings, activity: ctx.activity });
  registerStreamTools(app, { giveaways: ctx.giveaways, markers: ctx.markers, goal: ctx.goal, effects: ctx.effects, settings: ctx.settings, activity: ctx.activity });
  /** What CamelBot knows about the channel, exactly as the AI sees it (never contains the stream key). */
  app.get("/api/channel/info", async () => ({ text: ctx.channelInfo.text() }));
  app.get("/api/stream/recaps", async () => ctx.recap.list(5));

  /** CamelBot's kick.com login (for chat modes, clear chat and predictions). */
  const siteSetup = new SiteSetup({
    log: ctx.log,
    save: async (r) => {
      await ctx.site.useSession(r.state, r.username);
      ctx.activity.add("system", `kick.com login saved for ${r.username} (login window)`);
    },
    ...ctx.siteTools,
  });
  app.get("/api/kick-site", async () => ({ ...ctx.site.status(), setup: await siteSetup.state() }));
  /** Downloads the Chromium the hidden kick.com page needs (once, into the data folder). */
  app.post("/api/kick-site/browser", async (_req, reply) => {
    if (!siteSetup.startInstall()) return reply.code(409).send({ error: "The browser is already downloading." });
    return reply.code(202).send({ ok: true });
  });
  /** Opens a kick.com login window on this PC; the login is saved when it is seen. */
  app.post("/api/kick-site/window", async (_req, reply) => {
    const why = await siteSetup.startLogin();
    if (why) return reply.code(409).send({ error: why });
    return reply.code(202).send({ ok: true });
  });
  app.post<{ Body: { token?: string } }>("/api/kick-site/token", async (req, reply) => {
    try {
      const user = await ctx.site.useToken(String(req.body?.token ?? ""));
      ctx.activity.add("system", `kick.com login saved for ${user} (pasted session)`);
      return { ...ctx.site.status(), user };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.post("/api/kick-site/logout", async () => {
    await ctx.site.logout();
    ctx.activity.add("system", "kick.com login removed from the panel");
    return ctx.site.status();
  });
  app.post("/api/kick-site/check", async (_req, reply) => {
    try {
      return { ...ctx.site.status(), user: await ctx.site.whoAmI() };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });
  registerDota(app, { port: ctx.port, dota: ctx.dota, opendota: ctx.opendota, steam: ctx.steam, settings: ctx.settings, activity: ctx.activity, knowledge: ctx.knowledge, launchOption: ctx.launchOption, dotaSettings: ctx.dotaSettings });
  registerSetup(app, {
    secrets: ctx.secrets,
    accounts: ctx.accounts,
    botModerator: ctx.botModerator,
    main: ctx.ownsAddress,
    funnelOn: () => void ctx.eventLink.check(),
    tailscale: ctx.tailscale,
    publicPort: ctx.publicPort,
    redirectUri: ctx.redirectUri,
    obsInstalled: ctx.obsInstalled,
  });
  registerAppRoutes(app, { link: ctx.appLink, hub: ctx.hub, signOut: ctx.signOut });
  registerSystem(app, {
    db: ctx.db,
    secrets: ctx.secrets,
    dataDir: ctx.dataDir,
    sharedDir: ctx.sharedDir,
    projectRoot: ctx.projectRoot,
    publicPort: ctx.publicPort,
    accounts: ctx.accounts,
    aiProviders: ctx.aiProviders,
    now: ctx.now,
  });
}

function registerObs(app: FastifyInstance, ctx: PanelContext): void {
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>) => {
    try {
      await fn();
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  };

  app.get("/api/obs", async () => ctx.obs.snapshot());

  // Scene previews and the program preview (JPEG data URLs taken by OBS).
  app.get<{ Querystring: { name?: string; width?: string; quality?: string } }>("/api/obs/screenshot", async (req, reply) => {
    const name = String(req.query.name ?? "");
    if (!ctx.obs.snapshot().scenes.includes(name)) return reply.code(404).send({ error: "No such scene" });
    const width = Math.min(1280, Math.max(160, Number(req.query.width ?? 384) || 384));
    const quality = Math.min(90, Math.max(30, Number(req.query.quality ?? 70) || 70));
    try {
      return { image: await ctx.obs.screenshot(name, width, quality) };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  app.get<{ Querystring: { name?: string } }>("/api/obs/input", async (req, reply) => {
    try {
      return await ctx.obs.inputDetails(String(req.query.name ?? ""));
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** A scene's items with their boxes on the canvas (Stream → move sources on the picture). */
  app.get<{ Querystring: { scene?: string } }>("/api/obs/layout", async (req, reply) => {
    try {
      return await ctx.obs.layout(String(req.query.scene ?? ""));
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** Opens OBS when it is not running (see ObsLauncher). */
  // Opens OBS minimized to the tray (the app adds the reconnects and the activity line).
  app.post("/api/obs/launch", async () => ({ result: await ctx.launchObs() }));
  app.get("/api/obs/installed", async () => ({ installed: await ctx.obsInstalled() }));

  app.post<{ Params: { action: string }; Body: Record<string, unknown> | undefined }>("/api/obs/do/:action", async (req, reply) => {
    const b = req.body ?? {};
    const s = (k: string) => String(b[k] ?? "");
    const n = (k: string) => Number(b[k]);
    const flag = (k: string) => Boolean(b[k]);
    const obj = (k: string) => (b[k] && typeof b[k] === "object" ? (b[k] as Record<string, unknown>) : {});
    const o = ctx.obs;
    const actions: Record<string, () => Promise<unknown>> = {
      "stream-stop": () => o.endStream(),
      record: () => o.setRecording(flag("on")),
      "record-pause": () => o.pauseRecording(flag("paused")),
      replay: () => o.replayBuffer(s("action") === "start" ? "start" : s("action") === "stop" ? "stop" : "save"),
      "virtual-cam": () => o.setVirtualCam(flag("on")),
      scene: () => o.setScene(s("name")),
      "studio-mode": () => o.setStudioMode(flag("on")),
      preview: () => o.setPreview(s("name")),
      transition: () => o.transition(),
      "transition-set": () => o.setTransition(s("name"), b.durationMs === undefined ? undefined : n("durationMs")),
      "scene-create": () => o.createScene(s("name")),
      "scene-rename": () => o.renameScene(s("name"), s("to")),
      "scene-remove": () => o.removeScene(s("name")),
      source: () => o.setSourceEnabled(n("id"), flag("enabled")),
      "source-lock": () => o.setSourceLocked(n("id"), flag("locked")),
      "source-move": () => o.moveSource(n("id"), s("direction") === "down" ? "down" : "up"),
      "source-order": () => o.moveSourceTo(n("id"), n("index")),
      "source-remove": () => o.removeSource(n("id")),
      "source-add-existing": () => o.addExisting(s("name")),
      "source-create": () => o.createSource(s("kind"), s("name"), obj("settings")),
      "source-place": () => o.placeSource(s("scene"), n("id"), { x: n("x"), y: n("y"), w: n("w"), h: n("h") }),
      "source-transform": () => o.transformSource(n("id"), (["fit", "stretch", "center", "reset"].includes(s("preset")) ? s("preset") : "fit") as "fit"),
      "input-settings": () => o.setInputSettings(s("name"), obj("settings"), flag("replace")),
      "input-rename": () => o.renameInput(s("name"), s("to")),
      "browser-refresh": () => o.refreshBrowser(s("name")),
      media: () => o.media(s("name"), (["play", "pause", "restart", "stop"].includes(s("action")) ? s("action") : "play") as "play"),
      "filter-enabled": () => o.setFilterEnabled(s("source"), s("filter"), flag("enabled")),
      "filter-add": () => o.addFilter(s("source"), s("filter"), s("kind")),
      "filter-remove": () => o.removeFilter(s("source"), s("filter")),
      "filter-settings": () => o.setFilterSettings(s("source"), s("filter"), obj("settings")),
      mute: () => o.setMute(s("name"), flag("muted")),
      volume: () => o.setVolume(s("name"), n("db")),
      monitor: () => o.setMonitor(s("name"), (["none", "monitor", "both"].includes(s("type")) ? s("type") : "none") as "none"),
      sync: () => o.setSyncOffset(s("name"), n("ms")),
      balance: () => o.setBalance(s("name"), n("balance")),
      profile: () => o.setProfile(s("name")),
      collection: () => o.setCollection(s("name")),
      video: () =>
        o.setVideo({ baseWidth: n("baseWidth"), baseHeight: n("baseHeight"), outputWidth: n("outputWidth"), outputHeight: n("outputHeight"), fpsNum: n("fpsNum"), fpsDen: n("fpsDen") || 1 }),
      reconnect: () => o.reconnect(),
    };
    const fn = actions[req.params.action];
    if (!fn) return reply.code(404).send({ error: "Unknown OBS action" });
    return run(reply, fn);
  });

  /** Go live: Kick title/category first (so viewers see the right ones from the first second), then OBS. */
  app.post<{ Body: { title?: string; categoryId?: number; categoryName?: string; scene?: string } }>("/api/stream/go-live", async (req, reply) => {
    const b = req.body ?? {};
    try {
      const patch: { stream_title?: string; category_id?: number } = {};
      if (b.title?.trim()) patch.stream_title = b.title.trim().slice(0, 140);
      if (b.categoryId && Number.isInteger(Number(b.categoryId))) patch.category_id = Number(b.categoryId);
      if (Object.keys(patch).length) {
        await ctx.api.updateChannel(patch);
        if (patch.stream_title) ctx.live.title = patch.stream_title;
        if (b.categoryName) ctx.live.category = b.categoryName;
      }
      if (b.scene && b.scene !== ctx.obs.snapshot().scene) await ctx.obs.setScene(b.scene);
      await ctx.obs.startStream();
      ctx.activity.add("order", `Go live from the panel${patch.stream_title ? ` · "${patch.stream_title}"` : ""}${b.categoryName ? ` · ${b.categoryName}` : ""}`);
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });
}

/** Moderation from the chat list, private talk with CamelBot, and this stream's numbers. */
function registerChatActions(app: FastifyInstance, ctx: PanelContext): void {
  const logMod = (userId: number | null, username: string, action: string, detail: string | null) =>
    ctx.db
      .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'panel', ?, 'you')")
      .run(ctx.now(), userId, username, action, detail);
  const fail = (reply: FastifyReply, err: unknown) => reply.code(502).send({ error: `Kick refused: ${(err as Error).message}` });

  app.post<{ Body: { messageId?: string } }>("/api/chat/delete", async (req, reply) => {
    const id = String(req.body?.messageId ?? "");
    const line = ctx.chatLog.list({ limit: 500 }).find((c) => c.messageId === id);
    if (!id || !line) return reply.code(404).send({ error: "Message not found." });
    try {
      await ctx.api.deleteMessage(id);
    } catch (err) {
      return fail(reply, err);
    }
    ctx.chatLog.mark(id, { deleted: true, warn: true, tag: "deleted by you" });
    logMod(line.userId, line.username, "delete", line.content.slice(0, 280));
    ctx.activity.add("mod", `${line.username} · message deleted from the panel`, { Message: line.content.slice(0, 300) });
    return { ok: true };
  });

  app.post<{ Body: { userId?: number; username?: string; minutes?: number | null; messageId?: string } }>("/api/mod/timeout", async (req, reply) => {
    const userId = Number(req.body?.userId);
    const username = String(req.body?.username ?? "");
    const minutes = req.body?.minutes == null ? null : Math.round(Number(req.body.minutes));
    const home = ctx.homeId();
    if (!home) return reply.code(409).send({ error: "Log the streamer account in first." });
    if (!Number.isInteger(userId) || userId <= 0 || !username) return reply.code(400).send({ error: "Who?" });
    if (userId === home) return reply.code(400).send({ error: "That's you." });
    if (minutes !== null && (!(minutes >= 1) || minutes > 10080)) return reply.code(400).send({ error: "A timeout is 1 minute to 7 days." });
    try {
      await ctx.api.banUser(home, userId, { ...(minutes !== null ? { minutes } : {}), reason: "CamelBot panel" });
    } catch (err) {
      return fail(reply, err);
    }
    const action = minutes === null ? "ban" : `timeout ${minutes}m`;
    logMod(userId, username, action, null);
    if (req.body?.messageId) ctx.chatLog.mark(req.body.messageId, { warn: true, tag: minutes === null ? "banned by you" : `${minutes} min timeout by you` });
    ctx.activity.add("mod", `${username} · ${minutes === null ? "banned" : `${minutes} min timeout`} from the panel`);
    return { ok: true };
  });

  app.post<{ Body: { text?: string; post?: boolean } }>("/api/talk", async (req, reply) => {
    const text = (req.body?.text ?? "").trim();
    const patron = ctx.patron();
    if (!text) return reply.code(400).send({ error: "Write something first." });
    if (!patron) return reply.code(409).send({ error: "Log the streamer account in first." });
    try {
      const res = await ctx.talk(text.slice(0, 500), patron);
      if (req.body?.post) for (const line of [res.reply, ...res.lines].filter(Boolean)) await ctx.say(line);
      return res;
    } catch (err) {
      return reply.code(503).send({ error: `CamelBot could not answer: ${(err as Error).message}` });
    }
  });

  app.post<{ Body: { yes?: boolean } }>("/api/talk/confirm", async (req) => ({ lines: await ctx.confirm(Boolean(req.body?.yes)) }));

  app.get("/api/stream/summary", async () => {
    const since = streamSince(ctx);
    const rows = ctx.db.prepare("SELECT type, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM stream_events WHERE at >= ? GROUP BY type").all(since) as Array<{
      type: string;
      n: number;
      amount: number;
    }>;
    const by = (t: string) => rows.find((r) => r.type === t);
    return {
      since,
      follows: by("follow")?.n ?? 0,
      subs: by("sub")?.n ?? 0,
      giftedSubs: by("gift")?.amount ?? 0,
      kicks: by("kicks")?.amount ?? 0,
      chat: ctx.chatLog.countSince(since),
    };
  });
}

/** When this stream started; offline, when the last one started, or the start of today. */
function streamSince(ctx: PanelContext): number {
  return streamWindow(ctx).at;
}

/** Where "this stream" starts: the live stream, else the last one, else today. */
function streamWindow(ctx: PanelContext): { at: number; kind: "live" | "last" | "today" } {
  const live = ctx.live.view();
  if (live.startedAt) return { at: live.startedAt, kind: "live" };
  const lastLive = (ctx.db.prepare("SELECT MAX(at) AS at FROM stream_events WHERE type = 'live'").get() as { at: number | null }).at;
  return lastLive ? { at: lastLive, kind: "last" } : { at: startOfDay(ctx.now(), ctx.settings.get().bot.timezone), kind: "today" };
}

function wireHub(ctx: PanelContext): void {
  ctx.activity.subscribe((e) => ctx.hub.send("activity", e));
  ctx.chatLog.subscribe((entry, change) => ctx.hub.send("chat", { change, entry }));
  ctx.live.subscribe((l) => ctx.hub.send("live", l.view()));
  ctx.eventLink.subscribe((v) => ctx.hub.send("link", v));
  ctx.health.subscribe((s) => ctx.hub.send("health", s));
  ctx.obs.subscribe((s) => ctx.hub.send("obs", s));
  ctx.alerts.onHold((waiting) => ctx.hub.send("alertHold", { waiting }));
  ctx.settings.onChange((s) => ctx.hub.send("settings", s));
  ctx.changes.subscribe((topic) => ctx.hub.send("changed", { topic }));
  ctx.events.subscribe(() => ctx.changes.emit("events"));
}

function overview(ctx: PanelContext) {
  const now = ctx.now();
  const s = ctx.settings.get();
  const tz = s.bot.timezone;
  const dayStart = startOfDay(now, tz);
  const today = usageBetween(ctx.db, dayStart, now + 1);
  const month = usageForDays(ctx.db, monthKey(now, tz));
  const buckets = tokenBuckets(ctx.db, now);
  const lastHook = (ctx.db.prepare("SELECT MAX(received_at) AS at FROM webhook_events").get() as { at: number | null }).at;
  const replies = (ctx.db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE at >= ? AND purpose != 'test'").get(dayStart) as { n: number }).n;
  return {
    now,
    live: ctx.live.view(),
    accounts: ctx.accounts(),
    lastWebhookAt: lastHook,
    ai: {
      model: s.ai.model,
      chatEffort: s.ai.chatEffort,
      orderEffort: s.ai.orderEffort,
      providers: ctx.aiProviders(),
      today,
      month,
      replies,
    },
    moderation: moderationSince(ctx.db, dayStart),
    tokens: { buckets, total: buckets.reduce((a, b) => a + b.cache + b.input + b.output, 0), usd: buckets.reduce((a, b) => a + b.usd, 0) },
    activity: ctx.activity.list({ limit: 12 }),
    chat: ctx.chatLog.list({ limit: 60 }),
    chatToday: ctx.chatLog.countSince(dayStart),
  };
}
