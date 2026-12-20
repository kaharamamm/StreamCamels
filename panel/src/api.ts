import type { CameraSettings } from "./screens/stream/CameraPanel";
import type { Design } from "./screens/stream/DesignPanel";

/** Shapes the CamelBot server sends (see src/panel/api.ts). */
export interface LiveView {
  isLive: boolean;
  title: string;
  category: string;
  startedAt: number | null;
  viewers: number;
  peak: number;
}

/** Whether Kick's events (chat, follows, subs) reach this PC, and when the last one came. */
export interface LinkView {
  problem: "off" | "elsewhere" | "silent" | null;
  lastAt: number | null;
}

export interface ChatEntry {
  id: number;
  at: number;
  messageId: string | null;
  userId: number | null;
  username: string;
  role: string | null;
  content: string;
  bot: boolean;
  replyTo: string | null;
  tag: string | null;
  warn: boolean;
  deleted: boolean;
}

export type ActivityKind = "system" | "order" | "ai" | "reply" | "welcome" | "repeat" | "mod" | "kick" | "timer" | "obs" | "dota" | "error";

export interface ActivityEntry {
  id: number;
  at: number;
  kind: ActivityKind;
  text: string;
  details?: Record<string, string>;
}

export type MonitorType = "none" | "monitor" | "both";

export interface ObsSource {
  id: number;
  name: string;
  kind: string;
  label: string;
  enabled: boolean;
  locked: boolean;
  index: number;
}

export interface ObsAudio {
  name: string;
  kind: string;
  muted: boolean;
  db: number;
  level: number;
  monitor: MonitorType;
  syncMs: number;
  balance: number;
}

export interface ObsSnapshot {
  configured: boolean;
  connected: boolean;
  problem: string | null;
  /** OBS is open on this PC but its WebSocket server is off: offer Find OBS. */
  serverOff?: boolean;
  version: string | null;
  stats: { fps: number; cpu: number; memoryMb: number; diskMb: number; renderMs: number; renderSkipped: number; renderTotal: number } | null;
  stream: { active: boolean; reconnecting: boolean; durationMs: number; kbps: number; skipped: number; total: number; congestion: number } | null;
  record: { active: boolean; paused: boolean; durationMs: number } | null;
  replay: { available: boolean; active: boolean };
  virtualCam: { available: boolean; active: boolean };
  studio: { enabled: boolean; preview: string | null };
  transitions: { current: string | null; durationMs: number | null; list: string[] };
  profiles: { current: string | null; list: string[] };
  collections: { current: string | null; list: string[] };
  scene: string | null;
  scenes: string[];
  sources: ObsSource[];
  audio: ObsAudio[];
  inputs: Array<{ name: string; kind: string; label: string }>;
  video: { baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNum: number; fpsDen: number } | null;
  output: { resolution: string; fps: string; mode: string; encoder: string | null; bitrate: string | null; service: string | null } | null;
  addable: Array<[string, string]>;
  history: Array<{ at: number; kbps: number; dropped: number }>;
}

export interface InputDetails {
  name: string;
  kind: string;
  label: string;
  fields: Array<{
    key: string;
    label: string;
    type: "text" | "textarea" | "number" | "bool" | "list" | "path";
    value: unknown;
    options?: Array<{ value: string; label: string; enabled: boolean }>;
  }>;
  raw: Record<string, unknown>;
  filters: Array<{ name: string; kind: string; enabled: boolean; settings: Record<string, unknown> }>;
  filterKinds: string[];
  media: { state: string; durationMs: number | null; cursorMs: number | null } | null;
  browser: boolean;
}

/** Runs one OBS action through CamelBot (see /api/obs/do/:action on the server). */
export function obsDo(action: string, body: Record<string, unknown> = {}): Promise<{ ok: boolean }> {
  return api(`/api/obs/do/${action}`, { method: "POST", body });
}

/** One of CamelBot's built-in channel-point rewards; an empty title or description means CamelBot's own wording. */
export interface RewardConfig {
  enabled: boolean;
  cost: number;
  title?: string;
  description?: string;
  color?: string;
  paused?: boolean;
}

/** What a donation or KICKs gift must reach for one of its rewards. */
export interface PaidRule {
  enabled: boolean;
  min: number;
  minKicks: number;
}

/** A reward the King made on the Channel points screen. */
export interface CustomReward {
  id: string;
  title: string;
  description: string;
  color: string;
  cost: number;
  input: boolean;
  action: "manual" | "say" | "effect";
  text: string;
  /** "effect": what happens in OBS for a few seconds. */
  effect: RewardEffect;
  enabled: boolean;
  paused: boolean;
}

export type EffectKind = "scene" | "source" | "filter" | "shake" | "zoom";
export interface RewardEffect {
  kind: EffectKind;
  target: string;
  filter: string;
  seconds: number;
}

/** How often the live OBS picture in the panel refreshes; "scene" = only when the scene changes. */
export type PreviewRate = "smooth" | "normal" | "slow" | "scene";

export type GoalKind = "follows" | "subs" | "kicks" | "donations" | "activeSubs" | "manual";
export interface GoalSettings {
  kind: GoalKind;
  title: string;
  target: number;
  from: "stream" | "set";
  setAt: number;
  manual: number;
  announce: boolean;
}

export interface SoundSettings {
  volume: number;
  everyone: boolean;
  subsGrant: boolean;
  subGrantMinutes: number;
  viewerCooldown: number;
  soundCooldown: number;
  queueMax: number;
  /** Kick rewards the King marked as Blerp's. */
  blerpRewards: string[];
}

/** The Videos screen's own settings; cooldowns and line length are the sounds'. */
export interface VideoSettings {
  volume: number;
  everyone: boolean;
  subsGrant: boolean;
  subGrantMinutes: number;
}

/** Media share: the longest play and how many may wait for the King. */
export interface ShareSettings {
  maxSeconds: number;
  maxWaiting: number;
}

export interface Settings {
  talk: {
    viewers: "live" | "always" | "never"; welcomes: boolean; commandsOffline: boolean; moderationOffline: boolean; aiReplies: boolean;
    followupSeconds: number;
    wakeWords: Array<{ word: string; who: "anyone" | "patron"; start: boolean }>;
  };
  ai: { model: string; chatEffort: string; orderEffort: string; dailyLimitUsd: number | null; geminiModel: string; webSearch: boolean };
  bot: { name: string; language: string; ownerAddress: string; ownerTitle: string; pronoun: "he" | "she"; about: string; timezone: string; currency: string; weatherCity: string; characterNotes: string };
  obs: { enabled: boolean; host: string; port: number; autoStart: boolean; preview: PreviewRate };
  dota: {
    enabled: boolean;
    accounts: Array<{ id: number; name: string }>;
    friends: Array<{ id: number; name: string; nickname: string }>;
    showAccountName: boolean;
    reactions: "off" | "lines" | "mix" | "ai";
    reactOnlyLive: boolean;
    smallGapSeconds: number;
    gamePath: string;
  };
  stream: {
    thanks: "off" | "lines" | "mix" | "ai";
    thankFollows: boolean;
    thankSubs: boolean;
    thankGifts: boolean;
    thankKicks: boolean;
    thankDonations: boolean;
    thanksOnlyLive: boolean;
    recap: boolean;
  };
  songs: {
    enabled: boolean;
    who: "viewer" | "subscriber" | "og" | "vip" | "moderator" | "patron";
    onlyLive: boolean;
    maxMinutes: number;
    perUser: number;
    queueMax: number;
    safety: "basic" | "ai";
    volume: number;
    showCard: boolean;
  };
  rewards: {
    ask: RewardConfig;
    hero: RewardConfig;
    song: RewardConfig;
    tts: RewardConfig & { model: string; maxChars: number };
    voice: RewardConfig;
    sound: RewardConfig;
    video: RewardConfig;
    share: RewardConfig;
    custom: CustomReward[];
  };
  sounds: SoundSettings;
  videos: VideoSettings;
  share: ShareSettings;
  /** The Earnings screen's estimate, in dollars. */
  earnings: { subUsd: number; kickUsd: number };
  donations: {
    /** Donations under this much (your currency) get no alert (0 = every one). */
    alertFrom: number;
    bigFrom: number;
    voice: PaidRule;
    read: PaidRule;
    song: PaidRule;
    sound: PaidRule;
    video: PaidRule;
    share: PaidRule;
  };
  voice: {
    defaultId: string;
    /** Its English side ("" = defaultId speaks English too). */
    defaultEnId: string;
    defaultName: string;
    menu: Array<{ name: string; voiceId: string; description: string }>;
    holdMinutes: number;
    resetAtStreamEnd: boolean;
    announce: boolean;
    subsGrant: boolean;
    subGrantMinutes: number;
    /** ElevenLabs characters a month for what CamelBot reads aloud on its own (0 = never). */
    monthlyChars: number;
    /** Discord talk: the free voice on this PC or ElevenLabs. */
    discordVoice: "free" | "elevenlabs";
    /** The free voice picked for each language. */
    free: { tr: string; en: string };
  };
  overlays: {
    alertSeconds: number;
    volume: number;
    types: Record<"follow" | "sub" | "gift" | "kicks" | "raid" | "reward" | "donation", boolean>;
    sounds: Record<string, string>;
    chatLines: number;
    chatSeconds: number;
    goal: GoalSettings;
    scenes: { startMinutes: number; brbMinutes: number; brbText: string; nextStream: string; footer: string; afterStart: string; afterBrb: string; music: { starting: boolean; brb: boolean; ending: boolean }; musicVolume: number; screens: Record<"starting" | "brb" | "ending", import("./screens/stream/ScenePanel").SceneLook> };
    design: string;
    designs: Design[];
    shadow: number | null;
    alertSpot: import("./screens/stream/AlertPlace").AlertSpot;
    camera: CameraSettings;
  };
  giveaway: { subTickets: number; skipRecentWinners: boolean };
  shortcuts: { on: boolean; list: Shortcut[] };
  discord: {
    guildId: string;
    ownerId: string;
    replies: boolean;
    automod: boolean;
    listen: boolean;
    listenTo: "everyone" | "king";
    followupSeconds: number;
    notify: { enabled: boolean; channelId: string; mention: string; text: string };
    subRoleId: string;
    /** The language of CamelBot's own posts on the server; "" = the chat language. */
    language: string;
    testers: { enabled: boolean; roleId: string; requestsChannelId: string; welcomeChannelId: string };
    studio: {
      products: Array<{ name: string; kind: "game" | "app"; text: string; link: string; repo: string }>;
      gamesForumId: string;
      appsForumId: string;
      tagForumIds: string[];
      releases: boolean;
      releasesChannelId: string;
      gamesMention: string;
      appsMention: string;
      testBuildsForumId: string;
    };
    clips: { enabled: boolean; channelId: string };
    thanks: { enabled: boolean; channelId: string };
  };
  [group: string]: unknown;
}

export interface UsageTotals {
  usd: number;
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface Overview {
  now: number;
  live: LiveView;
  accounts: { streamer: string | null; bot: string | null; channel: string };
  lastWebhookAt: number | null;
  ai: {
    model: string;
    chatEffort: string;
    orderEffort: string;
    providers: Array<{ name: string; available: boolean }>;
    today: UsageTotals;
    month: UsageTotals;
    replies: number;
  };
  moderation: { warned: number; deleted: number; timeouts: number; bans: number };
  tokens: { buckets: Array<{ start: number; cache: number; input: number; output: number; usd: number }>; total: number; usd: number };
  activity: ActivityEntry[];
  chat: ChatEntry[];
  chatToday: { all: number; bot: number };
}

/** JSON call to the CamelBot server. Changes carry the panel header the server requires. */
export async function api<T>(path: string, opts: { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown } = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const res = await fetch(path, {
    method,
    // No body, no JSON type: the server refuses an empty body that says it is JSON.
    headers: method === "GET" ? {} : { "x-camelbot": "panel", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw Object.assign(new Error(data.error ?? `StreamCamels answered ${res.status}`), { body: data });
  return data as T;
}

/** One finished stream's numbers (Overview → Last stream). */
export interface RecapStats {
  startedAt: number;
  endedAt: number;
  minutes: number;
  peakViewers: number;
  follows: number;
  subs: number;
  giftedSubs: number;
  kicks: number;
  rewards: number;
  messages: number;
  chatters: number;
  newChatters: number;
  topChatters: Array<{ username: string; messages: number }>;
  dota: { wins: number; losses: number } | null;
  timeouts: number;
  bans: number;
  aiUsd: number;
}
export interface Recap {
  id: number;
  stats: RecapStats;
  line: string;
}

/** The health check (GET /api/health). */
export interface HealthCheck {
  id: string;
  group: "Kick" | "OBS" | "AI" | "Connections" | "StreamCamels";
  title: string;
  state: "ok" | "problem" | "off";
  detail: string;
  fix?: string;
  open?: { label: string; href: string };
}
export interface HealthReport {
  at: number;
  checks: HealthCheck[];
}
export interface HealthSummary {
  at: number | null;
  problems: Array<{ id: string; title: string; fixable: boolean }>;
}

/** A global shortcut (src/settings/settings.ts shortcutSchema). */
export type ShortcutAction = "scene" | "back" | "brb" | "mute" | "source" | "record" | "replay" | "marker" | "songSkip" | "songPause" | "alertSkip" | "alertPause" | "alertReplay";
export interface Shortcut {
  id: string;
  key: string;
  action: ShortcutAction;
  target: string;
}
