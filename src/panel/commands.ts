import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import { displayName, type CommandRegistry } from "../core/commands.js";
import type { Role } from "../core/roles.js";
import { CustomCommands } from "../plugins/customCommands.js";
import { MAX_POLL_OPTIONS, type Polls } from "../plugins/polls.js";
import { MIN_TIMER_MINUTES, type TimerStore } from "../plugins/timers.js";
import type { SettingsStore } from "../settings/settings.js";

export interface CommandsDeps {
  registry: CommandRegistry;
  custom: CustomCommands;
  timers: TimerStore;
  polls: Polls;
  settings: SettingsStore;
  activity: ActivityLog;
}

const ROLES: Role[] = ["viewer", "subscriber", "og", "vip", "moderator", "patron"];
const isRole = (r: unknown): r is Role => ROLES.includes(r as Role);

/** The Commands page: built-in commands (on/off, who may use them), custom commands, timed messages and polls. */
export function registerCommands(app: FastifyInstance, d: CommandsDeps): void {
  app.get("/api/commands", async () => ({
    builtIn: d.registry.all().map(({ command: c, enabled, removed, minRole }) => ({
      name: c.name,
      // The name the chat knows it by first (Turkish or English), its other name with the aliases.
      shown: displayName(c),
      aliases: [...new Set([c.name, c.en ?? c.name, ...(c.aliases ?? [])])].filter((n) => n !== displayName(c)),
      description: c.description,
      defaultRole: c.minRole ?? "viewer",
      minRole,
      enabled,
      removed,
      defaultCooldown: c.cooldownSeconds ?? 0,
      cooldownSeconds: d.settings.get().commands[c.name]?.cooldown ?? c.cooldownSeconds ?? 0,
      userCooldownSeconds: c.userCooldownSeconds ?? 0,
    })),
    custom: d.custom.all(),
    timers: d.timers.all(),
    poll: d.polls.state(),
    minTimerMinutes: MIN_TIMER_MINUTES,
    maxPollOptions: MAX_POLL_OPTIONS,
  }));

  app.post<{ Body: { name?: string; enabled?: boolean; minRole?: string | null; removed?: boolean; cooldown?: number | null } }>("/api/commands/builtin", async (req, reply) => {
    const name = String(req.body?.name ?? "");
    const cmd = d.registry.all().find((x) => x.command.name === name);
    if (!cmd) return reply.code(404).send({ error: "No such command." });
    const current = d.settings.get().commands[name] ?? { enabled: true };
    const removed = req.body?.removed ?? current.removed ?? false;
    if (!removed) {
      // Bringing a command back while a custom command uses one of its names would hide that custom command.
      const clash = [cmd.command.name, ...(cmd.command.en ? [cmd.command.en] : []), ...(cmd.command.aliases ?? [])].find((n) => d.custom.get(CustomCommands.normalizeName(n) ?? ""));
      if (current.removed && clash) return reply.code(409).send({ error: `Your own !${clash} uses that name; rename or remove it first.` });
    }
    // Removing switches it off; bringing it back switches it on.
    const enabled = req.body?.removed === true ? false : req.body?.removed === false ? true : (req.body?.enabled ?? current.enabled);
    const next: { enabled: boolean; minRole?: Role; removed?: boolean; cooldown?: number } = { enabled };
    if (removed) next.removed = true;
    const role = req.body?.minRole === undefined ? current.minRole : req.body.minRole;
    if (isRole(role) && role !== (cmd.command.minRole ?? "viewer")) next.minRole = role;
    // null puts the command's own wait back.
    const wait = req.body?.cooldown === undefined ? current.cooldown : req.body.cooldown;
    if (typeof wait === "number" && Number.isFinite(wait) && Math.round(wait) !== (cmd.command.cooldownSeconds ?? 0)) next.cooldown = Math.max(0, Math.min(3600, Math.round(wait)));
    // Replace the whole entry, so "removed" goes away when the command comes back.
    d.settings.update("commands", { ...d.settings.get().commands, [name]: next });
    const what = req.body?.removed === true ? "removed" : req.body?.removed === false ? "back" : next.enabled ? "on" : "off";
    const waitNote = req.body?.cooldown !== undefined ? `, waits ${next.cooldown ?? cmd.command.cooldownSeconds ?? 0} s` : "";
    d.activity.add("order", `!${name}: ${what}${next.minRole ? `, ${next.minRole} and up` : ""}${waitNote} (panel)`);
    return { ok: true };
  });

  app.post<{ Body: { name?: string; response?: string; minRole?: string; oldName?: string; cooldown?: number } }>("/api/commands/custom", async (req, reply) => {
    const name = CustomCommands.normalizeName(String(req.body?.name ?? ""));
    if (!name) return reply.code(400).send({ error: "A name is 1–24 letters, numbers or _ (no spaces)." });
    if (d.registry.taken(name)) return reply.code(409).send({ error: `!${name} is one of CamelBot's own commands; pick another name (or remove that command first).` });
    const response = String(req.body?.response ?? "").trim();
    if (!response) return reply.code(400).send({ error: "Write what CamelBot should say." });
    const old = req.body?.oldName ? CustomCommands.normalizeName(req.body.oldName) : undefined;
    if (old !== name && d.custom.get(name)) return reply.code(409).send({ error: `!${name} already exists.` });
    if (old && old !== name) d.custom.rename(old, name);
    const wait = Number(req.body?.cooldown);
    d.custom.set(name, response, "you", isRole(req.body?.minRole) ? req.body.minRole : undefined, Number.isFinite(wait) ? wait : undefined);
    d.activity.add("order", `!${name} ${old ? "changed" : "added"} from the panel`);
    return { ok: true, name };
  });

  app.post<{ Body: { name?: string } }>("/api/commands/custom/remove", async (req, reply) => {
    const name = String(req.body?.name ?? "");
    if (!d.custom.remove(name)) return reply.code(404).send({ error: "No such command." });
    d.activity.add("order", `!${name} removed from the panel`);
    return { ok: true };
  });

  app.post<{ Body: { message?: string; intervalMinutes?: number; minChatLines?: number } }>("/api/timers", async (req, reply) => {
    const message = String(req.body?.message ?? "").trim();
    const minutes = Number(req.body?.intervalMinutes);
    if (!message) return reply.code(400).send({ error: "Write the message." });
    if (!Number.isFinite(minutes) || minutes < MIN_TIMER_MINUTES) return reply.code(400).send({ error: `Every ${MIN_TIMER_MINUTES} minutes at least.` });
    const id = d.timers.add(message, minutes, "you", Number(req.body?.minChatLines ?? 5));
    d.activity.add("order", `Timed message #${id} added from the panel`);
    return { ok: true, id };
  });

  app.post<{ Params: { id: string }; Body: { message?: string; intervalMinutes?: number; minChatLines?: number; enabled?: boolean } }>(
    "/api/timers/:id",
    async (req, reply) => {
      const b = req.body ?? {};
      if (b.message !== undefined && !String(b.message).trim()) return reply.code(400).send({ error: "The message can't be empty." });
      const ok = d.timers.update(Number(req.params.id), {
        ...(b.message !== undefined ? { message: String(b.message).trim() } : {}),
        ...(b.intervalMinutes !== undefined ? { intervalMinutes: Number(b.intervalMinutes) } : {}),
        ...(b.minChatLines !== undefined ? { minChatLines: Number(b.minChatLines) } : {}),
        ...(b.enabled !== undefined ? { enabled: Boolean(b.enabled) } : {}),
      });
      return ok ? { ok: true } : reply.code(404).send({ error: "No such timed message." });
    },
  );

  app.post<{ Params: { id: string } }>("/api/timers/:id/remove", async (req, reply) => {
    if (!d.timers.remove(Number(req.params.id))) return reply.code(404).send({ error: "No such timed message." });
    d.activity.add("order", `Timed message #${req.params.id} removed from the panel`);
    return { ok: true };
  });

  app.post<{ Body: { question?: string; options?: string[]; minutes?: number } }>("/api/polls/start", async (req, reply) => {
    const problem = await d.polls.start(String(req.body?.question ?? ""), (req.body?.options ?? []).map(String), Number(req.body?.minutes ?? 2));
    if (problem) return reply.code(400).send({ error: problem });
    d.activity.add("order", `Poll started from the panel: ${String(req.body?.question ?? "").slice(0, 80)}`);
    return { ok: true, poll: d.polls.state() };
  });

  app.post("/api/polls/end", async (_req, reply) => {
    const problem = await d.polls.end();
    if (problem) return reply.code(409).send({ error: "No poll is open." });
    return { ok: true };
  });
}
