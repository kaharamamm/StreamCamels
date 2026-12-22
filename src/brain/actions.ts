import { foldTr } from "../core/text.js";
import { ownerWords, t, type LineKey, type Say, type Vars } from "../i18n/i18n.js";
import { stripEmotes } from "../kick/emotes.js";
import type { ViewerDirectory } from "../core/viewers.js";
import type { Logger } from "../logger.js";
import type { KickApi } from "../kick/api.js";
import { CustomCommands, type CustomCommands as CustomCommandStore } from "../plugins/customCommands.js";
import type { Polls } from "../plugins/polls.js";
import type { TimerStore } from "../plugins/timers.js";
import type { MemoryStore } from "./memory.js";
import type { BrainAction } from "./persona.js";

/** Long enough for a spoken order: the question is read aloud and answered by voice (60 s ran out, 19 Dec 2026). */
const CONFIRM_TTL_MS = 180_000;
// The chat language's own "yes" / "no" words count too (king.word.yes, king.word.no).
const YES = new Set(["evet", "onayla", "onayliyorum", "tamam", "yap", "olur", "evet yap", "yes", "confirm", "ok", "okay", "do it", "yes do it"]);
const NO = new Set(["hayir", "iptal", "vazgec", "yapma", "dur", "no", "cancel", "stop", "dont"]);
/** Single words that say yes or no inside a short answer ("camelbot evet onayliyorum", "yes do it"). */
const YES_WORDS = new Set(["evet", "onayla", "onayliyorum", "onayladim", "tamam", "yap", "olur", "aynen", "tabii", "yes", "yeah", "yep", "confirm", "confirmed", "ok", "okay", "sure"]);
/** Yes words that also open an ordinary sentence. */
const PASSING_YES = new Set(["tamam", "ok", "okay", "olur", "sure", "tabii", "aynen", "yeah", "yap"]);
/** What may stand beside them in an answer. */
const ANSWER_FILLER = new Set(["et", "edelim", "yapalim", "yapabilirsin", "edebilirsin", "artik", "lutfen", "hadi", "hemen", "sil", "gonder", "onu", "bunu", "oyle", "o", "zaman", "ki", "abi", "kanka", "please", "do", "it", "go", "ahead", "then", "that", "now", "just", "hey", "ya"]);
const NO_WORDS = new Set(["hayir", "iptal", "vazgec", "vazgectim", "yapma", "dur", "no", "nope", "cancel", "stop", "dont"]);
/** A longer sentence is an order or a question, not an answer, even when it has "evet" in it. */
const MAX_ANSWER_WORDS = 8;

export interface ExecutorDeps {
  api: KickApi;
  viewers: ViewerDirectory;
  memory: MemoryStore;
  commands: CustomCommandStore;
  timers: TimerStore;
  polls: Polls;
  homeId: () => number | undefined;
  botUserId: () => number | undefined;
  say: (text: string) => Promise<void>;
  log: Logger;
  now?: () => number;
  /** Records the patron's timeouts, bans and unbans in the mod log (shown as "by you" in the panel). */
  onModeration?: (entry: { userId: number; username: string; action: string; detail: string | null }) => void;
  /** How to address the streamer in CamelBot's own lines ("Kralım", "boss"). */
  owner?: () => { address: string };
  /** "camelbot falconla oynuyorum": who the patron plays Dota with. Returns a problem to tell him, if any. */
  setParty?: (names: string[]) => string | undefined;
  /** "camelbot dota bilgini güncelle": starts a knowledge update. False when one is already running. */
  updateDota?: (full: boolean) => boolean;
  /** Posts in another Kick channel's chat (closest name). Returns what to tell the King. */
  sayInChannel?: (channel: string, text: string) => Promise<string | undefined>;
  /** Moderator tools Kick's API lacks, done through CamelBot's kick.com login. Each returns a problem to tell the King, if any. */
  site?: {
    chatMode(mode: "emotes" | "subs" | "followers" | "slow", on: boolean, value: number | null): Promise<string | undefined>;
    clearChat(): Promise<string | undefined>;
    startPrediction(title: string, outcomes: [string, string], minutes: number): Promise<string | undefined>;
    endPrediction(winner: string | null, how: string | null): Promise<string | undefined>;
    /** True when CamelBot's kick.com login is set (then polls are Kick's own). */
    configured(): boolean;
    startPoll(question: string, options: string[], seconds: number): Promise<string | undefined>;
    endPoll(): Promise<string | undefined>;
    /** Pins the user's latest message, or posts `text` as CamelBot and pins that. */
    pin(who: { userId: number; username: string } | null, text: string | null, minutes: number): Promise<string | undefined>;
    unpin(): Promise<string | undefined>;
    mature(on: boolean): Promise<string | undefined>;
  };
  /** CamelBot's own name: it may stand in a spoken yes. */
  botName?: () => string;
  /** Song requests (queue and player). Returns what to tell the King, if anything. */
  songs?: (what: string, text: string | null, value: number | null) => Promise<string | undefined>;
  /** CamelBot's voice: switch, back to its own, or skip what it is reading aloud. Returns a problem to tell the King. */
  voice?: (what: string, name: string | null) => Promise<string | undefined>;
  /** Giveaways in chat (start, draw, redraw, cancel). Returns a problem to tell the King, if any. */
  giveaway?: (what: "start" | "draw" | "redraw" | "cancel", prize: string, minutes: number) => Promise<string | undefined>;
  /** Marks this moment of the stream. Returns what to tell the King. */
  marker?: (note: string) => Promise<string | undefined>;
  /** Switches the OBS scene (now, or in `minutes`), "back", or "cancel". Returns what to tell the King, if anything. */
  scene?: (name: string, minutes: number) => Promise<string | undefined>;
  /** Clears the hero vote (the "Pick a hero" reward). */
  resetHeroVotes?: () => void;
  /** Deletes a user's latest chat messages. Returns how many were deleted. */
  deleteMessages?: (userId: number, count: number) => Promise<number>;
  /** The King's Discord server (src/discord): runs the discord_* orders. Each returns what to tell the King, if anything. */
  discord?: {
    run(a: BrainAction, origin: OrderOrigin): Promise<string | undefined>;
    /** Before answering: a problem with the order (the person or channel is not there), else undefined. */
    check(a: BrainAction, made: MadeInOrder): Promise<string | undefined>;
  };
}

/** Where an order was given (Discord orders like "say it here" use it). */
export interface OrderOrigin {
  discordChannelId?: string | null;
  /** The King's message with the order ("delete the last 5" means the 5 before it). */
  discordMessageId?: string | null;
  /** Who gave it on Discord ("come to my channel" from a moderator means theirs). */
  discordUserId?: string | null;
}

/** Channel and role names made earlier in the same order (not on the server yet when it is checked). */
export interface MadeInOrder {
  channels: Set<string>;
  roles: Set<string>;
}

/** Does what the patron asks. Destructive actions wait for his "evet". Returns lines to post in chat (problems, confirmations). */
export class ActionExecutor {
  private pending: { actions: BrainAction[]; expiresAt: number; origin: OrderOrigin } | undefined;
  /** The last "needs your OK" line (said shorter in voice, with the list written in the chat). */
  lastAsk: { line: string; count: number } | undefined;
  private readonly now: () => number;

  constructor(private readonly d: ExecutorDeps) {
    this.now = d.now ?? Date.now;
  }

  /** How CamelBot addresses the streamer ("Kralım", "boss"). */
  private get k(): string {
    return this.d.owner?.().address ?? ownerWords({ ownerAddress: "", ownerTitle: "" }).address;
  }

  /** A line to the streamer: {address} is filled in (a line that starts with it gets a capital). */
  private say(key: LineKey, vars?: Vars): string {
    return t(key, { address: this.k, ...vars });
  }

  static needsConfirmation(a: BrainAction): boolean {
    return (
      a.type === "ban" ||
      a.type === "remove_command" ||
      a.type === "remove_timer" ||
      a.type === "forget_user" ||
      (a.type === "timeout" && (a.minutes ?? 0) > 60) ||
      a.type === "discord_kick" ||
      a.type === "discord_ban" ||
      a.type === "discord_delete_channel" ||
      a.type === "discord_delete_role" ||
      a.type === "discord_role_rights" ||
      a.type === "discord_server_settings" ||
      (a.type === "discord_timeout" && (a.minutes ?? 0) > 60) ||
      (a.type === "discord_delete_messages" && (a.minutes ?? 1) > 20) ||
      // A name that only partly matched, or a role with moderator rights: he sees who and what it really is first.
      Boolean(a.found?.guess || a.found?.power)
    );
  }

  /** Who an action's `target` may be; null when the action has no person as target. */
  private static targetRules(a: BrainAction): { allowPatron?: boolean; allowBot?: boolean } | null {
    switch (a.type) {
      case "timeout":
      case "ban":
      case "unban":
        return {};
      case "forget_user":
      case "remember_note":
        return { allowPatron: true };
      case "delete_messages":
        return { allowPatron: true, allowBot: true };
      case "pin_message":
        return a.text?.trim() ? null : { allowPatron: true, allowBot: true };
      default:
        return null;
    }
  }

  /**
   * Drops orders whose person cannot be found or is off-limits (the King, CamelBot), with the reason, before
   * CamelBot answers: so it never says "banning X, say evet" about someone who does not exist.
   */
  async precheck(actions: BrainAction[]): Promise<{ keep: BrainAction[]; problems: string[] }> {
    const keep: BrainAction[] = [];
    const problems: string[] = [];
    const made: MadeInOrder = { channels: new Set(), roles: new Set() };
    for (const a of actions) {
      // Removing a command or timer that does not exist: say so instead of asking for "evet" first.
      if (a.type === "remove_command") {
        const name = a.target ? CustomCommands.normalizeName(a.target) : undefined;
        if (!name || !this.d.commands.get(name)) {
          problems.push(this.say("king.noCommand", { name: (a.target ?? "?").replace(/^!/, "") }));
          continue;
        }
      }
      if (a.type === "remove_timer") {
        const id = Number((a.target ?? "").replace(/^#/, ""));
        if (!this.d.timers.all().some((t) => t.id === id)) {
          problems.push(this.say("king.noTimer", { id: (a.target ?? "?").replace(/^#/, "") }));
          continue;
        }
      }
      if (a.type.startsWith("discord_") && this.d.discord) {
        const problem = await this.d.discord.check(a, made);
        if (problem) {
          if (!problems.includes(problem)) problems.push(problem);
          continue;
        }
        // "Make a Dire category and lock it": later orders may name what the earlier ones make.
        if (a.type === "discord_create_channel" && a.text?.trim()) made.channels.add(letters(a.text));
        if (a.type === "discord_create_role" && a.text?.trim()) made.roles.add(letters(a.text));
      }
      const rules = ActionExecutor.targetRules(a);
      if (rules) {
        const who = await this.target(a.target, rules);
        if (typeof who === "string") {
          if (!problems.includes(who)) problems.push(who);
          continue;
        }
      }
      keep.push(a);
    }
    return { keep, problems };
  }

  hasPending(): boolean {
    return this.pending !== undefined && this.pending.expiresAt > this.now();
  }

  /** What is waiting for the patron's OK, in words (say = english for the panel's confirm card). */
  pendingSummary(say: Say = t): string | undefined {
    return this.hasPending() ? (this.pending?.actions ?? []).map((a) => describe(a, say)).join(", ") : undefined;
  }

  async run(actions: BrainAction[], origin: OrderOrigin = {}): Promise<string[]> {
    const lines: string[] = [];
    const later: BrainAction[] = [];
    for (const a of actions) {
      if (ActionExecutor.needsConfirmation(a)) later.push(a);
      else {
        const msg = await this.exec(a, origin);
        if (msg) lines.push(msg);
      }
    }
    if (later.length) {
      // One "yes" answers one question: an earlier one still waiting is dropped, and the King is told (not when he repeats it).
      const before = this.hasPending() ? (this.pending?.actions ?? []) : [];
      if (before.length && JSON.stringify(before) !== JSON.stringify(later)) lines.push(this.say("king.dropped", { list: before.map((x) => describe(x)).join(", ") }));
      this.pending = { actions: later, expiresAt: this.now() + CONFIRM_TTL_MS, origin };
      const line = this.say("king.needsOk", { list: later.map((x) => describe(x)).join(", "), yes: t("king.word.yes"), no: t("king.word.no") });
      this.lastAsk = { line, count: later.length };
      lines.push(line);
    }
    return lines;
  }

  /** Handles the patron's "yes" / "cancel" (in either language, or the chat's own words). Undefined = not an answer. */
  async answer(content: string): Promise<string[] | undefined> {
    if (!this.hasPending()) return undefined;
    const said = foldTr(content).replace(/[.!?]+$/g, "").trim();
    if (NO.has(said) || said === foldTr(t("king.word.no"))) return this.confirm(false);
    if (YES.has(said) || said === foldTr(t("king.word.yes"))) return this.confirm(true);
    // Spoken answers come with the name and more words: "CamelBot, evet onaylıyorum", "evet, yap artık".
    const words = said.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!words.length || words.length > MAX_ANSWER_WORDS) return undefined;
    const yes = words.some((w) => YES_WORDS.has(w) || w === foldTr(t("king.word.yes")));
    const no = words.some((w) => NO_WORDS.has(w) || w === foldTr(t("king.word.no")));
    // "Tamam arkadaşlar başlıyoruz" is not an answer: a word people also say in passing counts only among words of an answer.
    const plain = yes && !no && words.every((w) => PASSING_YES.has(w) || !YES_WORDS.has(w));
    if (plain && !words.every((w) => PASSING_YES.has(w) || ANSWER_FILLER.has(w) || this.isName(w))) return undefined;
    if (yes !== no) return this.confirm(yes);
    return undefined;
  }

  /** The bot's name, also with a Turkish ending ("camelbota"). */
  private isName(word: string): boolean {
    const name = foldTr(this.d.botName?.() ?? "camelbot").replace(/[^\p{L}\p{N}]+/gu, "");
    return word.startsWith(name) || (name.endsWith("bot") && (word === "bot" || word === name.slice(0, -3)));
  }

  /** The patron's OK (or no) for what is waiting; undefined when nothing is. */
  async confirm(yes: boolean): Promise<string[] | undefined> {
    if (!this.hasPending()) return undefined;
    if (!yes) {
      this.pending = undefined;
      return [this.say("king.cancelled")];
    }
    const actions = this.pending?.actions ?? [];
    const origin = this.pending?.origin ?? {};
    this.pending = undefined;
    const lines: string[] = [];
    for (const a of actions) {
      const msg = await this.exec(a, origin);
      if (msg) lines.push(msg);
    }
    return lines.length ? lines : [this.say("king.done")];
  }

  /** Runs one action. Returns a message only when something needs saying (failures, results). */
  private async exec(a: BrainAction, origin: OrderOrigin = {}): Promise<string | undefined> {
    if (a.type.startsWith("discord_")) {
      if (!this.d.discord) return this.say("king.notSetUp", { what: t("king.feature.discord") });
      return this.d.discord.run(a, origin);
    }
    try {
      switch (a.type) {
        case "set_title": {
          // Titles cannot show emotes: "[emote:37226:KEKW] atan adam" becomes "KEKW atan adam".
          const title = stripEmotes(a.text ?? "");
          if (!title) return this.say("king.title.unclear");
          await this.d.api.updateChannel({ stream_title: title.slice(0, 140) });
          return undefined;
        }
        case "set_category": {
          const wanted = stripEmotes(a.text ?? "");
          if (!wanted) return this.say("king.category.which");
          const found = await this.d.api.searchCategories(wanted);
          const exact = found.find((c) => foldTr(c.name) === foldTr(wanted)) ?? found[0];
          if (!exact) return this.say("king.category.notFound", { name: wanted });
          await this.d.api.updateChannel({ category_id: exact.id });
          return exact.name.toLowerCase() === wanted.toLowerCase() ? undefined : t("king.category.set", { name: exact.name });
        }
        case "timeout":
        case "ban":
        case "unban": {
          const who = await this.target(a.target);
          if (typeof who === "string") return who;
          const home = this.d.homeId();
          if (!home) return this.say("king.noChannelInfo");
          if (a.type === "unban") await this.d.api.unbanUser(home, who.userId);
          else await this.d.api.banUser(home, who.userId, { ...(a.type === "timeout" ? { minutes: timeoutMinutes(a) } : {}), reason: a.text ?? t("king.ban.reason") });
          this.d.onModeration?.({
            userId: who.userId,
            username: who.username,
            action: a.type === "timeout" ? `timeout ${timeoutMinutes(a)}m` : a.type,
            detail: a.text ?? null,
          });
          return a.type === "ban" ? t("king.banned", { name: who.username }) : undefined;
        }
        case "add_command": {
          const name = a.target ? CustomCommands.normalizeName(a.target) : undefined;
          if (!name || !a.text?.trim()) return this.say("king.command.unclear");
          this.d.commands.set(name, a.text.trim(), "patron");
          return undefined;
        }
        case "remove_command": {
          const name = a.target ? CustomCommands.normalizeName(a.target) : undefined;
          return name && this.d.commands.remove(name) ? undefined : this.say("king.noCommand", { name: a.target ?? "?" });
        }
        case "add_timer": {
          if (!a.text?.trim()) return this.say("king.timer.empty");
          const id = this.d.timers.add(a.text.trim(), a.minutes ?? 15, "patron");
          return t("king.timer.added", { id });
        }
        case "remove_timer": {
          const id = Number((a.target ?? "").replace(/^#/, ""));
          return Number.isInteger(id) && this.d.timers.remove(id) ? undefined : this.say("king.noTimer", { id: a.target ?? "?" });
        }
        case "start_poll": {
          const question = stripEmotes(a.text ?? "");
          const options = (a.options ?? []).map((o) => stripEmotes(o)).filter(Boolean);
          const minutes = Math.max(1, a.minutes ?? 2);
          if (question.length < 2 || options.length < 2) return this.say("king.poll.needs");
          if (this.d.polls.isActive) return this.say("king.poll.open");
          // Kick's own poll when CamelBot is logged in to kick.com and it fits Kick's limits (5 min, 6 options).
          if (this.d.site?.configured() && minutes <= 5 && options.length <= 6) return this.d.site.startPoll(question, options, minutes * 60);
          return this.d.polls.start(question, options, minutes);
        }
        case "end_poll": {
          if (this.d.polls.isActive) return this.d.polls.end();
          if (this.d.site?.configured()) return this.d.site.endPoll();
          return this.say("king.poll.none");
        }
        case "delete_messages": {
          if (!this.d.deleteMessages) return this.say("king.notSetUp", { what: t("king.feature.deleteMessages") });
          const who = await this.target(a.target, { allowPatron: true, allowBot: true });
          if (typeof who === "string") return who;
          const wanted = Math.min(20, Math.max(1, a.minutes ?? 1));
          const n = await this.d.deleteMessages(who.userId, wanted);
          if (n === 0) return this.say("king.delete.none", { name: who.username });
          this.d.onModeration?.({ userId: who.userId, username: who.username, action: n === 1 ? "message deleted" : `${n} messages deleted`, detail: a.text ?? null });
          return undefined;
        }
        case "pin_message": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.pin") });
          const text = a.text?.trim() ? a.text.trim() : null;
          let who: { userId: number; username: string } | null = null;
          if (!text) {
            const found = await this.target(a.target, { allowPatron: true, allowBot: true });
            if (typeof found === "string") return found;
            who = found;
          }
          return this.d.site.pin(who, text, Math.min(60, Math.max(1, a.minutes ?? 20)));
        }
        case "unpin_message": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.pin") });
          return this.d.site.unpin();
        }
        case "voice": {
          if (!this.d.voice) return this.say("king.notSetUp", { what: t("king.feature.voice") });
          return this.d.voice(foldTr(a.target ?? ""), a.text?.trim() || null);
        }
        case "giveaway": {
          if (!this.d.giveaway) return this.say("king.notSetUp", { what: t("king.feature.giveaway") });
          const w = foldTr(a.target ?? "start");
          const what = /redraw|reroll|yeniden|tekrar/.test(w) ? "redraw" : /draw|cek|bitir/.test(w) ? "draw" : /cancel|iptal/.test(w) ? "cancel" : "start";
          return this.d.giveaway(what, stripEmotes(a.text ?? ""), Math.max(0, a.minutes ?? 0));
        }
        case "marker": {
          if (!this.d.marker) return this.say("king.notSetUp", { what: t("king.feature.markers") });
          return this.d.marker(stripEmotes(a.text ?? ""));
        }
        case "obs_scene": {
          if (!this.d.scene) return this.say("king.notSetUp", { what: t("king.feature.obs") });
          return this.d.scene((a.target ?? "").trim(), Math.max(0, a.minutes ?? 0));
        }
        case "reset_hero_votes": {
          if (!this.d.resetHeroVotes) return this.say("king.notSetUp", { what: t("king.feature.heroVotes") });
          this.d.resetHeroVotes();
          return undefined;
        }
        case "song": {
          if (!this.d.songs) return this.say("king.notSetUp", { what: t("king.feature.songs") });
          return this.d.songs(foldTr(a.target ?? ""), a.text?.trim() || null, a.minutes);
        }
        case "set_mature": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.mature") });
          return this.d.site.mature(!/off|kapa|kaldir/i.test(foldTr(a.text ?? "on")));
        }
        case "say": {
          if (a.text?.trim()) await this.d.say(a.text.trim());
          return undefined;
        }
        case "remember_note": {
          const who = await this.target(a.target, { allowPatron: true });
          if (typeof who === "string") return who;
          if (a.text?.trim()) this.d.memory.addNote(who.userId, stripEmotes(a.text));
          return undefined;
        }
        case "set_party": {
          if (!this.d.setParty) return this.say("king.notSetUp", { what: t("king.feature.dota") });
          const names = (a.target ?? "").split(/,|&|\s+ve\s+|\s+and\s+/i).map((n) => n.trim()).filter(Boolean);
          return this.d.setParty(names);
        }
        case "say_in_channel": {
          if (!this.d.sayInChannel) return this.say("king.notSetUp", { what: t("king.feature.otherChannels") });
          if (!a.target?.trim() || !a.text?.trim()) return this.say("king.channel.unclear");
          return await this.d.sayInChannel(a.target.trim(), a.text.trim());
        }
        case "chat_mode": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.chatModes") });
          const mode = foldTr(a.target ?? "");
          const which = /emo/.test(mode) ? "emotes" : /sub|abone/.test(mode) ? "subs" : /follow|takip/.test(mode) ? "followers" : /slow|yavas/.test(mode) ? "slow" : null;
          if (!which) return this.say("king.chatMode.unclear");
          const on = !/off|kapa/i.test(a.text ?? "on");
          // Kick's limits (checked live): slow mode 1-300 seconds, followers-only 0-600 minutes of following.
          const max = which === "slow" ? 300 : which === "followers" ? 600 : null;
          const value = max !== null && a.minutes !== null ? Math.min(max, Math.max(which === "slow" ? 1 : 0, a.minutes)) : a.minutes;
          const problem = await this.d.site.chatMode(which, on, value);
          if (problem || !on || max === null || value === a.minutes) return problem;
          return this.say(which === "slow" ? "king.slow.max" : "king.followers.max", { n: value });
        }
        case "clear_chat": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.clearChat") });
          return this.d.site.clearChat();
        }
        case "start_prediction": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.prediction") });
          const outcomes = (a.options ?? []).map((o) => stripEmotes(o)).filter(Boolean);
          if (outcomes.length !== 2 || !a.text?.trim()) return this.say("king.gamba.needs");
          return this.d.site.startPrediction(stripEmotes(a.text), [outcomes[0]!, outcomes[1]!], a.minutes ?? 2);
        }
        case "end_prediction": {
          if (!this.d.site) return this.say("king.notSetUp", { what: t("king.feature.prediction") });
          return this.d.site.endPrediction(a.target?.trim() || null, a.text?.trim() || null);
        }
        case "update_dota": {
          if (!this.d.updateDota) return this.say("king.notSetUp", { what: t("king.feature.dotaInfo") });
          return this.d.updateDota(/full|tam|baştan|bastan/i.test(a.text ?? "")) ? undefined : this.say("king.dota.updating");
        }
        case "forget_user": {
          const who = await this.target(a.target, { allowPatron: true });
          if (typeof who === "string") return who;
          this.d.memory.forget(who.userId);
          return t("king.forgot", { name: who.username });
        }
      }
    } catch (err) {
      this.d.log.error({ err, action: a.type }, "patron action failed");
      return this.say("king.kickError", { what: describe(a) });
    }
  }

  private async target(
    raw: string | null,
    opts: { allowPatron?: boolean; allowBot?: boolean } = {},
  ): Promise<{ userId: number; username: string } | string> {
    if (!raw?.trim()) return this.say("king.who.unclear");
    const who = await this.d.viewers.idByUsername(raw);
    if (!who) return this.say("king.who.notFound", { name: raw.replace(/^@/, "") });
    if (!opts.allowBot && who.userId === this.d.botUserId()) return this.say("king.who.self");
    if (!opts.allowPatron && who.userId === this.d.homeId()) return this.say("king.who.you");
    return who;
  }
}

/** A name as letters and digits only, so "📢・announcements" and "announcements" are the same. */
export const letters = (s: string): string => foldTr(s).replace(/[^\p{L}\p{N}]+/gu, "");

/** Kick allows timeouts of 1 minute to 7 days. */
const timeoutMinutes = (a: BrainAction) => Math.min(10_080, Math.max(1, a.minutes ?? 10));

/** What an order will do, in words (say = english for the panel). A Discord order names who and what was really found. */
function describe(a: BrainAction, say: Say = t): string {
  const name = a.found?.target?.label ?? a.target ?? "?";
  const listed = (a.options ?? []).map((o, i) => a.found?.options?.[i]?.label ?? o).join(", ");
  switch (a.type) {
    case "ban":
      return say("king.describe.ban", { name });
    case "timeout":
      return say("king.describe.timeout", { name, n: timeoutMinutes(a) });
    case "remove_command":
      return say("king.describe.removeCommand", { name });
    case "remove_timer":
      return say("king.describe.removeTimer", { id: name });
    case "forget_user":
      return say("king.describe.forget", { name });
    case "delete_messages":
      return say("king.describe.deleteMessages", { name });
    case "discord_kick":
      return say("king.describe.discordKick", { name });
    case "discord_ban":
      return say("king.describe.discordBan", { name });
    case "discord_timeout":
      return a.minutes === 0 ? say("king.describe.discordTimeoutLift", { name }) : say("king.describe.discordTimeout", { name, n: a.minutes ?? 10 });
    case "discord_nickname":
      return a.text?.trim() ? say("king.describe.discordNickname", { name, nick: a.text.trim() }) : say("king.describe.discordNicknameReset", { name });
    case "discord_give_role":
      return say("king.describe.discordGiveRole", { name, role: a.found?.role?.label ?? a.text ?? "?" });
    case "discord_take_role":
      return say("king.describe.discordTakeRole", { name, role: a.found?.role?.label ?? a.text ?? "?" });
    case "discord_channel_access":
      return say("king.describe.discordAccess", { name, list: listed });
    case "discord_onboarding":
      return say("king.describe.discordOnboarding", { list: listed });
    case "discord_delete_channel":
      return a.options?.length ? say("king.describe.discordDeleteCategory", { name, n: a.options.length }) : say("king.describe.discordDeleteChannel", { name });
    case "discord_delete_role":
      return say("king.describe.discordDeleteRole", { name });
    case "discord_role_rights":
      return say("king.describe.discordRoleRights", { name, list: (a.options ?? []).join(" ") });
    case "discord_server_settings":
      return say("king.describe.discordServer", { list: (a.options ?? []).join(", ") });
    case "discord_delete_messages":
      return a.options?.[0]
        ? say("king.describe.discordDeleteMessagesOf", { who: listed, name: a.target ? name : "#", n: a.minutes ?? 1 })
        : say("king.describe.discordDeleteMessages", { name: a.target ? name : "#", n: a.minutes ?? 1 });
    default:
      return a.type;
  }
}
