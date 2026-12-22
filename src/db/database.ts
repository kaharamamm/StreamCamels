import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupDatabase, type BackupLog } from "./backup.js";
import { kvGet, kvSet } from "./kv.js";

export type Database = DatabaseSync;

interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** Append-only. Never edit a migration that has shipped; add a new one instead. */
const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "foundation",
    sql: `
      CREATE TABLE kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- Kick OAuth tokens. access_token / refresh_token are encrypted with SecretBox.
      CREATE TABLE kick_tokens (
        account TEXT PRIMARY KEY CHECK (account IN ('streamer', 'bot')),
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        scope TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- Every verified webhook delivery, keyed by Kick-Event-Message-Id (dedupe + audit).
      CREATE TABLE webhook_events (
        message_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        event_version TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX webhook_events_received_at ON webhook_events (received_at);

      -- People seen in chat. Memory and profiles build on this in Phase 1.
      CREATE TABLE viewers (
        user_id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        message_count INTEGER NOT NULL DEFAULT 0
      );
    `,
  },
  {
    version: 2,
    name: "brain-moderation-features",
    sql: `
      -- What CamelBot remembers about a person. forget = 1: the viewer asked to be forgotten; store nothing.
      CREATE TABLE viewer_profiles (
        user_id INTEGER PRIMARY KEY,
        nickname TEXT,
        facts TEXT NOT NULL DEFAULT '[]',
        ai_replies INTEGER NOT NULL DEFAULT 0,
        hostility INTEGER NOT NULL DEFAULT 0,
        forget INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      -- Every AI call, for the daily budget and cost checks.
      CREATE TABLE ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        day TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        purpose TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cache_read_tokens INTEGER NOT NULL,
        cache_write_tokens INTEGER NOT NULL,
        usd REAL NOT NULL
      );
      CREATE INDEX ai_usage_day ON ai_usage (day);

      CREATE TABLE mod_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        user_id INTEGER,
        username TEXT,
        action TEXT NOT NULL,
        reason TEXT NOT NULL,
        detail TEXT,
        by TEXT NOT NULL
      );

      CREATE TABLE mod_strikes (
        user_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL
      );
      CREATE INDEX mod_strikes_user ON mod_strikes (user_id, at);

      -- Words/phrases that get a message deleted and the sender timed out. kind: slur | threat
      CREATE TABLE banned_terms (
        term TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        added_by TEXT NOT NULL,
        added_at INTEGER NOT NULL
      );

      CREATE TABLE custom_commands (
        name TEXT PRIMARY KEY,
        response TEXT NOT NULL,
        min_role TEXT NOT NULL DEFAULT 'viewer',
        uses INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE timers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message TEXT NOT NULL,
        interval_minutes INTEGER NOT NULL,
        min_chat_lines INTEGER NOT NULL DEFAULT 5,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_sent_at INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: "panel",
    sql: `
      -- Everything the patron can change in the panel, one JSON object per group (talk, repeat, ai, bot, obs, ...).
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- Keys and passwords set from the panel, encrypted with APP_SECRET. Never sent back to the panel.
      CREATE TABLE secrets (
        name TEXT PRIMARY KEY,
        sealed TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- Everything CamelBot does, for the panel's Activity screen.
      CREATE TABLE activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        details TEXT
      );
      CREATE INDEX activity_at ON activity (at);

      -- The chat as CamelBot saw it, with its own lines and moderation marks.
      CREATE TABLE chat_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        message_id TEXT,
        user_id INTEGER,
        username TEXT NOT NULL,
        role TEXT,
        content TEXT NOT NULL,
        bot INTEGER NOT NULL DEFAULT 0,
        reply_to TEXT,
        tag TEXT,
        warn INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX chat_log_at ON chat_log (at);
      CREATE INDEX chat_log_user ON chat_log (user_id, at);
      CREATE INDEX chat_log_message ON chat_log (message_id);

      -- Follows, subs, gifts, KICKs and stream start/stop, for stream stats.
      CREATE TABLE stream_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        username TEXT,
        amount INTEGER
      );
      CREATE INDEX stream_events_at ON stream_events (at);

      ALTER TABLE ai_usage ADD COLUMN who TEXT;
      ALTER TABLE ai_usage ADD COLUMN ms INTEGER;
    `,
  },
  {
    version: 4,
    name: "dota",
    sql: `
      -- Games the streamer finished, from Dota's live game data (OpenDota only sees them later).
      CREATE TABLE dota_matches (
        match_id TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        hero TEXT,
        kills INTEGER,
        deaths INTEGER,
        assists INTEGER,
        won INTEGER,
        duration INTEGER,
        party TEXT
      );
      CREATE INDEX dota_matches_at ON dota_matches (at);
    `,
  },
  {
    version: 5,
    name: "dota-notes",
    sql: `
      -- Dota and esports facts CamelBot found with web search, kept so it does not search again.
      CREATE TABLE dota_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        text TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: "stream recaps",
    sql: `
      -- What each stream looked like when it ended (numbers as JSON, and the line posted in chat).
      CREATE TABLE stream_recaps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        stats TEXT NOT NULL,
        line TEXT NOT NULL
      );
    `,
  },
  {
    version: 7,
    name: "song requests",
    sql: `
      -- Song requests: the queue (status queued), what plays, and what was played, skipped, removed or failed.
      CREATE TABLE songs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        video_id TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT,
        seconds INTEGER NOT NULL,
        user_id INTEGER,
        username TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'chat',
        redemption_id TEXT,
        requested_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        position REAL NOT NULL DEFAULT 0,
        started_at INTEGER,
        ended_at INTEGER
      );
      CREATE INDEX songs_status ON songs (status, position);
    `,
  },
  {
    version: 8,
    name: "playlists",
    sql: `
      -- YouTube playlists the King saved as background music (played when nobody requested a song).
      CREATE TABLE playlists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        list_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        refreshed_at INTEGER NOT NULL
      );
      CREATE TABLE playlist_songs (
        playlist_id INTEGER NOT NULL,
        position INTEGER NOT NULL,
        video_id TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        seconds INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, position)
      );
    `,
  },
  {
    version: 9,
    name: "redemptions",
    sql: `
      -- Every channel-point redemption Kick reports (all rewards, other apps' too), with its latest status.
      CREATE TABLE redemptions (
        id TEXT PRIMARY KEY,
        at INTEGER NOT NULL,
        reward_id TEXT NOT NULL,
        reward_title TEXT NOT NULL,
        cost INTEGER,
        user_id INTEGER,
        username TEXT NOT NULL,
        user_input TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX redemptions_at ON redemptions (at);
    `,
  },
  {
    version: 10,
    name: "donations",
    sql: `
      -- Every donation (any platform) and KICKs gift, once per platform id; tests are kept but never counted.
      CREATE TABLE donations (
        id INTEGER PRIMARY KEY,
        platform TEXT NOT NULL,
        external_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        sender TEXT NOT NULL,
        user_id INTEGER,
        message TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL,
        currency TEXT NOT NULL,
        amount_try REAL,
        test INTEGER NOT NULL DEFAULT 0,
        UNIQUE (platform, external_id)
      );
      CREATE INDEX donations_at ON donations (at);
      -- What CamelBot did for each one (alert, thanks, reading aloud, voice, song, sound), tracked until it is done.
      CREATE TABLE donation_actions (
        id INTEGER PRIMARY KEY,
        donation_id INTEGER NOT NULL REFERENCES donations (id),
        action TEXT NOT NULL,
        arg TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        attempts INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX donation_actions_donation ON donation_actions (donation_id);
      CREATE INDEX donation_actions_status ON donation_actions (status);
    `,
  },
  {
    version: 11,
    name: "sounds",
    sql: `
      -- CamelBot's own sound library (Sounds screen): short clips viewers play on stream with !efekt.
      CREATE TABLE sounds (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE,
        file TEXT NOT NULL,
        seconds REAL NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        plays INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      -- Every play: who, how (points, KICKs, donation, sub, chat, panel) and how it went.
      CREATE TABLE sound_plays (
        id INTEGER PRIMARY KEY,
        sound_id INTEGER,
        name TEXT NOT NULL,
        username TEXT NOT NULL,
        source TEXT NOT NULL,
        ref TEXT,
        at INTEGER NOT NULL,
        status TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX sound_plays_at ON sound_plays (at);
      CREATE INDEX sound_plays_status ON sound_plays (status);
    `,
  },
  {
    version: 12,
    name: "videos",
    sql: `
      -- Short videos (Videos screen) live in the sound library and share its line: kind says which a row is.
      ALTER TABLE sounds ADD COLUMN kind TEXT NOT NULL DEFAULT 'sound';
      ALTER TABLE sound_plays ADD COLUMN kind TEXT NOT NULL DEFAULT 'sound';
    `,
  },
  {
    version: 13,
    name: "media share",
    sql: `
      -- Media share (Videos screen): a viewer's YouTube link waits for the King (status 'waiting'), then plays in the
      -- same line as the sounds and videos. kind 'link'; meta holds the site's id, channel, views and full length.
      ALTER TABLE sound_plays ADD COLUMN start_s REAL NOT NULL DEFAULT 0;
      ALTER TABLE sound_plays ADD COLUMN length_s REAL;
      ALTER TABLE sound_plays ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 14,
    name: "any currency",
    sql: `
      -- Money shows in the King's own currency (settings bot.currency, dollars by default; owner 6 Dec 2026). A donation
      -- keeps what was given (amount, currency) and its dollar worth when it arrived (value_usd), so it can be shown
      -- in any currency later; the lira column goes.
      ALTER TABLE donations ADD COLUMN value_usd REAL;
      UPDATE donations SET value_usd = CASE
          WHEN UPPER(currency) = 'USD' THEN amount
          ELSE amount_try * (SELECT json_extract(value, '$.perEur.USD') / json_extract(value, '$.perEur.TRY') FROM kv WHERE key = 'fx_rates' AND json_valid(value))
        END
        WHERE platform != 'kicks';
      ALTER TABLE donations DROP COLUMN amount_try;

      -- Settings saved before this were in lira: such an install keeps lira, and the lira prices it had (the old lira
      -- defaults where it never saved one), until the King changes the currency. A new install has no settings yet
      -- and starts in dollars.
      UPDATE settings SET value = json_set(value, '$.currency', 'TRY') WHERE key = 'bot' AND json_valid(value) AND json_extract(value, '$.currency') IS NULL;
      INSERT INTO settings (key, value, updated_at)
        SELECT 'bot', '{"currency":"TRY"}', CAST(strftime('%s', 'now') AS INTEGER) * 1000
        WHERE EXISTS (SELECT 1 FROM settings) AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'bot');
      INSERT INTO settings (key, value, updated_at)
        SELECT 'donations', '{}', CAST(strftime('%s', 'now') AS INTEGER) * 1000
        WHERE EXISTS (SELECT 1 FROM settings) AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'donations');
      UPDATE settings SET value = json_remove(json_set(value, '$.alertFrom', COALESCE(json_extract(value, '$.alertFromTry'), 0), '$.bigFrom', COALESCE(json_extract(value, '$.bigFromTry'), 250)), '$.alertFromTry', '$.bigFromTry') WHERE key = 'donations' AND json_valid(value);
      UPDATE settings SET value = CASE WHEN json_type(value, '$.voice') = 'object' THEN json_remove(json_set(value, '$.voice.min', COALESCE(json_extract(value, '$.voice.minTry'), 20)), '$.voice.minTry') ELSE json_set(value, '$.voice', json_object('min', 20)) END WHERE key = 'donations' AND json_valid(value);
      UPDATE settings SET value = CASE WHEN json_type(value, '$.read') = 'object' THEN json_remove(json_set(value, '$.read.min', COALESCE(json_extract(value, '$.read.minTry'), 50)), '$.read.minTry') ELSE json_set(value, '$.read', json_object('min', 50)) END WHERE key = 'donations' AND json_valid(value);
      UPDATE settings SET value = CASE WHEN json_type(value, '$.song') = 'object' THEN json_remove(json_set(value, '$.song.min', COALESCE(json_extract(value, '$.song.minTry'), 100)), '$.song.minTry') ELSE json_set(value, '$.song', json_object('min', 100)) END WHERE key = 'donations' AND json_valid(value);
      UPDATE settings SET value = CASE WHEN json_type(value, '$.sound') = 'object' THEN json_remove(json_set(value, '$.sound.min', COALESCE(json_extract(value, '$.sound.minTry'), 30)), '$.sound.minTry') ELSE json_set(value, '$.sound', json_object('min', 30)) END WHERE key = 'donations' AND json_valid(value);
      UPDATE settings SET value = CASE WHEN json_type(value, '$.video') = 'object' THEN json_remove(json_set(value, '$.video.min', COALESCE(json_extract(value, '$.video.minTry'), 50)), '$.video.minTry') ELSE json_set(value, '$.video', json_object('min', 50)) END WHERE key = 'donations' AND json_valid(value);
      UPDATE settings SET value = CASE WHEN json_type(value, '$.share') = 'object' THEN json_remove(json_set(value, '$.share.min', COALESCE(json_extract(value, '$.share.minTry'), 100)), '$.share.minTry') ELSE json_set(value, '$.share', json_object('min', 100)) END WHERE key = 'donations' AND json_valid(value);
    `,
  },
  {
    version: 15,
    name: "chat language",
    sql: `
      -- CamelBot chats in the King's language (settings bot.language; owner 6 Dec 2026). Turkish and English lines
      -- are written by hand; this table holds the King's own changes to any line and, for other languages, the lines
      -- the AI translated from English. text is the line or a JSON array of variants.
      CREATE TABLE chat_lines (
        lang TEXT NOT NULL,
        key TEXT NOT NULL,
        text TEXT NOT NULL,
        by TEXT NOT NULL CHECK (by IN ('ai', 'you')),
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (lang, key)
      );

      -- An install from before chatted in Turkish with Istanbul time, Ankara weather, "Kralım" and the character's
      -- channel facts: it keeps them (a new install starts in English with the PC's time zone, words that follow its
      -- language and no channel facts).
      UPDATE settings SET value = json_set(value, '$.language', COALESCE(json_extract(value, '$.language'), 'tr'), '$.timezone', COALESCE(json_extract(value, '$.timezone'), 'Europe/Istanbul'), '$.weatherCity', COALESCE(json_extract(value, '$.weatherCity'), 'Ankara'), '$.ownerAddress', COALESCE(json_extract(value, '$.ownerAddress'), 'Kralım'), '$.ownerTitle', COALESCE(json_extract(value, '$.ownerTitle'), 'Kral'), '$.about', COALESCE(json_extract(value, '$.about'), 'A Dota 2 streamer from Ankara, Turkey. The channel''s motto is "The King of Camels" (Develerin Kralı).')) WHERE key = 'bot' AND json_valid(value);
    `,
  },
  {
    version: 16,
    name: "discord",
    sql: `
      -- A Discord account linked to a Kick account (/link on Discord, then the code in Kick chat): the person's memory
      -- is their Kick one, and a Kick sub gets the server's sub role.
      CREATE TABLE discord_links (
        discord_id TEXT PRIMARY KEY,
        discord_name TEXT NOT NULL,
        kick_user_id INTEGER NOT NULL UNIQUE,
        kick_username TEXT NOT NULL,
        linked_at INTEGER NOT NULL
      );

      -- Discord people without a Kick link get a number of their own (below zero, so it never meets a Kick user id) for
      -- CamelBot's memory and moderation strikes.
      CREATE TABLE discord_people (
        local_id INTEGER PRIMARY KEY,
        discord_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        seen_at INTEGER NOT NULL
      );

      -- Who subscribes on Kick, as far as CamelBot saw: sub events give the end date, chat badges show it is still on
      -- (Kick has no "is this person a sub" lookup).
      CREATE TABLE kick_subs (
        user_id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        sub_until INTEGER NOT NULL DEFAULT 0,
        badge_at INTEGER NOT NULL DEFAULT 0,
        no_badge_at INTEGER NOT NULL DEFAULT 0
      );
    `,
  },
  {
    version: 17,
    name: "events",
    sql: `
      -- The Events screen (owner, 7 Dec 2026): every follow, sub, gift, KICKs gift, donation and raid with its name and
      -- message, marked when the King has thanked it. stream_events stays the stream statistics.
      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        who TEXT NOT NULL,
        amount REAL,
        message TEXT,
        title TEXT,
        source TEXT,
        big INTEGER NOT NULL DEFAULT 0,
        thanked_at INTEGER
      );
      CREATE INDEX events_at ON events (at);
    `,
  },
  {
    version: 18,
    name: "viewer-samples",
    sql: `
      -- The Statistics screen (owner, 12 Dec 2026): how many watched, once a minute while live. Kick gives no history,
      -- so averages start with the first stream after this.
      CREATE TABLE viewer_samples (
        at INTEGER PRIMARY KEY,
        viewers INTEGER NOT NULL
      );
    `,
  },
  {
    version: 19,
    name: "giveaways-and-markers",
    sql: `
      -- Giveaways in chat (owner, 12 Dec 2026): each draw, kept for the Commands screen's recent winners.
      CREATE TABLE giveaways (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        prize TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        entries INTEGER NOT NULL,
        winner_id INTEGER,
        winner_name TEXT
      );
      -- Stream markers: a moment to find again in the video ("camelbot mark that", !mark, the Stream screen).
      CREATE TABLE stream_markers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        stream_start INTEGER,
        note TEXT NOT NULL,
        by TEXT NOT NULL
      );
      CREATE INDEX stream_markers_at ON stream_markers (at);
    `,
  },
  {
    version: 20,
    name: "time-indexes-and-cooldowns",
    sql: `
      -- Speed check (12 Dec 2026): these tables are never pruned and are read by time (AI Usage, Statistics, the stream
      -- recap, Mod) or by name (!rank @name, People), so they would get slower with every month of streams.
      CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage (at);
      CREATE INDEX IF NOT EXISTS mod_log_at ON mod_log (at);
      CREATE INDEX IF NOT EXISTS mod_log_user ON mod_log (user_id, at);
      CREATE INDEX IF NOT EXISTS viewers_first_seen ON viewers (first_seen);
      CREATE INDEX IF NOT EXISTS viewers_name ON viewers (lower(username));
      -- Your own commands get a wait between uses too (seconds; before this, ten !discord gave ten answers).
      ALTER TABLE custom_commands ADD COLUMN cooldown INTEGER NOT NULL DEFAULT 5;
    `,
  },
  {
    version: 21,
    name: "speech-flash",
    sql: `
      -- ElevenLabs Flash v2.5 costs half as much per character as Multilingual v2 (owner, 20 Dec 2026): an install that
      -- kept the old default moves to Flash; one that picked a model keeps it.
      UPDATE settings SET value = json_set(value, '$.tts.model', 'eleven_flash_v2_5')
        WHERE key = 'rewards' AND json_valid(value) AND json_extract(value, '$.tts.model') = 'eleven_multilingual_v2';
    `,
  },
  {
    version: 22,
    name: "opus-5-6",
    sql: `
      -- Opus 5.6 is the default (owner, 22 Dec 2026), at the price of 5.5: an install that kept the old default moves
      -- along; one that picked another model keeps it.
      UPDATE settings SET value = json_set(value, '$.model', 'claude-opus-5-6')
        WHERE key = 'ai' AND json_valid(value) AND json_extract(value, '$.model') = 'claude-opus-5-5';
    `,
  },
];

/** The newest schema this version of StreamCamels knows. */
export const LATEST_VERSION = MIGRATIONS.at(-1)!.version;

/** The StreamCamels version that last opened the database. */
const OPENED_BY = "app.version";

export function openDatabase(file: string, log?: BackupLog, version?: string): Database {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  // The first start of another StreamCamels version: a copy of the data as it is goes to backups/ before anything changes.
  const from = file === ":memory:" ? 0 : schemaVersion(db);
  if (from > 0 && (from < LATEST_VERSION || (version !== undefined && kvGet(db, OPENED_BY) !== version))) backupDatabase(db, file, from, log);
  migrate(db);
  if (version !== undefined && file !== ":memory:") kvSet(db, OPENED_BY, version);
  return db;
}

/** Applies the migrations not applied yet (up to `upTo`; tests stop early to check one on old data). */
export function migrate(db: Database, upTo = Infinity): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)",
  );
  const row = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as { v: number | null } | undefined;
  const current = row?.v ?? 0;
  for (const m of MIGRATIONS) {
    if (m.version <= current || m.version > upTo) continue;
    db.exec("BEGIN");
    try {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(m.version, m.name, Date.now());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

/** The schema a database is on; 0 for a new, empty one. */
export function schemaVersion(db: Database): number {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()) return 0;
  const row = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as { v: number | null } | undefined;
  return row?.v ?? 0;
}
