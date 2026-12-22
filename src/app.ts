import { tmpdir } from "node:os";
import { isSongRequestLink } from "./moderation/filters.js";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import { ActivityLog } from "./core/activity.js";
import { EventLog } from "./core/events.js";
import type { AppLink } from "./core/appLink.js";
import { ChatLog, type SayMeta } from "./core/chatLog.js";
import { ObsLauncher, type LaunchResult } from "./obs/launcher.js";
import { AlertCenter } from "./overlays/alerts.js";
import { ObsBridge } from "./obs/obs.js";
import { ObsConfig, obsRootCandidates } from "./obs/config.js";
import { LiveBitrate } from "./obs/bitrate.js";
import { ObsHelpers } from "./obs/helpers.js";
import { ScriptLoader } from "./obs/scripts.js";
import { LaunchOption } from "./dota/launchOption.js";
import { DotaSettingsCopy } from "./dota/dotaSettings.js";
import { steamInstallRoot } from "./dota/gsi.js";
import { registerPanel } from "./panel/api.js";
import { loadDesignPack, NO_PACK } from "./overlays/designPack.js";
import { PanelHub } from "./panel/hub.js";
import { Changes } from "./core/changes.js";
import { Thanks } from "./stream/thanks.js";
import { StreamRecap } from "./stream/recap.js";
import { Playlists } from "./songs/playlists.js";
import { SongQueue } from "./songs/songs.js";
import { YouTube } from "./songs/youtube.js";
import { Rewards } from "./rewards/rewards.js";
import { Speech } from "./rewards/speech.js";
import { sideFor, type VoiceChoice, VoiceBox } from "./voice/voices.js";
import { SampleStore } from "./voice/samples.js";
import { SpeechLimitError, SpeechMeter } from "./voice/meter.js";
import { FreeVoice } from "./voice/piper.js";
import { spokenLanguage } from "./voice/language.js";
import { BynoGame } from "./donations/bynogame.js";
import { Donations } from "./donations/donations.js";
import { Rates } from "./donations/rates.js";
import { StreamElements } from "./donations/streamelements.js";
import { Streamlabs } from "./donations/streamlabs.js";
import { failText, songsPlugin } from "./plugins/songs.js";
import { soundsPlugin } from "./plugins/sounds.js";
import { MediaShare } from "./sounds/share.js";
import { Sounds } from "./sounds/sounds.js";
import { rewardsPlugin } from "./plugins/rewards.js";
import { voicePlugin } from "./plugins/voice.js";
import { isPunished, KickBanSync, recordKickBan } from "./moderation/kickBans.js";
import { setAsideSealed } from "./settings/newKey.js";
import { copySecrets, SecretStore, SettingsStore } from "./settings/settings.js";
import { BudgetGuard, costUsd } from "./ai/budget.js";
import { z } from "zod";
import { DotaKnowledge } from "./dota/knowledge/kb.js";
import { KnowledgeSources } from "./dota/knowledge/sources.js";
import { ChannelInfo } from "./core/channelInfo.js";
import { findChannel } from "./kick/otherChannels.js";
import { browsersPath, KickSite, SiteError, type SiteMessage } from "./kick/site.js";
import { type SiteTools, useBrowsersPath } from "./kick/siteLogin.js";
import { foldTr } from "./core/text.js";
import { ClaudeProvider } from "./ai/claude.js";
import { GeminiProvider } from "./ai/gemini.js";
import { AiRouter } from "./ai/router.js";
import { spentOf, type AiProvider, type AiUsage } from "./ai/types.js";
import { ActionExecutor } from "./brain/actions.js";
import { Brain } from "./brain/brain.js";
import { MemoryStore } from "./brain/memory.js";
import { DEFAULT_PUBLIC_PORT, type Config, type KickConfig } from "./config.js";
import { Bus } from "./core/bus.js";
import { CommandRegistry, type Plugin } from "./core/commands.js";
import { LiveState } from "./core/liveState.js";
import { RecentChat } from "./core/recentChat.js";
import { roleOf } from "./core/roles.js";
import { ViewerDirectory } from "./core/viewers.js";
import { openDatabase, type Database } from "./db/database.js";
import { kvGet, kvSet } from "./db/kv.js";
import type { Logger } from "./logger.js";
import { KickApi, KickApiError } from "./kick/api.js";
import { ChatSender, NotPostedError } from "./kick/chatSender.js";
import { EventLink } from "./kick/eventLink.js";
import { Health } from "./health/health.js";
import { buildProbes } from "./health/probes.js";
import { reachable } from "./health/reach.js";
import { fixAlertsPage } from "./panel/sounds.js";
import Anthropic from "@anthropic-ai/sdk";
import { type CommandResult, runTailscale, tunnelState } from "./kick/tunnel.js";
import { KickOAuth } from "./kick/oauth.js";
import { ensureSubscriptions } from "./kick/subscriptions.js";
import { TokenStore } from "./kick/tokens.js";
import { type ChatMessage, type KickAccount, WANTED_EVENTS } from "./kick/types.js";
import { KickPublicKey, WebhookInbox } from "./kick/webhook.js";
import { Moderator } from "./moderation/moderator.js";
import { RepeatGuard } from "./moderation/repeatGuard.js";
import { corePlugin } from "./plugins/core.js";
import { CustomCommands, customCommandsPlugin } from "./plugins/customCommands.js";
import { funPlugin } from "./plugins/fun.js";
import { infoPlugin } from "./plugins/info.js";
import { modToolsPlugin } from "./plugins/modTools.js";
import { Polls, pollsPlugin } from "./plugins/polls.js";
import { Giveaways, giveawaysPlugin } from "./plugins/giveaways.js";
import { Markers, markersPlugin } from "./stream/markers.js";
import { GoalBar } from "./overlays/goal.js";
import { SceneInfo } from "./overlays/scenes.js";
import { SceneSwitch } from "./overlays/sceneSwitch.js";
import { ShortcutRunner } from "./core/shortcuts.js";
import { closestScene, StreamEffects } from "./obs/effects.js";
import { TimerStore, timersPlugin } from "./plugins/timers.js";
import { dotaPlugin } from "./plugins/dota.js";
import { DotaService } from "./dota/dota.js";
import { OpenDota } from "./dota/opendota.js";
import { SteamWeb } from "./dota/steam.js";
import { buildPrivateServer, buildPublicServer, type StatusInfo } from "./server.js";
import type { Services } from "./services.js";
import { processRunning } from "./util/platform.js";
import { SecretBox } from "./util/secretBox.js";
import { DiscordBot } from "./discord/discord.js";
import { SpeechToText } from "./discord/stt.js";
import { discordPlugin } from "./plugins/discord.js";
import { ChatLines } from "./i18n/chatLines.js";
import { BUILTIN, chatLang, languageName, ownerWords, t, useLines, type LineKey, type Vars } from "./i18n/i18n.js";

export interface AppOptions {
  log: Logger;
  fetchImpl?: typeof fetch;
  /** Defaults to <DATA_DIR>/camelbot.db; tests pass ":memory:". */
  dbFile?: string;
  now?: () => number;
  /** Replace the AI providers (tests). Default: Claude then Gemini, from the config. */
  aiProviders?: AiProvider[];
  /** Random source for games (tests). */
  rng?: () => number;
  /** Gap between CamelBot's chat messages (tests use 0). */
  chatGapMs?: number;
  /** Called by the private server's restart route; index.ts shuts down and the runner starts the bot again. */
  onRestart?: () => void;
  /** Built panel files; default <project>/panel-dist. Tests pass nothing and get the API only. */
  panelDir?: string;
  /** Tests switch the OBS connection off. */
  obs?: boolean;
  /** The desktop app's first start of CamelBot: open OBS (if the setting is on). Restarts and tests leave it closed. */
  openObsAtStart?: boolean;
  /** The desktop app's end of the message port (src/core/appLink.ts): start stages, the account, updates, channels. */
  appLink?: AppLink;
  /** A channel just added in the desktop app: the database of the channel it was added from, for this PC's keys. */
  copyKeysFrom?: string;
  /** The desktop app started with a new key (this names it): what the old one encrypted goes aside (src/settings/newKey.ts). */
  newKeyAt?: string;
  /**
   * Run by the desktop app: the panel opens only in its window (which sends this token), and sign-in pages in the
   * browser end with "go back to StreamCamels".
   */
  appToken?: string;
  /** Tests replace the kick.com browser download and login window. */
  siteTools?: SiteTools;
  /** Tests replace Tailscale's command line. */
  tailscale?: (args: string[]) => Promise<CommandResult>;
  /** Tests: the health check's test from outside (default: through Tailscale's public relay). */
  reachable?: (host: string) => Promise<boolean | null>;
  /** Tests: the health check's test of the Anthropic key. */
  tryClaude?: (key: string) => Promise<void>;
}

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
/** The version of StreamCamels that runs (package.json), or undefined when it cannot be read. */
function programVersion(): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { version?: string }).version;
  } catch {
    return undefined;
  }
}

/** The redemptions already announced and done (the newest 500 ids). */
const REDEMPTIONS_KEY = "redemptions_seen";

/** Wires every part together. index.ts starts it; tests build it with fakes. */
export class CamelBot {
  readonly log: Logger;
  /** Every call out to the internet (a fake one in tests). */
  readonly fetchImpl: typeof fetch;
  readonly db: Database;
  readonly oauth: KickOAuth;
  readonly tokens: TokenStore;
  readonly api: KickApi;
  readonly bus: Bus;
  readonly publicKey: KickPublicKey;
  readonly inbox: WebhookInbox;
  readonly commands: CommandRegistry;
  readonly chat: ChatSender;
  readonly live: LiveState;
  readonly recent: RecentChat;
  readonly memory: MemoryStore;
  readonly budget: BudgetGuard;
  readonly ai: AiRouter;
  readonly moderator: Moderator;
  readonly customCommands: CustomCommands;
  readonly timers: TimerStore;
  readonly polls: Polls;
  readonly giveaways: Giveaways;
  readonly markers: Markers;
  readonly goal: GoalBar;
  readonly scenes: SceneInfo;
  readonly sceneSwitch: SceneSwitch;
  readonly shortcuts: ShortcutRunner;
  readonly effects: StreamEffects;
  readonly executor: ActionExecutor;
  readonly repeats: RepeatGuard;
  readonly brain: Brain;
  readonly services: Services;
  readonly settings: SettingsStore;
  /** Chat lines in the King's language (Settings → Character). */
  readonly lines: ChatLines;
  readonly secrets: SecretStore;
  readonly activity: ActivityLog;
  /** Follows, subs, gifts, KICKs, donations and raids for the Events screen. */
  readonly events: EventLog;
  readonly chatLog: ChatLog;
  readonly obs: ObsBridge;
  readonly obsLauncher: ObsLauncher;
  readonly obsConfig: ObsConfig;
  readonly liveBitrate: LiveBitrate;
  /** One-click OBS setup: the bitrate script, the WebSocket connection, the OBS starter. */
  readonly obsScripts: ScriptLoader;
  readonly obsHelpers: ObsHelpers;
  /** Dota's -gamestateintegration launch option in Steam. */
  readonly launchOption: LaunchOption;
  /** Saves one Steam account's Dota settings and applies them to another. */
  readonly dotaSettings: DotaSettingsCopy;
  readonly opendota: OpenDota;
  readonly steam: SteamWeb;
  readonly dota: DotaService;
  readonly knowledge: DotaKnowledge;
  readonly channelInfo: ChannelInfo;
  readonly site: KickSite;
  readonly hub: PanelHub;
  /** "Something changed" signals that make open panel screens reload. */
  readonly changes = new Changes();
  /** Compares the mod log with kick.com's ban list (unbans made on kick.com send no event). */
  readonly banSync: KickBanSync;
  /** In-character thanks for follows, subs, gifts and KICKs. */
  readonly thanks: Thanks;
  /** The recap posted when a stream ends. */
  readonly recap: StreamRecap;
  /** Song requests: the queue and the player in OBS. */
  readonly songs: SongQueue;
  readonly playlists: Playlists;
  /** Channel-point rewards CamelBot runs (ask, hero vote, song, text to speech). */
  readonly rewards: Rewards;
  /** ElevenLabs text to speech. */
  readonly speech: Speech;
  /** CamelBot's voice: its own and the menu viewers switch it to. */
  readonly voices: VoiceBox;
  /** BynoGame donations (the owner's donation service). */
  readonly bynogame: BynoGame;
  /** Streamlabs and StreamElements donations, for streamers who take donations there. */
  readonly streamlabs: Streamlabs;
  readonly streamelements: StreamElements;
  /** Every donation and KICKs gift: counted, alerted, thanked, and its paid rewards delivered and tracked. */
  readonly donations: Donations;
  readonly rates: Rates;
  /** CamelBot's own sounds: the library, the line and the plays (Sounds screen, !efekt). */
  readonly sounds: Sounds;
  /** Viewers' shared YouTube links, waiting for the King's Approve on the Videos screen. */
  readonly share: MediaShare;
  /** CamelBot on the King's Discord server: orders, voice, moderation, live message, sub role. */
  readonly discord: DiscordBot;
  /** Speech to text for Discord voice (Groq, else Gemini). */
  readonly stt: SpeechToText;
  /** Voice samples made on the Bot Voice screen, kept until one is kept or discarded. */
  readonly voiceSamples: SampleStore;
  /** ElevenLabs characters used this month, against the monthly limit (Settings → Voice). */
  readonly speechMeter: SpeechMeter;
  /** The free voice on this PC (Piper) for Discord talk. */
  readonly freeVoice: FreeVoice;
  /** The last messages read aloud (panel: Bot Voice screen). */
  readonly spoken: Array<{ at: number; who: string; text: string; voice: string; lang: "tr" | "en" }> = [];
  /** Where read-aloud clips are kept (a temp folder when the data lives only in memory, as in tests). */
  private readonly ttsDir: string;
  readonly overlayHub: PanelHub;
  readonly alerts: AlertCenter;
  readonly privateServer: FastifyInstance;
  readonly publicServer: FastifyInstance;
  private readonly panelReady: Promise<void>;
  private readonly obsEnabled: boolean;
  private readonly openObsAtStart: boolean;
  private readonly onStage: (stage: string) => void;
  readonly appLink: AppLink | null;
  private readonly onRestart: (() => void) | undefined;
  private readonly now: () => number;
  private readonly intervals: NodeJS.Timeout[] = [];
  /** Whether Kick's events reach this PC. */
  readonly eventLink: EventLink;
  /** The health check: every part tested, with its repair. */
  readonly health: Health;
  /** A "live" mark without its "offline" yet, when Kick last sent a status event, and minute checks that disagree. */
  private streamOn = false;
  private statusEventAt = 0;
  private statusMisses = 0;

  constructor(
    readonly config: Config,
    opts: AppOptions,
  ) {
    const fetchImpl = opts.fetchImpl ?? fetch;
    this.fetchImpl = fetchImpl;
    this.now = opts.now ?? Date.now;
    this.log = opts.log;
    this.db = openDatabase(opts.dbFile ?? join(config.dataDir, "camelbot.db"), this.log, programVersion());
    const box = new SecretBox(config.appSecret);
    const aside = opts.newKeyAt ? setAsideSealed(this.db, box, opts.newKeyAt, this.now()) : 0;
    if (aside) this.log.warn({ rows: aside }, "Sign-ins and keys from before the new key put aside");
    // First run: the panel's settings start from .env; after that the panel owns them.
    this.settings = new SettingsStore(
      this.db,
      {
        bot: { name: config.botName, ...(config.language && { language: config.language }), ...(config.timezone && { timezone: config.timezone }), ...(config.weatherCity && { weatherCity: config.weatherCity }) },
        ai: { model: config.ai.model, dailyLimitUsd: config.ai.dailyBudgetUsd ?? null, geminiModel: config.ai.geminiModel },
      },
      this.now,
    );
    this.lines = new ChatLines(this.db, this.settings, this.now);
    useLines(this.lines);
    this.secrets = new SecretStore(
      this.db,
      box,
      {
        anthropicApiKey: config.ai.anthropicApiKey,
        geminiApiKey: config.ai.geminiApiKey,
        obsPassword: config.obsPassword,
        steamApiKey: config.steamApiKey,
        kickClientId: config.kick.clientId || undefined,
        kickClientSecret: config.kick.clientSecret || undefined,
      },
      this.now,
    );
    if (opts.copyKeysFrom) {
      const copied = copySecrets(this.db, opts.copyKeysFrom);
      if (copied.length) this.log.info({ copied }, "new channel: this PC's keys copied in");
    }
    // The streamer's own Kick app: stored by the first-start screen or Settings, .env as the fallback.
    const secrets = this.secrets;
    const kick: KickConfig = {
      ...config.kick,
      get clientId() {
        return secrets.get("kickClientId") ?? "";
      },
      get clientSecret() {
        return secrets.get("kickClientSecret") ?? "";
      },
    };
    this.activity = new ActivityLog(this.db, this.now);
    this.events = new EventLog(this.db, this.now);
    this.chatLog = new ChatLog(this.db, this.now);
    this.hub = new PanelHub();
    this.overlayHub = new PanelHub();
    this.alerts = new AlertCenter(this.settings, this.now, this.db);
    this.obsEnabled = opts.obs ?? true;
    this.openObsAtStart = opts.openObsAtStart ?? false;
    this.appLink = opts.appLink ?? null;
    this.onRestart = opts.onRestart;
    this.onStage = (stage) => this.appLink?.send({ stage });
    this.oauth = new KickOAuth(kick, fetchImpl, this.now);
    this.tokens = new TokenStore(this.db, box, this.oauth, this.log, this.now);
    this.api = new KickApi(kick, this.tokens, this.log, fetchImpl);
    this.bus = new Bus(this.log);
    this.publicKey = new KickPublicKey(`${config.kick.apiBase}/public-key`, this.log, fetchImpl, this.now);
    this.inbox = new WebhookInbox(this.db, this.publicKey, this.bus, this.log, this.now);
    this.commands = new CommandRegistry(this.log, this.now);
    this.chat = new ChatSender(this.api, this.tokens, () => this.homeBroadcasterId(), this.log, opts.chatGapMs ?? 1100, this.now);
    this.live = new LiveState(this.api, this.log, this.now);
    this.recent = new RecentChat();
    this.memory = new MemoryStore(this.db, this.now);
    this.budget = new BudgetGuard(this.db, () => this.settings.get().ai.dailyLimitUsd ?? undefined, () => this.settings.get().bot.timezone, this.now);
    this.ai = new AiRouter(
      opts.aiProviders ?? [
        new ClaudeProvider(() => this.secrets.get("anthropicApiKey"), () => this.settings.get().ai.model, this.log, this.now),
        new GeminiProvider(() => this.secrets.get("geminiApiKey"), () => this.settings.get().ai.geminiModel, fetchImpl),
      ],
      this.budget,
      this.log,
      (c) => {
        const inTokens = c.usage.inputTokens + c.usage.cacheReadTokens + c.usage.cacheWriteTokens;
        this.activity.add(
          "ai",
          `${c.model.replace(/^claude-/, "")} · ${c.purpose} · ${c.who ?? "?"} · ${inTokens.toLocaleString("en-US")} in (${c.usage.cacheReadTokens.toLocaleString("en-US")} cached) · ${c.usage.outputTokens} out · $${c.usd.toFixed(4)} · ${(c.ms / 1000).toFixed(1)} s`,
        );
      },
    );
    const viewers = new ViewerDirectory(this.db, this.api);
    const say = (text: string, replyTo?: string) => this.say(text, replyTo);

    this.services = {
      config,
      log: this.log,
      db: this.db,
      api: this.api,
      tokens: this.tokens,
      live: this.live,
      recent: this.recent,
      memory: this.memory,
      viewers,
      ai: this.ai,
      budget: this.budget,
      fetchImpl,
      now: this.now,
      homeId: () => this.homeBroadcasterId(),
      botUserId: () => this.tokens.get("bot")?.userId,
      say,
    };

    this.moderator = new Moderator({
      db: this.db,
      api: this.api,
      recent: this.recent,
      homeId: this.services.homeId,
      botUserId: this.services.botUserId,
      say: (t) => this.say(t),
      log: this.log,
      now: this.now,
      active: () => this.live.isLive || this.settings.get().talk.moderationOffline,
      activity: this.activity,
      chatLog: this.chatLog,
      rules: () => this.settings.get().moderation,
      allowedLink: (content) => this.settings.get().songs.enabled && isSongRequestLink(content),
    });
    this.customCommands = new CustomCommands(this.db, this.now);
    this.timers = new TimerStore(this.db, this.now);
    this.polls = new Polls((t) => this.say(t), this.now, this.db);
    const commandsChanged = () => this.changes.emit("commands");
    this.customCommands.onChange = commandsChanged;
    this.timers.onChange = commandsChanged;
    this.polls.onChange = commandsChanged;
    this.giveaways = new Giveaways({
      db: this.db,
      say: (t) => this.say(t, undefined, { tag: "giveaway" }),
      now: this.now,
      ...(opts.rng ? { rng: opts.rng } : {}),
      settings: () => this.settings.get().giveaway,
      punished: (userId) => isPunished(this.db, userId, this.now()),
    });
    this.giveaways.onChange = () => this.changes.emit("giveaway");
    this.markers = new Markers({
      db: this.db,
      now: this.now,
      live: () => ({ isLive: this.live.isLive, startedAt: this.live.startedAt }),
      recording: () => this.obs.snapshot().record?.active === true,
      chapter: (name) => this.obs.recordChapter(name),
      onChange: () => this.changes.emit("stats"),
    });
    this.memory.onChange = () => this.changes.emit("people");
    // Every moderation action writes a "mod" (or "repeat") activity line: the mod log and person cards reload.
    this.activity.subscribe((e) => {
      if (e.kind === "mod" || e.kind === "repeat") {
        this.changes.emit("moderation");
        this.changes.emit("people");
      }
    });
    this.opendota = new OpenDota(fetchImpl, this.log, this.now);
    // Long reference pages are condensed into fact sheets: mechanics (once per patch, exact numbers) by Sonnet,
    // tournament pages (change daily, only when the page changed) by the much cheaper Haiku.
    const digestAi = {
      mechanics: new ClaudeProvider(() => this.secrets.get("anthropicApiKey"), "claude-sonnet-5-5", this.log, this.now),
      tournament: new ClaudeProvider(() => this.secrets.get("anthropicApiKey"), "claude-haiku-5-5", this.log, this.now),
    };
    this.knowledge = new DotaKnowledge({
      db: this.db,
      dir: opts.dbFile ? null : join(config.sharedDir, "dota-kb"),
      sources: new KnowledgeSources(fetchImpl, this.log),
      log: this.log,
      now: this.now,
      activity: this.activity,
      digest: async (task, text, kind) => {
        const ai = digestAi[kind];
        // The day's limit counts for these too: over it, the page is kept as it is and condensed another day.
        if (!ai.available() || !this.budget.allowsPaid()) return null;
        const count = (model: string, usage: AiUsage) => this.budget.record({ provider: "claude", model, purpose: "dota", usage, usd: costUsd(model, usage, true), who: "knowledge" });
        const res = await ai
          .generate({
            purpose: "dota",
            system: "You condense Dota 2 reference pages into short, exact fact sheets. Never invent anything.",
            input: `${task}\n\n---\n${text}`,
            schema: z.object({ facts: z.string() }),
            effort: "low",
            maxTokens: 1500,
            who: "knowledge",
          })
          .catch((err: unknown) => {
            const spent = spentOf(err);
            if (spent) count(spent.model, spent.usage);
            throw err;
          });
        count(res.model, res.usage);
        return res.data.facts;
      },
      // The hero reward can be on Kick once heroes are known.
      onHeroes: () => this.rewards.scheduleSync(),
    });
    this.steam = new SteamWeb(() => this.secrets.get("steamApiKey"), fetchImpl, this.log);
    this.dota = new DotaService({
      db: this.db,
      settings: this.settings,
      live: this.live,
      opendota: this.opendota,
      steam: this.steam,
      activity: this.activity,
      log: this.log,
      now: this.now,
      say: (t) => this.say(t, undefined, { tag: "dota" }),
      aiLine: (moment) => this.brain.react(moment),
      ...(opts.rng ? { rng: opts.rng } : {}),
    });
    // Before anything loads Playwright: it reads where its browsers are only once.
    useBrowsersPath(browsersPath(config.sharedDir));
    this.site = new KickSite({
      browsersPath: browsersPath(config.sharedDir),
      session: { get: () => this.secrets.get("kickSiteSession"), set: (v) => this.secrets.set("kickSiteSession", v) },
      slug: () => this.channelSlug(),
      log: this.log,
      now: this.now,
    });
    this.thanks = new Thanks({
      settings: this.settings,
      live: this.live,
      say: (t) => this.say(t, undefined, { tag: "thanks" }),
      aiLine: (event) => this.brain.eventLine(event),
      activity: this.activity,
      log: this.log,
      ...(opts.rng ? { rng: opts.rng } : {}),
    });
    this.recap = new StreamRecap({
      db: this.db,
      activity: this.activity,
      log: this.log,
      now: this.now,
      enabled: () => this.settings.get().stream.recap,
      currency: () => this.settings.get().bot.currency,
      peakViewers: () => this.live.peak,
      say: (t) => this.say(t, undefined, { tag: "recap" }),
      aiLine: (event) => this.brain.eventLine(event),
    });
    const youtube = new YouTube(fetchImpl, this.log);
    this.songs = new SongQueue({
      db: this.db,
      yt: youtube,
      settings: this.settings,
      live: this.live,
      activity: this.activity,
      log: this.log,
      now: this.now,
      safety: (title, author) => this.songSafety(title, author),
      sendState: (state) => this.overlayHub.send("songs", state),
      // "don:<id>" songs were paid for with a donation; the rest are channel-point redemptions.
      refund: (id) => (id.startsWith("don:") ? this.donations.settle(Number(id.slice(4)), false, "the song was taken out or could not play") : void this.rewards.reject(id)),
      played: (id) => (id.startsWith("don:") ? this.donations.settle(Number(id.slice(4)), true) : this.rewards.songPlayed(id)),
    });
    this.songs.onChange = () => this.changes.emit("songs");
    this.playlists = new Playlists({ db: this.db, yt: youtube, activity: this.activity, now: this.now });
    this.songs.background = this.playlists;
    this.ttsDir = config.dataDir === ":memory:" ? join(tmpdir(), `camelbot-tts-${process.pid}`) : join(config.dataDir, "tts");
    this.speechMeter = new SpeechMeter({
      db: this.db,
      limit: () => this.settings.get().voice.monthlyChars,
      now: this.now,
      onLimit: (e) => this.activity.add("error", `${e.message}. CamelBot reads nothing aloud with ElevenLabs until next month or a higher limit; Discord talk uses the free voice.`),
    });
    this.speech = new Speech({ apiKey: () => this.secrets.get("elevenLabsApiKey"), fetchImpl, dir: this.ttsDir, log: this.log, now: this.now, meter: this.speechMeter });
    this.freeVoice = new FreeVoice({ dir: config.dataDir === ":memory:" ? join(tmpdir(), `camelbot-piper-${process.pid}`) : join(config.dataDir, "piper"), fetchImpl, log: this.log });
    this.voiceSamples = new SampleStore({ db: this.db, dir: join(this.ttsDir, "..", config.dataDir === ":memory:" ? `camelbot-samples-${process.pid}` : "voice-samples"), now: this.now });
    this.voices = new VoiceBox({
      db: this.db,
      settings: this.settings,
      activity: this.activity,
      log: this.log,
      now: this.now,
      announce: (text, voice) => this.speakOnStream(text, this.settings.get().bot.name, voice),
      redemptionDone: (id, applied) => (id.startsWith("don:") ? this.donations.settle(Number(id.slice(4)), applied) : this.rewards.settle(id, applied)),
      onChange: () => this.changes.emit("voice"),
    });
    this.sounds = new Sounds({
      db: this.db,
      settings: this.settings,
      activity: this.activity,
      log: this.log,
      now: this.now,
      dir: config.dataDir === ":memory:" ? join(tmpdir(), `camelbot-sounds-${process.pid}`) : join(config.dataDir, "sounds", "library"),
      send: (event, data) => this.overlayHub.send(event, data),
      // "don:<id>" plays were paid with a donation or KICKs; the rest are channel-point redemptions.
      settle: (ref, ok, detail) => (ref.startsWith("don:") ? this.donations.settle(Number(ref.slice(4)), ok, detail) : this.rewards.settle(ref, ok)),
      // A shared video has its own sound: the song pauses for it (and none starts) and goes on after, if it was playing.
      duck: (on) => this.songs.hold(on, "video"),
      onChange: () => this.changes.emit("sounds"),
    });
    this.share = new MediaShare({
      db: this.db,
      settings: this.settings,
      activity: this.activity,
      log: this.log,
      now: this.now,
      sounds: this.sounds,
      youtube,
      banned: (text) => this.moderator.hasBannedTerm(text),
      // Rejected: channel points go back; KICKs and donations stay thanked and are marked not played.
      reject: async (ref, detail) => {
        if (!ref.startsWith("don:")) return this.rewards.reject(ref);
        this.donations.settle(Number(ref.slice(4)), false, detail, true);
        return true;
      },
      say: (t) => this.say(t, undefined, { tag: "reward" }),
      onChange: () => this.changes.emit("sounds"),
    });
    this.rates = new Rates({ db: this.db, log: this.log, fetchImpl, now: this.now });
    const receive = (d: Parameters<Donations["receive"]>[0]) =>
      void this.donations.receive(d).catch((err: Error) => this.log.error({ err: err.message, platform: d.platform }, "donation not handled"));
    this.bynogame = new BynoGame({ key: () => this.secrets.get("bynogameKey"), onDonation: receive, log: this.log, now: this.now });
    this.streamlabs = new Streamlabs({ token: () => this.secrets.get("streamlabsToken"), onDonation: receive, log: this.log, now: this.now });
    this.streamelements = new StreamElements({ token: () => this.secrets.get("streamelementsToken"), onDonation: receive, log: this.log, now: this.now });
    this.secrets.onChange((name) => {
      if (name === "bynogameKey") this.bynogame.start();
      if (name === "streamlabsToken") this.streamlabs.start();
      if (name === "streamelementsToken") this.streamelements.start();
      if (name === "discordBotToken") void this.discord.start();
    });
    this.rewards = new Rewards({
      db: this.db,
      api: this.api,
      settings: this.settings,
      activity: this.activity,
      log: this.log,
      now: this.now,
      say: (t) => this.say(t, undefined, { tag: "reward" }),
      answer: (question, who) => this.brain.rewardAnswer(question, who),
      findHero: (text) => this.knowledge.findHero(text),
      heroesKnown: () => this.knowledge.heroesKnown(),
      songs: this.songs,
      voices: this.voices,
      sounds: this.sounds,
      share: this.share,
      // Points for read-aloud only when the alerts page (in OBS) can play it; refused before ElevenLabs is paid.
      speak: (text, username) => (this.sounds.playerConnected() ? this.speakOnStream(text, username) : Promise.reject(new Error("no alerts page"))),
      banned: (text) => this.moderator.hasBannedTerm(text),
      forStream: (text) => this.moderator.forStream(text),
      effect: (e, who) =>
        this.effects.run(e, who).then(
          () => null,
          (err: Error) => err.message,
        ),
      onChange: () => this.changes.emit("rewards"),
    });
    this.donations = new Donations({
      db: this.db,
      settings: this.settings,
      activity: this.activity,
      log: this.log,
      now: this.now,
      rates: this.rates,
      alerts: this.alerts,
      events: this.events,
      thanks: this.thanks,
      // Read aloud only with the alerts page open in OBS (else it is paid for and nobody hears it): failed, Retry.
      speak: (text, username) =>
        this.sounds.playerConnected() ? this.speakOnStream(text, username) : Promise.reject(new Error("the alerts page is not open in OBS")),
      banned: (text) => this.moderator.hasBannedTerm(text),
      forStream: (text) => this.moderator.forStream(text),
      voices: this.voices,
      songs: this.songs,
      sounds: this.sounds,
      share: this.share,
      say: (t) => this.say(t, undefined, { tag: "donation" }),
      onChange: () => this.changes.emit("donations"),
    });
    this.settings.onChange((s, group) => {
      // A new default voice or voice menu can switch the read-aloud and voice rewards on Kick on or off; the chat
      // language, the bot's name and the King's title change the rewards' own wording.
      if (group === "rewards" || group === "voice" || group === "bot") this.rewards.scheduleSync();
      // A language without hand-written lines gets them from the AI once (the King edits them after).
      if (group === "bot" && !BUILTIN[s.bot.language] && this.lines.missing(s.bot.language) > 0) this.translateLines(s.bot.language);
    });
    this.banSync = new KickBanSync({
      db: this.db,
      activity: this.activity,
      log: this.log,
      now: this.now,
      homeId: () => this.homeBroadcasterId(),
      configured: () => this.site.configured(),
      list: () => this.site.bans(),
    });
    this.channelInfo = new ChannelInfo({
      db: this.db,
      api: this.api,
      live: this.live,
      settings: this.settings,
      memory: this.memory,
      commands: this.customCommands,
      timers: this.timers,
      homeId: () => this.homeBroadcasterId(),
      log: this.log,
      now: this.now,
    });
    this.executor = new ActionExecutor({
      botName: () => this.settings.get().bot.name,
      api: this.api,
      viewers,
      memory: this.memory,
      commands: this.customCommands,
      timers: this.timers,
      polls: this.polls,
      homeId: this.services.homeId,
      botUserId: this.services.botUserId,
      say: (t) => this.say(t),
      log: this.log,
      now: this.now,
      setParty: (names) => this.dota.setParty(names),
      updateDota: (full) => this.knowledge.update(full),
      sayInChannel: (channel, text) => this.sayInChannel(channel, text),
      site: {
        chatMode: (mode, on, value) => this.siteAction(`chat mode ${mode} ${on ? "on" : "off"}`, () => this.site.setChatMode(mode, on, value)),
        clearChat: () => this.siteAction("chat cleared", () => this.site.clearChat()),
        startPrediction: (title, outcomes, minutes) => this.siteAction(`prediction "${title}" (${outcomes.join(" / ")}, ${minutes} min)`, () => this.site.createPrediction(title, outcomes, minutes)),
        endPrediction: (winner, how) => this.endPrediction(winner, how),
        configured: () => this.site.configured(),
        startPoll: (q, options, seconds) => this.siteAction(`Kick poll "${q}" (${options.join(" / ")}, ${seconds} s)`, () => this.site.createPoll(q, options, seconds)),
        endPoll: () => this.endKickPoll(),
        pin: (who, text, minutes) => this.pinMessage(who, text, minutes),
        unpin: () => this.siteAction("pinned message removed", () => this.site.unpinMessage()),
        mature: (on) => this.siteAction(`18+ label ${on ? "on" : "off"}`, () => this.site.setMature(on)),
      },
      deleteMessages: (userId, count) => this.deleteMessages(userId, count),
      discord: { run: (a, origin) => this.discord.run(a, origin), check: (a, made) => this.discord.check(a, made) },
      songs: (what, text, value) => this.songOrder(what, text, value),
      resetHeroVotes: () => this.rewards.resetHeroVotes(),
      giveaway: (what, prize, minutes) =>
        what === "draw" ? this.giveaways.draw() : what === "redraw" ? this.giveaways.redraw() : what === "cancel" ? this.giveaways.cancel() : this.giveaways.start(prize, minutes),
      marker: async (note) => {
        const res = await this.markers.add(note, "you");
        return res.ok ? undefined : res.problem;
      },
      scene: (name, minutes) => this.sceneOrder(name, minutes),
      voice: async (what, name) => {
        if (/skip|gec|atla|sus|stop/.test(what)) {
          this.skipSpeech();
          return undefined;
        }
        if (/reset|normal|sifirla|don/.test(what)) {
          await this.voices.reset(ownerWords(this.settings.get().bot).title);
          return undefined;
        }
        const res = await this.voices.request(name ?? "", ownerWords(this.settings.get().bot).title, "king");
        if (res.ok) return undefined;
        if (res.code !== "unknown") return this.king("king.voice.none");
        return this.king("king.voice.unknown", { name: name ?? "", menu: this.settings.get().voice.menu.map((m) => m.name).join(", ") || t("king.voice.menuEmpty") });
      },
      owner: () => ({ address: ownerWords(this.settings.get().bot).address }),
      onModeration: (m) => {
        this.db
          .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'order', ?, 'you')")
          .run(this.now(), m.userId, m.username, m.action, m.detail);
        this.activity.add("mod", `${m.username} · ${m.action} on your order`);
      },
    });
    this.repeats = new RepeatGuard({
      db: this.db,
      api: this.api,
      homeId: this.services.homeId,
      botName: () => this.settings.get().bot.name,
      log: this.log,
      now: this.now,
      rules: () => this.settings.get().repeat,
    });
    this.brain = new Brain({
      ai: this.ai,
      memory: this.memory,
      recent: this.recent,
      live: this.live,
      executor: this.executor,
      repeats: this.repeats,
      settings: this.settings,
      activity: this.activity,
      chatLog: this.chatLog,
      say: (text, replyTo, meta) => this.say(text, replyTo, meta),
      isOwnMessage: (id) => this.chat.isOwnMessage(id),
      botUserId: this.services.botUserId,
      config,
      channel: () => this.channelSlug(),
      log: this.log,
      now: this.now,
      dotaContext: () => this.dota.contextLine(),
      dotaKnowledge: (text) => this.knowledge.context(text),
      channelContext: (text) => this.channelInfo.contextFor(text),
      learn: (facts) => this.knowledge.learn(facts),
      discordServer: () => this.discord.serverName(),
      discordContext: () => this.discord.context(),
    });
    this.stt = new SpeechToText({
      groqKey: () => this.secrets.get("groqApiKey"),
      geminiKey: () => this.secrets.get("geminiApiKey"),
      geminiModel: () => this.settings.get().ai.geminiModel,
      fetchImpl,
      log: this.log,
      now: this.now,
    });
    this.discord = new DiscordBot({
      db: this.db,
      settings: this.settings,
      token: () => this.secrets.get("discordBotToken"),
      activity: this.activity,
      log: this.log,
      now: this.now,
      moderator: this.moderator,
      stt: this.stt,
      converse: (c, say) => this.brain.converse(c, say),
      hasPending: () => this.executor.hasPending(),
      speak: (text) => this.discordSpeech(text),
      kick: () => ({ name: this.channelSlug(), link: `https://kick.com/${this.channelSlug()}`, title: this.live.title, category: this.live.category, live: this.live.isLive }),
      kingMemoryId: () => this.homeBroadcasterId() ?? 0,
      isNamed: (text) => this.brain.isNamed(text),
      changed: () => this.changes.emit("discord"),
    });
    let discordKey = "";
    this.settings.onChange((s, group) => {
      // A new server, name or chat language: CamelBot's nickname and /link there follow.
      const key = [s.discord.guildId, s.bot.name, s.bot.language].join("\0");
      if ((group === "discord" || group === "bot") && key !== discordKey) {
        discordKey = key;
        void this.discord.setupServer();
      }
      if (group === "discord") void this.discord.syncAllRoles();
    });
    discordKey = [this.settings.get().discord.guildId, this.settings.get().bot.name, this.settings.get().bot.language].join("\0");

    const plugins: Plugin[] = [
      corePlugin,
      funPlugin(opts.rng),
      infoPlugin(this.services, () => this.settings.get().bot),
      customCommandsPlugin(this.customCommands, this.commands),
      timersPlugin(this.timers, {
        live: this.live,
        recent: this.recent,
        say: async (t) => {
          await this.say(t, undefined, { tag: "timed message" });
          this.activity.add("timer", `"${t.slice(0, 120)}" sent`);
        },
        log: this.log,
        now: this.now,
      }),
      pollsPlugin(this.polls),
      giveawaysPlugin(this.giveaways),
      markersPlugin(this.markers),
      songsPlugin(this.songs, () => this.settings.get().songs),
      rewardsPlugin(this.rewards),
      voicePlugin(this.voices, () => ({ ...this.settings.get().voice, prices: { ...this.settings.get().donations.voice, currency: this.settings.get().bot.currency } }), () => this.skipSpeech()),
      soundsPlugin(this.sounds, () => {
        const s = this.settings.get();
        const reward = (k: "sound" | "video") => ({ enabled: s.rewards[k].enabled && !this.rewards.blocked(k), title: this.rewards.look(k).title });
        return { sound: { open: s.sounds, reward: reward("sound"), paid: s.donations.sound, currency: s.bot.currency }, video: { open: s.videos, reward: reward("video"), paid: s.donations.video, currency: s.bot.currency } };
      }),
      dotaPlugin(this.dota, this.log),
      modToolsPlugin(this.services, this.moderator),
      discordPlugin(this.discord),
    ];
    for (const plugin of plugins) this.commands.register(plugin);
    this.commands.setOverrides(() => this.settings.get().commands);
    this.commands.setOwnerWords(() => ownerWords(this.settings.get().bot));

    const tailscale = opts.tailscale ?? ((args: string[]) => runTailscale(args));
    // The address belongs to the real app: a test copy (its own folder or port) never takes it.
    const ownsAddress = !process.env.STREAMCAMELS_HOME && config.publicPort === DEFAULT_PUBLIC_PORT;
    this.eventLink = new EventLink({
      run: tailscale,
      publicPort: config.publicPort,
      main: ownsAddress,
      signedIn: () => this.tokens.has("streamer"),
      lastAt: () => (this.db.prepare("SELECT MAX(received_at) AS at FROM webhook_events").get() as { at: number | null }).at,
      resubscribe: async () => void (await ensureSubscriptions(this.api, this.log)),
      note: (text) => this.activity.add("system", text),
      log: this.log,
      now: this.now,
    });

    this.bus.on("kick.chat", (msg) => this.handleChat(msg));
    this.bus.on("kick.event", (e) => {
      this.log.debug({ type: e.type, messageId: e.messageId }, "kick event");
      // Another channel's event (one of the other channels on this PC, or an old subscription): not this channel's,
      // and no proof that this channel's events arrive.
      const broadcaster = (e.payload as { broadcaster?: { user_id?: unknown } } | null)?.broadcaster?.user_id;
      const home = this.homeBroadcasterId();
      if (typeof broadcaster === "number" && home && broadcaster !== home) return;
      this.eventLink.arrived();
      const wasLive = this.live.isLive;
      this.live.onEvent(e);
      if (e.type === "livestream.status.updated") this.statusEventAt = this.now();
      this.recordStreamEvent(e.type, e.payload, wasLive, e.messageId);
    });

    this.obs = new ObsBridge({
      settings: this.settings,
      secrets: this.secrets,
      activity: this.activity,
      log: this.log,
      now: this.now,
      ...(opts.obs === false ? {} : { running: () => processRunning("obs"), sync: () => this.obsHelpers.sync() }),
    });
    this.effects = new StreamEffects({ obs: this.obs, log: this.log, note: (text) => this.activity.add("obs", text) });
    this.goal = new GoalBar({
      db: this.db,
      now: this.now,
      settings: this.settings,
      live: () => ({ isLive: this.live.isLive, startedAt: this.live.startedAt }),
      activeSubs: () => this.channelInfo.activeSubs(),
      send: (state) => this.overlayHub.send("goal", state),
      say: (text) => this.say(text, undefined, { tag: "goal" }),
    });
    this.scenes = new SceneInfo({
      db: this.db,
      events: this.events,
      settings: this.settings,
      now: this.now,
      channel: () => this.channelSlug(),
      live: () => this.live.view(),
      send: (state) => this.overlayHub.send("scene", state),
    });
    this.sceneSwitch = new SceneSwitch({
      settings: this.settings,
      obs: this.obs,
      activity: this.activity,
      send: (event, data) => this.overlayHub.send(event, data),
      now: this.now,
      store: { get: () => kvGet(this.db, "scene_countdown"), set: (v) => kvSet(this.db, "scene_countdown", v, this.now()) },
    });
    this.shortcuts = new ShortcutRunner({
      settings: this.settings,
      obs: this.obs,
      scenes: { back: () => this.effects.back(), switchTo: (scene) => this.effects.switchTo(scene, 0, this.now()) },
      songs: this.songs,
      alerts: this.alerts,
      skipAlert: () => this.overlayHub.send("skip", {}),
      marker: async () => {
        const res = await this.markers.add("", "you");
        return res.ok ? undefined : res.problem;
      },
      activity: (text) => this.activity.add("system", text),
    });
    this.obsLauncher = new ObsLauncher(this.log, this.now, opts.obs === false ? "test" : process.platform, { find: () => this.obsHelpers.obsCommand() });
    this.obsConfig = new ObsConfig({ obs: this.obs, settings: this.settings, activity: this.activity, log: this.log, now: this.now });
    this.liveBitrate = new LiveBitrate({
      obs: this.obs,
      settings: this.settings,
      activity: this.activity,
      log: this.log,
      dir: config.dataDir === ":memory:" ? join(tmpdir(), `camelbot-obs-${process.pid}`) : join(config.sharedDir, "obs"),
      scriptSource: join(PROJECT_ROOT, "obs", "camelbot-bitrate.lua"),
      now: this.now,
      obsDynamic: async () => {
        try {
          const r = await this.obs.request<{ parameterValue?: string | null }>("GetProfileParameter", { parameterCategory: "Output", parameterName: "DynamicBitrate" });
          return r.parameterValue === "true";
        } catch {
          return null;
        }
      },
    });

    this.obsScripts = new ScriptLoader({
      roots: () => this.obsConfig.roots(),
      scriptPath: () => this.liveBitrate.scriptPath,
      running: () => this.liveBitrate.view().script === "ok",
      obsOpen: () => processRunning("obs"),
      obs: {
        connected: () => this.obs.snapshot().connected,
        outputsActive: () => this.obs.outputsActive(),
        request: (type, data) => this.obs.request(type, data),
        hold: (fn, settleMs) => this.obs.hold(fn, settleMs),
      },
      activity: this.activity,
      log: this.log,
    });
    this.obsHelpers = new ObsHelpers({
      roots: () => obsRootCandidates(),
      settings: this.settings,
      secrets: this.secrets,
      activity: this.activity,
      log: this.log,
      isLive: () => this.live.isLive,
      launch: () => this.openObs(true),
    });
    this.launchOption = new LaunchOption({ steamRoot: steamInstallRoot, activity: this.activity, log: this.log });
    this.dotaSettings = new DotaSettingsCopy({
      steamRoot: steamInstallRoot,
      dir: join(config.sharedDir, "dota-settings"),
      accountNames: () => this.settings.get().dota.accounts,
      activity: this.activity,
      log: this.log,
      now: this.now,
    });

    const panelDir = opts.panelDir === undefined && !opts.dbFile ? join(PROJECT_ROOT, "panel-dist") : opts.panelDir;
    this.privateServer = buildPrivateServer({
      log: this.log,
      oauth: this.oauth,
      status: () => this.status(),
      completeLogin: (code, state) => this.completeLogin(code, state),
      ...(opts.onRestart ? { restart: opts.onRestart } : {}),
      hasPanel: Boolean(panelDir),
      redirectUri: config.kick.redirectUri,
      inApp: Boolean(opts.appToken),
    });
    this.health = this.buildHealth(config, opts, tailscale, ownsAddress);
    this.panelReady = registerPanel(this.privateServer, {
      port: config.port,
      panelDir,
      ...(opts.appToken ? { appToken: opts.appToken } : {}),
      db: this.db,
      log: this.log,
      hub: this.hub,
      changes: this.changes,
      banSync: this.banSync,
      recap: this.recap,
      songs: this.songs,
      playlists: this.playlists,
      rewards: this.rewards,
      speech: this.speech,
      ttsDir: this.ttsDir,
      voices: this.voices,
      bynogame: this.bynogame,
      streamlabs: this.streamlabs,
      streamelements: this.streamelements,
      donations: this.donations,
      rates: this.rates,
      sounds: this.sounds,
      share: this.share,
      spoken: () => this.spoken,
      skipSpeech: () => this.skipSpeech(),
      voiceSamples: this.voiceSamples,
      speechMeter: this.speechMeter,
      freeVoice: this.freeVoice,
      settings: this.settings,
      secrets: this.secrets,
      activity: this.activity,
      events: this.events,
      chatLog: this.chatLog,
      live: this.live,
      obs: this.obs,
      obsConfig: this.obsConfig,
      liveBitrate: this.liveBitrate,
      obsScripts: this.obsScripts,
      obsHelpers: this.obsHelpers,
      launchOption: this.launchOption,
      dotaSettings: this.dotaSettings,
      api: this.api,
      now: this.now,
      accounts: () => ({ streamer: this.tokens.get("streamer")?.username ?? null, bot: this.tokens.get("bot")?.username ?? null, channel: this.channelSlug() }),
      aiProviders: () => this.ai.status().providers,
      lines: this.lines,
      translateLines: (lang) => this.translateLines(lang),
      say: (text, replyTo) => this.say(text, replyTo, { tag: "from the panel" }),
      sayAsStreamer: (text, replyTo) => this.sayAsStreamer(text, replyTo),
      eventLink: this.eventLink,
      health: this.health,
      botModerator: () => this.botModerator(),
      tailscale,
      ownsAddress,
      homeId: () => this.homeBroadcasterId(),
      patron: () => {
        const s = this.tokens.get("streamer");
        return s ? { userId: s.userId, username: s.username } : undefined;
      },
      talk: (text, patron) => this.brain.talk(text, patron),
      confirm: async (yes) => (await this.executor.confirm(yes)) ?? [t("king.nothingPending")],
      launchObs: () => this.openObs(),
      obsInstalled: () => this.obsLauncher.installed(),
      appLink: this.appLink,
      signOut: () => this.signOut(),
      moderator: this.moderator,
      alerts: this.alerts,
      overlayHub: this.overlayHub,
      designPack: config.sharedDir === ":memory:" ? NO_PACK : loadDesignPack(join(config.sharedDir, "design-pack")),
      soundsDir: join(config.dataDir, "sounds"),
      fetchImpl: this.fetchImpl,
      memory: this.memory,
      registry: this.commands,
      customCommands: this.customCommands,
      timers: this.timers,
      polls: this.polls,
      giveaways: this.giveaways,
      markers: this.markers,
      goal: this.goal,
      scenes: this.scenes,
      sceneSwitch: this.sceneSwitch,
      effects: this.effects,
      dataDir: config.dataDir,
      sharedDir: config.sharedDir,
      projectRoot: PROJECT_ROOT,
      publicPort: config.publicPort,
      redirectUri: config.kick.redirectUri,
      dota: this.dota,
      opendota: this.opendota,
      steam: this.steam,
      knowledge: this.knowledge,
      channelInfo: this.channelInfo,
      site: this.site,
      ...(opts.siteTools ? { siteTools: opts.siteTools } : {}),
      discord: this.discord,
    });
    this.publicServer = buildPublicServer({ log: this.log, inbox: this.inbox });
  }

  private buildHealth(config: Config, opts: AppOptions, tailscale: (args: string[]) => Promise<CommandResult>, main: boolean): Health {
    const wanted = WANTED_EVENTS.map((e) => e.name);
    const probes = buildProbes({
      now: this.now,
      username: (a) => this.tokens.get(a)?.username ?? null,
      tryToken: async (a) => {
        if (a === "streamer") await this.api.listSubscriptions();
        // CamelBot's account signs in with user:read and chat:write only (src/kick/oauth.ts BOT_SCOPES); Kick answers
        // 401 to its token on /channels, which needs channel:read, so "who am I" is the test.
        else await this.api.currentUser("bot");
      },
      missingEvents: async () => {
        const have = new Set((await this.api.listSubscriptions()).filter((s) => s.method === "webhook").map((s) => s.event));
        return wanted.filter((e) => !have.has(e));
      },
      subscribe: () => ensureSubscriptions(this.api, this.log),
      tunnel: () => tunnelState(tailscale, config.publicPort),
      publicPort: config.publicPort,
      main,
      link: () => this.eventLink.view(),
      fixLink: () => this.eventLink.fix(),
      reachable: opts.reachable ?? ((host) => reachable(host)),
      botModerator: () => this.botModerator(),
      site: () => this.site.status(),
      obs: () => {
        const o = this.obs.snapshot();
        return { enabled: this.settings.get().obs.enabled, connected: o.connected, serverOff: o.serverOff === true, version: o.version };
      },
      obsInstalled: () => this.obsLauncher.installed(),
      openObs: async () => {
        const r = await this.openObs();
        if (r === "failed" || r === "not-installed" || r === "unsupported") throw new Error(r === "not-installed" ? "OBS is not on this PC." : "OBS did not open.");
        return r === "running" ? "OBS is already open; CamelBot connects to it." : "OBS opens, minimized to the tray.";
      },
      findObs: () => this.obsHelpers.connect(),
      alertsAnswering: () => this.sounds.playerConnected(),
      fixAlerts: async () => {
        const did = await fixAlertsPage(this.obs, config.port, this.activity);
        return did === "added" ? "The alerts page is added to the current scene in OBS." : did === "repaired" ? "The alerts page pointed at another page: put back and reloaded." : "The alerts page is reloaded in OBS.";
      },
      claude: () => {
        const key = Boolean(this.secrets.get("anthropicApiKey"));
        return { key, paused: key && this.ai.status().providers.some((p) => p.name === "claude" && !p.available) };
      },
      tryClaude: async () => {
        const key = this.secrets.get("anthropicApiKey");
        if (!key) throw new Error("no key");
        if (opts.tryClaude) return opts.tryClaude(key);
        await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 }).models.list({ limit: 1 });
      },
      discord: () => {
        const s = this.discord.status();
        return { configured: s.configured, state: s.state, problem: s.problem, server: s.server?.name ?? null };
      },
      restartDiscord: () => this.discord.start(),
      feeds: [
        { id: "bynogame", name: "BynoGame donations", status: () => this.bynogame.status(), restart: () => this.bynogame.start() },
        { id: "streamlabs", name: "Streamlabs donations", status: () => this.streamlabs.status(), restart: () => this.streamlabs.start() },
        { id: "streamelements", name: "StreamElements donations", status: () => this.streamelements.status(), restart: () => this.streamelements.start() },
      ],
      rewardErrors: () => {
        const status = this.rewards.status();
        const own = Object.entries(status).flatMap(([kind, v]) => (v.error ? [{ title: this.rewards.look(kind as keyof typeof status).title, error: v.error }] : []));
        const custom = this.settings.get().rewards.custom.flatMap((c) => {
          const error = this.rewards.customError(c.id);
          return error ? [{ title: c.title, error }] : [];
        });
        return [...own, ...custom];
      },
      syncRewards: () => this.rewards.sync(),
      databaseCheck: () => {
        const rows = this.db.prepare("PRAGMA quick_check").all() as Array<Record<string, string>>;
        const found = rows.map((r) => Object.values(r)[0]).filter((v) => v !== "ok");
        return found.length ? found.slice(0, 3).join("; ") : "ok";
      },
      unreadableSettings: () => [...this.settings.unreadable],
    });
    return new Health({ probes, log: this.log, now: this.now, auto: ["events"], note: (text) => this.activity.add("system", text) });
  }

  private mark(type: "live" | "offline", at: number): void {
    this.db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, NULL, NULL)").run(at, type);
  }

  private streamStarted(at: number): void {
    this.streamOn = true;
    this.statusMisses = 0;
    this.mark("live", at);
    this.activity.add("kick", `Stream went live · "${this.live.title}"${this.live.category ? ` · ${this.live.category}` : ""}`);
    void this.discord.wentLive().catch((err: Error) => this.activity.add("error", `Discord live message not posted, trying again every minute for 15 minutes: ${err.message}`));
  }

  private streamStopped(): void {
    this.streamOn = false;
    this.statusMisses = 0;
    this.mark("offline", this.now());
    this.activity.add("kick", "Stream ended");
    void this.recap.streamEnded().catch((err: Error) => this.log.warn({ err: err.message }, "stream recap failed"));
    void this.voices.streamEnded().catch((err: Error) => this.log.warn({ err: err.message }, "voice reset failed"));
    // Background music ends with the stream (requests already in the queue still play).
    if (this.playlists.background()) {
      this.playlists.stop();
      this.songs.backgroundChanged();
    }
  }

  /** Whether Kick's event check and the background health check run (once a streamer is signed in, once). */
  private watching = false;
  private startWatching(): void {
    if (this.watching) return;
    this.watching = true;
    this.eventLink.start();
    this.health.start();
  }

  /** At start: CamelBot opened (or opened again) while a stream was already running. */
  private adoptStream(): void {
    if (!this.live.isLive || this.streamOn) return;
    const start = this.live.startedAt ?? this.now();
    const last = this.db.prepare("SELECT at, type FROM stream_events WHERE type IN ('live', 'offline') ORDER BY at DESC, id DESC LIMIT 1").get() as { at: number; type: string } | undefined;
    if (last?.type === "live" && last.at >= start - 5 * 60_000) this.streamOn = true;
    else if (this.now() - start < 15 * 60_000) this.streamStarted(start);
    else {
      // Well under way: counted from its real start, without announcing it as new.
      this.streamOn = true;
      this.mark("live", start);
      this.activity.add("kick", `Stream is live · "${this.live.title}"`);
    }
  }

  /**
   * Every minute: viewers now (kept for the statistics), and the stream's start and end when Kick's event for them never
   * came. Kick's answer can lag behind its events, so a change counts after two answers in a row, 3 minutes after the last event.
   */
  async refreshLive(): Promise<void> {
    if (!(await this.live.refresh())) return;
    const now = this.now();
    if (this.live.isLive) this.db.prepare("INSERT OR REPLACE INTO viewer_samples (at, viewers) VALUES (?, ?)").run(now, this.live.viewers);
    if (this.live.isLive === this.streamOn) {
      this.statusMisses = 0;
      return;
    }
    if (now - this.statusEventAt < 3 * 60_000 || ++this.statusMisses < 2) return;
    if (this.live.isLive) this.streamStarted(this.live.startedAt ?? now);
    else this.streamStopped();
  }

  /** Follows, subs, gifts, KICKs and stream start/stop: stored for stream stats and shown in Activity. */
  private recordStreamEvent(type: string, payload: unknown, wasLive: boolean, messageId = ""): void {
    const p = (payload ?? {}) as Record<string, unknown>;
    const name = (o: unknown): string | null => {
      const u = o as { username?: string } | undefined;
      return typeof u?.username === "string" ? u.username : null;
    };
    const insert = (kind: string, username: string | null, amount: number | null) =>
      this.db.prepare("INSERT INTO stream_events (at, type, username, amount) VALUES (?, ?, ?, ?)").run(this.now(), kind, username, amount);
    switch (type) {
      case "channel.followed": {
        const who = name(p.follower);
        insert("follow", who, null);
        this.events.add({ type: "follow", who: who ?? "Someone" });
        this.activity.add("kick", `${who ?? "Someone"} followed`);
        this.thanks.add("follow", who);
        this.alerts.push({ type: "follow", who: who ?? "Someone", amount: null, message: null, title: null });
        break;
      }
      case "channel.subscription.new":
      case "channel.subscription.renewal": {
        const who = name(p.subscriber);
        const months = typeof p.duration === "number" ? p.duration : null;
        insert("sub", who, months);
        this.events.add({ type: "sub", who: who ?? "Someone", amount: months, title: type.endsWith("renewal") ? "renewal" : null });
        this.activity.add("kick", `${who ?? "Someone"} ${type.endsWith("new") ? "subscribed" : `renewed their sub${months ? ` (${months} months)` : ""}`}`);
        this.thanks.add("sub", who, months ?? 1);
        if (who) void this.discord.kickThanks(type.endsWith("renewal") ? "renewal" : "sub", who, months ?? 1).catch((err: Error) => this.log.warn({ err: err.message }, "Discord sub thanks not posted"));
        const subId = (p.subscriber as { user_id?: unknown } | undefined)?.user_id;
        if (typeof subId === "number" && who) {
          this.voices.grant(subId, who);
          this.sounds.grant(subId, who);
          this.discord.kickSub(subId, who, Date.parse(String(p.expires_at ?? "")) || 0);
        }
        this.alerts.push({ type: "sub", who: who ?? "Someone", amount: months, message: null, title: null });
        break;
      }
      case "channel.subscription.gifts": {
        const who = name(p.gifter);
        const count = Array.isArray(p.giftees) ? p.giftees.length : 1;
        insert("gift", who, count);
        this.events.add({ type: "gift", who: who ?? t("thanks.anonymous"), amount: count });
        this.activity.add("kick", `${who ?? "Someone"} gifted ${count} sub${count === 1 ? "" : "s"}`);
        this.thanks.add("gift", who, count);
        void this.discord.kickThanks("gift", who ?? t("thanks.anonymous"), count).catch((err: Error) => this.log.warn({ err: err.message }, "Discord gift thanks not posted"));
        const gifterId = (p.gifter as { user_id?: unknown } | undefined)?.user_id;
        if (typeof gifterId === "number" && who) {
          this.voices.grant(gifterId, who);
          this.sounds.grant(gifterId, who);
        }
        // Each gifted sub counts for its new sub's Discord role.
        const until = Date.parse(String(p.expires_at ?? "")) || 0;
        for (const g of Array.isArray(p.giftees) ? (p.giftees as Array<{ user_id?: unknown; username?: unknown }>) : []) {
          if (typeof g.user_id === "number" && typeof g.username === "string") this.discord.kickSub(g.user_id, g.username, until);
        }
        this.alerts.push({ type: "gift", who: who ?? t("thanks.anonymous"), amount: count, message: null, title: null });
        break;
      }
      case "kicks.gifted": {
        const who = name(p.sender);
        const gift = (p.gift ?? {}) as { amount?: number; name?: string; message?: string };
        insert("kicks", who, typeof gift.amount === "number" ? gift.amount : null);
        if (typeof gift.amount !== "number" || gift.amount <= 0) {
          this.activity.add("kick", `${who ?? "Someone"} sent KICKs${gift.name ? ` (${gift.name})` : ""}`);
          break;
        }
        // The rest (alert, thanks, what "!sesdeğiştir" and the like in the message ask for) is the same as a donation's.
        const senderId = (p.sender as { user_id?: unknown } | undefined)?.user_id;
        void this.donations
          .receive({
            platform: "kicks",
            externalId: messageId || `${this.now()}-${who ?? ""}`,
            sender: who ?? t("rewards.someone"),
            userId: typeof senderId === "number" ? senderId : null,
            message: gift.message?.trim() ?? "",
            amount: gift.amount,
            currency: "KICKS",
            gift: gift.name ?? null,
            test: false,
          })
          .catch((err: Error) => this.log.error({ err: err.message }, "KICKs not handled"));
        break;
      }
      case "channel.reward.redemption.updated": {
        // Kick sends this when a reward is redeemed and again when it is accepted or rejected: alert once.
        const id = String(p.id ?? "");
        const first = id !== "" && this.firstRedemption(id);
        // Every redemption and status change goes into the list on the Channel points screen.
        this.rewards.record(p);
        if (!first || p.status === "rejected") break;
        const who = name(p.redeemer);
        const reward = (p.reward ?? {}) as { title?: string; cost?: number };
        const input = typeof p.user_input === "string" ? p.user_input.trim() : "";
        insert("reward", who, typeof reward.cost === "number" ? reward.cost : null);
        this.activity.add("kick", `${who ?? "Someone"} redeemed "${reward.title ?? "a reward"}"${input ? `: ${input}` : ""}`);
        this.alerts.push({ type: "reward", who: who ?? "Someone", amount: typeof reward.cost === "number" ? reward.cost : null, message: input ? this.moderator.forStream(input) : null, title: reward.title ?? null });
        // CamelBot's own rewards (ask, hero vote, song, text to speech) are handled here.
        void this.rewards.redeemed(p).catch((err: Error) => this.log.warn({ err: err.message }, "reward redemption failed"));
        break;
      }
      case "moderation.banned": {
        // Bans and timeouts made on kick.com (CamelBot's own come back here too and are not logged twice).
        recordKickBan({ db: this.db, activity: this.activity, now: this.now, homeId: () => this.homeBroadcasterId() }, payload);
        break;
      }
      case "livestream.status.updated": {
        // The minute check may have seen the change before this event: the stream's own mark decides, not isLive.
        if (this.live.isLive && !this.streamOn) this.streamStarted(this.now());
        else if (!this.live.isLive && (this.streamOn || wasLive)) this.streamStopped();
        break;
      }
      default:
        break;
    }
  }

  /**
   * The channel CamelBot serves: the signed-in streamer's (saved at sign-in), else KICK_CHANNEL_SLUG until a
   * streamer signs in. Nothing about the channel is fixed: signing in another streamer moves CamelBot there.
   */
  channelSlug(): string {
    const saved = this.db.prepare("SELECT value FROM kv WHERE key = 'channel_slug'").get() as { value: string } | undefined;
    return saved?.value || this.tokens.get("streamer")?.username.toLowerCase() || this.config.kick.channelSlug;
  }

  /** Saves the signed-in streamer's channel slug (Kick's own, else the username). */
  private async rememberChannel(username: string): Promise<string> {
    const slug = (await this.api.myChannel().catch(() => undefined))?.slug || username.toLowerCase();
    this.db
      .prepare("INSERT INTO kv (key, value, updated_at) VALUES ('channel_slug', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(slug, this.now());
    return slug;
  }

  /** The streamer's Kick user id = the channel CamelBot serves. */
  homeBroadcasterId(): number | undefined {
    return this.tokens.get("streamer")?.userId;
  }

  /** The King's own words, typed in the app: posted from the streamer's account. */
  async sayAsStreamer(text: string, replyToMessageId?: string): Promise<void> {
    const id = await this.chat.sendAsStreamer(text, replyToMessageId ? { replyToMessageId } : {});
    const me = this.tokens.get("streamer");
    // Kick sends the line back as an event, which runs its commands; the chat log keeps one copy (by message id).
    this.chatLog.add({ username: me?.username ?? this.channelSlug(), userId: me?.userId ?? null, role: "patron", content: text, bot: false, ...(id ? { messageId: id } : {}) });
    this.eventLink.sent();
  }

  /** Whether CamelBot's own account is a moderator here: its badge on its last chat message (null: not seen yet). */
  botModerator(): boolean | null {
    const id = this.tokens.get("bot")?.userId;
    if (!id) return null;
    const saved = this.db.prepare("SELECT value FROM kv WHERE key = 'bot_moderator'").get() as { value: string } | undefined;
    const [user, yes] = saved?.value.split(":") ?? [];
    if (user === String(id)) return yes === "1";
    // Before this was kept: its newest message among the stored events.
    const rows = this.db.prepare("SELECT payload FROM webhook_events WHERE event_type = 'chat.message.sent' ORDER BY received_at DESC LIMIT 500").all() as Array<{ payload: string }>;
    for (const r of rows) {
      const p = JSON.parse(r.payload) as ChatMessage;
      if (p.sender?.user_id === id && p.broadcaster?.user_id === this.homeBroadcasterId()) return this.rememberModerator(p);
    }
    return null;
  }

  private rememberModerator(msg: ChatMessage): boolean {
    const yes = (msg.sender.identity?.badges ?? []).some((b) => b.type === "moderator");
    this.db
      .prepare("INSERT INTO kv (key, value, updated_at) VALUES ('bot_moderator', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(`${msg.sender.user_id}:${yes ? 1 : 0}`, this.now());
    return yes;
  }

  /** Posts to chat and records CamelBot's line in the recent chat (so the AI sees its own replies) and the chat log. */
  async say(text: string, replyToMessageId?: string, meta: SayMeta = {}): Promise<void> {
    await this.sayWithIds(text, replyToMessageId, meta);
  }

  /** Like say(); returns Kick's ids of the posted message parts. */
  async sayWithIds(text: string, replyToMessageId?: string, meta: SayMeta = {}): Promise<string[]> {
    const ids = await this.chat.send(text, replyToMessageId ? { replyToMessageId } : {}).catch((err: Error) => {
      // Many callers go on without the line; here the streamer still sees what chat did not (a winner, a thank-you).
      this.activity.add("error", `Not posted in chat (${err.message.slice(0, 120)}): ${text.slice(0, 200)}`);
      throw err;
    });
    this.eventLink.sent();
    const name = this.settings.get().bot.name;
    this.recent.push({ at: this.now(), userId: this.services.botUserId() ?? -1, username: name, content: text, bot: true });
    this.chatLog.add({
      username: name,
      userId: this.services.botUserId() ?? null,
      content: text,
      bot: true,
      replyTo: meta.replyTo ?? null,
      tag: meta.tag ?? null,
      warn: meta.warn ?? false,
      ...(ids[0] ? { messageId: ids[0] } : {}),
    });
    return ids;
  }

  status(): StatusInfo {
    const s = this.tokens.get("streamer");
    const b = this.tokens.get("bot");
    return {
      ...(s ? { streamer: { username: s.username, userId: s.userId } } : {}),
      ...(b ? { bot: { username: b.username, userId: b.userId } } : {}),
      channelSlug: this.channelSlug(),
      publicPort: this.config.publicPort,
    };
  }

  async completeLogin(code: string, state: string): Promise<{ account: KickAccount; username: string; notes: string[] }> {
    const { account, grant } = await this.oauth.exchangeCode(code, state);
    const user = await this.api.currentUser(null, grant.accessToken);
    const notes: string[] = [];

    if (account === "bot" && (user.user_id === this.homeBroadcasterId() || user.user_id === this.tokens.get("streamer")?.userId)) {
      throw new Error("That is the streamer account. Log in the separate CamelBot account here, or skip this step.");
    }
    // The other way round: the streamer's own messages would be taken for CamelBot's and ignored.
    if (account === "streamer" && user.user_id === this.tokens.get("bot")?.userId) {
      throw new Error("That is the account signed in as CamelBot. Sign in your own streamer account here.");
    }
    // This channel's settings, viewers and points belong to one streamer; another one gets a channel of their own.
    const owner = this.channelOwner();
    if (account === "streamer" && owner && owner.userId !== user.user_id) {
      throw new Error(
        `These settings belong to ${owner.username}. To use ${user.name}, add a channel for it in StreamCamels (Settings → System → Channels, or the tray icon → Channel), then sign in there.`,
      );
    }

    this.tokens.save({ account, userId: user.user_id, username: user.name, ...grant });
    notes.push(`Saved and encrypted. Scopes: ${grant.scope || "(none reported)"}`);

    if (account === "streamer") {
      this.setChannelOwner({ userId: user.user_id, username: user.name });
      const slug = await this.rememberChannel(user.name);
      notes.push(`Channel: kick.com/${slug}`);
      try {
        const report = await ensureSubscriptions(this.api, this.log);
        notes.push(`Event subscriptions: ${report.existing.length} already active, ${report.created.length} created.`);
        for (const f of report.failed) notes.push(`Could not subscribe to ${f.name}: ${f.error}`);
      } catch (err) {
        notes.push(`Could not set up event subscriptions yet: ${(err as Error).message}`);
      }
      // A first sign-in (or one after signing out) starts what a start with a signed-in streamer starts; a stream
      // already running is taken over like at start, without announcing it as new when it is well under way.
      this.startWatching();
      void this.live
        .refresh()
        .then(() => this.adoptStream())
        .catch((err: Error) => this.log.warn({ err: err.message }, "live state not read after sign-in"));
    }
    this.reportAccount();
    return { account, username: user.name, notes };
  }

  /** The streamer these settings belong to: set at their first sign-in, kept when they sign out. */
  channelOwner(): { userId: number; username: string } | null {
    const row = this.db.prepare("SELECT value FROM kv WHERE key = 'channel_owner'").get() as { value: string } | undefined;
    if (row) {
      try {
        return JSON.parse(row.value) as { userId: number; username: string };
      } catch {
        return null;
      }
    }
    // Signed in before this was kept: the signed-in streamer is the owner.
    const streamer = this.tokens.get("streamer");
    if (!streamer) return null;
    const owner = { userId: streamer.userId, username: streamer.username };
    this.setChannelOwner(owner);
    return owner;
  }

  private setChannelOwner(owner: { userId: number; username: string }): void {
    this.db
      .prepare("INSERT INTO kv (key, value, updated_at) VALUES ('channel_owner', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(JSON.stringify(owner), this.now());
  }

  /**
   * Signs the streamer and the bot account out of Kick on this PC: their tokens are deleted. Settings, viewers and
   * points stay; signing in again (the same streamer) brings it all back. CamelBot restarts into the sign-in step.
   */
  signOut(): void {
    // A sign-in from before owners were kept: keep whose channel this is before the tokens go.
    this.channelOwner();
    this.tokens.remove("streamer");
    this.tokens.remove("bot");
    this.activity.add("kick", "Signed out of Kick on this PC");
    this.reportAccount();
    this.onRestart?.();
  }

  /** Tells the desktop app whose channel this is and whether they are signed in, for its list of channels. */
  private reportAccount(): void {
    if (!this.appLink) return;
    const saved = this.db.prepare("SELECT value FROM kv WHERE key = 'channel_slug'").get() as { value: string } | undefined;
    this.appLink.send({ account: { streamer: this.channelOwner()?.username ?? null, channel: saved?.value ?? null, signedIn: this.tokens.has("streamer") } });
  }

  /**
   * Chat pipeline: ignore other channels and CamelBot itself → remember the viewer → moderation →
   * patron's confirmations → plugin hooks (poll votes) → commands → AI reply.
   */
  async handleChat(msg: ChatMessage): Promise<void> {
    const home = this.homeBroadcasterId();
    if (!home || msg.broadcaster.user_id !== home) return;
    if (msg.sender.user_id === this.tokens.get("bot")?.userId) {
      this.rememberModerator(msg);
      return;
    }
    if (this.chat.isOwnMessage(msg.message_id, msg.content)) return;

    const firstMessage = this.rememberViewer(msg);
    this.recent.push({ at: this.now(), userId: msg.sender.user_id, username: msg.sender.username, content: msg.content, bot: false });
    const role = roleOf(msg.sender, home);
    this.discord.kickChat(msg.sender.user_id, msg.sender.username, msg.sender.identity?.badges ?? []);
    this.chatLog.add({ messageId: msg.message_id, userId: msg.sender.user_id, username: msg.sender.username, role, content: msg.content, bot: false });

    if (await this.moderator.check(msg, role)) return;

    if (role === "patron") {
      const answered = await this.executor.answer(msg.content);
      if (answered) {
        for (const line of answered) await this.say(line, msg.message_id);
        return;
      }
    }

    // Commands (and poll votes) can be switched off while offline; the patron's always work, and so do entries and
    // votes while a giveaway or poll you started is running (it told chat to type !join or vote).
    const commandsOn = role === "patron" || this.live.isLive || this.settings.get().talk.commandsOffline || this.giveaways.isOpen || this.polls.state() !== null;
    if (commandsOn) {
      for (const plugin of this.commands.plugins) {
        if (plugin.onMessage && (await plugin.onMessage(msg, role))) return;
      }

      const outcome = await this.commands.dispatch(msg, role, {
        reply: (text) => this.say(text, msg.message_id, { replyTo: msg.sender.username, tag: "command" }),
        say: (text) => this.say(text, undefined, { tag: "command" }),
        failed: async (command, err) => {
          // The line itself did not reach chat: say() noted that already, and another line would not either.
          if (err instanceof NotPostedError || (err instanceof KickApiError && err.path === "/chat")) return;
          this.activity.add("error", `!${command} from ${msg.sender.username} failed: ${err.message.slice(0, 160)}`);
          await this.say(t("command.failed"), msg.message_id, { replyTo: msg.sender.username, tag: "command", warn: true }).catch(() => undefined);
        },
      });
      if (outcome !== "not-command") {
        this.log.debug({ user: msg.sender.username, role, outcome }, "command");
        return;
      }
    }

    await this.brain.onChat(msg, role, firstMessage);
  }

  /**
   * Has the AI translate the chat lines a language lacks, in the background (once; one at a time). False when no AI
   * is set up, so the lines stay English.
   */
  translateLines(lang: string): boolean {
    if (!this.ai.status().providers.some((p) => p.available)) {
      this.activity.add("system", `Chat lines for ${languageName(lang)} stay English until an AI key is set (Settings → AI and keys)`);
      return false;
    }
    if (this.lines.translating()) return true;
    const missing = this.lines.missing(lang);
    this.activity.add("system", `Translating ${missing} chat lines into ${languageName(lang)} (AI, a minute or two)`);
    this.changes.emit("lines");
    void this.lines
      .translate(lang, this.ai, this.log, "lines")
      .then((n) => this.activity.add("system", `Chat lines in ${languageName(lang)}: ${n} translated by the AI${n < missing ? `, ${missing - n} still English` : ""}. Edit any of them in Settings → Chat lines.`))
      .catch((err: Error) => {
        this.log.warn({ err: err.message, lang }, "chat line translation failed");
        this.activity.add("error", `Chat line translation into ${languageName(lang)} failed: ${err.message}`);
      })
      .finally(() => this.changes.emit("lines"));
    return true;
  }

  /**
   * The King's "go to X's channel and say …": finds the closest channel name (Kick has no channel search, so names
   * are tried by spelling and against people CamelBot knows) and posts there as the CamelBot account. Never as the
   * King: without a separate bot account it refuses. It cannot read the answers there.
   */
  async sayInChannel(channel: string, text: string): Promise<string> {
    if (!this.tokens.get("bot")) return this.king("king.channel.noBot");
    const known = [
      ...(this.db.prepare("SELECT username FROM viewers ORDER BY last_seen DESC LIMIT 500").all() as Array<{ username: string }>).map((r) => r.username),
      ...this.settings.get().dota.friends.flatMap((f) => [f.name, f.nickname]).filter(Boolean),
    ];
    let found: Awaited<ReturnType<typeof findChannel>>;
    try {
      found = await findChannel(this.api, channel, known);
    } catch (err) {
      this.log.warn({ err: (err as Error).message, channel }, "channel lookup failed");
      return this.king("king.channel.searchFailed");
    }
    if (!found) return this.king("king.channel.notFound", { name: channel });
    const target = found.channel;
    const content = text.replace(/\s+/g, " ").trim().slice(0, 500);
    if (target.broadcaster_user_id === this.homeBroadcasterId()) {
      await this.say(content, undefined, { tag: "order" });
      return this.king("king.channel.home");
    }
    try {
      await this.api.sendChat("bot", { content, type: "user", broadcaster_user_id: target.broadcaster_user_id });
    } catch (err) {
      this.log.warn({ err: (err as Error).message, channel: target.slug }, "message to another channel refused");
      return this.king("king.channel.refused", { slug: target.slug });
    }
    this.activity.add("order", `Posted in kick.com/${target.slug}${found.exact ? "" : ` (closest to "${channel}")`}: "${content.slice(0, 160)}"`);
    return this.king("king.channel.done", { slug: target.slug, closest: found.exact ? "" : t("king.channel.closest") });
  }

  /** A line to the King: {address} is how CamelBot addresses him. */
  private king(key: LineKey, vars?: Vars): string {
    return t(key, { address: ownerWords(this.settings.get().bot).address, ...vars });
  }

  /** Runs one kick.com action; returns a problem for the King, or undefined when it worked. */
  private async siteAction(what: string, run: () => Promise<void>): Promise<string | undefined> {
    try {
      await run();
      this.activity.add("order", `kick.com: ${what}`);
      return undefined;
    } catch (err) {
      const msg = (err as Error).message;
      this.log.warn({ err: msg, what }, "kick.com action failed");
      this.activity.add("error", `kick.com: ${what} failed: ${msg}`);
      return this.king("king.site.failed", { reason: err instanceof SiteError ? msg : t("king.site.noAnswer") });
    }
  }

  /** Ends the running prediction: pays out the winner, or locks / cancels it. */
  private async endPrediction(winner: string | null, how: string | null): Promise<string | undefined> {
    let p: Awaited<ReturnType<KickSite["latestPrediction"]>>;
    try {
      p = await this.site.latestPrediction();
    } catch (err) {
      return this.king("king.gamba.unreachable", { reason: (err as Error).message });
    }
    if (!p || !["ACTIVE", "LOCKED"].includes(p.state.toUpperCase())) return this.king("king.gamba.none");
    const h = foldTr(how ?? "");
    if (/cancel|iptal/.test(h)) return this.siteAction(`prediction "${p.title}" cancelled`, () => this.site.updatePrediction(p!.id, { state: "CANCELLED" }));
    if (!winner && /lock|kilit|kapat|durdur/.test(h)) return this.siteAction(`prediction "${p.title}" locked`, () => this.site.updatePrediction(p!.id, { state: "LOCKED" }));
    if (!winner) return this.king("king.gamba.which", { options: p.outcomes.map((o) => o.title).join(" / ") });
    const w = foldTr(winner);
    const outcome = p.outcomes.find((o) => foldTr(o.title) === w) ?? p.outcomes.find((o) => foldTr(o.title).includes(w) || w.includes(foldTr(o.title)));
    if (!outcome) return this.king("king.gamba.unknown", { name: winner, options: p.outcomes.map((o) => o.title).join(" / ") });
    return this.siteAction(`prediction "${p.title}" won by ${outcome.title}`, () => this.site.updatePrediction(p!.id, { state: "RESOLVED", winning_outcome_id: outcome.id }));
  }

  /**
   * Reads a line aloud on stream with CamelBot's current voice, or the given one (played by the alerts page in OBS):
   * an English line with the voice's English side, anything else with its Turkish side.
   */
  private async speakOnStream(text: string, username: string, given?: VoiceChoice): Promise<void> {
    const t = this.settings.get().rewards.tts;
    const voice = given ? { name: given.name, ...sideFor(given, text) } : this.voices.speakingVoice(text);
    if (!voice?.voiceId) throw new Error("CamelBot has no voice yet (Bot Voice screen)");
    const file = await this.speech.speak(text, voice.voiceId, t.model);
    this.overlayHub.send("tts", { url: `/overlay-tts/${file}`, who: username, text });
    const name = voice.name;
    this.spoken.unshift({ at: this.now(), who: username, text: text.slice(0, 300), voice: name, lang: voice.lang });
    this.spoken.splice(20);
    this.activity.add("kick", `Read aloud for ${username} (${name}): "${text.slice(0, 120)}"`);
    this.changes.emit("voice");
  }

  /**
   * CamelBot saying a line in Discord voice, as 24 kHz PCM: the free voice on this PC (owner, 20 Dec 2026: talk must
   * not cost ElevenLabs credits), or its ElevenLabs voice when Settings → Voice says so (the free voice takes over past
   * the monthly limit). null when neither can speak (it writes the line instead).
   */
  private async discordSpeech(text: string): Promise<Buffer | null> {
    const v = this.settings.get().voice;
    if (v.discordVoice === "elevenlabs") {
      const voice = this.voices.speakingVoice(text);
      if (voice?.voiceId && this.speech.hasKey()) {
        try {
          return await this.speech.pcm(text, voice.voiceId, this.settings.get().rewards.tts.model);
        } catch (err) {
          if (!(err instanceof SpeechLimitError)) throw err;
        }
      }
    }
    if (!this.freeVoice.ready("tr") && !this.freeVoice.ready("en")) return null;
    return this.freeVoice.pcm(text, spokenLanguage(text), v.free);
  }

  /** Stops what CamelBot is saying on stream and goes on with the next message (the King's "!stop tts"). */
  skipSpeech(): void {
    this.overlayHub.send("tts-skip", {});
    this.activity.add("kick", "Read-aloud skipped");
  }

  /** The King's song orders ("camelbot şu şarkıyı aç", "şarkıyı geç", "sesi 30 yap"). */
  private async songOrder(what: string, text: string | null, value: number | null): Promise<string | undefined> {
    if (/request|ac|iste|cal|ekle/.test(what)) {
      if (!text) return this.king("king.song.which");
      const s = this.tokens.get("streamer");
      const king = s ? { userId: s.userId, username: s.username } : undefined;
      const r = await this.songs.request({ query: text, userId: king?.userId ?? null, username: king?.username ?? ownerWords(this.settings.get().bot).title, role: "patron", source: "order" });
      if (!r.ok) return this.king("king.song.fail", { why: failText(r.code, { ...this.settings.get().songs, reason: r.reason }) });
      return r.position === 0 ? this.king("king.song.playing", { title: r.song.title }) : this.king("king.song.queued", { title: r.song.title, position: r.position });
    }
    if (/skip|gec|atla|next/.test(what)) return this.songs.skip() ? undefined : this.king("king.song.none");
    if (/pause|durak|durdur|stop/.test(what)) return this.songs.pause() ? undefined : this.king("king.song.nothingToPause");
    if (/resume|devam|play/.test(what)) return this.songs.resume() ? undefined : this.king("king.song.nothingPaused");
    if (/vol|ses/.test(what)) return value === null ? this.king("king.song.volume") : (this.songs.setVolume(value), undefined);
    if (/clear|temizle|bosalt/.test(what)) return this.king("king.song.cleared", { n: this.songs.clear() });
    if (/remove|sil|cikar/.test(what)) {
      const who = text ? await this.services.viewers.idByUsername(text) : undefined;
      const removed = who ? this.songs.removeLatestOf(who.userId) : null;
      return removed ? undefined : this.king("king.song.noneFor", { name: text ?? t("king.song.thatPerson") });
    }
    return this.king("king.song.unclear");
  }

  /** Claude's check that a requested song is fine on a public Kick stream. */
  private async songSafety(title: string, author: string): Promise<{ safe: boolean; reason: string | null }> {
    const res = await this.ai.generate({
      purpose: "songs",
      system:
        `You check song requests for a Kick live stream. Reject explicit sexual songs, hate or slurs, earrape or troll noise, and anything that would get the streamer in trouble. Normal pop, rock, rap, local genres and game music are fine even if a little edgy. Answer with safe and, when not safe, a short reason in ${languageName(chatLang())} (a few words).`,
      input: `Requested: "${title}" by ${author || "unknown"}`,
      schema: z.object({ safe: z.boolean(), reason: z.string().nullable() }),
      effort: "low",
      maxTokens: 300,
      who: "songs",
    });
    return res.data;
  }

  /** Ends Kick's own poll early (removes it). */
  private async endKickPoll(): Promise<string | undefined> {
    let open: { title: string } | null;
    try {
      open = await this.site.currentPoll();
    } catch (err) {
      return this.king("king.poll.unreachable", { reason: (err as Error).message });
    }
    if (!open) return this.king("king.poll.none");
    return this.siteAction(`Kick poll "${open.title}" ended`, () => this.site.deletePoll());
  }

  /** Pins someone's latest message, or posts `text` as CamelBot and pins that. */
  private async pinMessage(who: { userId: number; username: string } | null, text: string | null, minutes: number): Promise<string | undefined> {
    if (!this.site.configured()) return this.king("king.pin.noLogin");
    let message: SiteMessage | undefined;
    try {
      if (text) {
        const [id] = await this.sayWithIds(text, undefined, { tag: "pinned" });
        const bot = this.services.botUserId();
        if (!id || !bot) return this.king("king.pin.noId");
        // kick.com lists a new message after a moment.
        for (let i = 0; i < 4 && !message; i++) {
          await new Promise((r) => setTimeout(r, i === 0 ? 800 : 1500));
          message = (await this.site.userMessages(bot)).find((m) => m.id === id);
        }
        if (!message) return this.king("king.pin.notFound");
      } else if (who) {
        message = (await this.site.userMessages(who.userId))[0];
        if (!message) return this.king("king.pin.noMessage", { name: who.username });
      } else return this.king("king.pin.unclear");
    } catch (err) {
      return this.king("king.site.failed", { reason: err instanceof SiteError ? err.message : t("king.site.noAnswer") });
    }
    const m = message;
    return this.siteAction(`pinned ${m.sender.username}: "${m.content.slice(0, 80)}" (${minutes} min)`, () => this.site.pinMessage(m, minutes * 60));
  }

  /** Deletes a user's latest messages (official API); ids from the chat log, else from kick.com. */
  private async deleteMessages(userId: number, count: number): Promise<number> {
    // CamelBot's own lines ("camelbot son mesajını sil") are kept apart from viewers' in the chat log.
    const own = userId === this.services.botUserId();
    let ids = (
      own
        ? (this.db.prepare("SELECT message_id FROM chat_log WHERE bot = 1 AND message_id IS NOT NULL AND deleted = 0 ORDER BY id DESC LIMIT ?").all(count) as Array<{ message_id: string }>).map((r) => r.message_id)
        : this.chatLog
            .byUser(userId, count + 10)
            .filter((e) => e.messageId && !e.deleted)
            .slice(0, count)
            .map((e) => e.messageId!)
    );
    if (ids.length === 0 && this.site.configured()) {
      ids = (await this.site.userMessages(userId).catch(() => [])).slice(0, count).map((m) => m.id);
    }
    let n = 0;
    for (const id of ids) {
      try {
        await this.api.deleteMessage(id);
        this.chatLog.mark(id, { deleted: true, tag: "deleted · order" });
        n++;
      } catch (err) {
        this.log.warn({ err: (err as Error).message }, "message delete failed");
      }
    }
    return n;
  }

  /**
   * Whether this redemption is new. Kept over a restart: Kick tells again when an old one is accepted or rejected, which
   * must not play its alert or do its reward a second time.
   */
  private firstRedemption(id: string): boolean {
    const saved = kvGet(this.db, REDEMPTIONS_KEY);
    // The first start with this list: the redemptions already on the Channel points screen are old ones.
    const seen = saved ? (JSON.parse(saved) as string[]) : (this.db.prepare("SELECT id FROM redemptions ORDER BY at DESC LIMIT 500").all() as Array<{ id: string }>).map((r) => r.id).reverse();
    if (seen.includes(id)) return false;
    kvSet(this.db, REDEMPTIONS_KEY, JSON.stringify([...seen, id].slice(-500)), this.now());
    return true;
  }

  /** Records the viewer; returns true if this is their first message ever in the channel. */
  private rememberViewer(msg: ChatMessage): boolean {
    const t = this.now();
    const before = this.db.prepare("SELECT 1 AS x FROM viewers WHERE user_id = ?").get(msg.sender.user_id);
    this.db
      .prepare(
        `INSERT INTO viewers (user_id, username, first_seen, last_seen, message_count) VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, last_seen = excluded.last_seen,
           message_count = message_count + 1`,
      )
      .run(msg.sender.user_id, msg.sender.username, t, t);
    return before === undefined;
  }

  async start(): Promise<void> {
    const pruneAll = () => {
      this.inbox.prune();
      this.activity.prune();
      this.chatLog.prune();
    };
    pruneAll();
    const prune = setInterval(pruneAll, 6 * 60 * 60 * 1000);
    // Every minute: keeps the viewer count fresh for the panel (one small API call).
    const liveRefresh = setInterval(() => void this.refreshLive(), 60 * 1000);
    for (const t of [prune, liveRefresh]) {
      t.unref();
      this.intervals.push(t);
    }

    // Keeps the saved channel in step with the signed-in streamer (a renamed channel, or one signed in before this was saved).
    const streamer = this.tokens.get("streamer");
    if (streamer) void this.rememberChannel(streamer.username).catch(() => undefined);

    this.onStage("Connecting to Kick");
    try {
      await this.publicKey.get();
    } catch (err) {
      this.log.warn({ err }, "Kick public key not loaded yet; webhooks will retry it");
    }

    this.goal.start();
    this.scenes.start();
    this.sceneSwitch.start();
    this.reportAccount();
    // Global shortcuts: the desktop app takes the keys and says when one is pressed.
    if (this.appLink) {
      const link = this.appLink;
      const sendKeys = () => {
        const s = this.settings.get().shortcuts;
        link.send({ shortcuts: s.on ? s.list.filter((x) => x.key).map(({ id, key }) => ({ id, key })) : [] });
      };
      sendKeys();
      this.settings.onChange((_s, group) => {
        if (group === "shortcuts") sendKeys();
      });
      link.onShortcut((id) => void this.shortcuts.run(id));
    }
    let wasLive = this.live.isLive;
    this.live.subscribe((l) => {
      if (l.isLive === wasLive) return;
      wasLive = l.isLive;
      this.appLink?.send({ live: l.isLive });
    });

    this.onStage("Opening the panel");
    await this.panelReady;
    await this.publicServer.listen({ host: "127.0.0.1", port: this.config.publicPort });
    await this.privateServer.listen({ host: "127.0.0.1", port: this.config.port });
    for (const plugin of this.commands.plugins) plugin.start?.();
    this.knowledge.start();
    this.channelInfo.start();
    this.sounds.recover();
    this.donations.recover();
    this.bynogame.start();
    this.streamlabs.start();
    void this.discord.start();
    this.streamelements.start();
    if (this.obsEnabled) {
      this.obs.start();
      this.liveBitrate.start();
      // StreamCamels opens OBS once when it starts (owner, 7 Dec 2026); OBS closed later stays closed.
      if (this.openObsAtStart && this.settings.get().obs.autoStart) {
        void this.openObs().then((result) => this.log.info({ result }, "OBS at start"));
      }
    }

    const s = this.status();
    if (s.streamer) {
      this.log.info({ streamer: s.streamer.username, bot: s.bot?.username ?? "(app bot)" }, "Kick accounts loaded");
      ensureSubscriptions(this.api, this.log).catch((err) => this.log.warn({ err }, "event subscription check failed"));
      this.startWatching();
      await this.live.refresh();
      this.adoptStream();
    } else {
      this.log.warn(`Streamer not logged in yet. Open http://localhost:${this.config.port}/ to log in.`);
    }
    const ai = this.ai.status().providers.map((p) => `${p.name}:${p.available ? "on" : "off"}`).join(" ");
    this.activity.add(
      "system",
      `CamelBot started · ${this.settings.get().ai.model.replace(/^claude-/, "")} · streamer ${s.streamer ? "logged in" : "not logged in"} · bot account ${s.bot ? "logged in" : "not used"}`,
    );
    this.log.info(
      { private: `http://localhost:${this.config.port}`, webhooks: `http://127.0.0.1:${this.config.publicPort}/webhooks/kick`, ai, model: this.config.ai.model },
      "CamelBot is running",
    );
  }

  /**
   * Opens OBS minimized to the tray: the Open OBS buttons, the tray, and once when StreamCamels starts. OBS's WebSocket
   * server is turned on first, so CamelBot can connect (issue #1). `force`: Restart OBS, right after closing it.
   */
  async openObs(force = false): Promise<LaunchResult> {
    if (this.obsLauncher.supported) await this.obsHelpers.prepareLaunch();
    const result = await this.obsLauncher.launch(force);
    if (result === "started") {
      // OBS needs a few seconds before its WebSocket server answers.
      for (const ms of [6000, 12_000, 20_000]) setTimeout(() => !this.obs.snapshot().connected && void this.obs.reconnect(), ms).unref();
      this.activity.add("obs", "Opened OBS (minimized to the tray)");
    }
    return result;
  }

  /** "camelbot switch to BRB (in 5 minutes)", "go back", "cancel that switch". */
  private async sceneOrder(name: string, minutes: number): Promise<string | undefined> {
    const k = (key: LineKey, vars?: Vars) => this.king(key, vars);
    // The whole target, not its start: a scene called "Geri Sayım" or "Background" is a scene, not "go back".
    const w = foldTr(name).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (/^(cancel|iptal|vazgec)( (it|that|switch|scene switch|sahne gecisi|gecis))?$/.test(w)) return this.effects.cancel() ? k("king.scene.cancelled") : k("king.scene.nothing");
    if (!this.effects.connected) return k("king.scene.none");
    const scenes = this.effects.scenes();
    const scene = /^(back|go back|geri|geri al|geri don|onceki|onceki sahne|previous|previous scene)$/.test(w) ? this.effects.back() : closestScene(name, scenes);
    if (!scene) return k("king.scene.unknown", { name, list: scenes.join(", ") });
    await this.effects.switchTo(scene, minutes, this.now());
    return minutes > 0 ? t("king.scene.later", { name: scene, n: Math.min(180, minutes) }) : undefined;
  }

  async stop(): Promise<void> {
    for (const t of this.intervals) clearInterval(t);
    this.eventLink.stop();
    this.health.stop();
    this.goal.stop();
    this.scenes.stop();
    this.sceneSwitch.stop();
    // Before OBS is let go: a running effect puts back what it changed (a scene, a filter, a zoom), and a lowered
    // stream gets its own bitrate back.
    await Promise.all([this.effects.stop(), this.liveBitrate.stop()]);
    for (const plugin of this.commands.plugins) plugin.stop?.();
    this.channelInfo.stop();
    await this.site.close();
    await this.obs.stop();
    this.hub.close();
    this.changes.stop();
    this.thanks.stop();
    this.rewards.stop();
    this.voices.stop();
    this.songs.stop();
    this.sounds.stop();
    this.bynogame.stop();
    this.streamlabs.stop();
    this.streamelements.stop();
    await this.discord.stop();
    this.overlayHub.close();
    await this.panelReady.catch(() => undefined);
    await Promise.allSettled([this.privateServer.close(), this.publicServer.close()]);
    this.db.close();
  }
}
