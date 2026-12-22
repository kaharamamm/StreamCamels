import { randomBytes } from "node:crypto";
import type { ActivityLog } from "../core/activity.js";
import type { LiveState } from "../core/liveState.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { startOfDay } from "../util/time.js";
import { parseGsi, type GsiSnapshot } from "./gsi.js";
import { rankText, toSteam64 } from "./ids.js";
import type { OpenDota } from "./opendota.js";
import { BIG, describeMoment, pickLine, PRIORITY, type ReactionFacts, type ReactionKind } from "./reactions.js";
import { emoteForMood, emoteTag, type EmoteMood } from "../kick/emotes.js";
import type { SteamWeb } from "./steam.js";
import { chatLang, ownerWords, t, upperFirst } from "../i18n/i18n.js";

export interface DotaDeps {
  db: Database;
  settings: SettingsStore;
  live: LiveState;
  opendota: OpenDota;
  steam: SteamWeb;
  activity: ActivityLog;
  log: Logger;
  now: () => number;
  /** Posts a line in Kick chat. */
  say: (text: string) => Promise<void>;
  /** A Claude-written line for a big moment (null when the AI is not available). */
  aiLine?: (moment: string) => Promise<string | null>;
  rng?: () => number;
}

export interface Account {
  id: number;
  /** Null when this account is not in the streamer's list. */
  name: string | null;
}

interface MatchState {
  id: string;
  accountId: number;
  hero: string;
  team: string | null;
  kills: number;
  deaths: number;
  assists: number;
  killStreak: number;
  /** Deaths since the last kill or assist. */
  deathRun: number;
  /** Game time of each recent kill, for multi-kills. */
  killTimes: number[];
  seenEvents: Set<string>;
  gameTime: number;
  ended: boolean;
  /** When Dota last reported this match. */
  at: number;
  /** Dota was away or loading: the next numbers are taken as they are, without reactions. */
  fresh: boolean;
}

/** Dota "is running" when it sent anything in this long (it sends a heartbeat every 30 s). */
const FRESH_MS = 2 * 60_000;
/** Kills this close together (game seconds) count as one multi-kill. */
const MULTI_KILL_GAP_S = 18;
/** Dota reports at least every 30 s; after a longer silence the numbers may have moved a lot unseen. */
const GAP_MS = 45_000;
/** More kills, deaths and assists than one moment can hold (a rampage and a death are 6). */
const JUMP = 6;
const STEAM_POLL_MS = 60_000;
const KV_LAST_ACCOUNT = "dota_last_account";
/** The emote mood for each moment (free lines get one; Claude picks its own). */
const MOOD: Record<ReactionKind, EmoteMood> = {
  win: "hype",
  loss: "sad",
  rampage: "hype",
  ultra: "hype",
  triple: "hype",
  streak: "cool",
  spree: "cool",
  roshanUs: "hype",
  roshanThem: "fear",
  deathStreak: "laugh",
  death: "laugh",
};
/** Shared secret Dota sends with its game data (written into CamelBot's Dota config file). */
const KV_TOKEN = "dota_gsi_token";

/**
 * The streamer's Dota: which account is logged in (from Dota's live game data), the party, chat reactions to the
 * game, finished games, and the answers for !rank, !wl, !lastgame, !party and !account.
 */
export class DotaService {
  private last: GsiSnapshot | null = null;
  private lastAt = 0;
  private match: MatchState | null = null;
  private manualParty: { ids: number[]; at: number } | null = null;
  private liveParty: { ids: number[]; against: number[]; at: number } | null = null;
  private inDota: number[] = [];
  private steamStatus: string | null = null;
  private lastSmallAt = 0;
  private readonly ranks = new Map<number, string | null>();
  /** Accounts OpenDota can see (public match data), from the last rank lookup. */
  private readonly visible = new Map<number, boolean>();
  private timer: NodeJS.Timeout | undefined;
  private polling = false;

  constructor(private readonly d: DotaDeps) {}

  private get s() {
    return this.d.settings.get().dota;
  }

  /** "Kral": how CamelBot names the streamer to viewers. */
  private get T(): string {
    return ownerWords(this.d.settings.get().bot).title;
  }

  /** "Kralım": how it addresses him. */
  private get A(): string {
    const a = ownerWords(this.d.settings.get().bot).address;
    return upperFirst(a);
  }

  // ---- accounts -------------------------------------------------------------------------------------------------

  private named(id: number): Account {
    return { id, name: this.s.accounts.find((a) => a.id === id)?.name ?? null };
  }

  /** Dota running now (fresh game data). */
  running(): boolean {
    return this.last !== null && this.d.now() - this.lastAt < FRESH_MS && this.last.activity !== null;
  }

  /** The account logged in to Dota now, else the last one seen, else the first in the list. */
  current(): Account | null {
    if (this.running() && this.last?.accountId) return this.named(this.last.accountId);
    const last = Number(this.kv(KV_LAST_ACCOUNT));
    if (last > 0) return this.named(last);
    const first = this.s.accounts[0];
    return first ? { id: first.id, name: first.name } : null;
  }

  /** An account or friend by the name a viewer typed ("smurf", "falcon", "barış"). */
  find(raw: string): (Account & { friend?: boolean; nickname?: string }) | null {
    const q = foldTr(raw.replace(/^@/, "").trim());
    if (!q) return null;
    const acc = this.s.accounts.find((a) => foldTr(a.name) === q);
    if (acc) return { id: acc.id, name: acc.name };
    const fr = this.s.friends.find((f) => foldTr(f.name) === q || (f.nickname && foldTr(f.nickname) === q));
    return fr ? { id: fr.id, name: fr.name, friend: true, nickname: fr.nickname } : null;
  }

  private friendLabel(id: number): string {
    const f = this.s.friends.find((x) => x.id === id);
    return f ? (f.nickname ? `${f.name} (${f.nickname})` : f.name) : `#${id}`;
  }

  /** "MAIN hesapta" or "" when account names are hidden. */
  private onAccount(acc: Account | null): string {
    return acc?.name && this.s.showAccountName ? t("dota.onAccount", { name: acc.name }) : "";
  }

  // ---- Dota's live data -----------------------------------------------------------------------------------------

  private kv(key: string): string | null {
    return (this.d.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  private setKv(key: string, value: string): void {
    this.d.db
      .prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, value, this.d.now());
  }

  /** The token in CamelBot's Dota config file; made on first use. */
  token(): string {
    let t = this.kv(KV_TOKEN);
    if (!t) {
      t = randomBytes(16).toString("hex");
      this.setKv(KV_TOKEN, t);
    }
    return t;
  }

  /** Dota's game data arrives here. Returns false when the token is wrong (not our Dota). */
  onGsi(body: unknown): boolean {
    const snap = parseGsi(body);
    if (!snap.token || snap.token !== this.kv(KV_TOKEN)) return false;
    const prev = this.last;
    this.last = snap;
    this.lastAt = this.d.now();
    if (!this.s.enabled || snap.spectating) return true;

    if (snap.accountId && snap.accountId !== prev?.accountId) {
      this.setKv(KV_LAST_ACCOUNT, String(snap.accountId));
      const acc = this.named(snap.accountId);
      this.d.activity.add("dota", `Dota: ${acc.name ? `${acc.name} account` : `account ${snap.accountId} (not in your list)`}`);
      void this.loadRank(snap.accountId);
    }
    this.track(snap);
    return true;
  }

  private track(snap: GsiSnapshot): void {
    if (!snap.matchId || snap.matchId === "0" || !snap.accountId || snap.activity !== "playing") {
      // Back in the menu (a disconnect): what happens until the return is not commented on.
      if (this.match && snap.activity !== null) this.match.fresh = true;
      return;
    }
    const now = this.d.now();
    const inGame = snap.gameState === "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS" || snap.gameState === "DOTA_GAMERULES_STATE_PRE_GAME";
    const over = snap.gameState === "DOTA_GAMERULES_STATE_POST_GAME" || (snap.winTeam !== null && snap.winTeam !== "none");
    if (!this.match || this.match.id !== snap.matchId) {
      // First look at this match (also after a restart mid-game): take the numbers as they are, react from now on.
      this.match = {
        id: snap.matchId,
        accountId: snap.accountId,
        hero: snap.hero ?? "",
        team: snap.team,
        kills: snap.kills,
        deaths: snap.deaths,
        assists: snap.assists,
        killStreak: snap.killStreak,
        deathRun: 0,
        killTimes: [],
        seenEvents: new Set(snap.events.map((e) => `${e.type}@${e.gameTime}`)),
        gameTime: snap.gameTime ?? 0,
        ended: over,
        at: now,
        fresh: !inGame && !over,
      };
      return;
    }
    const m = this.match;
    const found: ReactionKind[] = [];
    const t = snap.gameTime ?? m.gameTime;
    if (snap.hero) m.hero = snap.hero;
    if (snap.team) m.team = snap.team;

    // While Dota loads (a reconnect) it reports zeros: they are not the score. Neither is a jump from them real.
    const score = snap.kills + snap.deaths + snap.assists;
    const lower = snap.kills < m.kills || snap.deaths < m.deaths || snap.assists < m.assists;
    const counts = (inGame || over) && !(lower && score === 0);
    if (!counts || lower || now - m.at > GAP_MS || score - (m.kills + m.deaths + m.assists) > JUMP) m.fresh = true;
    m.at = now;
    if (counts && m.fresh) {
      m.fresh = false;
      m.killTimes = [];
      if (snap.deaths !== m.deaths || snap.kills !== m.kills || snap.assists !== m.assists) m.deathRun = 0;
      for (const e of snap.events) m.seenEvents.add(`${e.type}@${e.gameTime}`);
    } else if (counts) {
      const newKills = snap.kills - m.kills;
      if (newKills > 0) {
        for (let i = 0; i < newKills; i++) m.killTimes.push(t);
        // A chain of kills, each within the gap of the one before.
        let chain = 1;
        for (let i = m.killTimes.length - 1; i > 0 && m.killTimes[i]! - m.killTimes[i - 1]! <= MULTI_KILL_GAP_S; i--) chain++;
        m.killTimes = m.killTimes.slice(-6);
        if (chain >= 5) found.push("rampage");
        else if (chain === 4) found.push("ultra");
        else if (chain === 3) found.push("triple");
      }
      if (snap.killStreak > m.killStreak) {
        for (const n of [3, 7, 10]) if (m.killStreak < n && snap.killStreak >= n) found.push(n === 3 ? "spree" : "streak");
      }
      if (newKills > 0 || snap.assists > m.assists) m.deathRun = 0;
      if (snap.deaths > m.deaths) {
        m.deathRun += snap.deaths - m.deaths;
        found.push(m.deathRun === 4 || m.deathRun === 7 ? "deathStreak" : "death");
      }
      for (const e of snap.events) {
        const key = `${e.type}@${e.gameTime}`;
        if (m.seenEvents.has(key)) continue;
        m.seenEvents.add(key);
        if (e.type === "roshan_killed") found.push((e.killedByTeam ?? e.team) === m.team ? "roshanUs" : "roshanThem");
      }
    }
    if (counts) {
      m.kills = snap.kills;
      m.deaths = snap.deaths;
      m.assists = snap.assists;
      m.killStreak = snap.killStreak;
    }
    m.gameTime = t;

    if (over && !m.ended && snap.winTeam && snap.winTeam !== "none") {
      m.ended = true;
      const won = m.team ? snap.winTeam === m.team : null;
      void this.finish(m, won);
      if (won !== null) found.unshift(won ? "win" : "loss");
    }
    const top = PRIORITY.find((k) => found.includes(k));
    if (top) void this.react(top, { hero: m.hero, kills: m.kills, deaths: m.deaths, assists: m.assists, n: top === "deathStreak" ? m.deathRun : m.killStreak, minutes: Math.max(0, Math.round(t / 60)) });
  }

  private async finish(m: MatchState, won: boolean | null): Promise<void> {
    const hero = await this.d.opendota.heroName(m.hero).catch(() => m.hero);
    const party = this.partyIds();
    this.d.db
      .prepare(
        `INSERT INTO dota_matches (match_id, account_id, at, hero, kills, deaths, assists, won, duration, party) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id) DO NOTHING`,
      )
      .run(m.id, m.accountId, this.d.now(), hero, m.kills, m.deaths, m.assists, won === null ? null : won ? 1 : 0, Math.round(m.gameTime), JSON.stringify(party.ids));
    const acc = this.named(m.accountId);
    this.d.activity.add("dota", `${won === null ? "Game over" : won ? "Won" : "Lost"}${acc.name ? ` on ${acc.name}` : ""}: ${hero} ${m.kills}/${m.deaths}/${m.assists}, ${Math.round(m.gameTime / 60)} min`, {
      Match: m.id,
      ...(party.ids.length ? { Party: party.ids.map((id) => this.friendLabel(id)).join(", ") } : {}),
    });
  }

  private async react(kind: ReactionKind, f: ReactionFacts): Promise<void> {
    const s = this.s;
    if (s.reactions === "off" || (s.reactOnlyLive && !this.d.live.isLive)) return;
    const big = BIG.has(kind);
    const now = this.d.now();
    if (!big) {
      if (now - this.lastSmallAt < s.smallGapSeconds * 1000) return;
      this.lastSmallAt = now;
    }
    const facts = { ...f, hero: await this.d.opendota.heroName(f.hero).catch(() => f.hero) };
    let text: string | null = null;
    if ((s.reactions === "ai" || (s.reactions === "mix" && big)) && this.d.aiLine) {
      text = await this.d.aiLine(describeMoment(kind, facts)).catch((err: Error) => {
        this.d.log.warn({ err: err.message }, "dota reaction: AI failed, using a written line");
        return null;
      });
    }
    try {
      let line = text;
      if (!line) {
        const e = emoteForMood(MOOD[kind], this.d.rng);
        line = `${pickLine(kind, facts, this.d.rng, this.T)}${e ? ` ${emoteTag(e)}` : ""}`;
      }
      await this.d.say(line);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "dota reaction not sent");
    }
  }

  // ---- party ----------------------------------------------------------------------------------------------------

  /** The patron's order "camelbot falconla oynuyorum" (empty = alone). Returns a problem to tell him, if any. */
  setParty(names: string[]): string | undefined {
    const ids: number[] = [];
    const unknown: string[] = [];
    for (const raw of names.map((n) => n.trim()).filter(Boolean)) {
      const f = this.find(raw);
      if (f?.friend) ids.push(f.id);
      else unknown.push(raw);
    }
    this.manualParty = { ids: [...new Set(ids)], at: this.d.now() };
    this.d.activity.add("dota", ids.length ? `Party set: ${ids.map((id) => this.friendLabel(id)).join(", ")}` : "Party set: alone");
    return unknown.length ? t("dota.party.unknown", { address: this.A, names: unknown.join(", ") }) : undefined;
  }

  /** Live party from Steam when fresh, else what the patron said, else unknown. */
  private partyIds(): { ids: number[]; against: number[]; source: "live" | "you" | null } {
    const now = this.d.now();
    if (this.liveParty && now - this.liveParty.at < 3 * STEAM_POLL_MS) return { ids: this.liveParty.ids, against: this.liveParty.against, source: "live" };
    if (this.manualParty && now - this.manualParty.at < 12 * 3_600_000) return { ids: this.manualParty.ids, against: [], source: "you" };
    return { ids: [], against: [], source: null };
  }

  /** Every minute while Dota runs: which friends are in Dota, and (if Steam allows) who is in the patron's match. */
  async pollSteam(): Promise<void> {
    if (this.polling || !this.d.steam.available() || !this.running() || !this.s.friends.length) return;
    const me = this.current();
    if (!me) return;
    this.polling = true;
    try {
      const friends = this.s.friends.map((f) => f.id);
      const presence = await this.d.steam.presence([me.id, ...friends].map(toSteam64));
      const by = new Map(presence.map((p) => [p.steam64, p]));
      this.inDota = friends.filter((id) => by.get(toSteam64(id))?.gameId === "570");
      const mine = by.get(toSteam64(me.id));
      if (!mine) {
        this.steamStatus = "Your Steam profile is private, so Steam shows nothing";
        return;
      }
      if (!mine.serverId) {
        this.steamStatus = mine.gameId === "570" ? "In Dota, not in a match (or Steam hides the match)" : "Steam does not show you in Dota";
        return;
      }
      const live = await this.d.steam.livePlayers(mine.serverId);
      if (!live) {
        this.steamStatus = "Steam has no live player list for this match";
        return;
      }
      const myTeam = live.teams.find((t) => t.players.some((p) => p.accountId === me.id));
      const ids = new Set(friends);
      const mates = (myTeam?.players ?? []).map((p) => p.accountId).filter((id) => ids.has(id));
      const against = live.teams.filter((t) => t !== myTeam).flatMap((t) => t.players.map((p) => p.accountId)).filter((id) => ids.has(id));
      this.liveParty = { ids: mates, against, at: this.d.now() };
      this.steamStatus = "Live: Steam shows who is in your match";
    } catch (err) {
      this.steamStatus = `Steam error: ${(err as Error).message}`;
    } finally {
      this.polling = false;
    }
  }

  // ---- chat answers ---------------------------------------------------------------------------------------------

  private async loadRank(id: number): Promise<string | null> {
    try {
      const p = await this.d.opendota.player(id);
      const r = rankText(p.rankTier, p.leaderboard);
      this.ranks.set(id, r);
      this.visible.set(id, p.name !== null);
      return r;
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "OpenDota rank not loaded");
      return this.ranks.get(id) ?? null;
    }
  }

  private since(): { at: number; label: string } {
    const live = this.d.live;
    if (live.isLive && live.startedAt) return { at: live.startedAt, label: t("dota.since.stream") };
    return { at: startOfDay(this.d.now(), this.d.settings.get().bot.timezone), label: t("dota.since.today") };
  }

  /** Finished games since `at`: CamelBot's own record plus OpenDota's, merged by match id. */
  private async results(accountId: number, at: number): Promise<Array<{ matchId: string; won: boolean | null; endedAt: number; hero: string; k: number; d: number; a: number; durationS: number }>> {
    const local = this.d.db
      .prepare("SELECT match_id, won, at, hero, kills, deaths, assists, duration FROM dota_matches WHERE account_id = ? AND at >= ? ORDER BY at DESC")
      .all(accountId, at) as Array<{ match_id: string; won: number | null; at: number; hero: string | null; kills: number; deaths: number; assists: number; duration: number }>;
    const out = new Map(
      local.map((r) => [r.match_id, { matchId: r.match_id, won: r.won === null ? null : r.won === 1, endedAt: r.at, hero: r.hero ?? "?", k: r.kills, d: r.deaths, a: r.assists, durationS: r.duration }]),
    );
    try {
      for (const m of await this.d.opendota.recentMatches(accountId)) {
        if (m.endedAt < at || out.has(m.matchId)) continue;
        out.set(m.matchId, { matchId: m.matchId, won: m.won, endedAt: m.endedAt, hero: await this.d.opendota.heroName(m.heroId), k: m.kills, d: m.deaths, a: m.assists, durationS: m.durationS });
      }
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "OpenDota matches not loaded");
    }
    return [...out.values()].sort((x, y) => y.endedAt - x.endedAt);
  }

  private async record(accountId: number, at: number): Promise<{ w: number; l: number }> {
    const r = await this.results(accountId, at);
    return { w: r.filter((x) => x.won === true).length, l: r.filter((x) => x.won === false).length };
  }

  async rankLine(arg?: string): Promise<string> {
    if (!this.s.enabled) return t("dota.off");
    const target = arg ? this.find(arg) : this.current();
    if (!target) return arg ? t("dota.unknownAccount", { name: arg.slice(0, 30) }) : t("dota.noAccount");
    const rank = await this.loadRank(target.id);
    const who = "friend" in target && target.friend ? this.friendLabel(target.id) : target.name && this.s.showAccountName ? target.name : this.T;
    const rankPart = rank ?? t(this.visible.get(target.id) === false ? "dota.rank.hidden" : "dota.rank.none");
    if ("friend" in target && target.friend) return `${who}: ${rankPart}`;
    const since = this.since();
    const rec = await this.record(target.id, since.at);
    const line = `${who}: ${rankPart}${rec.w + rec.l ? ` · ${since.label.toLocaleLowerCase(chatLang())} ${rec.w}W ${rec.l}L` : ""}`;
    return who === this.T ? upperFirst(line) : line;
  }

  async wlLine(): Promise<string> {
    if (!this.s.enabled) return t("dota.off");
    const since = this.since();
    const ids = new Set([...this.s.accounts.map((a) => a.id), ...(this.current() ? [this.current()!.id] : [])]);
    const parts: Array<{ name: string | null; w: number; l: number }> = [];
    for (const id of ids) {
      const rec = await this.record(id, since.at);
      if (rec.w + rec.l) parts.push({ name: this.named(id).name, ...rec });
    }
    if (!parts.length) return t("dota.wl.none", { since: since.label });
    if (!this.s.showAccountName || parts.length === 1) {
      const w = parts.reduce((s, p) => s + p.w, 0);
      const l = parts.reduce((s, p) => s + p.l, 0);
      const name = parts.length === 1 && this.s.showAccountName && parts[0]!.name ? ` (${parts[0]!.name})` : "";
      return `${since.label}${name}: ${w}W ${l}L`;
    }
    return `${since.label}: ${parts.map((p) => `${p.name ?? "?"} ${p.w}W ${p.l}L`).join(" · ")}`;
  }

  async lastGameLine(): Promise<string> {
    if (!this.s.enabled) return t("dota.off");
    const acc = this.current();
    if (!acc) return t("dota.noAccount");
    const [m] = await this.results(acc.id, 0);
    if (!m) return t("dota.last.none");
    const ago = Math.max(1, Math.round((this.d.now() - m.endedAt) / 60_000));
    const when = ago < 60 ? t("dota.ago.m", { n: ago }) : ago < 1440 ? t("dota.ago.h", { n: Math.round(ago / 60) }) : t("dota.ago.d", { n: Math.round(ago / 1440) });
    const result = t(m.won === null ? "dota.result.ended" : m.won ? "dota.result.won" : "dota.result.lost");
    const name = acc.name && this.s.showAccountName ? ` (${acc.name})` : "";
    return t("dota.last", { name, hero: m.hero, kda: `${m.k}/${m.d}/${m.a}`, result, minutes: Math.round(m.durationS / 60), when, link: `dotabuff.com/matches/${m.matchId}` });
  }

  partyLine(): string {
    if (!this.s.enabled) return t("dota.off");
    const acc = this.current();
    const title = this.T;
    if (!this.running()) {
      const last = acc?.name && this.s.showAccountName ? t("dota.party.lastAccount", { name: acc.name }) : "";
      return t("dota.party.notInDota", { title, last });
    }
    const p = this.partyIds();
    const where = this.onAccount(acc);
    const names = p.ids.map((id) => this.friendLabel(id)).join(", ");
    if (p.source === "live") {
      const against = p.against.length ? t("dota.party.against", { names: p.against.map((id) => this.friendLabel(id)).join(", ") }) : "";
      return t(p.ids.length ? "dota.party.liveWith" : "dota.party.liveNone", { title, where, names, against });
    }
    if (p.source === "you") return t(p.ids.length ? "dota.party.with" : "dota.party.alone", { title, where, names });
    const around = this.inDota.length ? t("dota.party.around", { names: this.inDota.map((id) => this.friendLabel(id)).join(", ") }) : "";
    return t(where ? "dota.party.onAccount" : "dota.party.inDota", { title, where, around });
  }

  accountLine(): string {
    if (!this.s.enabled) return t("dota.off");
    const acc = this.current();
    if (!acc) return t("dota.noAccount");
    const name = acc.name && this.s.showAccountName ? `${acc.name} · ` : "";
    const link = `dotabuff.com/players/${acc.id}`;
    return this.running() ? t("dota.account", { title: this.T, name, link }) : t("dota.account.last", { name, link });
  }

  /** One line for the AI's context, so CamelBot knows what the patron is playing. */
  contextLine(): string | null {
    if (!this.s.enabled || !this.s.accounts.length) return null;
    const acc = this.current();
    if (!acc) return null;
    const label = acc.name && this.s.showAccountName ? acc.name : "his account";
    const rank = this.ranks.get(acc.id);
    if (!this.running()) return `DOTA: not in Dota right now (last account: ${label}${rank ? `, ${rank}` : ""})`;
    const m = this.match && this.last?.matchId === this.match.id && this.last.activity === "playing" ? this.match : null;
    const p = this.partyIds();
    const party = p.ids.length ? `, playing with ${p.ids.map((id) => this.friendLabel(id)).join(", ")}` : p.source === "you" ? ", playing alone" : "";
    if (!m) return `DOTA: in the Dota menu on ${label}${rank ? ` (${rank})` : ""}${party}`;
    return `DOTA: in a match on ${label}${rank ? ` (${rank})` : ""}: ${m.hero.replace(/^npc_dota_hero_/, "")}, ${m.kills}/${m.deaths}/${m.assists}, ${Math.round(m.gameTime / 60)} min${party}`;
  }

  /** For the panel. */
  status() {
    const acc = this.current();
    const m = this.match && this.last?.matchId === this.match.id && this.last.activity === "playing" ? this.match : null;
    const p = this.partyIds();
    return {
      running: this.running(),
      lastDataAt: this.lastAt || null,
      account: acc ? { ...acc, known: acc.name !== null } : null,
      activity: this.last?.activity ?? null,
      match: m ? { id: m.id, hero: m.hero, kills: m.kills, deaths: m.deaths, assists: m.assists, minutes: Math.round(m.gameTime / 60) } : null,
      party: { ids: p.ids, against: p.against, source: p.source, labels: p.ids.map((id) => this.friendLabel(id)) },
      inDota: this.inDota.map((id) => this.friendLabel(id)),
      steam: { available: this.d.steam.available(), status: this.steamStatus },
      rank: acc ? (this.ranks.get(acc.id) ?? null) : null,
    };
  }

  start(): void {
    this.timer = setInterval(() => void this.pollSteam(), STEAM_POLL_MS);
    this.timer.unref();
    const acc = this.current();
    if (acc && this.s.enabled) void this.loadRank(acc.id);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
