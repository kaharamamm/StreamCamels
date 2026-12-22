import {
  ChannelType,
  Client,
  GuildDefaultMessageNotifications,
  GuildExplicitContentFilter,
  GuildVerificationLevel,
  DiscordAPIError,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  PermissionFlagsBits,
  REST,
  RESTJSONErrorCodes,
  Routes,
  type Guild,
  type GuildBasedChannel,
  type GuildChannelEditOptions,
  type GuildEditOptions,
  type GuildOnboardingPromptData,
  type GuildMember,
  type Interaction,
  type Message,
  type Role as DiscordRole,
  type VoiceBasedChannel,
  type VoiceState,
} from "discord.js";
import type { BrainAction, Named } from "../brain/persona.js";
import { oneLine, type Conversation } from "../brain/brain.js";
import { letters, type MadeInOrder, type OrderOrigin } from "../brain/actions.js";
import type { ActivityLog } from "../core/activity.js";
import { RecentChat } from "../core/recentChat.js";
import type { Role } from "../core/roles.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import { fill, ownerWords, t, tIn, type LineKey, type Vars } from "../i18n/i18n.js";
import type { KickBadge } from "../kick/types.js";
import type { Logger } from "../logger.js";
import { kvGet, kvSet } from "../db/kv.js";
import { warning, whatHappened, WHY, type Moderator } from "../moderation/moderator.js";
import type { Settings, SettingsStore } from "../settings/settings.js";
import { discordSeconds, discordToSpeech, loudness, monoToDiscord, wav } from "./audio.js";
import { Feeds } from "./feeds.js";
import { DiscordLinks } from "./links.js";
import type { SpeechToText } from "./stt.js";
import { Testers } from "./testers.js";
import { DiscordVoice, type HeardClip } from "./voice.js";

export type DiscordState = "off" | "connecting" | "ready" | "error";

export interface DiscordDeps {
  db: Database;
  settings: SettingsStore;
  /** The bot token pasted on the Discord screen. */
  token: () => string | undefined;
  activity: ActivityLog;
  log: Logger;
  now: () => number;
  moderator: Moderator;
  stt: SpeechToText;
  /** The Brain: someone talks to CamelBot (the King's orders run). */
  converse: (c: Conversation, say: (text: string) => Promise<void>) => Promise<boolean>;
  /** An order waits for the King's yes (then anything he says goes to the Brain). */
  hasPending: () => boolean;
  /** CamelBot's voice saying these words, 24 kHz mono PCM; null when it has no voice or ElevenLabs key. */
  speak: (text: string) => Promise<Buffer | null>;
  /** The King's Kick channel: its name, link, live title and category. */
  kick: () => { name: string; link: string; title: string; category: string; live?: boolean };
  /** The number CamelBot's memory knows the King by (his Kick account). */
  kingMemoryId: () => number;
  /** Whether a folded text has CamelBot's own name in it ("camelbot", "camel bot"). */
  isNamed: (foldedText: string) => boolean;
  /** Something the Discord screen shows changed. */
  changed: () => void;
}

/** Discord's app flags for the two members-list and message-text intents, turned on for bots under 100 servers. */
const MEMBERS_LIMITED = 1 << 15;
const MEMBERS = 1 << 14;
const CONTENT_LIMITED = 1 << 19;
const CONTENT = 1 << 18;
/** Discord's longest timeout: 28 days. */
const MAX_TIMEOUT_MINUTES = 40_320;
/** Speech quieter than this (16-bit loudness) is noise, not words. */
const QUIET = 300;
const ALONE_MS = 3 * 60_000;
/** The "it listens" note is written in a voice channel's chat at most this often (it follows the King around). */
const NOTE_MS = 60 * 60_000;
/** A stream that began longer ago than this is no longer announced; also how far apart two live messages are. */
const LIVE_NEWS_MS = 15 * 60_000;
const LIVE_KEY = "discord_live_at";
const TAKE_BACK_KEY = "discord_role_take_back";
const REASON = "CamelBot: the King's order";
const SOUNDS_MS = 30 * 60_000;
const KING_WORDS = new Set(["me", "myself", "i", "ben", "bana", "beni", "benim", "kendim", "kral", "kralim", "king", "the king", "boss", "the boss"]);
const SELF_WORDS = new Set(["you", "yourself", "sen", "seni", "sana", "kendin", "kendini", "bot"]);
const HERE_WORDS = new Set(["my channel", "mine", "here", "benim kanalim", "kanalim", "yanim", "yanima", "burasi", "buraya", "my voice channel"]);
/** "Here" for a text channel: where the order was given. */
const THIS_CHANNEL = new Set(["here", "this channel", "burasi", "burada", "buraya", "buradan", "bu kanal"]);
/** Orders a wrong name would not hurt: a name's beginning is enough. The others ask when the name is not exact. */
const VOICE_ORDERS = new Set<BrainAction["type"]>(["discord_move", "discord_disconnect", "discord_mute", "discord_deafen"]);
const ID = /^\d{17,20}$/;
/** As many people as a "who do you mean" line lists. */
const LISTED = 8;
const EVERYONE = new Set(["everyone", "everybody", "all", "herkes", "hepsi", "herkesi", "hepsini"]);

/** Lowercase letters and digits only ("🔊 Oyun-1" → "oyun1"), Turkish letters folded. */
export const compact = (s: string): string => foldTr(s).replace(/[^\p{L}\p{N}]+/gu, "");

/** The best match for a name: the same, else starting with it, else containing it (3+ letters). */
export function pick<T>(items: Iterable<T>, wanted: string, names: (x: T) => Array<string | null | undefined>): T | undefined {
  const w = compact(wanted.replace(/^[@#]/, ""));
  if (!w) return undefined;
  let starts: T | undefined;
  let contains: T | undefined;
  for (const item of items) {
    const ns = names(item)
      .filter((n): n is string => Boolean(n))
      .map(compact);
    if (ns.includes(w)) return item;
    if (!starts && ns.some((n) => n.startsWith(w))) starts = item;
    if (!contains && w.length >= 3 && ns.some((n) => n.includes(w))) contains = item;
  }
  return starts ?? contains;
}

/**
 * Everyone a name can mean: the ones called exactly that, else the ones with it in a name (3+ letters; 2+ from a word's
 * start, the only way when `start`). Never a pick among several: who a kick or a ban hits is not a guess.
 */
export function findPeople<T>(items: Iterable<T>, wanted: string, names: (x: T) => Array<string | null | undefined>, start = false): { exact: boolean; list: T[] } {
  const said = foldTr(wanted).replace(/^@/, "").trim();
  const w = compact(said);
  const all = [...items].map((x) => ({ x, names: names(x).filter((n): n is string => Boolean(n)) }));
  const exact = all.filter((p) => p.names.some((n) => (w ? compact(n) === w : said !== "" && foldTr(n).trim() === said)));
  if (exact.length || w.length < 2) return { exact: true, list: exact.map((p) => p.x) };
  const partly = (n: string): boolean => {
    if (!start && w.length >= 3 && compact(n).includes(w)) return true;
    const words = foldTr(n).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return words.some((_, i) => words.slice(i).join("").startsWith(w));
  };
  return { exact: false, list: all.filter((p) => p.names.some(partly)).map((p) => p.x) };
}

/** Letters to change to turn one word into the other. */
export function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length]!;
}

/** Speech to text often mishears a name: a stretch of the words at most two letters off the name counts. */
export function heardName(text: string, name: string): boolean {
  const words = compact(text);
  const n = compact(name);
  if (!n || words.includes(n)) return Boolean(n);
  if (n.length < 6) return false;
  for (let i = 0; i + n.length - 1 <= words.length; i++) {
    for (const len of [n.length - 1, n.length, n.length + 1]) {
      if (i + len <= words.length && distance(words.slice(i, i + len), n) <= 2) return true;
    }
  }
  return false;
}

/**
 * The server CamelBot is active on: the picked one; else (none picked, or it was removed from it) its only server, the
 * one the King owns, or the one it joined first. On the others it stays idle.
 */
export function activeServer<T extends { id: string; ownerId: string; joinedAt: number }>(servers: T[], picked: string, kingId: string | null): T | null {
  const chosen = picked ? servers.find((g) => g.id === picked) : undefined;
  if (chosen) return chosen;
  if (servers.length <= 1) return servers[0] ?? null;
  return servers.find((g) => kingId && g.ownerId === kingId) ?? [...servers].sort((a, b) => a.joinedAt - b.joinedAt)[0] ?? null;
}

type DiscordSettings = Settings["discord"];

/** The settings change for switching servers: this server's live channel, ping and sub role are kept for later. */
export function serverSwitch(s: DiscordSettings, from: string | null, to: string): Partial<DiscordSettings> {
  const saved = { ...s.saved };
  if (from) saved[from] = { channelId: s.notify.channelId, mention: s.notify.mention, subRoleId: s.subRoleId };
  const back = saved[to];
  return {
    guildId: to,
    saved,
    notify: {
      ...s.notify,
      channelId: back?.channelId ?? "",
      // @everyone and @here work on any server; a role is the old server's own.
      mention: back ? back.mention : /^\d+$/.test(s.notify.mention) ? "" : s.notify.mention,
    },
    subRoleId: back?.subRoleId ?? "",
  };
}

/**
 * People whose highest role is at or above CamelBot's: it cannot kick, ban, time out or rename them. The King and the
 * server's owner do not count (CamelBot never acts on the King, and nobody can act on the owner).
 */
export function peopleAbove(members: Iterable<{ id: string; name: string; top: number }>, me: { id: string; top: number }, skip: Array<string | null>): string[] {
  return [...members].filter((m) => m.id !== me.id && !skip.includes(m.id) && m.top >= me.top).map((m) => m.name);
}

/** Where Discord shows a channel: outside any category first, then by category; text above voice; then its place. */
export function channelOrder(
  a: { id: string; category: number | null; voice: boolean; place: number },
  b: { id: string; category: number | null; voice: boolean; place: number },
): number {
  return (a.category ?? -1) - (b.category ?? -1) || Number(a.voice) - Number(b.voice) || a.place - b.place || a.id.length - b.id.length || a.id.localeCompare(b.id);
}

const placeOf = (c: GuildBasedChannel) => ({
  id: c.id,
  category: "parent" in c && c.parent && !c.isThread() ? c.parent.rawPosition : null,
  voice: c.isVoiceBased(),
  place: "rawPosition" in c ? c.rawPosition : 0,
});
const byPlace = (a: GuildBasedChannel, b: GuildBasedChannel): number => channelOrder(placeOf(a), placeOf(b));

/**
 * Rights a sub role must not carry: CamelBot gives the sub role to every linked Kick sub and takes it from every linked
 * person who does not sub, so a moderator role there would make subs mods and take it from mods (owner's server, 6 Dec).
 */
const MOD_RIGHTS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.DeafenMembers,
];

/** "topic: Match room", "limit: 5" → [key, value] pairs, keys folded (Turkish words work too). */
function changes(options: string[] | null): Array<[string, string]> {
  return (options ?? []).flatMap((o) => {
    const at = o.search(/[:=]/);
    if (at < 1) return [];
    return [[foldTr(o.slice(0, at)).replace(/[^a-z]/g, ""), o.slice(at + 1).trim()] as [string, string]];
  });
}

/** The rights the server block names per role (the ones that make a role a moderator or worse). */
const SHOWN_RIGHTS = ["Administrator", "ManageGuild", "ManageRoles", "ManageChannels", "KickMembers", "BanMembers", "ModerateMembers", "ManageMessages", "MentionEveryone", "MoveMembers", "MuteMembers"] as const;
const VERIFICATION: Record<string, GuildVerificationLevel> = { none: GuildVerificationLevel.None, low: GuildVerificationLevel.Low, medium: GuildVerificationLevel.Medium, high: GuildVerificationLevel.High, veryhigh: GuildVerificationLevel.VeryHigh, highest: GuildVerificationLevel.VeryHigh };
const NOTIFICATIONS: Record<string, GuildDefaultMessageNotifications> = { all: GuildDefaultMessageNotifications.AllMessages, allmessages: GuildDefaultMessageNotifications.AllMessages, mentions: GuildDefaultMessageNotifications.OnlyMentions, onlymentions: GuildDefaultMessageNotifications.OnlyMentions };
const FILTER: Record<string, GuildExplicitContentFilter> = { off: GuildExplicitContentFilter.Disabled, disabled: GuildExplicitContentFilter.Disabled, memberswithoutroles: GuildExplicitContentFilter.MembersWithoutRoles, withoutroles: GuildExplicitContentFilter.MembersWithoutRoles, all: GuildExplicitContentFilter.AllMembers, allmembers: GuildExplicitContentFilter.AllMembers };

/** "+KickMembers", "-Administrator" → Discord's rights to add and take; names Discord does not know are `bad`. */
export function rightsChange(options: string[] | null): { add: bigint[]; remove: bigint[]; bad: string[] } {
  const add: bigint[] = [];
  const remove: bigint[] = [];
  const bad: string[] = [];
  const known = new Map(Object.entries(PermissionFlagsBits).map(([k, v]) => [k.toLowerCase(), v]));
  for (const o of options ?? []) {
    const m = /^\s*([+-])\s*([A-Za-z]+)\s*$/.exec(o);
    const flag = m ? known.get(m[2]!.toLowerCase()) : undefined;
    if (!m || flag === undefined) bad.push(o);
    else (m[1] === "+" ? add : remove).push(flag);
  }
  return { add, remove, bad };
}

/** What "private", "readonly" or "public" asks for (private when it says neither of the others). */
const accessKind = (text: string | null): "public" | "readonly" | "private" => {
  const mode = foldTr(text ?? "").trim();
  return /^(public|herkes|acik|normal)/.test(mode) ? "public" : /^(read|salt|sadece|okuma)/.test(mode) ? "readonly" : "private";
};
/** "Tester: read" → the name, and that they may only read. */
const accessName = (raw: string): { name: string; read: boolean } => ({ read: /:\s*(read|oku|okur)\s*$/i.test(raw), name: raw.replace(/:\s*(read|write|oku|okur|yazar)\s*$/i, "").trim() });
/** "Answer -> Role" on the join screen. */
const joinAnswer = (raw: string): { label: string; role: string } => {
  const [label = "", role = ""] = raw.split(/\s*(?:->|=>|→)\s*/);
  return { label: label.trim().slice(0, 50), role: role.trim() };
};
/** A role with any moderator right: giving it out waits for the King's yes. */
const isMod = (r: DiscordRole): boolean => MOD_RIGHTS.some((p) => r.permissions.has(p, false));
/** A person as CamelBot names them when it matters who: "Halil (@halil.92)". */
const tagOf = (m: { displayName: string; user: { username: string } }): string => `${oneLine(m.displayName)} (@${m.user.username})`;
const named = (x: { id: string; name: string }): Named => ({ id: x.id, label: x.name });

const isText = (c: GuildBasedChannel): boolean => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement;
const onOff = (text: string | null): boolean => !/^(off|kapa|kapat|no|false|0|hayir)/.test(foldTr(text ?? "on").trim());
const BAD_TOKEN = "Discord does not accept this token. Copy it again (Developer Portal → your app → Bot → Reset Token).";
const BAD_INTENTS = "Discord blocked two switches CamelBot needs. In the Developer Portal open your app → Bot, turn on Server Members Intent and Message Content Intent, Save, then press Connect again.";

/** Pauses before CamelBot tries to connect again by itself (seconds); the last one repeats. */
const RETRY_SECONDS = [5, 15, 30, 60, 120];

/** Whether a failed connection may work later by itself: no network, or Discord down. Never a refused token or setting. */
export function passing(err: unknown): boolean {
  const e = err as { name?: string; code?: unknown; status?: unknown; cause?: { code?: unknown } } | null;
  if (typeof e?.status === "number") return e.status >= 500;
  if (e?.name === "AbortError" || e?.name === "TimeoutError") return true;
  return [e?.code, e?.cause?.code].some((c) => typeof c === "string" && /^(?:E(?!RR_)[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(c));
}

/** Speech to text failing is told in Activity once per outage, at most this often. */
const DEAF_TOLD_MS = 60 * 60_000;

const why = (err: unknown): string => (err instanceof DiscordAPIError ? err.message : (err as Error).message ?? String(err)).slice(0, 160);

/**
 * CamelBot on the King's Discord server: its own bot (Administrator), answering anyone who says its name in text and
 * voice, taking orders only from the King's account, moderating text channels with the Kick rules, posting the live
 * notification and giving linked Kick subs their role.
 */
export class DiscordBot {
  readonly links: DiscordLinks;
  readonly voice: DiscordVoice;
  readonly testers: Testers;
  readonly feeds: Feeds;
  private client: Client | null = null;
  private state: DiscordState = "off";
  private problem: string | null = null;
  private app: { id: string; name: string; icon: string | null; ownerId: string | null } | null = null;
  /** Discord's chat for flood and spam checks (the Kick chat has its own). */
  private readonly recent = new RecentChat();
  private readonly lines = new Map<string, string[]>();
  private readonly lastAnswered = new Map<string, { at: number; where: string }>();
  private sounds: { at: number; list: Array<{ id: string; name: string; guildId: string | null }> } = { at: 0, list: [] };
  private aloneTimer: NodeJS.Timeout | null = null;
  /** "Stay here": CamelBot does not follow the King to another voice channel (until it is sent somewhere or leaves). */
  private stay = false;
  /** The voice channels the King was in before this one, latest first (where people go when theirs is deleted). */
  private kingWasIn: string[] = [];
  private readonly noted = new Map<string, number>();
  private sweep: NodeJS.Timeout | null = null;
  /** Counts starts and stops: a connect that a newer start or a stop replaced gives up (never two connections). */
  private gen = 0;
  /** The next try after Discord could not be reached, and how many there were. */
  private retryTimer: NodeJS.Timeout | null = null;
  private tries = 0;
  /** Speech to text fails now (told already), and when it was last told. */
  private deaf = false;
  private deafToldAt = -Infinity;
  /** The stream went live before CamelBot was on the server: posted when it is (still within 15 minutes). */
  private pendingLive: number | null = null;
  /** Releases and clips are checked on this timer (clips every 5 minutes, releases every 15). */
  private feedTimer: NodeJS.Timeout | null = null;
  /** The next try of a live message that failed. */
  private liveTimer: NodeJS.Timeout | null = null;
  private feedTicks = 0;

  constructor(private readonly d: DiscordDeps) {
    this.links = new DiscordLinks(d.db, d.now);
    this.voice = new DiscordVoice({
      log: d.log,
      listensTo: (id) => this.listensTo(id),
      onClip: (clip) => void this.heard(clip).catch((err: Error) => d.log.warn({ err: err.message }, "Discord voice: could not handle what was said")),
      onChange: () => d.changed(),
    });
    const common = { db: d.db, settings: d.settings, activity: d.activity, log: d.log, now: d.now, guild: () => this.guild() };
    this.testers = new Testers({ ...common, kingId: () => this.ownerId(), kickOf: (id) => this.links.of(id)?.kickUsername ?? null });
    this.feeds = new Feeds({ ...common, kickLink: () => d.kick().link });
  }

  /** A line in the server's own language (Settings → Discord; the chat language when not set). */
  private post(key: LineKey, vars?: Vars): string {
    return tIn(this.d.settings.get().discord.language, key, vars);
  }

  // ── Connection ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** Connects with the pasted token (again, after a new one). */
  async start(): Promise<void> {
    await this.stop();
    const token = this.d.token();
    if (!token) {
      this.set("off", null);
      return;
    }
    return this.connect(token, ++this.gen);
  }

  async stop(): Promise<void> {
    this.gen++;
    this.tries = 0;
    await this.drop();
    this.set("off", null);
  }

  /** Lets go of the connection and everything that runs with it. */
  private async drop(): Promise<void> {
    this.voice.leave(true);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.sweep) clearInterval(this.sweep);
    if (this.feedTimer) clearInterval(this.feedTimer);
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null;
    if (this.aloneTimer) clearTimeout(this.aloneTimer);
    this.sweep = null;
    this.feedTimer = null;
    this.aloneTimer = null;
    const client = this.client;
    this.client = null;
    if (client) await client.destroy().catch(() => undefined);
  }

  /** Not connected: says why, and tries again by itself when it may work later (a stop or a newer start ends that). */
  private failed(token: string, gen: number, text: string, err: unknown): void {
    if (!passing(err)) {
      this.set("error", text);
      return;
    }
    const seconds = RETRY_SECONDS[Math.min(this.tries++, RETRY_SECONDS.length - 1)] ?? 120;
    this.d.log.warn({ err: why(err), seconds }, "Discord not reached, trying again");
    this.set("error", `${text}. CamelBot tries again by itself (next try in ${seconds} s).`);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (gen === this.gen) void this.connect(token, gen);
    }, seconds * 1000);
  }

  /** Discord ended the connection for good while CamelBot was online (a new token was made, a switch was turned off). */
  private ended(client: Client, code: number): void {
    if (this.client !== client) return;
    this.gen++;
    void this.drop();
    this.set("error", code === 4004 ? BAD_TOKEN : code === 4013 || code === 4014 ? BAD_INTENTS : `Discord ended the connection (code ${code}). Press Connect again.`);
    this.d.activity.add("error", "Discord: CamelBot was disconnected", { Error: this.problem ?? "" });
  }

  private set(state: DiscordState, problem: string | null): void {
    this.state = state;
    this.problem = problem;
    this.d.changed();
  }

  private async connect(token: string, gen: number): Promise<void> {
    // While it tries again by itself the screen keeps saying so.
    if (!this.tries) this.set("connecting", null);
    const rest = new REST({ version: "10" }).setToken(token);
    try {
      const problem = await this.prepareApp(rest);
      if (gen !== this.gen) return;
      if (problem) {
        this.set("error", problem);
        return;
      }
    } catch (err) {
      if (gen !== this.gen) return;
      const status = err instanceof DiscordAPIError ? err.status : 0;
      this.failed(token, gen, status === 401 ? BAD_TOKEN : `Could not reach Discord: ${why(err)}`, err);
      return;
    }
    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.DirectMessages,
      ],
      partials: [Partials.Channel],
    });
    this.client = client;
    client.once(Events.ClientReady, () => {
      this.tries = 0;
      // Only comes when Discord refuses to have CamelBot back; a lost network reconnects without it.
      client.on(Events.ShardDisconnect, (e) => this.ended(client, e.code));
      this.set("ready", null);
      this.d.activity.add("system", `Discord: CamelBot is online as ${client.user?.tag ?? "?"}`);
      void this.setupServer();
      this.retryLive();
    });
    client.on(Events.MessageCreate, (m) => void this.onMessage(m).catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord message not handled")));
    client.on(Events.MessageUpdate, (before, after) => void this.onEdit(before.content, after).catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord edit not handled")));
    client.on(Events.InteractionCreate, (i) => void this.onInteraction(i).catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord command not handled")));
    client.on(Events.VoiceStateUpdate, (before, after) => this.onVoiceState(before, after));
    client.on(Events.GuildCreate, () => void this.setupServer());
    client.on(Events.GuildDelete, () => this.d.changed());
    client.on(Events.ChannelCreate, () => this.d.changed());
    client.on(Events.ChannelDelete, () => this.d.changed());
    client.on(Events.GuildRoleCreate, () => this.d.changed());
    client.on(Events.GuildRoleDelete, () => this.d.changed());
    // Changes made on Discord itself (a role dragged, a nickname, a renamed channel) show on the screen at once.
    client.on(Events.GuildRoleUpdate, () => this.d.changed());
    client.on(Events.GuildMemberAdd, () => this.d.changed());
    client.on(Events.GuildMemberRemove, () => this.d.changed());
    client.on(Events.GuildMemberUpdate, () => this.d.changed());
    client.on(Events.ChannelUpdate, () => this.d.changed());
    client.on(Events.GuildUpdate, () => this.d.changed());
    client.on(Events.Error, (err) => this.d.log.warn({ err: err.message }, "Discord connection error"));
    try {
      await client.login(token);
    } catch (err) {
      if (this.client !== client) return;
      this.client = null;
      await client.destroy().catch(() => undefined);
      const code = (err as { code?: string }).code;
      this.failed(token, gen, code === "DisallowedIntents" ? BAD_INTENTS : code === "TokenInvalid" ? BAD_TOKEN : `Could not connect to Discord: ${why(err)}`, err);
      return;
    }
    if (gen !== this.gen) return;
    // Linked subs whose sub ended lose the role (checked every hour).
    this.sweep = setInterval(() => void this.syncAllRoles(), 60 * 60_000);
    this.feedTimer = setInterval(() => void this.runFeeds(), 5 * 60_000);
  }

  /** New clips (every tick) and new releases (every third tick, and the first). */
  async runFeeds(): Promise<void> {
    const tick = this.feedTicks++;
    await this.feeds.checkClips().catch((err: Error) => this.d.log.warn({ err: err.message }, "Kick clips not checked"));
    if (tick % 3 === 0) await this.feeds.checkReleases().catch((err: Error) => this.d.log.warn({ err: err.message }, "GitHub releases not checked"));
  }

  /** Reads the app (id, name, who made it) and turns on the member-list and message-text intents if they are off. */
  private async prepareApp(rest: REST): Promise<string | null> {
    const app = (await rest.get(Routes.currentApplication())) as { id: string; name: string; icon: string | null; flags?: number; owner?: { id: string } | null; team?: unknown };
    this.app = { id: app.id, name: app.name, icon: app.icon, ownerId: app.team ? null : (app.owner?.id ?? null) };
    const flags = app.flags ?? 0;
    const missing = (flags & (MEMBERS | MEMBERS_LIMITED) ? 0 : MEMBERS_LIMITED) | (flags & (CONTENT | CONTENT_LIMITED) ? 0 : CONTENT_LIMITED);
    if (!missing) return null;
    try {
      await rest.patch(Routes.currentApplication(), { body: { flags: flags | missing } });
      this.d.activity.add("system", "Discord: turned on the Server Members and Message Content intents for CamelBot's app");
      return null;
    } catch (err) {
      if (passing(err)) throw err;
      this.d.log.warn({ err: why(err) }, "could not turn on the Discord intents");
      return "CamelBot could not turn on two switches it needs. In the Developer Portal open your app → Bot, turn on Server Members Intent and Message Content Intent, Save, then press Connect again.";
    }
  }

  /** The King's server: members, the /link command, CamelBot's name there, the soundboard. */
  async setupServer(): Promise<void> {
    const g = this.guild();
    this.d.changed();
    if (!g) return;
    await g.members.fetch().catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord: could not load the members"));
    await g.commands
      .set([{ name: "link", description: this.post("discord.link.description").slice(0, 100) }])
      .catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord: could not add /link"));
    const name = this.d.settings.get().bot.name;
    const me = g.members.me;
    if (me && me.displayName !== name) await me.setNickname(name).catch(() => undefined);
    await this.loadSounds(true);
    this.d.changed();
    void this.syncAllRoles();
    void this.runFeeds();
  }

  /** The server CamelBot is active on (see activeServer); it stays idle on the others. */
  guild(): Guild | null {
    const client = this.client;
    if (!client?.isReady()) return null;
    const s = this.d.settings.get().discord;
    const all = [...client.guilds.cache.values()].map((g) => ({ id: g.id, ownerId: g.ownerId, joinedAt: g.joinedTimestamp, g }));
    return activeServer(all, s.guildId, s.ownerId || this.app?.ownerId || null)?.g ?? null;
  }

  /**
   * Makes another of CamelBot's servers the active one. A bot is in one voice channel per server (a Discord rule), so
   * it leaves voice on the old one; that server's live channel and sub role are kept for when it is picked again.
   */
  pickServer(id: string): void {
    if (!this.client?.isReady() || !this.client.guilds.cache.has(id)) throw new Error("CamelBot is not on that server.");
    const old = this.guild();
    if (old?.id === id) return;
    if (this.voice.current()) this.leave();
    this.d.settings.update("discord", serverSwitch(this.d.settings.get().discord, old?.id ?? null, id));
    this.d.activity.add("system", `Discord: CamelBot now works on ${this.client.guilds.cache.get(id)?.name ?? id}`);
  }

  /** The King's Discord account: the one set on the Discord screen, else whoever made the bot, else the server's owner. */
  ownerId(): string | null {
    return this.d.settings.get().discord.ownerId || this.app?.ownerId || this.guild()?.ownerId || null;
  }

  /** The server's name while CamelBot is on it and connected (the character then knows the Discord orders). */
  serverName(): string | null {
    return this.state === "ready" ? (this.guild()?.name ?? null) : null;
  }

  inviteUrl(): string | null {
    return this.app ? `https://discord.com/oauth2/authorize?client_id=${this.app.id}&scope=bot%20applications.commands&permissions=8` : null;
  }

  // ── What the panel shows ────────────────────────────────────────────────────────────────────────────────────────

  status() {
    const g = this.guild();
    const s = this.d.settings.get().discord;
    const owner = this.ownerId();
    const ownerMember = owner ? g?.members.cache.get(owner) : undefined;
    const me = g?.members.me ?? null;
    const above =
      g && me
        ? peopleAbove(
            [...g.members.cache.values()].map((m) => ({ id: m.id, name: m.displayName, top: m.roles.highest.position })),
            { id: me.id, top: me.roles.highest.position },
            [owner, g.ownerId],
          )
        : [];
    const here = this.voice.current();
    const people = (c: VoiceBasedChannel) => [...c.members.values()].filter((m) => m.id !== me?.id).map((m) => ({ id: m.id, name: m.displayName, king: m.id === owner }));
    return {
      state: this.state,
      problem: this.problem,
      configured: Boolean(this.d.token()),
      bot: this.client?.user ? { id: this.client.user.id, name: this.client.user.username, avatar: this.client.user.displayAvatarURL({ size: 64 }) } : this.app ? { id: this.app.id, name: this.app.name, avatar: null } : null,
      invite: this.inviteUrl(),
      servers: this.client?.isReady() ? [...this.client.guilds.cache.values()].map((x) => ({ id: x.id, name: x.name, icon: x.iconURL({ size: 64 }) })).sort((a, b) => a.name.localeCompare(b.name)) : [],
      server: g
        ? {
            id: g.id,
            name: g.name,
            icon: g.iconURL({ size: 64 }),
            members: g.memberCount,
            admin: Boolean(me?.permissions.has(PermissionFlagsBits.Administrator)),
            /** People CamelBot cannot kick, ban, time out or rename because their role is at or above its own. */
            above: { count: above.length, names: above.slice(0, 5) },
          }
        : null,
      owner: owner ? { id: owner, name: ownerMember?.displayName ?? null, avatar: ownerMember?.displayAvatarURL({ size: 64 }) ?? null, from: s.ownerId ? "you" : this.app?.ownerId === owner ? "app" : "server" } : null,
      members: g ? [...g.members.cache.values()].filter((m) => !m.user.bot).map((m) => ({ id: m.id, name: m.displayName })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500) : [],
      textChannels: g ? [...g.channels.cache.values()].filter(isText).sort(byPlace).map((c) => ({ id: c.id, name: c.name })) : [],
      forums: g ? [...g.channels.cache.values()].filter((c) => c.type === ChannelType.GuildForum).sort(byPlace).map((c) => ({ id: c.id, name: c.name })) : [],
      voiceChannels: g ? [...g.channels.cache.values()].filter((c): c is VoiceBasedChannel => c.isVoiceBased()).sort(byPlace).map((c) => ({ id: c.id, name: c.name, people: people(c) })) : [],
      roles: g
        ? [...g.roles.cache.values()]
            .filter((r) => r.id !== g.id && !r.managed)
            .sort((a, b) => b.position - a.position)
            .map((r) => ({ id: r.id, name: r.name, color: r.hexColor, ...this.subRoleProblem(r) }))
        : [],
      voice: {
        channel: here ? { id: here.id, name: here.name } : null,
        speaking: this.voice.speaking(),
        stt: this.d.stt.provider(),
        heard: this.d.stt.today(),
      },
      links: this.links.all().length,
    };
  }

  // ── The King's orders ───────────────────────────────────────────────────────────────────────────────────────────

  /** A problem to tell the King before CamelBot answers (the person or channel is not there), else undefined. */
  async check(a: BrainAction, made: MadeInOrder): Promise<string | undefined> {
    const g = this.guild();
    if (!g) return this.say("king.notSetUp", { what: t("king.feature.discord") });
    // What the names mean is kept by id: the question shows the real name, and the order hits exactly that.
    delete a.found;
    switch (a.type) {
      case "discord_move":
      case "discord_disconnect":
      case "discord_mute":
      case "discord_deafen":
      case "discord_kick":
      case "discord_ban":
      case "discord_timeout":
      case "discord_nickname":
      case "discord_give_role":
      case "discord_take_role": {
        if ((a.type === "discord_move" || a.type === "discord_disconnect") && EVERYONE.has(foldTr(a.target ?? "").trim())) return undefined;
        const who = this.person(g, a.target, !VOICE_ORDERS.has(a.type));
        if (typeof who === "string") return who;
        if (["discord_kick", "discord_ban", "discord_timeout"].includes(a.type)) {
          if (who.one.id === this.ownerId()) return this.say("king.who.you");
          if (who.one.id === g.members.me?.id) return this.say("king.who.self");
        }
        const found: NonNullable<BrainAction["found"]> = { target: { id: who.one.id, label: tagOf(who.one) }, guess: who.guess };
        if (a.type === "discord_give_role" || a.type === "discord_take_role") {
          const r = this.roleFor(g, a.text, made);
          if (r === undefined) return this.say("king.discord.role", { name: a.text ?? "?" });
          if (r) found.role = named(r);
          if (r && a.type === "discord_give_role") found.power = isMod(r);
        }
        a.found = found;
        return undefined;
      }
      case "discord_delete_channel": {
        const c = this.channel(g, a.target, "any");
        if (!c) return this.say("king.discord.channel", { name: a.target ?? "?" });
        // The confirmation names what really goes: the channel found, and a category's channels.
        a.found = { target: named(c) };
        a.options = c.type === ChannelType.GuildCategory ? this.inside(g, c.id).map((x) => x.name) : null;
        return undefined;
      }
      case "discord_rename_channel":
      case "discord_lock_channel":
      case "discord_edit_channel":
      case "discord_channel_access": {
        const c = this.channelFor(g, a.target, "any", made);
        if (c === undefined) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const found: NonNullable<BrainAction["found"]> = c ? { target: named(c) } : {};
        if (a.type === "discord_channel_access" && accessKind(a.text) !== "public") {
          found.options = [];
          for (const raw of a.options ?? []) {
            const who = this.grantee(g, accessName(raw).name, made);
            if (typeof who === "string") return who;
            found.options.push(who && { id: who.x.id, label: who.label });
            if (who?.guess) found.guess = true;
          }
        }
        a.found = found;
        return undefined;
      }
      case "discord_delete_messages":
      case "discord_slowmode":
      case "discord_say": {
        const found: NonNullable<BrainAction["found"]> = {};
        if (this.elsewhere(a.target)) {
          const c = a.type === "discord_say" ? this.postChannel(g, a.target, made) : this.channelFor(g, a.target, "text", made);
          if (c === undefined) return this.say("king.discord.channel", { name: a.target ?? "?" });
          if (c) found.target = named(c);
        }
        if (a.type === "discord_delete_messages" && a.options?.[0]) {
          const who = this.person(g, a.options[0], true);
          if (typeof who === "string") return who;
          found.options = [{ id: who.one.id, label: tagOf(who.one) }];
          found.guess = who.guess;
        }
        a.found = found;
        return undefined;
      }
      case "discord_role_rights": {
        const r = this.roleFor(g, a.target, made, true);
        if (r === undefined) return this.say("king.discord.role", { name: a.target ?? "?" });
        const bad = rightsChange(a.options).bad;
        if (bad.length) return this.say("king.discord.unclear", { what: bad.join(", ") });
        if (r) a.found = { target: named(r) };
        return undefined;
      }
      case "discord_edit_role":
      case "discord_delete_role": {
        const r = this.roleFor(g, a.target, made);
        if (r === undefined || (r === null && a.type === "discord_delete_role")) return this.say("king.discord.role", { name: a.target ?? "?" });
        if (r) a.found = { target: named(r) };
        return undefined;
      }
      case "discord_onboarding": {
        const found: NonNullable<BrainAction["found"]> = { options: [] };
        for (const o of a.options ?? []) {
          const { label, role } = joinAnswer(o);
          const r = role ? this.roleFor(g, role, made) : undefined;
          if (r === undefined) return this.say("king.discord.role", { name: role || o });
          found.options!.push(r && { id: r.id, label: `${label} -> ${r.name}` });
          if (r && isMod(r)) found.power = true;
        }
        a.found = found;
        return undefined;
      }
      default:
        return undefined;
    }
  }

  /**
   * A whole server change as a list of Discord orders, without the AI (no AI tokens): checked step by step (`apply`
   * false lists what each would do and what is wrong), then run in order. The list is the streamer's own, read
   * before it is applied, so deletes, rights and settings do not ask again. A person's name must be exact there (nobody
   * is asked): one that only partly matches is a problem to fix in the list.
   */
  async runPlan(actions: BrainAction[], apply: boolean): Promise<{ steps: Array<{ n: number; action: string; target: string | null; ok: boolean; note?: string }>; done: number; failed: number }> {
    const g = this.guild();
    if (!g) throw new Error("CamelBot is not on your server yet.");
    const made: MadeInOrder = { channels: new Set(), roles: new Set() };
    const steps: Array<{ n: number; action: string; target: string | null; ok: boolean; note?: string }> = [];
    for (const [i, a] of actions.entries()) {
      const step = { n: i + 1, action: a.type, target: a.target ?? a.text };
      if (!a.type.startsWith("discord_")) {
        steps.push({ ...step, ok: false, note: "not a Discord order" });
        continue;
      }
      const problem = await this.check(a, made);
      const meant = a.found?.guess ? [a.found.target, ...(a.found.options ?? [])].flatMap((x) => (x ? [x.label] : [])).join(", ") : "";
      if (problem || meant) {
        steps.push({ ...step, ok: false, note: problem ?? this.say("king.discord.which", { name: a.target ?? "?", list: meant }) });
        continue;
      }
      if (a.type === "discord_create_channel" && a.text?.trim()) made.channels.add(letters(a.text));
      if (a.type === "discord_create_role" && a.text?.trim()) made.roles.add(letters(a.text));
      if (!apply) {
        steps.push({ ...step, ok: true });
        continue;
      }
      const note = await this.run(a, {});
      // Lines that start with the streamer's address are problems (failed, not found, unclear).
      steps.push(note ? { ...step, ok: false, note } : { ...step, ok: true });
    }
    if (apply) this.d.activity.add("order", `Discord: ran a server plan of ${actions.length} steps, ${steps.filter((x) => !x.ok).length} failed`);
    return { steps, done: steps.filter((x) => x.ok).length, failed: steps.filter((x) => !x.ok).length };
  }

  /** The server's channels and roles by id, for a server plan (which must name old channels that share a name apart). */
  layout(): { text: string; channels: Array<{ id: string; name: string; type: string; parent: string | null; position: number }>; roles: Array<{ id: string; name: string; members: number; managed: boolean; position: number; editable: boolean }> } {
    const g = this.guild();
    if (!g) return { text: "", channels: [], roles: [] };
    return {
      text: this.context() ?? "",
      channels: [...g.channels.cache.values()].filter((c) => !c.isThread()).map((c) => ({ id: c.id, name: c.name, type: ChannelType[c.type], parent: c.parentId, position: "rawPosition" in c ? c.rawPosition : 0 })),
      roles: [...g.roles.cache.values()].filter((r) => r.id !== g.id).sort((a, b) => b.position - a.position).map((r) => ({ id: r.id, name: r.name, members: r.members.size, managed: r.managed, position: r.position, editable: r.editable })),
    };
  }

  /** Runs one Discord order. Returns what to tell the King, if anything. */
  async run(a: BrainAction, origin: OrderOrigin): Promise<string | undefined> {
    const g = this.guild();
    if (!g) return this.say("king.notSetUp", { what: t("king.feature.discord") });
    const name = a.found?.target?.label ?? a.target;
    const what = `${a.type.replace(/^discord_/, "").replace(/_/g, " ")}${name ? ` ${name}` : ""}`;
    try {
      return await this.order(g, a, origin);
    } catch (err) {
      this.d.log.warn({ err: why(err), action: a.type }, "Discord order failed");
      return this.say("king.discord.failed", { what, why: why(err) });
    }
  }

  private async order(g: Guild, a: BrainAction, origin: OrderOrigin): Promise<string | undefined> {
    const reason = a.text?.trim() || t("king.ban.reason");
    switch (a.type) {
      case "discord_move":
      case "discord_disconnect": {
        const to = a.type === "discord_move" ? this.channel(g, a.text, "voice") : null;
        if (a.type === "discord_move" && !to) return this.say("king.discord.channel", { name: a.text ?? "?" });
        const people = this.people(g, a);
        if (typeof people === "string") return people;
        for (const m of people) {
          if (m.id === g.members.me?.id) {
            if (to?.isVoiceBased()) await this.join(to);
            else this.leave();
            continue;
          }
          if (!m.voice.channelId) {
            if (people.length === 1) return this.say("king.discord.notInVoice", { name: m.displayName });
            continue;
          }
          await m.voice.setChannel(to?.isVoiceBased() ? to : null, "CamelBot: the King's order");
        }
        this.d.activity.add("order", `Discord: ${a.type === "discord_move" ? `moved ${people.map((p) => p.displayName).join(", ")} to ${to?.name}` : `disconnected ${people.map((p) => p.displayName).join(", ")}`}`);
        return undefined;
      }
      case "discord_mute":
      case "discord_deafen": {
        const who = this.who(g, a);
        if (typeof who === "string") return who;
        if (!who.voice.channelId) return this.say("king.discord.notInVoice", { name: who.displayName });
        if (a.type === "discord_mute") await who.voice.setMute(onOff(a.text), "CamelBot: the King's order");
        else await who.voice.setDeaf(onOff(a.text), "CamelBot: the King's order");
        return undefined;
      }
      case "discord_kick":
      case "discord_ban":
      case "discord_timeout": {
        const who = this.who(g, a);
        if (typeof who === "string") return who;
        if (a.type === "discord_kick") await who.kick(reason);
        else if (a.type === "discord_ban") await g.members.ban(who, { reason });
        else {
          const minutes = Math.min(MAX_TIMEOUT_MINUTES, Math.max(0, a.minutes ?? 10));
          await who.timeout(minutes ? minutes * 60_000 : null, reason);
        }
        const action = a.type === "discord_timeout" ? ((a.minutes ?? 10) ? `timeout ${Math.min(MAX_TIMEOUT_MINUTES, a.minutes ?? 10)}m` : "timeout lifted") : a.type.slice(8);
        this.modLog(who.id, who.displayName, action, a.text ?? null);
        return a.type === "discord_timeout" ? undefined : t(a.type === "discord_kick" ? "king.discord.kicked" : "king.banned", { name: who.displayName });
      }
      case "discord_unban": {
        const bans = await g.bans.fetch();
        const said = /\(@([^()\s]+)\)$/.exec((a.target ?? "").trim())?.[1] ?? a.target ?? "";
        const found = findPeople(bans.values(), said, (b) => [b.user.username, b.user.globalName, b.user.id]);
        const ban = found.list[0];
        if (!ban) return this.say("king.discord.who", { name: a.target ?? "?" });
        if (!found.exact || found.list.length > 1) return this.which(a.target, found.list.map((b) => tagOf({ displayName: b.user.globalName ?? b.user.username, user: b.user })));
        await g.members.unban(ban.user, "CamelBot: the King's order");
        this.modLog(ban.user.id, ban.user.username, "unban", null);
        return undefined;
      }
      case "discord_nickname": {
        const who = this.who(g, a);
        if (typeof who === "string") return who;
        await who.setNickname(a.text?.trim() ? a.text.trim().slice(0, 32) : null, "CamelBot: the King's order");
        return undefined;
      }
      case "discord_give_role":
      case "discord_take_role": {
        const who = this.who(g, a);
        if (typeof who === "string") return who;
        const role = a.found?.role ? g.roles.cache.get(a.found.role.id) : this.role(g, a.text);
        if (!role) return this.say("king.discord.role", { name: a.text ?? "?" });
        if (a.type === "discord_give_role") await who.roles.add(role, "CamelBot: the King's order");
        else await who.roles.remove(role, "CamelBot: the King's order");
        return undefined;
      }
      case "discord_create_role": {
        if (!a.text?.trim()) return this.say("king.discord.unclear", { what: "role name" });
        const color = /^#?[0-9a-f]{6}$/i.test(a.target ?? "") ? (`#${(a.target ?? "").replace(/^#/, "")}` as `#${string}`) : undefined;
        await g.roles.create({ name: a.text.trim().slice(0, 100), ...(color ? { colors: { primaryColor: color } } : {}), reason: "CamelBot: the King's order" });
        return undefined;
      }
      case "discord_create_channel": {
        if (!a.text?.trim()) return this.say("king.discord.unclear", { what: "channel name" });
        const kind = foldTr(a.target ?? "text");
        const type = /forum/.test(kind)
          ? ChannelType.GuildForum
          : /announce|duyuru|news/.test(kind)
            ? ChannelType.GuildAnnouncement
            : /stage|sahne/.test(kind)
              ? ChannelType.GuildStageVoice
              : /voice|ses/.test(kind)
                ? ChannelType.GuildVoice
                : /categor|kategori/.test(kind)
                  ? ChannelType.GuildCategory
                  : ChannelType.GuildText;
        let parent: string | null = null;
        if (type !== ChannelType.GuildCategory) {
          const named = a.options?.[0] ? pick(g.channels.cache.filter((c) => c.type === ChannelType.GuildCategory).values(), a.options[0], (c) => [c.name]) : undefined;
          // A named category that is not there is a mistake to report, not a reason to put it somewhere else.
          if (a.options?.[0] && !named) return this.say("king.discord.channel", { name: a.options[0] });
          parent = named?.id ?? this.kingVoice(g)?.parentId ?? null;
        }
        await g.channels.create({ name: a.text.trim().slice(0, 100), type, ...(parent ? { parent } : {}), reason: REASON });
        return undefined;
      }
      case "discord_delete_channel": {
        const c = this.target(g, a);
        if (!c) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const all = c.type === ChannelType.GuildCategory ? [...this.inside(g, c.id), c] : [c];
        const doomed = new Set(all.map((x) => x.id));
        // People in a voice channel that goes are moved to where the King is, or was before (a match's team rooms).
        const king = this.kingVoice(g);
        const safeId = [king?.id, ...this.kingWasIn].find((id): id is string => Boolean(id) && !doomed.has(id!) && Boolean(g.channels.cache.get(id!)?.isVoiceBased()));
        const safe = safeId ? g.channels.cache.get(safeId) : undefined;
        if (safe?.isVoiceBased()) {
          for (const ch of all) {
            if (!ch.isVoiceBased()) continue;
            for (const m of ch.members.values()) {
              if (m.id === g.members.me?.id) await this.join(safe, "follow").catch(() => undefined);
              else await m.voice.setChannel(safe, REASON).catch(() => undefined);
            }
          }
        }
        for (const ch of all) await ch.delete(REASON);
        this.d.activity.add("order", `Discord: deleted ${all.map((x) => x.name).join(", ")}`);
        return undefined;
      }
      case "discord_rename_channel": {
        const c = this.target(g, a);
        if (!c) return this.say("king.discord.channel", { name: a.target ?? "?" });
        if (!a.text?.trim()) return this.say("king.discord.unclear", { what: "new name" });
        await c.setName(a.text.trim().slice(0, 100), "CamelBot: the King's order");
        return undefined;
      }
      case "discord_lock_channel": {
        const c = this.target(g, a);
        if (!c || !("permissionOverwrites" in c)) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const lock = onOff(a.text);
        await c.permissionOverwrites.edit(g.roles.everyone, { SendMessages: lock ? false : null, Connect: lock ? false : null }, { reason: "CamelBot: the King's order" });
        return undefined;
      }
      case "discord_slowmode": {
        const c = this.textChannel(g, a, origin);
        if (!c || c.type !== ChannelType.GuildText) return this.say("king.discord.channel", { name: a.target ?? "?" });
        await c.setRateLimitPerUser(Math.min(21_600, Math.max(0, a.minutes ?? 10)), "CamelBot: the King's order");
        return undefined;
      }
      case "discord_say": {
        if (!a.text?.trim()) return this.say("king.discord.unclear", { what: "what to write" });
        // "<#rules>" in the text becomes a link to the channel named so (a channel's id is only known once it exists).
        const said = a.text.trim().replace(/<#([^>\d][^>]*)>/g, (_all: string, name: string) => {
          const c = pick(g.channels.cache.filter((x) => !x.isThread()).values(), name, (x) => [x.name]);
          return c ? `<#${c.id}>` : `#${name}`;
        });
        const how = new Map(changes(a.options));
        const forum = a.found?.target ? g.channels.cache.get(a.found.target.id) : this.elsewhere(a.target) ? this.postChannel(g, a.target) : undefined;
        if (forum?.type === ChannelType.GuildForum) {
          // A forum: a new post with a title (and the forum's tags it names).
          const wanted = (how.get("tags") ?? "").split(",").map((x) => letters(x)).filter(Boolean);
          const tags = forum.availableTags.filter((x) => wanted.includes(letters(x.name))).map((x) => x.id);
          await forum.threads.create({ name: (how.get("title") ?? said.split("\n")[0] ?? "Post").slice(0, 100), message: { content: said.slice(0, 2000), allowedMentions: { parse: [] } }, appliedTags: tags, reason: REASON });
          return undefined;
        }
        const c = this.textChannel(g, a, origin) ?? (this.elsewhere(a.target) ? undefined : this.firstText(g));
        if (!c?.isSendable()) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const sent = await c.send({ content: said.slice(0, 2000), allowedMentions: { parse: [] } });
        if ((a.options ?? []).some((o) => /^(pin|sabitle)$/i.test(o.trim()))) await sent.pin(REASON).catch(() => undefined);
        this.remember(c.id, `${this.d.settings.get().bot.name}: ${said}`);
        return undefined;
      }
      case "discord_delete_messages": {
        const c = this.textChannel(g, a, origin);
        if (!c || !isText(c) || !c.isTextBased()) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const count = Math.min(100, Math.max(1, a.minutes ?? 1));
        let whoId = a.found?.options?.[0]?.id ?? null;
        if (!whoId && a.options?.[0]) {
          const who = this.person(g, a.options[0], true);
          if (typeof who === "string") return who;
          if (who.guess) return this.which(a.options[0], [tagOf(who.one)]);
          whoId = who.one.id;
        }
        // Given in this channel: "the last N" are the ones before the order (not the order and CamelBot's answer).
        const before = origin.discordChannelId === c.id && origin.discordMessageId ? origin.discordMessageId : undefined;
        const fetched = await c.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
        const list = [...fetched.values()].filter((m) => !whoId || m.author.id === whoId).slice(0, count);
        // Discord leaves messages older than 14 days alone: what is said is what really went.
        const gone = list.length && "bulkDelete" in c ? (await c.bulkDelete(list, true)).size : 0;
        return gone < count ? this.say("king.discord.deletedFewer", { n: gone, count }) : undefined;
      }
      case "discord_join": {
        const named = foldTr(a.target ?? "").trim();
        const c = !named || HERE_WORDS.has(named) ? this.speakerVoice(g, origin) : this.channel(g, a.target, "voice");
        if (!c?.isVoiceBased()) return named && !HERE_WORDS.has(named) ? this.say("king.discord.channel", { name: a.target ?? "?" }) : this.say("king.discord.noVoice");
        await this.join(c);
        return undefined;
      }
      case "discord_stay":
        this.stay = onOff(a.text);
        return undefined;
      case "discord_edit_channel": {
        const c = this.target(g, a);
        if (!c) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const edit: GuildChannelEditOptions = { reason: REASON };
        for (const [key, value] of changes(a.options)) {
          if (/^(name|isim|ad)$/.test(key) && value) edit.name = value.slice(0, 100);
          else if (/^(topic|konu|aciklama|guidelines)$/.test(key) && (isText(c) || c.type === ChannelType.GuildForum)) edit.topic = value.slice(0, 1024);
          else if (/^(tags|etiketler)$/.test(key) && c.type === ChannelType.GuildForum)
            edit.availableTags = value
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean)
              .slice(0, 20)
              // A tag that is there already goes back whole (its id and emoji): as a new one, the old posts would lose it.
              .map((name) => c.availableTags.find((x) => x.name === name || (letters(name) !== "" && letters(x.name) === letters(name))) ?? { name: name.slice(0, 20) })
              .filter((x, i, tags) => tags.findIndex((y) => y.name === x.name) === i);
          else if (/^(limit|sinir|kisi)$/.test(key) && c.type === ChannelType.GuildVoice) edit.userLimit = Math.min(99, Math.max(0, Number.parseInt(value, 10) || 0));
          else if (/^(slowmode|yavas|yavasmod)$/.test(key) && c.type === ChannelType.GuildText) edit.rateLimitPerUser = Math.min(21_600, Math.max(0, Number.parseInt(value, 10) || 0));
          else if (/^(position|sira|yer)$/.test(key)) {
            const where = /^(above|below|ustune|altina)\s+(.+)$/i.exec(value.trim());
            const other = where ? this.channel(g, where[2]!, "any") : undefined;
            if (where && (!other || !("position" in other))) return this.say("king.discord.channel", { name: where[2] ?? value });
            const n = Number.parseInt(value, 10);
            if (other && "position" in other && "position" in c) {
              // Its own place is taken out first: moving down, the others above it shift up by one.
              const below = /^(below|altina)/i.test(where![1]!);
              const down = c.position < other.position;
              edit.position = below ? (down ? other.position : other.position + 1) : down ? other.position - 1 : other.position;
            }
            else if (/^(top|ust|en ust|basa)$/i.test(value.trim())) edit.position = 0;
            else if (/^(bottom|alt|en alt|sona)$/i.test(value.trim())) edit.position = 999;
            else if (n > 0) edit.position = n - 1;
            else return this.say("king.discord.unclear", { what: `${key}: ${value}` });
          } else if (/^(category|kategori)$/.test(key) && c.type !== ChannelType.GuildCategory) {
            if (/^(none|yok|hicbiri|disari|-)$/.test(foldTr(value))) edit.parent = null;
            else {
              const cat = pick(g.channels.cache.filter((x) => x.type === ChannelType.GuildCategory).values(), value, (x) => [x.name]);
              if (!cat) return this.say("king.discord.channel", { name: value });
              edit.parent = cat.id;
              edit.lockPermissions = true;
            }
          } else return this.say("king.discord.unclear", { what: `${key}: ${value}` });
        }
        if (Object.keys(edit).length === 1) return this.say("king.discord.unclear", { what: "what to change" });
        await (c as unknown as { edit(o: GuildChannelEditOptions): Promise<unknown> }).edit(edit);
        return undefined;
      }
      case "discord_channel_access": {
        const c = this.target(g, a);
        if (!c || c.isThread()) return this.say("king.discord.channel", { name: a.target ?? "?" });
        const kind = accessKind(a.text);
        // "Tester: read": may see it and read, not write or talk (build notes testers read but do not post in).
        const who: Array<{ x: DiscordRole | GuildMember; read: boolean }> = [];
        for (const [i, raw] of (kind === "public" ? [] : (a.options ?? [])).entries()) {
          const { name, read } = accessName(raw);
          const known = a.found?.options?.[i];
          const x = known ? (g.roles.cache.get(known.id) ?? g.members.cache.get(known.id)) : undefined;
          if (known && !x) return this.say("king.discord.role", { name: known.label });
          const found = x ? null : this.grantee(g, name);
          if (typeof found === "string") return found;
          if (found?.guess) return this.which(name, [found.label]);
          who.push({ x: x ?? found!.x, read });
        }
        if (kind !== "public" && !who.length) return this.say("king.discord.unclear", { what: "who may see it" });
        // Read-only leaves who sees it alone (a private channel stays private).
        const everyone = kind === "public" ? { ViewChannel: null, SendMessages: null, Connect: null, Speak: null } : kind === "private" ? { ViewChannel: false } : { SendMessages: false, Speak: false };
        const allowed = { ViewChannel: true, SendMessages: true, Connect: true, Speak: true };
        const readOnly = { ViewChannel: true, SendMessages: false, Connect: true, Speak: false };
        for (const ch of c.type === ChannelType.GuildCategory ? [c, ...this.inside(g, c.id)] : [c]) {
          if (!("permissionOverwrites" in ch)) continue;
          await ch.permissionOverwrites.edit(g.roles.everyone, everyone, { reason: REASON });
          for (const { x, read } of who) await ch.permissionOverwrites.edit(x, read ? readOnly : allowed, { reason: REASON });
        }
        return undefined;
      }
      case "discord_edit_role": {
        const r = this.targetRole(g, a);
        if (!r) return this.say("king.discord.role", { name: a.target ?? "?" });
        const edit: Parameters<DiscordRole["edit"]>[0] = { reason: REASON };
        for (const [key, value] of changes(a.options)) {
          if (/^(name|isim|ad)$/.test(key) && value) edit.name = value.slice(0, 100);
          else if (/^(color|colour|renk)$/.test(key) && /^#?[0-9a-f]{6}$/i.test(value)) edit.colors = { primaryColor: `#${value.replace(/^#/, "")}` as `#${string}` };
          else if (/^(separate|hoist|ayri)$/.test(key)) edit.hoist = onOff(value);
          else if (/^(mention|mentionable|etiket)$/.test(key)) edit.mentionable = onOff(value);
          else if (/^(position|sira|yer)$/.test(key)) {
            // "above X" / "below X": where it sits in the member list and in power.
            const m = /^(above|over|ustune|ustunde|below|under|altina|altinda)\s+(.+)$/i.exec(foldTr(value));
            const other = m ? this.role(g, value.replace(/^\S+\s+/, "")) : undefined;
            if (!m || !other || other.id === r.id) return this.say("king.discord.role", { name: value });
            const above = /^(above|over|ustune|ustunde)$/.test(m[1]!);
            const up = r.position < other.position;
            edit.position = above ? (up ? other.position : other.position + 1) : up ? other.position - 1 : other.position;
          } else return this.say("king.discord.unclear", { what: `${key}: ${value}` });
        }
        if (Object.keys(edit).length === 1) return this.say("king.discord.unclear", { what: "what to change" });
        await r.edit(edit);
        return undefined;
      }
      case "discord_role_rights": {
        const r = this.targetRole(g, a, true);
        if (!r) return this.say("king.discord.role", { name: a.target ?? "?" });
        const { add, remove, bad } = rightsChange(a.options);
        if (bad.length || (!add.length && !remove.length)) return this.say("king.discord.unclear", { what: bad.join(", ") || "which rights" });
        await r.setPermissions(r.permissions.add(add).remove(remove), REASON);
        this.d.activity.add("order", `Discord: role ${r.name} rights ${(a.options ?? []).join(" ")}`);
        return undefined;
      }
      case "discord_server_settings": {
        const edit: GuildEditOptions = { reason: REASON };
        for (const [key, value] of changes(a.options)) {
          const v = foldTr(value).replace(/[^a-z0-9]/g, "");
          const voiceNamed = () => pick(g.channels.cache.filter((x) => x.type === ChannelType.GuildVoice).values(), value, (x) => [x.name]);
          const textNamed = () => pick(g.channels.cache.filter((x) => x.type === ChannelType.GuildText).values(), value, (x) => [x.name]);
          const off = /^(none|off|yok|kapali|hicbiri)$/.test(v);
          if (/^(name|isim|ad)$/.test(key) && value) edit.name = value.slice(0, 100);
          else if (/^(afk|afkchannel|afkkanali)$/.test(key) && (off || voiceNamed())) edit.afkChannel = off ? null : voiceNamed()!.id;
          else if (/^(afktimeout|afksure|afktime)$/.test(key) && [60, 300, 900, 1800, 3600].includes(Number.parseInt(value, 10))) edit.afkTimeout = Number.parseInt(value, 10);
          else if (/^(system|systemchannel|sistem|sistemkanali|welcome)$/.test(key) && (off || textNamed())) edit.systemChannel = off ? null : textNamed()!.id;
          else if (/^(verification|dogrulama)$/.test(key) && v in VERIFICATION) edit.verificationLevel = VERIFICATION[v];
          else if (/^(notifications|bildirim|bildirimler)$/.test(key) && v in NOTIFICATIONS) edit.defaultMessageNotifications = NOTIFICATIONS[v];
          else if (/^(filter|contentfilter|filtre)$/.test(key) && v in FILTER) edit.explicitContentFilter = FILTER[v];
          else if (/^(rules|kurallar)$/.test(key) && textNamed()) edit.rulesChannel = textNamed()!.id;
          else if (/^(updates|guncellemeler|moderatorupdates)$/.test(key) && textNamed()) edit.publicUpdatesChannel = textNamed()!.id;
          else if (/^(description|aciklama)$/.test(key)) edit.description = value.slice(0, 120) || null;
          else if (/^(community|topluluk)$/.test(key)) {
            const on = !off && onOff(value);
            const others = g.features.filter((f) => f !== "COMMUNITY");
            edit.features = on ? [...others, "COMMUNITY"] : others;
            // Discord's conditions for Community: verified emails, the media filter for everyone, a rules and an updates channel.
            if (on && g.verificationLevel === GuildVerificationLevel.None && edit.verificationLevel === undefined) edit.verificationLevel = GuildVerificationLevel.Low;
            if (on && edit.explicitContentFilter === undefined) edit.explicitContentFilter = GuildExplicitContentFilter.AllMembers;
          }
          else return this.say("king.discord.unclear", { what: `${key}: ${value}` });
        }
        if (Object.keys(edit).length === 1) return this.say("king.discord.unclear", { what: "which setting" });
        if (edit.features?.includes("COMMUNITY") && !g.features.includes("COMMUNITY") && !(edit.rulesChannel ?? g.rulesChannelId) && !(edit.publicUpdatesChannel ?? g.publicUpdatesChannelId))
          return this.say("king.discord.unclear", { what: "a rules channel and an updates channel (Community needs both)" });
        await g.edit(edit);
        this.d.activity.add("order", `Discord: server settings ${(a.options ?? []).join(", ")}`);
        return undefined;
      }
      case "discord_onboarding": {
        // One question on Discord's join screen; each answer gives a role. The same question again replaces it.
        if (!a.text?.trim()) return this.say("king.discord.unclear", { what: "the question" });
        const answers: Array<{ title: string; roles: string[] }> = [];
        for (const [i, o] of (a.options ?? []).entries()) {
          const { label, role } = joinAnswer(o);
          const known = a.found?.options?.[i];
          const r = known ? g.roles.cache.get(known.id) : role ? this.role(g, role) : undefined;
          if (!label || !r) return this.say("king.discord.role", { name: role || o });
          answers.push({ title: label, roles: [r.id] });
        }
        if (!answers.length) return this.say("king.discord.unclear", { what: "the answers (Answer -> Role)" });
        const now = await g.fetchOnboarding();
        const keep = [...now.prompts.values()]
          .filter((p) => letters(p.title) !== letters(a.text ?? ""))
          .map((p) => ({ id: p.id, title: p.title, singleSelect: p.singleSelect, required: p.required, inOnboarding: p.inOnboarding, type: p.type, options: [...p.options.values()].map((x) => ({ id: x.id, title: x.title, description: x.description, roles: [...x.roles.keys()], channels: [...x.channels.keys()] })) }));
        const prompt: GuildOnboardingPromptData = { title: a.text.trim().slice(0, 100), singleSelect: false, required: false, inOnboarding: true, options: answers };
        // Default channels: the ones everyone sees (Discord wants a few before it turns the join screen on).
        const open = [...g.channels.cache.values()].filter((x) => (isText(x) || x.type === ChannelType.GuildForum) && !("permissionOverwrites" in x && x.permissionOverwrites.cache.get(g.id)?.deny.has(PermissionFlagsBits.ViewChannel)) && !(x.parent && "permissionOverwrites" in x.parent && x.parent.permissionOverwrites.cache.get(g.id)?.deny.has(PermissionFlagsBits.ViewChannel)));
        const defaults = now.defaultChannels.size ? [...now.defaultChannels.keys()] : open.slice(0, 15).map((x) => x.id);
        await g.editOnboarding({ prompts: [...keep, prompt], defaultChannels: defaults, enabled: a.target !== "off", reason: REASON });
        return undefined;
      }
      case "discord_delete_role": {
        const r = this.targetRole(g, a);
        if (!r) return this.say("king.discord.role", { name: a.target ?? "?" });
        await r.delete(REASON);
        this.d.activity.add("order", `Discord: deleted the role ${r.name}`);
        return undefined;
      }
      case "discord_leave":
        this.leave();
        return undefined;
      case "discord_speak": {
        if (!a.text?.trim()) return this.say("king.discord.unclear", { what: "what to say" });
        const c = await this.inVoice(g);
        if (!c) return this.say("king.discord.noVoice");
        const pcm = await this.d.speak(a.text.trim());
        if (!pcm) return this.say("king.discord.noSpeech");
        this.voice.say(monoToDiscord(pcm));
        return undefined;
      }
      case "discord_sound": {
        const c = await this.inVoice(g);
        if (!c) return this.say("king.discord.noVoice");
        await this.loadSounds(false);
        const sound = pick(this.sounds.list, a.text ?? "", (s) => [s.name]);
        if (!sound) return this.say("king.discord.sound", { name: a.text ?? "?" });
        if (c.type !== ChannelType.GuildVoice) return this.say("king.discord.noVoice");
        await c.sendSoundboardSound({ soundId: sound.id, ...(sound.guildId ? { guildId: sound.guildId } : {}) });
        return undefined;
      }
      case "discord_listen":
        this.d.settings.update("discord", { listen: onOff(a.text) });
        return undefined;
      default:
        return undefined;
    }
  }

  /** A line to the King in the chat language. */
  private say(key: Parameters<typeof t>[0], vars: Record<string, string | number> = {}): string {
    return t(key, { address: ownerWords(this.d.settings.get().bot).address, ...vars });
  }

  /** The line asking who he means, with their names as he can give them back ("Name (@username)"). */
  private which(name: string | null, labels: string[]): string {
    return this.say("king.discord.which", { name: (name ?? "?").replace(/^@/, ""), list: `${labels.slice(0, LISTED).join(", ")}${labels.length > LISTED ? ", …" : ""}` });
  }

  /** The person an order names; `guess` when only a part of a name matched. Several, or nobody: the line to tell him. */
  private person(g: Guild, raw: string | null, careful: boolean): { one: GuildMember; guess: boolean } | string {
    if (!foldTr(raw ?? "").replace(/^@/, "").trim()) return this.say("king.who.unclear");
    const { exact, list } = this.membersCalled(g, raw ?? "", !careful);
    if (list.length > 1) return this.which(raw, list.map(tagOf));
    return list[0] ? { one: list[0], guess: careful && !exact } : this.say("king.discord.who", { name: (raw ?? "").replace(/^@/, "") });
  }

  /** The person this order is about: the one found when it was checked, else by name (exact when it matters). */
  private who(g: Guild, a: BrainAction): GuildMember | string {
    const known = a.found?.target;
    if (known) return g.members.cache.get(known.id) ?? this.say("king.discord.who", { name: known.label });
    const p = this.person(g, a.target, !VOICE_ORDERS.has(a.type));
    return typeof p === "string" ? p : p.guess ? this.which(a.target, [tagOf(p.one)]) : p.one;
  }

  /** Everyone a name can mean ("me" is the King; CamelBot's own name is CamelBot; a Kick name of someone who linked). */
  private membersCalled(g: Guild, raw: string, start: boolean): { exact: boolean; list: GuildMember[] } {
    const only = (m: GuildMember | undefined) => ({ exact: true, list: m ? [m] : [] });
    const said = raw.trim();
    const id = /^(?:<@!?)?(\d{17,20})>?$/.exec(said)?.[1];
    if (id) return only(g.members.cache.get(id));
    // As CamelBot lists people when it asks: the username decides (nobody else can have it).
    const user = /\(@([^()\s]+)\)$/.exec(said)?.[1]?.toLowerCase();
    if (user) return only([...g.members.cache.values()].find((m) => m.user.username.toLowerCase() === user));
    const wanted = foldTr(said).replace(/^@/, "").trim();
    const owner = ownerWords(this.d.settings.get().bot);
    const kingId = this.ownerId();
    if (KING_WORDS.has(wanted) || wanted === foldTr(owner.address) || wanted === foldTr(owner.title)) {
      const king = kingId ? g.members.cache.get(kingId) : undefined;
      if (king) return only(king);
    }
    if (g.members.me && (SELF_WORDS.has(wanted) || compact(wanted) === compact(this.d.settings.get().bot.name))) return only(g.members.me);
    const found = findPeople(g.members.cache.values(), wanted, (m) => [m.displayName, m.nickname, m.user.globalName, m.user.username], start);
    if (found.exact && found.list.length) return found;
    // A Kick name of someone who linked their accounts.
    const kick = findPeople(this.links.all(), wanted, (l) => [l.kickUsername], start);
    const linked = kick.list.map((l) => g.members.cache.get(l.discordId)).filter((m): m is GuildMember => Boolean(m));
    if (kick.exact && linked.length) return { exact: true, list: linked };
    return { exact: false, list: [...new Set([...found.list, ...linked])] };
  }

  /** Who may enter a channel: exactly this role or person, else the only one with it in the name; null = a role made earlier in this order. */
  private grantee(g: Guild, name: string, made?: MadeInOrder): { x: DiscordRole | GuildMember; label: string; guess: boolean } | string | null {
    const of = (x: DiscordRole | GuildMember) => ("displayName" in x ? tagOf(x) : `@${x.name}`);
    const role = this.role(g, name);
    if (role && (ID.test(name) || compact(role.name) === compact(name))) return { x: role, label: of(role), guess: false };
    if (made?.roles.has(letters(name))) return null;
    const people = this.membersCalled(g, name, false);
    const roles = people.exact && people.list.length ? [] : findPeople(g.roles.cache.filter((r) => r.id !== g.id && !r.managed).values(), name, (r) => [r.name]).list;
    const all = [...roles, ...people.list];
    if (all.length > 1) return this.which(name, all.map(of));
    return all[0] ? { x: all[0], label: of(all[0]), guess: !people.exact } : this.say("king.discord.role", { name });
  }

  /** One person, or everyone in voice (optionally only in one channel). */
  private people(g: Guild, a: BrainAction): GuildMember[] | string {
    if (EVERYONE.has(foldTr(a.target ?? "").trim())) {
      const from = a.options?.[0] ?? null;
      const source = from ? this.channel(g, from, "voice") : null;
      if (from && !source) return this.say("king.discord.channel", { name: from });
      const all = [...g.members.cache.values()].filter((m) => m.voice.channelId && !m.user.bot && (!source || m.voice.channelId === source.id));
      return all;
    }
    const who = this.who(g, a);
    return typeof who === "string" ? who : [who];
  }

  /** The channel this order is about: the one found when it was checked, else by name. */
  private target(g: Guild, a: BrainAction): GuildBasedChannel | undefined {
    return a.found?.target ? g.channels.cache.get(a.found.target.id) : this.channel(g, a.target, "any");
  }

  private targetRole(g: Guild, a: BrainAction, everyone = false): DiscordRole | undefined {
    return a.found?.target ? g.roles.cache.get(a.found.target.id) : this.role(g, a.target, everyone);
  }

  /** Whether a text order names a channel (not "here", and not left out). */
  private elsewhere(raw: string | null): boolean {
    const wanted = foldTr(raw ?? "").replace(/^#/, "").trim();
    return wanted !== "" && !THIS_CHANNEL.has(wanted);
  }

  /** The text channel an order names; the one it was given in only when it names none (never instead of a wrong name). */
  private textChannel(g: Guild, a: BrainAction, origin: OrderOrigin): GuildBasedChannel | undefined {
    if (a.found?.target) return g.channels.cache.get(a.found.target.id);
    if (this.elsewhere(a.target)) return this.channel(g, a.target, "text");
    return origin.discordChannelId ? g.channels.cache.get(origin.discordChannelId) : undefined;
  }

  /** Where a message goes: the text channel, or the forum when that is what he named; null = made earlier in this order. */
  private postChannel(g: Guild, raw: string | null, made?: MadeInOrder): GuildBasedChannel | null | undefined {
    const forums = g.channels.cache.filter((x) => x.type === ChannelType.GuildForum);
    const said = (raw ?? "").trim();
    const forum = ID.test(said) ? forums.get(said) : pick(forums.values(), said, (x) => [x.name]);
    if (forum && letters(forum.name) === letters(said)) return forum;
    const text = this.channelFor(g, raw, "text", made);
    return text === undefined ? forum : text;
  }

  /** A channel as `channel` finds it; null = the name of one made earlier in this order (not there yet). */
  private channelFor(g: Guild, raw: string | null, kind: "text" | "any", made?: MadeInOrder): GuildBasedChannel | null | undefined {
    const c = this.channel(g, raw, kind);
    return made?.channels.has(letters(raw ?? "")) && (!c || letters(c.name) !== letters(raw ?? "")) ? null : c;
  }

  /** A role as `role` finds it; null = the name of one made earlier in this order (not there yet). */
  private roleFor(g: Guild, raw: string | null, made: MadeInOrder, everyone = false): DiscordRole | null | undefined {
    const r = this.role(g, raw, everyone);
    return made.roles.has(letters(raw ?? "")) && (!r || letters(r.name) !== letters(raw ?? "")) ? null : r;
  }

  /** A channel by name; "my channel" is the voice channel the King is in. */
  private channel(g: Guild, raw: string | null, kind: "voice" | "text" | "any"): GuildBasedChannel | undefined {
    const wanted = foldTr(raw ?? "").replace(/^#/, "").trim();
    if (!wanted) return undefined;
    if (kind !== "text" && HERE_WORDS.has(wanted)) return this.kingVoice(g) ?? undefined;
    const pool = g.channels.cache.filter((c) => (kind === "voice" ? c.isVoiceBased() : kind === "text" ? isText(c) : !c.isThread()));
    // A channel's id (a server plan names the old channels by id: two may share a name).
    if (ID.test(wanted)) return pool.get(wanted);
    return pick(pool.values(), wanted, (c) => [c.name]);
  }

  /** A role by name (not a bot's own role; @everyone only when `everyone`, for its rights). */
  private role(g: Guild, raw: string | null, everyone = false): DiscordRole | undefined {
    if (everyone && EVERYONE.has(foldTr(raw ?? "").replace(/^@/, "").trim())) return g.roles.everyone;
    const id = (raw ?? "").trim();
    if (ID.test(id)) {
      const r = g.roles.cache.get(id);
      return r && r.id !== g.id && !r.managed ? r : undefined;
    }
    return pick(
      g.roles.cache.filter((r) => r.id !== g.id && !r.managed).values(),
      (raw ?? "").replace(/^@/, ""),
      (r) => [r.name],
    );
  }

  /** The channels in a category, as Discord lists them. */
  private inside(g: Guild, categoryId: string): GuildBasedChannel[] {
    return [...g.channels.cache.filter((x) => x.parentId === categoryId).values()].sort(byPlace);
  }

  /** "My channel" of whoever gave the order on Discord (a moderator's own), else the King's. */
  private speakerVoice(g: Guild, origin: OrderOrigin): VoiceBasedChannel | null {
    const id = origin.discordUserId;
    if (!id || id === this.ownerId()) return this.kingVoice(g);
    return g.members.cache.get(id)?.voice.channel ?? null;
  }

  private kingVoice(g: Guild): VoiceBasedChannel | null {
    const id = this.ownerId();
    return (id ? g.members.cache.get(id)?.voice.channel : null) ?? null;
  }

  private firstText(g: Guild): GuildBasedChannel | undefined {
    return [...g.channels.cache.values()].filter((c) => isText(c) && c.isSendable()).sort(byPlace)[0];
  }

  /** CamelBot's voice channel; it joins the King's first when it is in none. */
  private async inVoice(g: Guild): Promise<VoiceBasedChannel | null> {
    const here = this.voice.current();
    if (here) return here;
    const king = this.kingVoice(g);
    if (!king) return null;
    await this.join(king);
    return this.voice.current();
  }

  private modLog(userId: string, name: string, action: string, detail: string | null): void {
    this.d.db
      .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, 'order', ?, 'you')")
      .run(this.d.now(), this.links.personId(userId, name), `${name} (Discord)`, action, detail);
    this.d.activity.add("mod", `${name} on Discord · ${action} on your order`);
  }

  // ── The King's Discord, as the AI sees it ───────────────────────────────────────────────────────────────────────

  /** The server for the King's orders: voice channels and who is in them, text channels, categories, roles, sounds. */
  context(): string | null {
    const g = this.guild();
    if (!g || this.state !== "ready") return null;
    const king = this.ownerId();
    const me = g.members.me;
    const s = this.d.settings.get().discord;
    const nameOf = (m: GuildMember): string =>
      m.id === king ? `${oneLine(m.displayName)} (the King)` : m.id === me?.id ? `${oneLine(m.displayName)} (you)` : `${oneLine(m.displayName)}${m.voice.serverMute ? " (muted)" : ""}${m.voice.serverDeaf ? " (deafened)" : ""}`;
    // Big servers have a hundred voice channels: the ones with people always, then the first ones as Discord shows them.
    const all = [...g.channels.cache.values()].filter((c): c is VoiceBasedChannel => c.isVoiceBased()).sort(byPlace);
    const busy = new Set(all.filter((c) => c.members.size > 0).map((c) => c.id));
    const shown = all.filter((c, i) => busy.has(c.id) || i < Math.max(0, 40 - busy.size));
    const voice = shown.map((c) => {
      const people = [...c.members.values()];
      return `- ${c.name}${c.parent ? ` (in ${c.parent.name})` : ""}: ${people.slice(0, 25).map(nameOf).join(", ") || "empty"}${people.length > 25 ? ` and ${people.length - 25} more` : ""}`;
    });
    if (all.length > shown.length) voice.push(`- …and ${all.length - shown.length} more empty ones`);
    // "(private)": @everyone cannot see it; who can is in its permissions.
    const hidden = (c: GuildBasedChannel): string => ("permissionOverwrites" in c && c.permissionOverwrites.cache.get(g.id)?.deny.has(PermissionFlagsBits.ViewChannel) ? " (private)" : "");
    const text = [...g.channels.cache.values()].filter(isText).sort(byPlace).slice(0, 50).map((c) => `#${c.name}${"parent" in c && c.parent ? ` (in ${c.parent.name})` : ""}${hidden(c)}`);
    const forums = [...g.channels.cache.values()].filter((c) => c.type === ChannelType.GuildForum).sort(byPlace).map((c) => `${c.name}${"parent" in c && c.parent ? ` (in ${c.parent.name})` : ""}${hidden(c)}`);
    const categories = [...g.channels.cache.values()].filter((c) => c.type === ChannelType.GuildCategory).sort(byPlace).map((c) => `${c.name}${hidden(c)}`);
    const rightsOf = (r: DiscordRole) => SHOWN_RIGHTS.filter((p) => r.permissions.has(PermissionFlagsBits[p], false));
    const roles = [...g.roles.cache.values()]
      .filter((r) => r.id !== g.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .slice(0, 40)
      .map((r) => `${r.name}${r.id === me?.roles.highest.id ? " (yours)" : ""}${rightsOf(r).length ? ` [${rightsOf(r).join(", ")}]` : ""}`);
    const everyoneRights = rightsOf(g.roles.everyone);
    const settings = [
      `verification ${GuildVerificationLevel[g.verificationLevel]}`,
      `content filter ${GuildExplicitContentFilter[g.explicitContentFilter]}`,
      `notifications ${GuildDefaultMessageNotifications[g.defaultMessageNotifications]}`,
      `AFK channel ${g.afkChannel?.name ?? "none"} after ${g.afkTimeout} s`,
      `system messages in ${g.systemChannel ? `#${g.systemChannel.name}` : "none"}`,
    ];
    if (Date.now() - this.sounds.at > SOUNDS_MS) void this.loadSounds(false);
    const here = this.voice.current();
    return [
      `DISCORD SERVER "${g.name}" (you: ${here ? `in the voice channel ${here.name}` : "not in a voice channel"}; listening ${s.listen ? "on" : "off"}):`,
      `Voice channels:\n${voice.join("\n") || "(none)"}`,
      `Text channels: ${text.join(", ") || "(none)"}`,
      forums.length ? `Forums: ${forums.join(", ")}` : undefined,
      categories.length ? `Categories: ${categories.join(", ")}` : undefined,
      `Roles, highest first, with their moderator rights: ${roles.join(", ") || "(none)"}${everyoneRights.length ? `; @everyone has [${everyoneRights.join(", ")}]` : ""}`,
      `Settings: ${settings.join(", ")}`,
      this.sounds.list.length ? `Soundboard: ${this.sounds.list.slice(0, 50).map((x) => x.name).join(", ")}` : undefined,
    ]
      .filter(Boolean)
      .join("\n");
  }

  private async loadSounds(force: boolean): Promise<void> {
    const g = this.guild();
    if (!g || !this.client || (!force && this.d.now() - this.sounds.at < SOUNDS_MS)) return;
    this.sounds.at = this.d.now();
    const list: Array<{ id: string; name: string; guildId: string | null }> = [];
    try {
      for (const s of (await g.soundboardSounds.fetch()).values()) if (s.available) list.push({ id: s.soundId, name: s.name, guildId: g.id });
    } catch (err) {
      this.d.log.debug({ err: why(err) }, "Discord: no server soundboard");
    }
    try {
      const defaults = (await this.client.rest.get("/soundboard-default-sounds")) as Array<{ sound_id: string; name: string }>;
      for (const s of defaults) list.push({ id: s.sound_id, name: s.name, guildId: null });
    } catch (err) {
      this.d.log.debug({ err: why(err) }, "Discord: no default sounds");
    }
    this.sounds = { at: this.d.now(), list };
  }

  // ── Text channels ───────────────────────────────────────────────────────────────────────────────────────────────

  private async onMessage(m: Message): Promise<void> {
    if (m.author.bot || m.system || !this.client?.user) return;
    const king = this.ownerId();
    const isKing = m.author.id === king;
    if (!m.inGuild()) {
      // Private messages: only the King's (his orders in private).
      if (isKing) await this.talkText(m, "a private Discord message", true);
      return;
    }
    const g = this.guild();
    if (!g || m.guildId !== g.id) return;
    const name = m.member?.displayName ?? m.author.displayName;
    const person = this.links.personId(m.author.id, name);
    this.remember(m.channelId, `${oneLine(name)}: ${oneLine(m.cleanContent).slice(0, 200)}`);
    this.recent.push({ at: this.d.now(), userId: person, username: name, content: m.content, bot: false });
    if (this.d.settings.get().discord.automod && !isKing && m.member && (await this.moderate(m, m.member, person))) return;
    await this.talkText(m, `the Discord text channel #${"name" in m.channel ? m.channel.name : "?"}`, false);
  }

  /** A message changed after it was sent: banned words count there too. Not an order, and not another message for the flood check. */
  private async onEdit(before: string | null, m: Message): Promise<void> {
    if (before === m.content || m.author.bot || m.system || !m.inGuild() || m.author.id === this.ownerId() || !this.d.settings.get().discord.automod) return;
    const g = this.guild();
    if (!g || m.guildId !== g.id || !m.member) return;
    await this.moderate(m, m.member, this.links.personId(m.author.id, m.member.displayName), new RecentChat());
  }

  private async talkText(m: Message, where: string, direct: boolean): Promise<void> {
    const me = this.client?.user?.id;
    if (!me) return;
    const isKing = m.author.id === this.ownerId();
    const s = this.d.settings.get();
    const folded = foldTr(m.cleanContent);
    const reference = m.reference?.messageId ? await m.fetchReference().catch(() => null) : null;
    const last = this.lastAnswered.get(m.author.id);
    const called =
      direct ||
      m.mentions.users.has(me) ||
      this.d.isNamed(folded) ||
      reference?.author.id === me ||
      (last !== undefined && last.where === m.channelId && this.d.now() - last.at < s.talk.followupSeconds * 1000) ||
      (isKing && this.d.hasPending());
    // Moderators are heard even with answers off: they may call CamelBot to voice.
    if (!called || (!isKing && !s.discord.replies && !(m.member && this.roleOf(m.member) === "moderator"))) return;
    if (m.channel.isSendable()) void m.channel.sendTyping().catch(() => undefined);
    const name = m.member?.displayName ?? m.author.displayName;
    let first = true;
    const answered = await this.d.converse(
      {
        text: m.cleanContent,
        who: { name, memoryId: isKing ? this.d.kingMemoryId() : this.links.personId(m.author.id, name), role: isKing ? "patron" : m.member ? this.roleOf(m.member) : "viewer" },
        where,
        voice: false,
        recent: (this.lines.get(m.channelId) ?? []).slice(0, -1),
        replyingTo: reference ? { name: reference.member?.displayName ?? reference.author.displayName, text: reference.cleanContent } : null,
        channelId: direct ? null : m.channelId,
        messageId: direct ? null : m.id,
        discordUserId: m.author.id,
      },
      async (line) => {
        const content = line.slice(0, 2000);
        if (first) await m.reply({ content, allowedMentions: { repliedUser: false, parse: [] } });
        else if (m.channel.isSendable()) await m.channel.send({ content, allowedMentions: { parse: [] } });
        first = false;
        this.remember(m.channelId, `${s.bot.name}: ${line}`);
      },
    );
    if (answered) this.lastAnswered.set(m.author.id, { at: this.d.now(), where: m.channelId });
  }

  /** What CamelBot's role names this member as (moderators and subs are treated as on Kick). */
  private roleOf(m: GuildMember): Role {
    if (m.permissions.has(PermissionFlagsBits.Administrator) || m.permissions.has(PermissionFlagsBits.ManageMessages) || m.permissions.has(PermissionFlagsBits.ModerateMembers)) return "moderator";
    const sub = this.d.settings.get().discord.subRoleId;
    return sub && m.roles.cache.has(sub) ? "subscriber" : "viewer";
  }

  /** The Kick rules in a text channel. True when the message was removed. */
  private async moderate(m: Message, member: GuildMember, person: number, recent = this.recent): Promise<boolean> {
    const role = this.roleOf(member);
    if (role === "moderator") return false;
    const name = member.displayName;
    const verdict = this.d.moderator.judge(
      { message_id: m.id, broadcaster: { user_id: 0, username: "" }, sender: { user_id: person, username: name, identity: null }, content: m.content },
      role,
      recent,
      // Links are fine on Discord (clips, videos); banned words, spam and floods are not.
      { links: false },
    );
    if (!verdict) return false;
    this.d.moderator.strike(person, verdict);
    const worked = (what: string, run: Promise<unknown>) =>
      run.then(
        () => true,
        (err: Error) => (this.d.log.warn({ err: err.message }, `Discord: could not ${what}`), false),
      );
    const deleted = await worked("delete a message", m.delete());
    const timedOut = verdict.minutes > 0 && member.moderatable && (await worked("time someone out", member.timeout(verdict.minutes * 60_000, `CamelBot: ${verdict.kind}`)));
    const done = whatHappened(verdict, deleted, timedOut, "Discord");
    this.d.db
      .prepare("INSERT INTO mod_log (at, user_id, username, action, reason, detail, by) VALUES (?, ?, ?, ?, ?, ?, 'auto')")
      .run(this.d.now(), person, `${name} (Discord)`, done.log, verdict.kind, m.content.slice(0, 300));
    this.d.activity.add("mod", `${name} on Discord · ${WHY[verdict.kind]} · ${done.shown}`, {
      Message: verdict.kind === "slur" || verdict.kind === "threat" ? "[hidden: matched a banned word]" : m.content.slice(0, 300),
    });
    if (done.say && m.channel.isSendable()) {
      await m.channel.send({ content: warning(name, done.say).replace(`@${name}`, `<@${m.author.id}>`), allowedMentions: { users: [m.author.id] } }).catch(() => undefined);
    }
    return true;
  }

  /** The last lines in a channel (or "voice"), for the AI. */
  private remember(where: string, line: string): void {
    const list = this.lines.get(where) ?? [];
    list.push(line);
    if (list.length > 20) list.splice(0, list.length - 20);
    this.lines.set(where, list);
  }

  // ── /link and Kick subs ─────────────────────────────────────────────────────────────────────────────────────────

  private async onInteraction(i: Interaction): Promise<void> {
    if (await this.testers.handle(i)) return;
    if (!i.isChatInputCommand() || i.commandName !== "link") return;
    const name = (i.member && "displayName" in i.member ? i.member.displayName : null) ?? i.user.displayName;
    const code = this.links.newCode(i.user.id, name);
    const link = this.links.of(i.user.id);
    const text = [link ? this.post("discord.link.current", { kick: link.kickUsername }) : "", this.post("discord.link.code", { code, link: this.d.kick().link })].filter(Boolean).join(" ");
    await i.reply({ content: text, flags: MessageFlags.Ephemeral });
  }

  /** "!link 123456" in Kick chat: links the Kick account to the Discord one that got the code. The Discord name, or null. */
  redeem(code: string, kick: { userId: number; username: string }): string | null {
    const c = this.links.redeem(code);
    if (!c) return null;
    // The Kick account was linked to another Discord account before: that one loses the sub role with the link.
    const before = this.links.byKick(kick.userId);
    if (before && before.discordId !== c.discordId) this.unlink(before.discordId);
    this.links.link(c.discordId, c.name, kick.userId, kick.username);
    this.d.activity.add("system", `${kick.username} linked their Kick account to ${c.name} on Discord`);
    void this.syncRole(kick.userId);
    this.d.changed();
    return c.name;
  }

  unlink(discordId: string): boolean {
    const link = this.links.unlink(discordId);
    if (!link) return false;
    // Written down first: when Discord refuses or is not connected now, the hourly look takes the role back.
    if (this.d.settings.get().discord.subRoleId) this.setTakeBack([...this.takeBack(), discordId]);
    void this.takeBackRoles();
    this.d.changed();
    return true;
  }

  /** People who unlinked and may still have the sub role (their Discord ids). */
  private takeBack(): string[] {
    try {
      return JSON.parse(kvGet(this.d.db, TAKE_BACK_KEY) ?? "[]") as string[];
    } catch {
      return [];
    }
  }

  private setTakeBack(ids: string[]): void {
    kvSet(this.d.db, TAKE_BACK_KEY, ids.length ? JSON.stringify([...new Set(ids)]) : null, this.d.now());
  }

  private async takeBackRoles(): Promise<void> {
    if (!this.takeBack().length) return;
    const g = this.guild();
    const role = g ? this.subRole(g)?.id : undefined;
    if (!g || !role) return;
    for (const id of this.takeBack()) {
      try {
        // Linked again meanwhile: the role follows that link.
        if (!this.links.of(id)) {
          const member = g.members.cache.get(id) ?? (await g.members.fetch(id));
          if (member.roles.cache.has(role)) await member.roles.remove(role, "Kick account unlinked");
        }
      } catch (err) {
        if ((err as { code?: unknown }).code !== RESTJSONErrorCodes.UnknownMember) {
          this.d.log.warn({ err: why(err) }, "Discord: could not take the sub role back, trying again later");
          continue;
        }
      }
      this.setTakeBack(this.takeBack().filter((x) => x !== id));
    }
  }

  /** A Kick chat message: the sub badge shows whether the person still subscribes. */
  kickChat(userId: number, username: string, badges: KickBadge[]): void {
    if (this.links.sawChat(userId, username, badges.some((b) => b.type === "subscriber")) && this.links.byKick(userId)) void this.syncRole(userId);
  }

  /** A Kick sub, renewal or gifted sub (until = when it ends, ms; 0 when unknown). */
  kickSub(userId: number, username: string, until: number): void {
    this.links.subEvent(userId, username, until);
    if (this.links.byKick(userId)) void this.syncRole(userId);
  }

  /** Why a role cannot be the sub role: it carries moderator rights, or it is at or above CamelBot's own role. */
  private subRoleProblem(r: DiscordRole): { mod: boolean; tooHigh: boolean } {
    const me = r.guild.members.me;
    return { mod: MOD_RIGHTS.some((p) => r.permissions.has(p, false)), tooHigh: Boolean(me && r.position >= me.roles.highest.position) };
  }

  /** The picked sub role, when CamelBot may give and take it. */
  private subRole(g: Guild): DiscordRole | null {
    const role = g.roles.cache.get(this.d.settings.get().discord.subRoleId);
    if (!role) return null;
    const p = this.subRoleProblem(role);
    return p.mod || p.tooHigh ? null : role;
  }

  /** Gives or takes the sub role of one linked person. */
  async syncRole(kickUserId: number): Promise<void> {
    const g = this.guild();
    const roleId = g ? this.subRole(g)?.id : undefined;
    const link = this.links.byKick(kickUserId);
    if (!roleId || !g || !link) return;
    const member = g.members.cache.get(link.discordId) ?? (await g.members.fetch(link.discordId).catch(() => null));
    if (!member) return;
    const sub = this.links.isSub(kickUserId);
    const has = member.roles.cache.has(roleId);
    try {
      if (sub && !has) {
        await member.roles.add(roleId, "Kick sub (linked account)");
        this.d.activity.add("system", `Discord: ${member.displayName} got the sub role (${link.kickUsername} subscribes on Kick)`);
      } else if (!sub && has) {
        await member.roles.remove(roleId, "Kick sub ended");
        this.d.activity.add("system", `Discord: ${member.displayName} lost the sub role (${link.kickUsername}'s Kick sub ended)`);
      }
    } catch (err) {
      this.d.log.warn({ err: why(err) }, "Discord: could not change the sub role");
    }
  }

  async syncAllRoles(): Promise<void> {
    await this.takeBackRoles();
    for (const link of this.links.all()) await this.syncRole(link.kickUserId);
  }

  /** Makes the sub role ("Kick Sub" in the chat language, Kick green) and picks it. */
  async createSubRole(): Promise<{ id: string; name: string }> {
    const g = this.guild();
    if (!g) throw new Error("CamelBot is not on your server yet.");
    const role = await g.roles.create({ name: this.post("discord.subRole"), colors: { primaryColor: "#53FC18" }, hoist: true, reason: "CamelBot: the Kick sub role" });
    this.d.settings.update("discord", { subRoleId: role.id });
    void this.syncAllRoles();
    return { id: role.id, name: role.name };
  }

  /** A Kick sub, renewal or gifted subs, thanked in the picked channel too (no AI; one fixed line). */
  async kickThanks(kind: "sub" | "renewal" | "gift", who: string, amount: number): Promise<void> {
    const s = this.d.settings.get().discord.thanks;
    const g = this.guild();
    const c = s.enabled && s.channelId ? g?.channels.cache.get(s.channelId) : undefined;
    if (!c?.isSendable()) return;
    const line =
      kind === "gift"
        ? this.post(amount === 1 ? "discord.thanks.gift1" : "discord.thanks.gift", { who, count: amount })
        : kind === "renewal" && amount > 1
          ? this.post("discord.thanks.renewal", { who, months: amount })
          : this.post("discord.thanks.sub", { who });
    await c.send({ content: line, allowedMentions: { parse: [] } });
  }

  // ── Live notification ───────────────────────────────────────────────────────────────────────────────────────────

  /** A live message that failed, or came while Discord was away: tried again while the stream is still new. */
  private retryLive(): void {
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null;
    if (this.pendingLive === null) return;
    if (this.d.now() - this.pendingLive >= LIVE_NEWS_MS || this.d.kick().live === false) {
      this.pendingLive = null;
      return;
    }
    void this.wentLive().catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord live message not posted"));
  }

  /**
   * The stream went live: the message in the chosen channel (once per stream; `test` sends it anyway). One that failed
   * is tried again every minute for a quarter of an hour, while the stream is on.
   */
  async wentLive(test = false): Promise<void> {
    const n = this.d.settings.get().discord.notify;
    const g = this.guild();
    const now = this.d.now();
    // When this news began: kept over the tries, so they end a quarter of an hour after the stream started.
    const since = this.pendingLive !== null && now - this.pendingLive < LIVE_NEWS_MS ? this.pendingLive : now;
    if (!g || !n.channelId || (!n.enabled && !test)) {
      if (test) throw new Error(!g ? "CamelBot is not on your server yet." : "Pick the channel first.");
      this.pendingLive = !g && n.enabled && n.channelId ? since : null;
      return;
    }
    if (test) return this.postLive(g, true);
    const last = kvGet(this.d.db, LIVE_KEY);
    if (last && now - Number(last) < LIVE_NEWS_MS) return;
    // Marked before the post, so a second call meanwhile does not post it too; unmarked when it failed.
    kvSet(this.d.db, LIVE_KEY, String(now), now);
    try {
      await this.postLive(g, false, `live-${since}`);
      this.pendingLive = null;
    } catch (err) {
      kvSet(this.d.db, LIVE_KEY, last, now);
      this.pendingLive = since;
      if (this.liveTimer) clearTimeout(this.liveTimer);
      this.liveTimer = setTimeout(() => this.retryLive(), 60_000);
      this.liveTimer.unref();
      throw err;
    }
  }

  private async postLive(g: Guild, test: boolean, nonce?: string): Promise<void> {
    const n = this.d.settings.get().discord.notify;
    const c = g.channels.cache.get(n.channelId);
    if (!c?.isSendable()) throw new Error("That channel is gone or CamelBot cannot write there.");
    const k = this.d.kick();
    const vars = { name: k.name, title: k.title, category: k.category, link: k.link };
    const text = fill(n.text.trim() || this.post("discord.live", vars), vars);
    const mention = n.mention === "everyone" ? "@everyone" : n.mention === "here" ? "@here" : n.mention ? `<@&${n.mention}>` : "";
    await c.send({
      content: [mention, text].filter(Boolean).join(" ").slice(0, 2000),
      embeds: [{ title: (k.title || k.name).slice(0, 256), url: k.link, ...(k.category ? { description: k.category } : {}), color: 0x53fc18 }],
      // A test shows the ping but pings nobody (else "Send a test" would call the whole server).
      allowedMentions: test
        ? { parse: [] }
        : { parse: n.mention === "everyone" || n.mention === "here" ? ["everyone"] : [], roles: /^\d+$/.test(n.mention) ? [n.mention] : [] },
      // Should a try that looked failed have arrived after all, Discord drops the second copy (no second ping).
      ...(nonce ? { nonce, enforceNonce: true } : {}),
    });
    this.d.activity.add("system", `Discord: ${test ? "test " : ""}live message posted in #${"name" in c ? c.name : "?"}`);
  }

  // ── Voice ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Joins a voice channel; sent there (an order, Join) it follows the King again, following him it keeps "stay". */
  async join(channel: VoiceBasedChannel, why: "sent" | "follow" = "sent"): Promise<void> {
    if (why === "sent") this.stay = false;
    const was = this.voice.current()?.id;
    await this.voice.join(channel);
    if (was === channel.id) return;
    this.d.activity.add("system", `Discord: CamelBot ${why === "follow" ? "followed you to" : "joined"} the voice channel ${channel.name}`);
    // Everyone there is told it listens (and how to talk to it), once in a while per channel.
    const now = this.d.now();
    if (this.d.settings.get().discord.listen && channel.isSendable() && now - (this.noted.get(channel.id) ?? -Infinity) > NOTE_MS) {
      this.noted.set(channel.id, now);
      await channel.send({ content: this.post("discord.listening", { bot: this.d.settings.get().bot.name }), allowedMentions: { parse: [] } }).catch(() => undefined);
    }
    this.checkAlone();
  }

  /** The panel's Join: a voice channel by id, or the King's. */
  async joinById(channelId: string | null): Promise<void> {
    const g = this.guild();
    if (!g) throw new Error("CamelBot is not on your server yet.");
    const c = channelId ? g.channels.cache.get(channelId) : this.kingVoice(g);
    if (!c?.isVoiceBased()) throw new Error(channelId ? "That voice channel is gone." : "You are not in a voice channel.");
    await this.join(c);
  }

  leave(): void {
    const was = this.voice.current();
    this.stay = false;
    this.voice.leave();
    if (was) this.d.activity.add("system", `Discord: CamelBot left the voice channel ${was.name}`);
  }

  private listensTo(userId: string): boolean {
    const s = this.d.settings.get().discord;
    if (!s.listen || userId === this.client?.user?.id || !this.d.stt.provider()) return false;
    // Other bots (music, readers) are not people talking.
    if (this.guild()?.members.cache.get(userId)?.user.bot) return false;
    return s.listenTo === "everyone" || userId === this.ownerId();
  }

  /** One piece of someone's speech: to text, and CamelBot answers when they said its name (or went on talking to it). */
  private async heard(clip: HeardClip): Promise<void> {
    const g = this.guild();
    const here = this.voice.current();
    if (!g || !here) return;
    const speech = discordToSpeech(clip.pcm);
    if (loudness(speech) < QUIET) return;
    const s = this.d.settings.get();
    const isKing = clip.userId === this.ownerId();
    const named = (said: string) => heardName(said, s.bot.name) || this.d.isNamed(foldTr(said));
    let text: string;
    try {
      text = await this.d.stt.transcribe(wav(speech), discordSeconds(clip.pcm.length), { prompt: [s.bot.name, ownerWords(s.bot).address].join(", "), priority: isKing, keep: named });
    } catch (err) {
      this.notHearing(`CamelBot cannot hear anyone in voice: ${why(err)}`);
      throw err;
    }
    if (this.d.stt.trouble) this.notHearing(`Groq does not work, Gemini listens instead: ${this.d.stt.trouble}`);
    else if (text) this.deaf = false;
    if (!text) return;
    const member = g.members.cache.get(clip.userId);
    const name = member?.displayName ?? "someone";
    this.remember("voice", `${oneLine(name)}: ${oneLine(text)}`);
    const last = this.lastAnswered.get(clip.userId);
    const called =
      named(text) ||
      // The time to go on without its name counts from when it stopped talking, not from when the answer was ready.
      (last !== undefined && last.where === "voice" && Date.now() - Math.max(this.voice.quietSince(), last.at) < s.discord.followupSeconds * 1000) ||
      (isKing && this.d.hasPending());
    if (!called || (!isKing && !s.discord.replies && !(member && this.roleOf(member) === "moderator"))) return;
    // The King talking to it while it speaks stops it: it listens (it heard him all along).
    if (isKing) this.voice.hush();
    const answered = await this.d.converse(
      {
        text,
        who: { name, memoryId: isKing ? this.d.kingMemoryId() : this.links.personId(clip.userId, name), role: isKing ? "patron" : member ? this.roleOf(member) : "viewer" },
        where: `Discord voice (the voice channel ${here.name})`,
        voice: true,
        recent: (this.lines.get("voice") ?? []).slice(0, -1),
        channelId: null,
        discordUserId: clip.userId,
        write: async (text) => {
          if (here.isSendable()) await here.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } });
        },
      },
      async (line) => {
        this.remember("voice", `${s.bot.name}: ${line}`);
        await this.aloud(line, here);
      },
    );
    if (answered) this.lastAnswered.set(clip.userId, { at: this.d.now(), where: "voice" });
  }

  /** Speech to text fails: one line in Activity per outage, not one per sentence. */
  private notHearing(text: string): void {
    const now = this.d.now();
    if (this.deaf || now - this.deafToldAt < DEAF_TOLD_MS) return;
    this.deaf = true;
    this.deafToldAt = now;
    this.d.activity.add("error", "Discord voice: speech to text failed", { Error: text });
  }

  /** Says a line in the voice channel; without a voice it is written in the channel's chat instead. */
  private async aloud(line: string, channel: VoiceBasedChannel): Promise<void> {
    const pcm = await this.d.speak(line).catch((err: Error) => {
      this.d.log.warn({ err: err.message }, "Discord: could not speak");
      return null;
    });
    if (pcm) this.voice.say(monoToDiscord(pcm));
    else if (channel.isSendable()) await channel.send({ content: line.slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => undefined);
  }

  private onVoiceState(before: VoiceState, after: VoiceState): void {
    const me = this.client?.user?.id;
    if (after.id === me) {
      if (after.channel && this.voice.current()) this.voice.moved(after.channel);
      else if (!after.channel && this.voice.current()) this.voice.leave();
    }
    if (before.channelId !== after.channelId) this.d.changed();
    if (after.id === this.ownerId() && before.channelId !== after.channelId) this.kingMoved(before, after);
    this.checkAlone();
  }

  /** The King went to another voice channel: CamelBot comes along if it was with him (unless told to stay). */
  private kingMoved(before: VoiceState, after: VoiceState): void {
    if (before.channelId) this.kingWasIn = [before.channelId, ...this.kingWasIn.filter((id) => id !== before.channelId)].slice(0, 5);
    const here = this.voice.current();
    const to = after.channel;
    if (this.stay || !here || !to || before.channelId !== here.id || to.guild.id !== this.guild()?.id) return;
    // Not into the AFK channel or a stage (where a bot only listens).
    if (to.type !== ChannelType.GuildVoice || to.id === to.guild.afkChannelId) return;
    void this.join(to, "follow").catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord: could not follow the King"));
  }

  /** CamelBot leaves a voice channel it has been alone in for a few minutes. */
  private checkAlone(): void {
    const here = this.voice.current();
    const alone = here ? ![...here.members.values()].some((m) => !m.user.bot) : false;
    if (!alone) {
      if (this.aloneTimer) clearTimeout(this.aloneTimer);
      this.aloneTimer = null;
      return;
    }
    if (this.aloneTimer) return;
    this.aloneTimer = setTimeout(() => {
      this.aloneTimer = null;
      const still = this.voice.current();
      if (still && ![...still.members.values()].some((m) => !m.user.bot)) this.leave();
    }, ALONE_MS);
  }
}
