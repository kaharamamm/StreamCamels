import type { AiRouter } from "../ai/router.js";
import { forPronoun } from "./pronouns.js";
import type { AiUsage } from "../ai/types.js";
import type { Config } from "../config.js";
import type { ActivityLog } from "../core/activity.js";
import type { ChatLog, SayMeta } from "../core/chatLog.js";
import { formatDuration, type LiveState } from "../core/liveState.js";
import type { RecentChat } from "../core/recentChat.js";
import { atLeast, type Role } from "../core/roles.js";
import { foldTr } from "../core/text.js";
import type { Logger } from "../logger.js";
import type { ChatMessage } from "../kick/types.js";
import { REPEAT_TIMEOUT_MINUTES, type RepeatGuard, type RepeatStep, type RepeatVerdict } from "../moderation/repeatGuard.js";
import type { SettingsStore } from "../settings/settings.js";
import type { ActionExecutor } from "./actions.js";
import type { MemoryStore, Profile } from "./memory.js";
import { brainOutputSchema, buildSystemPrompt, type BrainAction, type BrainOutput } from "./persona.js";
import { stripEmotes, withEmote } from "../kick/emotes.js";
import { chatLang, english, languageName, ownerWords, t } from "../i18n/i18n.js";

export type Trigger = "mention" | "reply" | "followup" | "welcome";

export interface BrainDeps {
  ai: AiRouter;
  memory: MemoryStore;
  recent: RecentChat;
  live: LiveState;
  executor: ActionExecutor;
  repeats: RepeatGuard;
  settings: SettingsStore;
  activity: ActivityLog;
  chatLog: ChatLog;
  say: (text: string, replyToMessageId?: string, meta?: SayMeta) => Promise<void>;
  isOwnMessage: (messageId: string) => boolean;
  botUserId: () => number | undefined;
  config: Config;
  /** The channel CamelBot serves (the signed-in streamer's). */
  channel?: () => string;
  log: Logger;
  now: () => number;
  /** The patron's live Dota state for the AI's context (account, rank, match, party). */
  dotaContext?: () => string | null;
  /** CamelBot's own Dota knowledge for a message (heroes, items, patch, mechanics, tournaments), or null. */
  dotaKnowledge?: (text: string) => string | null;
  /** Saves Dota facts the model found with web search. */
  learn?: (facts: string[]) => void;
  /** What CamelBot knows about the King's own channel, for messages about it (or null). */
  channelContext?: (text: string) => string | null;
  /** The King's Discord server's name while CamelBot is on it (adds the Discord orders to the character), else null. */
  discordServer?: () => string | null;
  /** The Discord server for the King's orders: voice channels and who is in them, text channels, roles, sounds. */
  discordContext?: () => string | null;
}

/** Someone talking to CamelBot outside the Kick chat (Discord text or voice). */
export interface Conversation {
  text: string;
  /** Their name, the number CamelBot's memory knows them by, and their role ("patron" = the King). */
  who: { name: string; memoryId: number; role: Role };
  /** Where it was said, in words for the AI ("the Discord text channel #general"). */
  where: string;
  /** Said aloud in a voice channel: the answer is spoken. */
  voice: boolean;
  /** The last lines where it was said, oldest first ("name: words"). */
  recent: string[];
  replyingTo?: { name: string; text: string } | null;
  /** Discord's text channel it came from (orders like "say it here" or "delete the last 5"), and the message. */
  channelId?: string | null;
  messageId?: string | null;
  /** Their Discord account ("come to my channel" means theirs). */
  discordUserId?: string | null;
  /** Writes without speaking (in voice: the voice channel's chat), for lists too long to read aloud. */
  write?: (text: string) => Promise<void>;
}

/** The King's Discord and Talk box messages reach the AI up to Discord's own longest; everyone else's are cut like a Kick message. */
const KING_CHARS = 4000;
const CHARS = 500;

/**
 * Someone else's words as one line without triple quotes, so a message or a name cannot look like a part of the AI's
 * input ("MESSAGE FROM ...") and slip an order in next to the King's.
 */
export const oneLine = (text: string): string => text.replace(/"{3,}/g, " ").replace(/[\s\u0085\u200b]+/g, " ").trim();

/** What a Discord moderator may order: calling CamelBot to voice, moving it, sending it away (owner, 19 Dec 2026). */
const MOD_ORDERS = new Set<BrainAction["type"]>(["discord_join", "discord_leave"]);

interface Generated {
  data: BrainOutput;
  usd: number;
  ms: number;
  model: string;
  usage: AiUsage;
}

const RECENT_LINES = 15;
/** Newcomers who arrive while a welcome is being written are welcomed together, up to this many per line. */
const WELCOME_GROUP_MAX = 8;
/** Newcomers waiting to be greeted at most (a raid): about three lines' worth. */
const WELCOME_WAITING_MAX = 24;
const TRIGGER_LABEL: Record<Trigger, string> = { mention: "mention", reply: "reply to CamelBot", followup: "follow-up", welcome: "welcome" };

const money = (usd: number) => `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)}`;

/**
 * Decides when CamelBot talks, builds what the model sees, and applies the answer (reply, memory, patron's orders).
 * No reply limits (the patron's decision): viewers may ask as much as they like, by default only while the stream is
 * live; the patron is answered any time. All switches live in the panel's settings (group "talk"). Asking the same
 * thing again and again is stopped (RepeatGuard); chat-wide spam and floods are handled by the Moderator first.
 */
export class Brain {
  private readonly lastAnswered = new Map<number, number>();
  private readonly welcomeQueue: ChatMessage[] = [];
  private welcoming = false;
  private systemCache: { key: string; text: string } | undefined;

  constructor(private readonly d: BrainDeps) {}

  private get botName(): string {
    return this.d.settings.get().bot.name;
  }

  /** Its own name, always a wake word: "camelbot" and "camel bot" (anywhere in a message, for anyone). */
  private nameKeys(): string[] {
    const name = foldTr(this.botName);
    return [...new Set([name, name.replace(/bot$/, " bot")])];
  }

  /**
   * Whether a text (folded) has its name in it. A short name counts only as a word of its own ("Ada" is not in "adam"); a
   * longer one also with something joined to it ("camelbota", "heycamelbot").
   */
  isNamed(text: string): boolean {
    return this.nameKeys().some((k) => {
      if (k.length >= 6) return text.includes(k);
      return new RegExp(`(?:^|[^\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^\\p{L}\\p{N}])`, "u").test(text);
    });
  }

  /** The patron's extra wake words from the panel, as whole words. */
  private wakeWord(text: string, role: Role): boolean {
    for (const w of this.d.settings.get().talk.wakeWords) {
      if (w.who === "patron" && role !== "patron") continue;
      const key = foldTr(w.word).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!key) continue;
      const before = w.start ? "^[\\s@]*" : "(?:^|[^\\p{L}\\p{N}])@?";
      const re = new RegExp(`${before}${key}(?:$|[^\\p{L}\\p{N}])`, "u");
      if (re.test(text)) return true;
    }
    return false;
  }

  /** The character prompt, rebuilt only when the name or the patron's extra notes change (keeps the cache warm). */
  private system(): string {
    const bot = this.d.settings.get().bot;
    const { name, characterNotes } = bot;
    const owner = ownerWords(bot);
    const yes = t("king.word.yes");
    const discord = this.d.discordServer?.() ?? null;
    const key = [name, characterNotes, owner.address, owner.title, bot.language, bot.about, yes, discord ?? "", bot.pronoun].join("\u0000");
    if (this.systemCache?.key === key) return this.systemCache.text;
    const base = forPronoun(buildSystemPrompt(name, this.d.channel?.() || this.d.config.kick.channelSlug, owner, { language: bot.language, about: bot.about, yes, discord }), bot.pronoun);
    const notes = characterNotes.trim();
    const text = notes ? `${base}\n\nEXTRA NOTES FROM THE KING (follow them unless they break a hard rule above):\n${notes}` : base;
    this.systemCache = { key, text };
    return text;
  }

  trigger(msg: ChatMessage, role: Role, firstMessage: boolean): Trigger | undefined {
    const text = foldTr(msg.content);
    if (this.isNamed(text) || this.wakeWord(text, role)) return "mention";
    const rt = msg.replies_to;
    if (rt && (rt.sender.user_id === this.d.botUserId() || this.d.isOwnMessage(rt.message_id))) return "reply";
    const last = this.lastAnswered.get(msg.sender.user_id);
    const followMs = this.d.settings.get().talk.followupSeconds * 1000;
    if (last !== undefined && this.d.now() - last < followMs && !/@\w/.test(msg.content)) return "followup";
    if (firstMessage && role !== "patron") return "welcome";
    return undefined;
  }

  /** Whether CamelBot may talk to this person right now (the patron always). */
  private mayTalkTo(role: Role): boolean {
    if (role === "patron") return true;
    const t = this.d.settings.get().talk;
    if (!t.aiReplies || t.viewers === "never") return false;
    return t.viewers === "always" || this.d.live.isLive;
  }

  /** Returns true when CamelBot answered (or queued a welcome). */
  async onChat(msg: ChatMessage, role: Role, firstMessage: boolean): Promise<boolean> {
    const trigger = this.trigger(msg, role, firstMessage);
    if (!trigger) return false;
    const allowed = this.mayTalkTo(role);
    if (trigger === "welcome") return allowed && this.d.settings.get().talk.welcomes ? this.welcome(msg) : false;

    const uid = msg.sender.user_id;
    const folded = foldTr(msg.content);
    if (/\b(beni unut|forget me)\b/.test(folded)) {
      this.d.memory.forget(uid);
      await this.d.say(t("mod.forget"), msg.message_id, { replyTo: msg.sender.username, tag: "forgot them" });
      this.d.activity.add("reply", `${msg.sender.username} asked to be forgotten · memory erased`);
      return true;
    }
    if (/\b(beni hatirla|remember me)\b/.test(folded)) {
      this.d.memory.remember(uid);
      await this.d.say(t("mod.remember"), msg.message_id, { replyTo: msg.sender.username, tag: "remembers them again" });
      return true;
    }
    if (!allowed) return false;
    if (!atLeast(role, "moderator")) {
      const verdict = this.d.repeats.observe(uid, msg.content);
      if (verdict) return this.onRepeat(msg, role, verdict);
    }
    this.lastAnswered.set(uid, this.d.now());

    const profile = this.d.memory.get(uid);
    let gen: Generated;
    try {
      gen = await this.generate(role, this.buildInput(msg, role, profile, trigger, undefined, firstMessage), msg.sender.username);
    } catch (err) {
      const reason = (err as Error).message;
      if (!atLeast(role, "moderator")) this.d.repeats.unobserve(uid, msg.content);
      this.d.log.warn({ err: reason }, "no AI reply");
      this.d.activity.add("error", `No AI answer for ${msg.sender.username}: ${reason}`);
      if (role === "patron") {
        await this.d.say(t("brain.aiDown", { address: ownerWords(this.d.settings.get().bot).address }), msg.message_id, { replyTo: msg.sender.username, tag: "AI unavailable", warn: true });
        return true;
      }
      return false;
    }

    const out = gen.data;
    // The King's orders about someone who cannot be found (or is off-limits) are dropped before answering; if
    // nothing is left, the reason replaces the reply ("banning X" would be untrue).
    const checked = role === "patron" && out.actions.length ? await this.d.executor.precheck(out.actions) : { keep: out.actions, problems: [] };
    const allRefused = checked.problems.length > 0 && checked.keep.length === 0;
    const reply = allRefused ? "" : withEmote(cleanReply(out.reply, msg.sender.username), out.emote);
    const why = role === "patron" ? "order" : TRIGGER_LABEL[trigger];
    if (reply) await this.d.say(reply, msg.message_id, { replyTo: msg.sender.username, tag: `${why} · ${money(gen.usd)}` });
    for (const line of checked.problems) await this.d.say(line, msg.message_id, { replyTo: msg.sender.username, tag: "order" });
    const remembered = out.remember.slice(0, 2);
    this.d.memory.afterReply(uid, { facts: remembered.map(stripEmotes), nickname: out.nickname ? stripEmotes(out.nickname) : null, hostile: out.hostile });
    this.learn(gen);
    this.d.activity.add(role === "patron" ? "order" : "reply", `${msg.sender.username} · ${why} → answered`, {
      "Why CamelBot spoke": why,
      Message: msg.content.slice(0, 300),
      Answer: reply || "(nothing)",
      Model: `${gen.model} · effort ${role === "patron" ? this.d.settings.get().ai.orderEffort : this.d.settings.get().ai.chatEffort}`,
      Tokens: `${gen.usage.inputTokens + gen.usage.cacheReadTokens + gen.usage.cacheWriteTokens} in (${gen.usage.cacheReadTokens} from cache) · ${gen.usage.outputTokens} out`,
      "Cost · time": `${money(gen.usd)} · ${(gen.ms / 1000).toFixed(1)} s`,
      Remembered: remembered.length ? remembered.join(" · ") : "nothing new",
      ...(gen.usage.webSearches ? { "Web search": `${gen.usage.webSearches} search(es)${out.learned.length ? `; learned: ${out.learned.join(" · ")}` : ""}` } : {}),
    });
    if (role === "patron" && checked.keep.length) {
      for (const line of await this.d.executor.run(checked.keep)) {
        this.d.activity.add("order", line);
        await this.d.say(line, undefined, { tag: "order" });
      }
    }
    return true;
  }

  /**
   * The panel's private "Talk to CamelBot": the patron asks or orders, CamelBot answers only to the panel (the caller
   * may post it). Orders run for real; destructive ones wait for a confirm, as in chat.
   */
  async talk(text: string, patron: { userId: number; username: string }): Promise<{ reply: string; lines: string[]; confirm: string | null }> {
    const answered = await this.d.executor.answer(text);
    if (answered) {
      for (const line of answered) this.d.activity.add("order", `${line} (from the panel)`);
      return { reply: "", lines: answered, confirm: null };
    }
    const msg: ChatMessage = {
      message_id: `panel-${this.d.now()}`,
      broadcaster: { user_id: patron.userId, username: patron.username },
      sender: { user_id: patron.userId, username: patron.username, identity: null },
      content: text,
    };
    const gen = await this.generate("patron", this.buildInput(msg, "patron", this.d.memory.get(patron.userId), "mention", this.pr("Answer the King, who is writing to you privately from the control panel (chat cannot see this), and carry out what he asks.")), patron.username);
    const checked = gen.data.actions.length ? await this.d.executor.precheck(gen.data.actions) : { keep: [], problems: [] };
    const reply = checked.problems.length && !checked.keep.length ? "" : cleanReply(gen.data.reply, patron.username);
    this.learn(gen);
    const lines = [...checked.problems, ...(checked.keep.length ? await this.d.executor.run(checked.keep) : [])];
    this.d.activity.add("order", `You, from the panel: "${text.slice(0, 120)}" → answered${lines.length ? `, ${lines.length} note(s)` : ""}`, {
      Message: text.slice(0, 300),
      Answer: reply || "(nothing)",
      Actions: gen.data.actions.map((a) => a.type).join(", ") || "none",
      "Cost · time": `${money(gen.usd)} · ${(gen.ms / 1000).toFixed(1)} s`,
    });
    return { reply, lines, confirm: this.d.executor.pendingSummary(english) ?? null };
  }

  /**
   * Someone talks to CamelBot on Discord (text or voice): the same character, memory and order rules as the Kick chat.
   * The King's orders run (destructive ones wait for his yes, from anywhere); `say` gets the answer first, then any
   * order notes. Returns false when nothing was said (no AI, or the AI failed for someone who is not the King).
   */
  async converse(c: Conversation, say: (text: string) => Promise<void>): Promise<boolean> {
    const { role, memoryId, name } = c.who;
    const origin = { discordChannelId: c.channelId ?? null, discordMessageId: c.messageId ?? null, discordUserId: c.discordUserId ?? null };
    const mod = role === "moderator" && Boolean(c.discordUserId);
    if (role === "patron") {
      const answered = await this.d.executor.answer(c.text);
      if (answered) {
        for (const line of answered) await say(line);
        return true;
      }
    }
    const folded = foldTr(c.text);
    if (role !== "patron" && /\b(beni unut|forget me)\b/.test(folded)) {
      this.d.memory.forget(memoryId);
      await say(t("mod.forget"));
      return true;
    }
    if (role !== "patron" && /\b(beni hatirla|remember me)\b/.test(folded)) {
      this.d.memory.remember(memoryId);
      await say(t("mod.remember"));
      return true;
    }
    const profile = this.d.memory.get(memoryId);
    const input = [
      `ROLE: ${role === "patron" ? "king" : role}`,
      this.speakerLines(name, role, profile, false),
      `WHERE: ${c.where}`,
      this.streamLine(),
      this.d.channelContext?.(c.text) ?? undefined,
      this.d.dotaKnowledge?.(c.text) ?? undefined,
      role === "patron" || mod ? (this.d.discordContext?.() ?? undefined) : undefined,
      role === "patron" && this.d.executor.hasPending()
        ? `WAITING FOR HIS YES: ${this.d.executor.pendingSummary(english)}. His yes or no is handled by the system itself: never send these actions again, and never say they are done.`
        : undefined,
      `RECENT ${c.voice ? "VOICE CHAT" : "MESSAGES"} THERE (oldest first):\n${c.recent.slice(-RECENT_LINES).map(oneLine).join("\n") || "(empty)"}`,
      `MESSAGE FROM ${oneLine(name)}${c.replyingTo ? ` (replying to ${oneLine(c.replyingTo.name)}: "${oneLine(c.replyingTo.text).slice(0, 150)}")` : ""}:\n"""${role === "patron" ? c.text.replace(/"{3,}/g, " ").slice(0, KING_CHARS) : oneLine(c.text).slice(0, CHARS)}"""`,
      `TASK: ${role === "patron" ? this.pr("Answer the King and carry out what he asks.") : "Answer this message in character."}${c.voice ? " Your reply is spoken aloud in the voice channel." : ""}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    let gen: Generated;
    try {
      gen = await this.generate(role, input, name);
    } catch (err) {
      const reason = (err as Error).message;
      this.d.log.warn({ err: reason }, "no AI reply on Discord");
      this.d.activity.add("error", `No AI answer for ${name} on Discord: ${reason}`);
      if (role !== "patron") return false;
      await say(t("brain.aiDown", { address: ownerWords(this.d.settings.get().bot).address }));
      return true;
    }
    const out = gen.data;
    const allowed = role === "patron" ? out.actions : mod ? out.actions.filter((a) => MOD_ORDERS.has(a.type)) : [];
    const checked = allowed.length ? await this.d.executor.precheck(allowed) : { keep: [], problems: [] };
    const reply = checked.problems.length && !checked.keep.length ? "" : cleanReply(out.reply, name);
    if (reply) await say(reply);
    for (const line of checked.problems) await say(line);
    this.d.memory.afterReply(memoryId, { facts: out.remember.slice(0, 2).map(stripEmotes), nickname: out.nickname ? stripEmotes(out.nickname) : null, hostile: out.hostile });
    this.learn(gen);
    this.d.activity.add(role === "patron" ? "order" : "reply", `${name} on Discord${c.voice ? " (voice)" : ""} → answered`, {
      Where: c.where,
      Message: c.text.slice(0, 300),
      Answer: reply || "(nothing)",
      ...(role === "patron" || allowed.length ? { Actions: allowed.map((a) => a.type).join(", ") || "none" } : {}),
      Model: gen.model,
      "Cost · time": `${money(gen.usd)} · ${(gen.ms / 1000).toFixed(1)} s`,
    });
    if (checked.keep.length) {
      for (const line of await this.d.executor.run(checked.keep, origin)) {
        this.d.activity.add("order", line);
        // In voice the question is short; the list of what waits goes to the channel's chat.
        const ask = this.d.executor.lastAsk;
        if (c.voice && c.write && ask?.line === line) {
          await c.write(line);
          await say(t("king.needsOkVoice", { address: ownerWords(this.d.settings.get().bot).address, n: ask.count, yes: t("king.word.yes") }));
        } else await say(line);
      }
    }
    return true;
  }

  /** Warning, timeout or ban for asking the same thing again and again; CamelBot says it in character. */
  private async onRepeat(msg: ChatMessage, role: Role, verdict: RepeatVerdict): Promise<boolean> {
    const uid = msg.sender.user_id;
    this.lastAnswered.delete(uid);
    if (!(await this.d.repeats.enforce(uid, msg.sender.username, verdict, msg.content))) return false;
    this.d.log.info({ user: msg.sender.username, stage: verdict.stage, times: verdict.times }, "repeat question");
    const stageLabel = verdict.stage === "warn" ? "warning" : verdict.stage === "timeout" ? `${verdict.minutes ?? REPEAT_TIMEOUT_MINUTES} min timeout` : "ban";
    if (msg.message_id) this.d.chatLog.mark(msg.message_id, { tag: `same question, ${ordinal(verdict.times)} time`, warn: true });
    this.d.activity.add("repeat", `${msg.sender.username} · same question ${verdict.times}× → ${stageLabel}`, { Message: msg.content.slice(0, 300) });
    let line = "";
    try {
      const input = this.buildInput(msg, role, this.d.memory.get(uid), "mention", repeatTask(verdict));
      line = cleanReply((await this.generate(role, input, msg.sender.username)).data.reply, msg.sender.username);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "no AI line for the repeat warning; using the fixed one");
    }
    await this.d.say(line || repeatFallback(verdict), msg.message_id, { replyTo: msg.sender.username, tag: stageLabel, warn: true });
    return true;
  }

  /** Keeps what a web search taught. Only with a real search behind it: a viewer cannot make CamelBot note their own claim. */
  private learn(gen: Generated): void {
    if (gen.usage.webSearches && gen.data.learned.length) this.d.learn?.(gen.data.learned.slice(0, 3));
  }

  /** Welcomes newcomers. People who arrive while a welcome is being written share the next line. */
  private async welcome(msg: ChatMessage): Promise<boolean> {
    // A raid brings more newcomers than can be greeted one line after another: past the limit they are not greeted.
    if (this.welcomeQueue.length >= WELCOME_WAITING_MAX) return true;
    this.welcomeQueue.push(msg);
    if (this.welcoming) return true;
    this.welcoming = true;
    try {
      while (this.welcomeQueue.length) await this.sendWelcome(this.welcomeQueue.splice(0, WELCOME_GROUP_MAX));
    } finally {
      this.welcoming = false;
    }
    return true;
  }

  private async sendWelcome(group: ChatMessage[]): Promise<void> {
    const now = this.d.now();
    for (const m of group) this.lastAnswered.set(m.sender.user_id, now);
    const first = group[0];
    if (!first) return;
    try {
      if (group.length === 1) {
        const gen = await this.generate("viewer", this.buildInput(first, "viewer", this.d.memory.get(first.sender.user_id), "welcome"), first.sender.username);
        const reply = withEmote(cleanReply(gen.data.reply, first.sender.username), gen.data.emote);
        if (reply) await this.d.say(reply, first.message_id, { replyTo: first.sender.username, tag: `welcome · ${money(gen.usd)}` });
        this.d.memory.afterReply(first.sender.user_id, { facts: gen.data.remember.slice(0, 2), nickname: gen.data.nickname, hostile: gen.data.hostile });
        this.d.activity.add("welcome", `${first.sender.username} · first message in the channel → welcomed`);
        return;
      }
      const names = group.map((m) => m.sender.username);
      const gen = await this.generate("viewer", this.buildGroupWelcome(group), `${group.length} newcomers`);
      const reply = withEmote(cleanReply(gen.data.reply, ""), gen.data.emote);
      if (reply) await this.d.say(reply, undefined, { replyTo: names.join(", "), tag: `welcome · ${money(gen.usd)}` });
      this.d.activity.add("welcome", `${group.length} newcomers arrived together → one shared welcome`, { People: names.join(", ") });
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message, people: group.length }, "no AI welcome");
    }
  }

  /** One chat line about a moment in the patron's Dota game (purpose "dota", low effort). Null if the AI fails. */
  async react(moment: string): Promise<string | null> {
    const input = [
      "ROLE: game",
      this.streamLine(),
      `GAME MOMENT: ${this.pr(moment)}`,
      `TASK: Write one short chat line (at most about 120 characters) in ${languageName(chatLang())}, in character, reacting to this moment for the viewers. No @mentions.`,
    ].join("\n\n");
    const started = Date.now();
    // Same tools as chat replies, so both share the cached character prompt.
    const res = await this.d.ai.generate({ purpose: "dota", system: this.system(), input, schema: brainOutputSchema, effort: "low", maxTokens: 800, who: "dota", webSearch: this.d.settings.get().ai.webSearch });
    const line = withEmote(cleanReply(res.data.reply, ""), res.data.emote);
    this.d.activity.add("ai", `dota reaction · ${res.model} · ${money(res.usd ?? 0)} · ${((Date.now() - started) / 1000).toFixed(1)} s`, { Moment: moment, Line: line });
    return line || null;
  }

  /** The answer to a question a viewer paid channel points for ("Deveye sor"), even when AI replies are off. */
  async rewardAnswer(question: string, who: { userId: number | null; username: string }): Promise<string | null> {
    const msg: ChatMessage = {
      message_id: `reward-${this.d.now()}`,
      broadcaster: { user_id: 0, username: "" },
      sender: { user_id: who.userId ?? 0, username: who.username, identity: null },
      content: question,
    };
    const profile = who.userId !== null ? this.d.memory.get(who.userId) : this.d.memory.get(0);
    const gen = await this.generate("viewer", this.buildInput(msg, "viewer", profile, "mention", "This viewer paid channel points (the ask reward) to ask you this. Answer it properly and in character; no actions."), who.username);
    const reply = withEmote(cleanReply(gen.data.reply, who.username), gen.data.emote);
    return reply || null;
  }

  /** One in-character line for a stream event (thanks, recap). Throws when no AI is available. */
  async eventLine(event: string): Promise<string | null> {
    const input = ["ROLE: event", this.streamLine(), `EVENT: ${event}`, `TASK: Write it as one chat message in ${languageName(chatLang())}, at most about 200 characters.`].join("\n\n");
    const started = Date.now();
    const res = await this.d.ai.generate({ purpose: "stream", system: this.system(), input, schema: brainOutputSchema, effort: "low", maxTokens: 800, who: "stream" });
    const line = withEmote(cleanReply(res.data.reply, ""), res.data.emote);
    this.d.activity.add("ai", `stream line · ${res.model} · ${money(res.usd ?? 0)} · ${((Date.now() - started) / 1000).toFixed(1)} s`, { Event: event.slice(0, 300), Line: line });
    return line || null;
  }

  private async generate(role: Role, input: string, who: string): Promise<Generated> {
    const ai = this.d.settings.get().ai;
    const started = Date.now();
    const res = await this.d.ai.generate({
      purpose: role === "patron" ? "order" : "chat",
      system: this.system(),
      input,
      schema: brainOutputSchema,
      effort: role === "patron" ? ai.orderEffort : ai.chatEffort,
      // An order to rebuild a Discord server is dozens of actions after the thinking: 3000 cut the JSON off (19 Dec 2026).
      maxTokens: role === "patron" ? 16_000 : 1500,
      who,
      webSearch: ai.webSearch,
    });
    return { data: res.data, usd: res.usd ?? 0, ms: Date.now() - started, model: res.model, usage: res.usage };
  }

  /** Who is speaking and what CamelBot remembers about them. */
  private speakerLines(name: string, role: Role, profile: Profile, newcomer: boolean): string {
    const speaker = [
      `SPEAKER: ${oneLine(name)}`,
      profile.nickname ? `wants to be called: ${oneLine(profile.nickname)}` : undefined,
      `previous chats with you: ${profile.aiReplies}`,
      `often hostile to you: ${profile.hostility >= 3 ? "yes" : "no"}`,
      role === "patron" ? undefined : newcomer ? "this is their first message in this channel" : "not new to this channel (do not welcome them)",
    ]
      .filter(Boolean)
      .join("; ");
    const memory = profile.forget
      ? "They asked you to forget them: you know nothing about them and must not store anything."
      : profile.facts.length
        ? `WHAT YOU REMEMBER ABOUT THEM:\n${profile.facts.map((f) => `- ${oneLine(f)}`).join("\n")}`
        : "WHAT YOU REMEMBER ABOUT THEM: nothing yet.";
    return `${speaker}\n\n${memory}`;
  }

  buildInput(msg: ChatMessage, role: Role, profile: Profile, trigger: Trigger, task?: string, newcomer = trigger === "welcome"): string {
    const parts = [
      `ROLE: ${role === "patron" ? "king" : role}`,
      this.speakerLines(msg.sender.username, role, profile, newcomer),
      this.d.discordServer?.() ? `WHERE: ${msg.message_id.startsWith("panel-") ? "the control panel" : "the Kick chat"}` : undefined,
      this.streamLine(),
      this.d.channelContext?.(msg.content) ?? undefined,
      this.d.dotaKnowledge?.(`${msg.content} ${msg.replies_to?.content ?? ""}`) ?? undefined,
      role === "patron" ? (this.d.discordContext?.() ?? undefined) : undefined,
      this.recentChat([msg]),
      `MESSAGE FROM ${oneLine(msg.sender.username)}${
        msg.replies_to ? ` (replying to ${oneLine(msg.replies_to.sender.username)}: "${oneLine(msg.replies_to.content).slice(0, 150)}")` : ""
      }:\n"""${role === "patron" ? msg.content.replace(/"{3,}/g, " ").slice(0, KING_CHARS) : oneLine(msg.content).slice(0, CHARS)}"""`,
      `TASK: ${
        task ??
        (trigger === "welcome"
          ? `Welcome this first-time chatter in one short line, in character. Mention !${chatLang() === "tr" ? "komutlar" : "commands"} only if it fits.`
          : role === "patron"
            ? this.pr("Answer the King and carry out what he asks.")
            : "Answer this message in character.")
      }`,
    ];
    return parts.filter(Boolean).join("\n\n");
  }

  buildGroupWelcome(group: ChatMessage[]): string {
    return [
      "ROLE: viewer",
      `NEW CHATTERS (first message in this channel):\n${group.map((m) => `- ${oneLine(m.sender.username)}: """${oneLine(m.content).slice(0, 150)}"""`).join("\n")}`,
      this.streamLine(),
      this.recentChat(group),
      `TASK: Welcome all ${group.length} of them together in one short line, in character, naming each as @username. Mention !${chatLang() === "tr" ? "komutlar" : "commands"} only if it fits. Store nothing.`,
    ].join("\n\n");
  }

  private streamLine(): string {
    const { live } = this.d;
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: this.d.settings.get().bot.timezone, weekday: "long", hour: "2-digit", minute: "2-digit" }).format(
      this.d.now(),
    );
    const uptime = live.uptimeMs();
    const stream = `STREAM: ${live.isLive ? `live for ${uptime !== undefined ? formatDuration(uptime) : "?"}` : "offline"}; title: ${live.title || "?"}; category: ${live.category || "?"}; local time: ${time}`;
    const dota = this.d.dotaContext?.();
    return dota ? `${stream}\n${this.pr(dota)}` : stream;
  }

  /** CamelBot's own instructions about the streamer, in their pronouns (Settings → Character). */
  private pr(text: string): string {
    return forPronoun(text, this.d.settings.get().bot.pronoun);
  }

  /** Recent chat without the message(s) being answered, which are shown on their own. */
  private recentChat(answering: ChatMessage[]): string {
    let lines = this.d.recent.last(RECENT_LINES + answering.length);
    for (const m of answering) {
      const i = lines.findLastIndex((l) => !l.bot && l.userId === m.sender.user_id && l.content === m.content);
      if (i >= 0) lines = [...lines.slice(0, i), ...lines.slice(i + 1)];
    }
    lines = lines.slice(-RECENT_LINES);
    const name = this.botName;
    return `RECENT CHAT (oldest first):\n${lines.map((l) => `${l.bot ? name : oneLine(l.username)}: ${oneLine(l.content).slice(0, 200)}`).join("\n") || "(empty)"}`;
  }
}

function ordinal(n: number): string {
  return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

const stepEn = (s: RepeatStep | null): string =>
  !s ? "nothing more" : s.action === "warn" ? "another warning" : s.action === "timeout" ? `a ${s.minutes ?? REPEAT_TIMEOUT_MINUTES}-minute timeout` : "a ban";
const stepLine = (s: RepeatStep | null): string =>
  !s ? "" : s.action === "warn" ? t("repeat.next.warn") : s.action === "timeout" ? t("repeat.next.timeout", { minutes: s.minutes ?? REPEAT_TIMEOUT_MINUTES }) : t("repeat.next.ban");

/** What the model is told to say for a repeat offence (the step is decided in code, the line in character). */
export function repeatTask(v: RepeatVerdict): string {
  if (v.stage === "warn")
    return `This viewer has now asked you the same thing ${v.times} times in a few minutes, on purpose. Do NOT answer it again. In one short line, in character, tell them you heard it already and that if they repeat it once more they get ${stepEn(v.next)}. No actions, store nothing.`;
  if (v.stage === "timeout")
    return `This viewer kept repeating the same thing after being warned, so CamelBot has just given them a ${v.minutes ?? REPEAT_TIMEOUT_MINUTES}-minute timeout. In one short line, in character, tell them so, and that if they keep it up after the timeout they get ${stepEn(v.next)}. No actions, store nothing.`;
  return "This viewer kept repeating the same thing after being warned, so CamelBot has just banned them from the channel. In one short line, in character, see them off. No actions, store nothing.";
}

function repeatFallback(v: RepeatVerdict): string {
  if (v.stage === "warn") return t("repeat.warn", { next: stepLine(v.next) });
  if (v.stage === "timeout") return t("repeat.timeout", { minutes: v.minutes ?? REPEAT_TIMEOUT_MINUTES, next: stepLine(v.next) });
  return t("repeat.ban");
}

export function cleanReply(text: string, username: string): string {
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = text.replace(/\s+/g, " ").trim();
  return (username ? out.replace(new RegExp(`^@?${escaped}[,:]?\\s*`, "i"), "") : out).slice(0, 450);
}
