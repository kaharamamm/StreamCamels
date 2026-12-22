import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { kvSet } from "../db/kv.js";
import { ALERT_PLACES, designSchema, MEDIA_FILE } from "../overlays/designs.js";
import { CURRENCIES } from "../util/money.js";
import type { SecretBox } from "../util/secretBox.js";

/** The PC's own time zone: a new install's default. */
export function pcTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** Every date and hour CamelBot shows is worked out with the zone, and an unknown name makes that throw. */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone !== "";
  } catch {
    return false;
  }
}

const role = z.enum(["viewer", "subscriber", "og", "vip", "moderator", "patron"]);
const effort = z.enum(["low", "medium", "high"]);

/**
 * Everything the patron can change in the panel. Each group is stored as one JSON row and validated on the way in
 * and out; a missing or broken group falls back to these defaults. Defaults are the owner's decisions so far.
 */
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/**
 * One scene screen's own look (owner, 14 Dec 2026, approved design page): its background and which parts show. The
 * defaults are the screens as they were: Starting soon without the song, Be right back without the goal bar.
 */
export const SCENE_BACKGROUNDS = ["design", "color", "picture", "video"] as const;
export const COUNTDOWN_SIZES = ["s", "m", "l", "off"] as const;
const sceneLook = z.object({
  /** The design's own (its room, or plain), one colour, or the streamer's picture or video (in alert-media). */
  background: z.enum(SCENE_BACKGROUNDS).default("design"),
  color: hexColor.default("#0d0f12"),
  file: z.string().regex(MEDIA_FILE).nullable().default(null),
  /** How much darker a picture or video is drawn, so the words stay readable: 0…90 %. */
  darken: z.number().int().min(0).max(90).default(40),
  /** The countdown's size, or none (the scene still switches when it ends). */
  countdown: z.enum(COUNTDOWN_SIZES).default("l"),
  nowPlaying: z.boolean().default(true),
  goal: z.boolean().default(true),
  chat: z.boolean().default(true),
  /** The latest follower and sub. */
  latest: z.boolean().default(true),
  /** The bottom line (channel and the commands line). */
  footer: z.boolean().default(true),
});
export type SceneLook = z.infer<typeof sceneLook>;

/**
 * Global shortcuts (owner, 14 Dec 2026, approved design page): keys that work in every program while the desktop app
 * runs, so a spare key the game never uses can switch scenes. None are set at the start.
 */
export const SHORTCUT_ACTIONS = ["scene", "back", "brb", "mute", "source", "record", "replay", "marker", "songSkip", "songPause", "alertSkip", "alertPause", "alertReplay"] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];
/** An Electron accelerator as the panel writes it: modifiers, then one key ("Ctrl+Alt+M", "num1", "F13"). */
export const SHORTCUT_KEY = /^((Ctrl|Alt|Shift|Super)\+){0,4}([A-Za-z0-9]{1,20}|[-=[\];',./\\`])$/;
const shortcutSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{1,16}$/),
  /** Empty: not set yet. */
  key: z.union([z.literal(""), z.string().regex(SHORTCUT_KEY)]).default(""),
  action: z.enum(SHORTCUT_ACTIONS),
  /** The scene, audio source or source it works on (scene, brb, mute, source). */
  target: z.string().trim().max(200).default(""),
});
export type Shortcut = z.infer<typeof shortcutSchema>;
/** What a paid message may do, from what price in the King's currency (bot.currency) and in KICKs. */
const paidRule = (enabled: boolean, min: number, minKicks: number) =>
  z
    .object({
      enabled: z.boolean().default(enabled),
      min: z.number().min(0.01).max(1_000_000_000).default(min),
      minKicks: z.number().int().min(1).max(1_000_000).default(minKicks),
    })
    .prefault({});
const rewardCost = z.number().int().min(1).max(10_000_000);
/** What viewers see on Kick for one of CamelBot's rewards; empty = CamelBot's own wording. Kick: title ≤ 50, description ≤ 200. */
const rewardLook = {
  title: z.string().trim().max(50).optional(),
  description: z.string().trim().max(200).optional(),
  color: hexColor.optional(),
  paused: z.boolean().optional(),
};

export const settingsSchema = z.object({
  talk: z
    .object({
      /** Who besides the patron gets AI replies: only while live (owner's rule), always, or never. */
      viewers: z.enum(["live", "always", "never"]).default("live"),
      welcomes: z.boolean().default(true),
      commandsOffline: z.boolean().default(true),
      moderationOffline: z.boolean().default(true),
      /** Master switch for AI replies to anyone but the patron. */
      aiReplies: z.boolean().default(true),
      followupSeconds: z.number().int().min(0).max(600).default(20),
      /**
       * Extra words that wake CamelBot, besides its own name (which always works). who: anyone, or only the patron;
       * start: only at the start of the message. Matched as a whole word, ignoring case and Turkish letters.
       */
      wakeWords: z
        .preprocess(
          // Blank rows from the panel's "+ Add a word" are dropped, not an error.
          (v) => (Array.isArray(v) ? v.filter((w) => !(w && typeof w === "object" && typeof (w as { word?: unknown }).word === "string" && !(w as { word: string }).word.trim())) : v),
          z.array(z.object({ word: z.string().trim().min(2).max(30), who: z.enum(["anyone", "patron"]).default("anyone"), start: z.boolean().default(false) })).max(20),
        )
        .default([]),
    })
    .prefault({}),
  repeat: z
    .object({
      times: z.number().int().min(2).max(20).default(3),
      windowMinutes: z.number().int().min(1).max(240).default(15),
      similarity: z.enum(["near", "reworded"]).default("near"),
      steps: z
        .array(z.object({ action: z.enum(["warn", "timeout", "ban"]), minutes: z.number().int().min(1).max(10080).optional() }))
        .min(1)
        .max(6)
        .default([{ action: "warn" }, { action: "timeout", minutes: 10 }, { action: "ban" }]),
      strikeHours: z.number().int().min(1).max(720).default(24),
    })
    .prefault({}),
  moderation: z
    .object({
      linksFrom: role.default("subscriber"),
      spamRepeats: z.number().int().min(2).max(20).default(3),
      spamSeconds: z.number().int().min(5).max(600).default(30),
      floodMessages: z.number().int().min(3).max(50).default(7),
      floodSeconds: z.number().int().min(3).max(120).default(10),
      /** Minutes per strike for links, spam and floods; 0 = delete and warn only. */
      ladder: z.array(z.number().int().min(0).max(10080)).min(1).max(8).default([0, 1, 10, 60]),
      slurMinutes: z.number().int().min(1).max(10080).default(10),
      slurRepeatMinutes: z.number().int().min(1).max(10080).default(1440),
    })
    .prefault({}),
  ai: z
    .object({
      model: z.string().min(1).default("claude-opus-5-6"),
      chatEffort: effort.default("low"),
      orderEffort: effort.default("medium"),
      /** null = no daily limit (owner's choice). */
      dailyLimitUsd: z.number().min(0).nullable().default(null),
      geminiModel: z.string().min(1).default("gemini-3.5-flash-lite"),
      /** Let Claude search the web when its own knowledge lacks an answer (owner: yes, no cap). */
      webSearch: z.boolean().default(true),
    })
    .prefault({}),
  bot: z
    .object({
      name: z.string().trim().min(1).max(40).default("CamelBot"),
      /**
       * The language CamelBot chats in (owner, 6 Dec 2026: any language; Turkish and English written by hand, any
       * other translated from English by the AI and editable in the panel). A language tag: "tr", "en", "de", "pt-BR".
       * English for a new install; an install from before keeps Turkish (migration 15).
       */
      language: z
        .string()
        .trim()
        .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/, "a language code such as en, tr or pt-BR")
        .default("en"),
      timezone: z
        .string()
        .trim()
        .refine(isTimeZone, { error: (i) => `"${String(i.input).slice(0, 40)}" is not a time zone. Pick one from the list, such as Europe/Istanbul or America/New_York.` })
        .default(pcTimeZone()),
      /**
       * The currency money shows in (Earnings, donations, prices, chat), dollars unless the King picks another (owner,
       * 6 Dec 2026). Changing it converts the donation prices at the day's rate (PATCH /api/settings/bot).
       */
      currency: z.enum(CURRENCIES).default("USD"),
      /** For !weather without a city; empty = it asks which city. */
      weatherCity: z.string().trim().max(80).default(""),
      /**
       * How CamelBot addresses the streamer ("Kralım") and calls him to others ("Kral"). Empty = the chat language's
       * own words ("boss" / "the boss" in English): see ownerWords().
       */
      ownerAddress: z.string().trim().max(30).default(""),
      ownerTitle: z.string().trim().max(30).default(""),
      /** How CamelBot's character talks about the streamer: he or she (owner, 7 Dec 2026; no other choice). */
      pronoun: z.enum(["he", "she"]).default("he"),
      /**
       * Who the streamer is and what the channel is about, in his words, for the AI character ("A Dota 2 streamer from
       * Ankara…"). Empty = the character knows only what Kick and the stream show.
       */
      about: z.string().trim().max(400).default(""),
      /** Extra lines added to the character; the core character stays fixed. */
      characterNotes: z.string().max(2000).default(""),
    })
    .prefault({}),
  obs: z
    .object({
      enabled: z.boolean().default(true),
      host: z.string().trim().min(1).default("127.0.0.1"),
      port: z.number().int().min(1).max(65535).default(4455),
      /** Open OBS (minimized to the tray) when StreamCamels starts; OBS closed later stays closed (owner, 7 Dec 2026). */
      autoStart: z.boolean().default(true),
      /**
       * While live, lower the bitrate when the line struggles and raise it again when it settles (owner, 6 Dec 2026).
       * Needs CamelBot's OBS script (obs/camelbot-bitrate.lua) loaded in OBS.
       */
      autoBitrate: z.boolean().default(true),
      /** The automatic lowering never goes under this many kbps, so the stream does not turn blurry. */
      bitrateFloor: z.number().int().min(1000).max(8000).default(3500),
      /**
       * How often the panel's live OBS picture (Overview, Stream) refreshes. Each picture is a screenshot OBS makes
       * while it streams, so slower is lighter (12 Dec 2026: Stream used to ask twice a second).
       */
      preview: z.enum(["smooth", "normal", "slow", "scene"]).default("normal"),
    })
    .prefault({}),
  dota: z
    .object({
      enabled: z.boolean().default(true),
      /** The streamer's own Dota accounts. The one logged in is detected from Dota's game data. */
      accounts: z.array(z.object({ id: z.number().int().positive(), name: z.string().trim().min(1).max(24) })).max(10).default([]),
      /** People the streamer plays with, shown as "NAME (nickname)". */
      friends: z
        .array(z.object({ id: z.number().int().positive(), name: z.string().trim().min(1).max(24), nickname: z.string().trim().max(24).default("") }))
        .max(30)
        .default([]),
      /** Say which account (e.g. "SMURF") in chat answers. */
      showAccountName: z.boolean().default(true),
      /** Chat reactions to the game: none, free pre-written lines, big moments by Claude + lines for the rest, or all Claude. */
      reactions: z.enum(["off", "lines", "mix", "ai"]).default("mix"),
      reactOnlyLive: z.boolean().default(true),
      /** Seconds between small reactions; big moments always go. */
      smallGapSeconds: z.number().int().min(0).max(600).default(60),
      /** Dota's folder (…/dota 2 beta/game/dota); empty = found automatically. */
      gamePath: z.string().trim().default(""),
    })
    .prefault({}),
  stream: z
    .object({
      /** Thanks in chat: off, ready lines, mix (Claude for subs, gifts and KICKs; lines for follows), or all Claude. */
      thanks: z.enum(["off", "lines", "mix", "ai"]).default("mix"),
      thankFollows: z.boolean().default(true),
      thankSubs: z.boolean().default(true),
      thankGifts: z.boolean().default(true),
      thankKicks: z.boolean().default(true),
      thanksOnlyLive: z.boolean().default(true),
      thankDonations: z.boolean().default(true),
      /** Post a recap of the stream in chat when it ends (it is kept in the panel either way). */
      recap: z.boolean().default(true),
    })
    .prefault({}),
  songs: z
    .object({
      enabled: z.boolean().default(true),
      /** Who may request with !sr (channel-point song requests are open to everyone who pays). */
      who: role.default("viewer"),
      onlyLive: z.boolean().default(true),
      maxMinutes: z.number().int().min(1).max(30).default(8),
      /** Songs one person may have waiting at once (mods and the King are not limited). */
      perUser: z.number().int().min(1).max(10).default(2),
      queueMax: z.number().int().min(1).max(200).default(30),
      /** basic: YouTube's age limit and a word list; ai: Claude also checks each song (≈ $0.002). */
      safety: z.enum(["basic", "ai"]).default("ai"),
      /** 0…100, the player's volume. */
      volume: z.number().int().min(0).max(100).default(40),
      /** Show the now-playing card (video, title, who asked) on stream; off = sound only. */
      showCard: z.boolean().default(true),
    })
    .prefault({}),
  /** Channel-point rewards CamelBot creates on Kick and runs. All off until the King switches them on. */
  rewards: z
    .object({
      ask: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(300) }).prefault({}),
      hero: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(1000) }).prefault({}),
      song: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(200) }).prefault({}),
      /** Reads the message aloud with CamelBot's current voice (off until CamelBot has a voice: Bot Voice screen). */
      tts: z
        .object({
          ...rewardLook,
          enabled: z.boolean().default(false),
          cost: rewardCost.default(500),
          /** The ElevenLabs model for everything CamelBot says (Settings → Voice). Flash costs half as much per character (owner, 20 Dec 2026). */
          model: z.string().trim().min(1).default("eleven_flash_v2_5"),
          maxChars: z.number().int().min(20).max(500).default(200),
        })
        .prefault({}),
      /** Switches CamelBot's voice to one from the voice menu. */
      voice: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(2000) }).prefault({}),
      /** Plays a sound from CamelBot's library (Sounds screen) on stream. */
      sound: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(300) }).prefault({}),
      /** Plays a video from CamelBot's library (Videos screen) full screen on stream. */
      video: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(600) }).prefault({}),
      /** Media share: the viewer pastes a YouTube link; it plays after the King approves it (points back if not). */
      share: z.object({ ...rewardLook, enabled: z.boolean().default(false), cost: rewardCost.default(2000) }).prefault({}),
      /**
       * The King's own rewards (Channel points → New reward): "manual" waits for him to mark it done or give the
       * points back; "say" has CamelBot say a line in chat ({user}, {input}) and is done.
       */
      custom: z
        .array(
          z.object({
            id: z.string().regex(/^c[0-9a-z]{1,12}$/),
            title: z.string().trim().min(1).max(50),
            description: z.string().trim().max(200).default(""),
            color: hexColor.default("#97a1ae"),
            cost: rewardCost,
            input: z.boolean().default(false),
            action: z.enum(["manual", "say", "effect"]).default("manual"),
            text: z.string().trim().max(300).default(""),
            /** "effect": what happens in OBS for a few seconds (src/obs/effects.ts). */
            effect: z
              .object({
                kind: z.enum(["scene", "source", "filter", "shake", "zoom"]).default("shake"),
                /** The scene (kind "scene") or source (the rest) it acts on. */
                target: z.string().max(200).default(""),
                filter: z.string().max(200).default(""),
                seconds: z.number().int().min(1).max(60).default(5),
              })
              .prefault({}),
            enabled: z.boolean().default(true),
            paused: z.boolean().default(false),
          }),
        )
        .max(30)
        .default([]),
    })
    .prefault({}),
  /** CamelBot's voices: its own default and the menu viewers can switch it to (owner's design, 3 Dec 2026). */
  voice: z
    .object({
      /**
       * CamelBot's own voice (ElevenLabs voice ids), designed with the King on the Bot Voice screen. Every voice has two
       * sides (owner, 3 Dec 2026): defaultId speaks Turkish (or everything, while only an English side is kept, then
       * it equals defaultEnId) and defaultEnId speaks English ("" = defaultId speaks English too).
       */
      defaultId: z.string().trim().default(""),
      defaultEnId: z.string().trim().default(""),
      defaultName: z.string().trim().min(1).max(24).default("CamelBot"),
      /** Voices viewers may switch to: the name they type, its Turkish and English sides (as above), what it is. */
      menu: z
        .array(
          z.object({
            name: z.string().trim().min(2).max(24),
            voiceId: z.string().trim().min(1),
            enVoiceId: z.string().trim().default(""),
            description: z.string().max(400).default(""),
          }),
        )
        .max(12)
        .default([]),
      /** A switched voice holds at least this long; paid switches meanwhile wait their turn. You and mods can always change it. */
      holdMinutes: z.number().int().min(0).max(120).default(5),
      resetAtStreamEnd: z.boolean().default(true),
      /** Say the change aloud in the new voice ("Sesim artık …"). */
      announce: z.boolean().default(true),
      /** A new sub or gifted subs give that person one switch with !sesdeğiştir, for a few minutes. */
      subsGrant: z.boolean().default(true),
      subGrantMinutes: z.number().int().min(1).max(60).default(5),
      /**
       * ElevenLabs characters CamelBot may use a month for what it reads aloud on its own (channel-point and donation
       * read-aloud, voice-change lines, Discord talk when it uses ElevenLabs). Past it they stop until the next month
       * (points and donations go back as failed). 0 = never (owner, 20 Dec 2026: "we can't just spend a lot").
       */
      monthlyChars: z.number().int().min(0).max(10_000_000).default(30_000),
      /** Talk in Discord voice: the free voice on this PC (owner, 20 Dec 2026) or CamelBot's ElevenLabs voice. */
      discordVoice: z.enum(["free", "elevenlabs"]).default("free"),
      /** The free voice (Piper, on this PC) for each language: its id in src/voice/piper.ts. */
      free: z.object({ tr: z.string().default("fahrettin"), en: z.string().default("norman") }).prefault({}),
    })
    .prefault({}),
  /**
   * Donations from every platform and KICKs (owner, 6 Dec 2026): CamelBot's own alert, and what a paid message does.
   * A paid message does something extra only when it carries the command (!sesdeğiştir, !efekt, !sr), at or above
   * the rule's price in the King's currency (other currencies converted) or in KICKs. Reading aloud needs no command.
   * Prices are in bot.currency; the defaults are dollars.
   */
  donations: z
    .object({
      /** CamelBot's donation alert from this much (0 = every donation). */
      alertFrom: z.number().min(0).max(1_000_000_000).default(0),
      /** The bigger alert from this much. */
      bigFrom: z.number().min(0.01).max(1_000_000_000).default(10),
      voice: paidRule(true, 1, 100),
      read: paidRule(false, 2, 250),
      song: paidRule(false, 3, 500),
      sound: paidRule(false, 1, 150),
      video: paidRule(false, 2, 300),
      /** A YouTube link in the message (outside !sr) is media share: it waits for the King's OK. */
      share: paidRule(false, 3, 500),
    })
    .prefault({}),
  /**
   * CamelBot's own sounds (Sounds screen): short clips played on stream through the alerts page. Paid plays (channel
   * points, KICKs and donations with !efekt) always go in line; free ones (mods, a sub's play, everyone) wait out the
   * cooldowns. The King and mods can always play one with !efekt. Prices for KICKs and donations are the donations
   * "sound" rule; the channel-point reward is rewards.sound.
   */
  sounds: z
    .object({
      /** 0…100. */
      volume: z.number().int().min(0).max(100).default(70),
      /** Everyone may play a sound with !efekt for free (cooldowns apply). */
      everyone: z.boolean().default(false),
      /** A new sub or gifted subs give that person one free !efekt, for a few minutes. */
      subsGrant: z.boolean().default(true),
      subGrantMinutes: z.number().int().min(1).max(60).default(5),
      /** Free plays: the same viewer again after this many seconds, the same sound again after this many. */
      viewerCooldown: z.number().int().min(0).max(3600).default(60),
      soundCooldown: z.number().int().min(0).max(3600).default(20),
      /** Free plays wait only while fewer than this many sounds are in line. */
      queueMax: z.number().int().min(1).max(50).default(10),
      /**
       * Kick rewards the King marked as Blerp's (Kick ids). Kick does not say which app made a reward, so CamelBot
       * shows the plays of these as Blerp plays.
       */
      blerpRewards: z.array(z.string().min(1).max(64)).max(50).default([]),
    })
    .prefault({}),
  /**
   * CamelBot's own videos (Videos screen, owner 6 Dec 2026): clips up to 15 s played full screen through the alerts
   * page, in the same line as the sounds (one at a time; the sounds' cooldowns and line length apply to both).
   * Prices for KICKs and donations are the donations "video" rule; the channel-point reward is rewards.video.
   */
  videos: z
    .object({
      /** 0…100. */
      volume: z.number().int().min(0).max(100).default(60),
      /** Everyone may play a video with !video for free (cooldowns apply). */
      everyone: z.boolean().default(false),
      /** A new sub or gifted subs give that person one free !video, for a few minutes. */
      subsGrant: z.boolean().default(false),
      subGrantMinutes: z.number().int().min(1).max(60).default(5),
    })
    .prefault({}),
  /**
   * Media share (Videos screen, owner 6 Dec 2026): viewers send a YouTube link with the "Video paylaş" reward or in a
   * KICKs or donation message; it plays full screen only after the King approves it, in the line with the sounds and
   * videos. Kick clips are left out: Kick's official API has no clips (6 Dec 2026).
   */
  share: z
    .object({
      /** Longest play; a longer video plays this many seconds from where the link starts. */
      maxSeconds: z.number().int().min(10).max(180).default(60),
      /** At most this many wait for the King; more are turned away (points back). */
      maxWaiting: z.number().int().min(1).max(50).default(15),
    })
    .prefault({}),
  /**
   * The Earnings screen's estimate, in dollars (Kick pays in dollars): what Kick pays for a sub (95% of $4.99) and for
   * one KICK (Kick publishes no fixed rate; about a cent), shown in bot.currency. Donations count at what arrived.
   */
  earnings: z
    .object({
      subUsd: z.number().min(0).max(100).default(4.74),
      kickUsd: z.number().min(0).max(1).default(0.0095),
    })
    .prefault({}),
  /**
   * The King's Discord server (owner, 6 Dec 2026): CamelBot is its bot with Administrator rights, answers anyone who
   * says its name in text and voice, takes orders only from the King's account, moderates text channels with the Kick
   * rules, posts the live notification and gives linked Kick subs their role. Ids are Discord's (numbers as text).
   */
  discord: z
    .object({
      /** The server CamelBot works in; "" = the only one it is in. */
      guildId: z.string().trim().regex(/^\d*$/).default(""),
      /** The King's Discord account; "" = the server's owner. Only this account gives orders. */
      ownerId: z.string().trim().regex(/^\d*$/).default(""),
      /** Answer anyone who says CamelBot's name, mentions or replies to it (the King always). */
      replies: z.boolean().default(true),
      /** The Kick moderation rules (banned words, links, spam, flood) in the server's text channels. */
      automod: z.boolean().default(true),
      /** In a voice channel CamelBot listens and answers whoever says its name (speech to text). */
      listen: z.boolean().default(true),
      /** Whom it listens to: everyone, or only the King (fewer speech-to-text calls). */
      listenTo: z.enum(["everyone", "king"]).default("everyone"),
      /** Seconds after CamelBot answered someone in voice when they may go on without saying its name. */
      followupSeconds: z.number().int().min(0).max(120).default(20),
      notify: z
        .object({
          enabled: z.boolean().default(false),
          /** The text channel the "live now" message goes to. */
          channelId: z.string().trim().regex(/^\d*$/).default(""),
          /** "everyone", "here", a role id, or "" for no ping. */
          mention: z.string().trim().regex(/^(everyone|here|\d*)$/).default(""),
          /** The message; "" = CamelBot's own line in the chat language. Marks: {name} {title} {category} {link}. */
          text: z.string().max(500).default(""),
        })
        .prefault({}),
      /** The role linked Kick subs get; "" = none. */
      subRoleId: z.string().trim().regex(/^\d*$/).default(""),
      /**
       * The language of what CamelBot posts on the server by itself (/link, the live message, tester, release, clip and
       * thanks posts); "" = the chat language (owner, 19 Dec 2026: his chat is Turkish, his server English).
       */
      language: z
        .string()
        .trim()
        .regex(/^([a-z]{2,3}(-[A-Za-z]{2,4})?)?$/, "a language code such as en, tr or pt-BR")
        .default(""),
      /**
       * Tester applications (owner, 19 Dec 2026: "Apply, team approves"): a "Become a tester" button; the request goes
       * to the staff channel with Approve and Decline; Approve gives the tester role and a welcome.
       */
      testers: z
        .object({
          enabled: z.boolean().default(false),
          roleId: z.string().trim().regex(/^\d*$/).default(""),
          /** Where requests go (staff only). */
          requestsChannelId: z.string().trim().regex(/^\d*$/).default(""),
          /** Where an approved tester is welcomed; "" = no welcome post. */
          welcomeChannelId: z.string().trim().regex(/^\d*$/).default(""),
        })
        .prefault({}),
      /**
       * The studio's games and apps (owner, 19 Dec 2026: "the stuff we will be created in the future as well"): each
       * gets its post in the games or apps forum and a tag in the tag forums; a GitHub repo's new releases are posted.
       */
      studio: z
        .object({
          products: z
            .array(
              z.object({
                name: z.string().trim().min(1).max(80),
                kind: z.enum(["game", "app"]).default("app"),
                /** The forum post's text. */
                text: z.string().max(1500).default(""),
                link: z.union([z.literal(""), z.string().trim().url()]).default(""),
                /** "owner/name" of a public GitHub repo whose releases are posted; "" = none. */
                repo: z
                  .string()
                  .trim()
                  .regex(/^([\w.-]+\/[\w.-]+)?$/, "owner/name of a GitHub repo")
                  .default(""),
              }),
            )
            .max(40)
            .default([]),
          gamesForumId: z.string().trim().regex(/^\d*$/).default(""),
          appsForumId: z.string().trim().regex(/^\d*$/).default(""),
          /** Forums where every product gets a tag (test builds, tester bugs). */
          tagForumIds: z.array(z.string().regex(/^\d+$/)).max(10).default([]),
          /** New releases: on (repos are checked every 15 minutes) or off. */
          releases: z.boolean().default(false),
          /** Where a release is posted (devlog or announcements). */
          releasesChannelId: z.string().trim().regex(/^\d*$/).default(""),
          /** Who a game's release pings: "everyone", "here", a role id (Game News) or "" for no ping. */
          gamesMention: z.string().trim().regex(/^(everyone|here|\d*)$/).default(""),
          /** Who an app's release pings (App News). */
          appsMention: z.string().trim().regex(/^(everyone|here|\d*)$/).default(""),
          /** A pre-release is a test build: posted in this forum for testers; "" = treated like a release. */
          testBuildsForumId: z.string().trim().regex(/^\d*$/).default(""),
        })
        .prefault({}),
      /** New Kick clips of the channel posted in a channel (checked every 5 minutes). */
      clips: z.object({ enabled: z.boolean().default(false), channelId: z.string().trim().regex(/^\d*$/).default("") }).prefault({}),
      /** Kick subs, renewals and gifted subs thanked in a channel too. */
      thanks: z.object({ enabled: z.boolean().default(false), channelId: z.string().trim().regex(/^\d*$/).default("") }).prefault({}),
      /**
       * The live channel, its ping and the sub role of the other servers CamelBot is on, by server id: picking a server
       * again brings them back (only the picked server is active; owner, 6 Dec 2026).
       */
      saved: z
        .record(
          z.string().regex(/^\d+$/),
          z.object({ channelId: z.string().regex(/^\d*$/).default(""), mention: z.string().regex(/^(everyone|here|\d*)$/).default(""), subRoleId: z.string().regex(/^\d*$/).default("") }),
        )
        .default({}),
    })
    .prefault({}),
  /** Built-in commands switched off, removed from the list, or given another minimum role, by command name. */
  commands: z
    .record(
      z.string(),
      z.object({
        enabled: z.boolean().default(true),
        minRole: role.optional(),
        removed: z.boolean().optional(),
        /** Seconds between uses (for everyone), when the streamer changed the command's own wait. */
        cooldown: z.number().int().min(0).max(3600).optional(),
      }),
    )
    .default({}),
  overlays: z
    .object({
      alertSeconds: z.number().int().min(1).max(30).default(3),
      /** 0…1 for alert sounds. */
      volume: z.number().min(0).max(1).default(0.7),
      types: z
        .object({
          follow: z.boolean().default(true),
          sub: z.boolean().default(true),
          gift: z.boolean().default(true),
          kicks: z.boolean().default(true),
          raid: z.boolean().default(true),
          reward: z.boolean().default(true),
          donation: z.boolean().default(true),
        })
        .prefault({}),
      /** Uploaded sound file per alert type (in data/sounds); none = StreamCamels' own sound (panel/public/alert-sounds). */
      sounds: z.record(z.string(), z.string()).default({}),
      chatLines: z.number().int().min(3).max(30).default(10),
      /** Seconds a chat line stays on screen; 0 = until pushed out. */
      chatSeconds: z.number().int().min(0).max(600).default(60),
      /** The goal bar on stream (/overlay/goal.html, src/overlays/goal.ts). */
      goal: z
        .object({
          /** What counts: new follows, subs (new, renewed and gifted, like Kick counts them), KICKs, donations (in bot.currency), active subs, or a number set by hand. */
          kind: z.enum(["follows", "subs", "kicks", "donations", "activeSubs", "manual"]).default("follows"),
          title: z.string().trim().max(60).default(""),
          target: z.number().min(1).max(10_000_000).default(20),
          /** Count from the start of each stream, or from when the goal was set (runs over several streams). */
          from: z.enum(["stream", "set"]).default("stream"),
          setAt: z.number().int().default(0),
          /** The number for "manual". */
          manual: z.number().min(0).max(10_000_000).default(0),
          /** CamelBot says so in chat when the goal is reached. */
          announce: z.boolean().default(true),
        })
        .prefault({}),
      /** The design in use (src/overlays/designs.ts): a built-in one's id or one of `designs`. */
      design: z.string().max(40).default("streamcamels"),
      /** The hard shadow under the boxes (chat lines, song card, goal, camera frame), in pixels; null = the design's
       *  own (Kaharamamm has one in its main colour, the others none). */
      shadow: z.number().int().min(0).max(20).nullable().default(null),
      /** The streamer's own designs. */
      designs: z.array(designSchema).max(30).default([]),
      /**
       * Where alerts show and how big, the streamer's own, over the design in use (owner, 14 Dec 2026: "let us change
       * the position of the alerts and its sizes"). null keeps the design's; "free" is the spot dragged to on the
       * panel's picture of the stream (x, y: the card's middle, as a share of the screen). An alert's own place and size
       * in the alerts editor still win for that alert.
       */
      alertSpot: z
        .object({
          place: z.enum([...ALERT_PLACES, "free"]).nullable().default(null),
          x: z.number().min(0).max(1).default(0.5),
          y: z.number().min(0).max(1).default(0.15),
          size: z.number().min(0.4).max(1.6).nullable().default(null),
        })
        .prefault({}),
      /** The camera frame (/overlay/camera.html): a frame alone, or with a strip showing what the streamer picks. */
      camera: z
        .object({
          style: z.enum(["frame", "strip"]).default("frame"),
          /** What the strip shows, in turn; "song" only while one plays. */
          items: z.array(z.enum(["song", "channel", "follower", "sub", "goal", "text"])).max(6).default(["song", "channel"]),
          /** The song goes first while one plays (the rest wait). */
          songFirst: z.boolean().default(true),
          /** Seconds each item stays before the next. */
          seconds: z.number().int().min(3).max(120).default(10),
          text: z.string().trim().max(80).default(""),
          /** The frame around the camera: its width in OBS pixels (it sits outside the camera, hiding none of it). */
          thickness: z.number().int().min(1).max(40).default(6),
          /** Its colour: the design's own, the design's main colour, its text colour, or one picked. */
          color: z.enum(["look", "accent", "text", "custom"]).default("look"),
          customColor: hexColor.default("#ffffff"),
          /** Rounded corners in pixels; null = the design's own. */
          radius: z.number().int().min(0).max(40).nullable().default(null),
        })
        .prefault({}),
      /** The scene screens (/overlay/scene.html?s=starting|brb|ending, src/overlays/scenes.ts). */
      scenes: z
        .object({
          /** The Starting soon countdown, from when the scene comes on air. */
          startMinutes: z.number().int().min(0).max(120).default(5),
          /** The Be right back countdown. */
          brbMinutes: z.number().int().min(0).max(120).default(5),
          /** The line under "Back in"; empty: none. */
          brbText: z.string().trim().max(140).default(""),
          /** "Next stream: …" on the Ending screen; empty: none. */
          nextStream: z.string().trim().max(80).default(""),
          /** The line at the bottom right of every scene screen (commands to try); empty: none. */
          footer: z.string().trim().max(120).default(""),
          /** The OBS scene to switch to when the Starting soon countdown ends; empty: stay (src/overlays/sceneSwitch.ts). */
          afterStart: z.string().trim().max(256).default(""),
          /** The same for Be right back. */
          afterBrb: z.string().trim().max(256).default(""),
          /** Music on each screen while it is on air: StreamCamels' own loop, or the streamer's own (overlays.sounds.scene_<kind>). */
          music: z.object({ starting: z.boolean().default(true), brb: z.boolean().default(true), ending: z.boolean().default(true) }).prefault({}),
          /** 0…100. */
          musicVolume: z.number().int().min(0).max(100).default(50),
          /** Each screen's background and parts. */
          screens: z
            .object({
              starting: sceneLook.prefault({ nowPlaying: false }),
              brb: sceneLook.prefault({ goal: false }),
              ending: sceneLook.prefault({ nowPlaying: false, goal: false }),
            })
            .prefault({}),
        })
        .prefault({}),
    })
    .prefault({}),
  /** Giveaways in chat (src/plugins/giveaways.ts). */
  shortcuts: z
    .object({
      on: z.boolean().default(true),
      list: z.array(shortcutSchema).max(40).default([]),
    })
    .prefault({}),
  giveaway: z
    .object({
      /** Entries a subscriber gets (1 = the same chance as everyone). */
      subTickets: z.number().int().min(1).max(5).default(1),
      /** Leave out people who won one of the last giveaways today. */
      skipRecentWinners: z.boolean().default(true),
    })
    .prefault({}),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingsGroup = keyof Settings;
export const SETTINGS_GROUPS = Object.keys(settingsSchema.shape) as SettingsGroup[];

type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<unknown> ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
export type SettingsSeed = { [G in SettingsGroup]?: DeepPartial<Settings[G]> };

/** A saved group with a bad value in it: the bad values go back to their defaults, everything else stays as it was. */
function readableParts(group: SettingsGroup, value: unknown, error: z.ZodError): unknown {
  const rest = { ...(value as Record<string, unknown>) };
  for (const issue of error.issues) delete rest[String(issue.path[0])];
  const again = settingsSchema.shape[group].safeParse(rest);
  return again.success ? again.data : settingsSchema.shape[group].parse({});
}

/** Settings in the database, cached in memory; listeners hear about every change. */
export class SettingsStore {
  private current: Settings;
  /** Groups with saved values that could not be read and went back to their defaults (the health check shows them). */
  readonly unreadable: SettingsGroup[] = [];
  /** What those groups held, until a copy is kept: the next save would write over it. */
  private readonly lost = new Map<SettingsGroup, string>();
  private readonly listeners = new Set<(s: Settings, group: SettingsGroup) => void>();

  /** `seed` fills groups that were never saved (from .env on the first run). */
  constructor(
    private readonly db: Database,
    seed: SettingsSeed = {},
    private readonly now: () => number = Date.now,
  ) {
    const rows = db.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>;
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    const draft: Record<string, unknown> = {};
    for (const g of SETTINGS_GROUPS) {
      const raw = stored.get(g);
      let value: unknown = seed[g] ?? {};
      if (raw !== undefined) {
        try {
          // A group saved only in part (a migration's one value) keeps the seed for the rest.
          value = { ...(seed[g] ?? {}), ...(JSON.parse(raw) as object) };
        } catch {
          value = {};
          this.unreadable.push(g);
        }
      }
      const parsed = settingsSchema.shape[g].safeParse(value);
      if (!parsed.success && raw !== undefined && !this.unreadable.includes(g)) this.unreadable.push(g);
      draft[g] = parsed.success ? parsed.data : readableParts(g, value, parsed.error);
      if (raw !== undefined && this.unreadable.includes(g)) this.lost.set(g, raw);
    }
    this.current = draft as Settings;
  }

  get(): Settings {
    return this.current;
  }

  /** Merges a patch into one group, validates it and saves it. Throws a zod error when the result is invalid. */
  update<G extends SettingsGroup>(group: G, patch: Partial<Settings[G]>): Settings[G] {
    const next = settingsSchema.shape[group].parse({ ...this.current[group], ...patch }) as Settings[G];
    const lost = this.lost.get(group);
    if (lost !== undefined) {
      // The row that could not be read is about to be written over: what it held stays in kv, to be put back by hand.
      kvSet(this.db, `settings.unreadable.${group}.${this.now()}`, lost, this.now());
      this.lost.delete(group);
    }
    this.db
      .prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(group, JSON.stringify(next), this.now());
    this.current = { ...this.current, [group]: next };
    for (const l of this.listeners) l(this.current, group);
    return next;
  }

  onChange(listener: (s: Settings, group: SettingsGroup) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export type SecretName =
  | "anthropicApiKey"
  | "geminiApiKey"
  | "obsPassword"
  | "steamApiKey"
  | "kickSiteSession"
  | "elevenLabsApiKey"
  | "bynogameKey"
  | "streamlabsToken"
  | "streamelementsToken"
  | "discordBotToken"
  | "groqApiKey"
  | "kickClientId"
  | "kickClientSecret";

/**
 * The keys that belong to the PC, not to a channel: a channel added in the desktop app starts with these from the
 * channel it was added from. Discord and the donation sites are the channel's own, and so is the kick.com login.
 */
export const PC_KEYS: readonly SecretName[] = ["kickClientId", "kickClientSecret", "anthropicApiKey", "geminiApiKey", "elevenLabsApiKey", "groqApiKey", "obsPassword", "steamApiKey"];

/**
 * Copies sealed keys from another channel's database on this PC (sealed with the same app secret, so they copy as
 * they are). Keys this database already has stay. Returns the names copied.
 */
export function copySecrets(db: Database, fromFile: string, names: readonly SecretName[] = PC_KEYS): SecretName[] {
  if (!existsSync(fromFile)) return [];
  const from = new DatabaseSync(fromFile, { readOnly: true });
  try {
    const copied: SecretName[] = [];
    for (const name of names) {
      const row = from.prepare("SELECT sealed, updated_at FROM secrets WHERE name = ?").get(name) as { sealed: string; updated_at: number } | undefined;
      if (!row) continue;
      if (db.prepare("INSERT OR IGNORE INTO secrets (name, sealed, updated_at) VALUES (?, ?, ?)").run(name, row.sealed, row.updated_at).changes) copied.push(name);
    }
    return copied;
  } finally {
    from.close();
  }
}

/** Keys and passwords set from the panel, encrypted at rest. `.env` values are the fallback. */
export class SecretStore {
  private readonly listeners = new Set<(name: SecretName) => void>();

  constructor(
    private readonly db: Database,
    private readonly box: SecretBox,
    private readonly fallback: Partial<Record<SecretName, string | undefined>> = {},
    private readonly now: () => number = Date.now,
  ) {}

  get(name: SecretName): string | undefined {
    const row = this.db.prepare("SELECT sealed FROM secrets WHERE name = ?").get(name) as { sealed: string } | undefined;
    if (row) return this.box.open(row.sealed);
    return this.fallback[name];
  }

  /** Where the value comes from, for the panel (never the value itself). */
  source(name: SecretName): "panel" | "env" | "none" {
    if (this.db.prepare("SELECT 1 FROM secrets WHERE name = ?").get(name)) return "panel";
    return this.fallback[name] ? "env" : "none";
  }

  set(name: SecretName, value: string | null): void {
    if (value === null || !value.trim()) this.db.prepare("DELETE FROM secrets WHERE name = ?").run(name);
    else
      this.db
        .prepare("INSERT INTO secrets (name, sealed, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at")
        .run(name, this.box.seal(value.trim()), this.now());
    for (const l of this.listeners) l(name);
  }

  onChange(listener: (name: SecretName) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
