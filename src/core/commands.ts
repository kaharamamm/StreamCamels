import type { Logger } from "../logger.js";
import type { ChatMessage, KickUserRef } from "../kick/types.js";
import { atLeast, type Role } from "./roles.js";
import { chatLang, ownerWords } from "../i18n/i18n.js";
import { foldTr } from "./text.js";

export interface CommandContext {
  /** Words after the command name. */
  args: string[];
  /** Everything after the command name, as typed. */
  argText: string;
  sender: KickUserRef;
  role: Role;
  message: ChatMessage;
  /** Answer as a reply to the message. */
  reply(text: string): Promise<void>;
  /** Post a normal chat message. */
  say(text: string): Promise<void>;
  /** Commands available to this role (for help). */
  available(): Command[];
  /** How to address the streamer ("Kralım", "boss") and name him to others ("Kral", "the boss"). */
  owner: { address: string; title: string };
}

export interface Command {
  /** Main name without "!" (shown in help in a Turkish chat; the panel keys settings by it). */
  name: string;
  /** Main name in any other chat language, when `name` is Turkish ("sesdeğiştir" → "voice"). It always works too. */
  en?: string;
  /** How a Turkish chat sees `name` when the key was saved without Turkish letters ("katil" is shown "katıl"). */
  shown?: string;
  /** Other names, Turkish and English. Matching ignores case and Turkish diacritics. */
  aliases?: string[];
  /** What it does, in English (the panel's Commands screen). */
  description: string;
  /** Lowest role allowed. Default: everyone. */
  minRole?: Role;
  /** Seconds before anyone can use it again. The patron is never limited. */
  cooldownSeconds?: number;
  /** Seconds before the same person can use it again. */
  userCooldownSeconds?: number;
  run(ctx: CommandContext): void | Promise<void>;
}

/** A feature module. */
export interface Plugin {
  name: string;
  commands?: Command[];
  /** Sees chat messages that moderation let through, before commands. Return true to consume the message. */
  onMessage?(message: ChatMessage, role: Role): boolean | Promise<boolean>;
  start?(): void;
  stop?(): void;
}

/** Handles "!name" when no built-in command matches (custom commands). Return true if it answered. */
export type CommandFallback = (parsed: ParsedCommand, ctx: CommandContext) => Promise<boolean>;

export interface ParsedCommand {
  key: string;
  args: string[];
  argText: string;
}

export const COMMAND_PREFIX = "!";
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u{E0000}-\u{E007F}]/gu;
const EDGE_INVISIBLE = /^[\s\u200B-\u200D\u2060\uFEFF\u{E0000}-\u{E007F}]+|[\s\u200B-\u200D\u2060\uFEFF\u{E0000}-\u{E007F}]+$/gu;

/** A command's name as chat sees it: the Turkish main name in a Turkish chat, else its English one. */
export function displayName(cmd: Pick<Command, "name" | "en" | "shown">): string {
  return chatLang() === "tr" ? (cmd.shown ?? cmd.name) : (cmd.en ?? cmd.name);
}

export function parseCommand(content: string): ParsedCommand | undefined {
  // Invisible characters some chat apps add (to send the same line twice) are taken off the command's name and the
  // ends of the message; inside the words (emoji joiners, flags) they stay.
  const text = content.replace(EDGE_INVISIBLE, "");
  if (!text.startsWith(COMMAND_PREFIX)) return undefined;
  const match = /^!(\S+)\s*([\s\S]*)$/u.exec(text);
  const name = match?.[1]?.replace(INVISIBLE, "");
  if (!name) return undefined;
  const argText = (match?.[2] ?? "").replace(EDGE_INVISIBLE, "");
  return { key: foldTr(name), args: argText ? argText.split(/\s+/) : [], argText };
}

export type DispatchOutcome = "not-command" | "unknown" | "forbidden" | "cooldown" | "ran" | "failed";

export interface ChatIO {
  reply(text: string): Promise<void>;
  say(text: string): Promise<void>;
  /** A command stopped with an error: whoever used it and the streamer should hear, instead of silence. */
  failed?(command: string, err: Error): Promise<void>;
}

/** What the patron changed about a built-in command in the panel. */
export interface Override {
  enabled: boolean;
  minRole?: Role | undefined;
  removed?: boolean | undefined;
  /** Seconds between uses, instead of the command's own. */
  cooldown?: number | undefined;
}

export class CommandRegistry {
  private readonly byKey = new Map<string, Command>();
  private readonly commands: Command[] = [];
  private readonly lastGlobal = new Map<string, number>();
  private readonly lastUser = new Map<string, number>();
  private fallback: CommandFallback | undefined;
  private overrides: () => Record<string, Override> = () => ({});
  readonly plugins: Plugin[] = [];

  constructor(
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  /** Panel settings: built-in commands switched off, removed, or given another minimum role. */
  setOverrides(get: () => Record<string, Override>): void {
    this.overrides = get;
  }

  private ownerWords: () => { address: string; title: string } = () => ownerWords({ ownerAddress: "", ownerTitle: "" });

  /** Panel settings: how commands address the streamer. */
  setOwnerWords(get: () => { address: string; title: string }): void {
    this.ownerWords = get;
  }

  /** Every built-in command with the role it needs now, whether it is on, and whether the patron removed it. */
  all(): Array<{ command: Command; enabled: boolean; removed: boolean; minRole: Role }> {
    const o = this.overrides();
    return this.commands.map((c) => {
      const removed = o[c.name]?.removed === true;
      return { command: c, enabled: !removed && o[c.name]?.enabled !== false, removed, minRole: o[c.name]?.minRole ?? c.minRole ?? "viewer" };
    });
  }

  setFallback(fallback: CommandFallback): void {
    this.fallback = fallback;
  }

  /** True if a built-in command already uses this name or alias. */
  has(name: string): boolean {
    return this.byKey.has(foldTr(name.replace(/^!/, "")));
  }

  /** True if a built-in command the patron has not removed uses this name or alias (a removed one frees its name). */
  taken(name: string): boolean {
    const cmd = this.byKey.get(foldTr(name.replace(/^!/, "")));
    return Boolean(cmd && this.overrides()[cmd.name]?.removed !== true);
  }

  register(plugin: Plugin): void {
    this.plugins.push(plugin);
    for (const cmd of plugin.commands ?? []) {
      for (const raw of new Set([cmd.name, ...(cmd.en ? [cmd.en] : []), ...(cmd.aliases ?? [])])) {
        const key = foldTr(raw.replace(/^!/, ""));
        const taken = this.byKey.get(key);
        if (taken) throw new Error(`Command name "${raw}" in plugin ${plugin.name} is already used by !${taken.name}`);
        this.byKey.set(key, cmd);
      }
      this.commands.push(cmd);
    }
  }

  available(role: Role): Command[] {
    return this.all()
      .filter((x) => x.enabled && atLeast(role, x.minRole))
      .map((x) => x.command);
  }

  async dispatch(message: ChatMessage, role: Role, io: ChatIO): Promise<DispatchOutcome> {
    const parsed = parseCommand(message.content);
    if (!parsed) return "not-command";
    const found = this.byKey.get(parsed.key);
    // A built-in that is off or removed answers nothing, so a custom command may use its name.
    const cmd = found && this.overrides()[found.name]?.enabled !== false && this.overrides()[found.name]?.removed !== true ? found : undefined;
    if (!cmd) {
      if (!this.fallback) return "unknown";
      try {
        const handled = await this.fallback(parsed, this.context(parsed, message, role, io));
        return handled ? "ran" : "unknown";
      } catch (err) {
        this.log.error({ err, command: parsed.key }, "custom command failed");
        await io.failed?.(parsed.key, err as Error);
        return "failed";
      }
    }
    const o = this.overrides()[cmd.name];
    if (!atLeast(role, o?.minRole ?? cmd.minRole ?? "viewer")) return "forbidden";

    const now = this.now();
    if (role !== "patron") {
      const userKey = `${cmd.name}:${message.sender.user_id}`;
      const globalReady = (this.lastGlobal.get(cmd.name) ?? 0) + (o?.cooldown ?? cmd.cooldownSeconds ?? 0) * 1000 <= now;
      const userReady = (this.lastUser.get(userKey) ?? 0) + (cmd.userCooldownSeconds ?? 0) * 1000 <= now;
      if (!globalReady || !userReady) return "cooldown";
      this.lastGlobal.set(cmd.name, now);
      this.lastUser.set(userKey, now);
    }

    try {
      await cmd.run(this.context(parsed, message, role, io));
      return "ran";
    } catch (err) {
      this.log.error({ err, command: cmd.name }, "command failed");
      await io.failed?.(displayName(cmd), err as Error);
      return "failed";
    }
  }

  private context(parsed: ParsedCommand, message: ChatMessage, role: Role, io: ChatIO): CommandContext {
    return {
      owner: this.ownerWords(),
      args: parsed.args,
      argText: parsed.argText,
      sender: message.sender,
      role,
      message,
      reply: io.reply,
      say: io.say,
      available: () => this.available(role),
    };
  }
}
