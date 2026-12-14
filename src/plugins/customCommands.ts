import type { CommandRegistry, Plugin } from "../core/commands.js";
import { atLeast, type Role } from "../core/roles.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import { t } from "../i18n/i18n.js";

export interface CustomCommand {
  name: string;
  response: string;
  minRole: Role;
  uses: number;
  /** Seconds between uses; the streamer never waits. */
  cooldown: number;
}

/** A new command waits this long between uses unless the streamer picks another. */
export const DEFAULT_COOLDOWN = 5;

const NAME_RE = /^[a-z0-9_]{1,24}$/;

/** Commands the patron and mods create from chat, e.g. !discord. Stored by folded name. */
export class CustomCommands {
  /** Called after any change (the panel's Commands page reloads). */
  onChange: (() => void) | undefined;
  private readonly lastUsed = new Map<string, number>();

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  static normalizeName(raw: string): string | undefined {
    const name = foldTr(raw.replace(/^!/, "").trim());
    return NAME_RE.test(name) ? name : undefined;
  }

  get(name: string): CustomCommand | undefined {
    const row = this.db.prepare("SELECT name, response, min_role, uses, cooldown FROM custom_commands WHERE name = ?").get(name) as
      | { name: string; response: string; min_role: Role; uses: number; cooldown: number }
      | undefined;
    return row ? { name: row.name, response: row.response, minRole: row.min_role, uses: row.uses, cooldown: row.cooldown } : undefined;
  }

  /**
   * Adds or changes a command. `minRole` and `cooldown` left out keep what it has (a new one: everyone, DEFAULT_COOLDOWN),
   * so a text edited in chat or by an order never opens a mods-only command to every viewer.
   */
  set(name: string, response: string, by: string, minRole?: Role, cooldown?: number): void {
    const wait = cooldown === undefined ? null : Math.max(0, Math.min(3600, Math.round(cooldown)));
    const role = minRole ?? null;
    this.db
      .prepare(
        `INSERT INTO custom_commands (name, response, min_role, uses, created_by, updated_at, cooldown) VALUES (?, ?, COALESCE(?, 'viewer'), 0, ?, ?, COALESCE(?, ${DEFAULT_COOLDOWN}))
         ON CONFLICT(name) DO UPDATE SET response = excluded.response, min_role = COALESCE(?, min_role), updated_at = excluded.updated_at,
           cooldown = COALESCE(?, cooldown)`,
      )
      .run(name, response.slice(0, 450), role, by, this.now(), wait, role, wait);
    this.onChange?.();
  }

  /** True when the command may answer now (and starts its wait); false while it is still waiting. */
  ready(cmd: CustomCommand): boolean {
    const now = this.now();
    if ((this.lastUsed.get(cmd.name) ?? -Infinity) + cmd.cooldown * 1000 > now) return false;
    this.lastUsed.set(cmd.name, now);
    return true;
  }

  /** Gives a command a new name, keeping its use count. */
  rename(from: string, to: string): boolean {
    const done = Number(this.db.prepare("UPDATE custom_commands SET name = ? WHERE name = ?").run(to, from).changes) > 0;
    if (done) this.onChange?.();
    return done;
  }

  remove(name: string): boolean {
    const done = Number(this.db.prepare("DELETE FROM custom_commands WHERE name = ?").run(name).changes) > 0;
    if (done) this.onChange?.();
    return done;
  }

  list(): string[] {
    return (this.db.prepare("SELECT name FROM custom_commands ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
  }

  /** Every custom command with its details (panel). */
  all(): Array<CustomCommand & { createdBy: string; updatedAt: number }> {
    return (
      this.db.prepare("SELECT name, response, min_role, uses, cooldown, created_by, updated_at FROM custom_commands ORDER BY name").all() as Array<{
        name: string;
        response: string;
        min_role: Role;
        uses: number;
        cooldown: number;
        created_by: string;
        updated_at: number;
      }>
    ).map((r) => ({ name: r.name, response: r.response, minRole: r.min_role, uses: r.uses, cooldown: r.cooldown, createdBy: r.created_by, updatedAt: r.updated_at }));
  }

  /** Counts a use and returns the new count. */
  use(name: string): number {
    this.db.prepare("UPDATE custom_commands SET uses = uses + 1 WHERE name = ?").run(name);
    this.onChange?.();
    return this.get(name)?.uses ?? 0;
  }
}

export function renderResponse(template: string, vars: { user: string; count: number; target: string }): string {
  // Functions, not strings: a viewer's word with $` or $& in it must stay text, not repeat the reply.
  return template
    .replace(/\{(kullanici|kullanıcı|user)\}/gi, () => vars.user)
    .replace(/\{(sayac|sayaç|count)\}/gi, () => String(vars.count))
    .replace(/\{(hedef|target)\}/gi, () => vars.target);
}

/** Answers custom commands, and lets mods manage them with !komut ekle/sil/liste. */
export function customCommandsPlugin(store: CustomCommands, registry: CommandRegistry): Plugin {
  registry.setFallback(async (parsed, ctx) => {
    const cmd = store.get(parsed.key);
    if (!cmd || !atLeast(ctx.role, cmd.minRole)) return false;
    // Still waiting: handled, but quiet (the streamer never waits).
    if (ctx.role !== "patron" && !store.ready(cmd)) return true;
    const count = store.use(cmd.name);
    const target = parsed.args[0]?.replace(/^@/, "").slice(0, 30) || ctx.sender.username;
    await ctx.say(renderResponse(cmd.response, { user: ctx.sender.username, count, target }));
    return true;
  });

  return {
    name: "custom-commands",
    commands: [
      {
        name: "komut",
        en: "command",
        aliases: ["command", "cmd"],
        description: "Add, remove or list custom commands (mods)",
        minRole: "moderator",
        async run(ctx) {
          const [action, rawName, ...rest] = ctx.args;
          const verb = foldTr(action ?? "");
          if (verb === "liste" || verb === "list") {
            const names = store.list();
            await ctx.reply(names.length ? t("custom.list", { list: names.map((n) => `!${n}`).join(", ") }) : t("custom.none"));
            return;
          }
          const name = rawName ? CustomCommands.normalizeName(rawName) : undefined;
          if (!name) {
            await ctx.reply(t("custom.usage"));
            return;
          }
          if (verb === "ekle" || verb === "add" || verb === "duzenle" || verb === "edit") {
            if (registry.taken(name)) {
              await ctx.reply(t("custom.taken", { name }));
              return;
            }
            const response = rest.join(" ").trim();
            if (!response) {
              await ctx.reply(t("custom.noReply"));
              return;
            }
            store.set(name, response, ctx.sender.username);
            await ctx.reply(t("custom.added", { name }));
          } else if (verb === "sil" || verb === "remove" || verb === "delete") {
            await ctx.reply(t(store.remove(name) ? "custom.removed" : "custom.unknown", { name }));
          } else {
            await ctx.reply(t("custom.usage"));
          }
        },
      },
    ],
  };
}
