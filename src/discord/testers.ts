import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Guild,
  type GuildMember,
  type Interaction,
  type ModalSubmitInteraction,
} from "discord.js";
import type { ActivityLog } from "../core/activity.js";
import type { Database } from "../db/database.js";
import { tIn, type LineKey, type Vars } from "../i18n/i18n.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";

export interface TesterDeps {
  db: Database;
  settings: SettingsStore;
  activity: ActivityLog;
  log: Logger;
  now: () => number;
  guild: () => Guild | null;
  /** The King's Discord account (he may always answer). */
  kingId: () => string | null;
  /** The Kick account linked to a Discord account, if any. */
  kickOf: (discordId: string) => string | null;
}

const APPLY = "tester:apply";
const FORM = "tester:form";
/** A request answered by nobody may be sent again after this long. */
const WAIT_MS = 7 * 24 * 60 * 60_000;
/** Rights that make someone team or moderator for tester requests. */
const ANSWER_RIGHTS = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.ManageMessages];

/** May this member answer tester requests (the King, admins and moderators)? */
export function mayAnswer(member: { id: string; permissions: { has: (p: bigint) => boolean } }, kingId: string | null): boolean {
  return member.id === kingId || ANSWER_RIGHTS.some((p) => member.permissions.has(p));
}

/**
 * Tester applications (owner, 19 Dec 2026: "Apply, team approves"): a post with a "Become a tester" button; the form's
 * answers go to the staff channel with Approve and Decline; Approve gives the tester role and a welcome post, Decline
 * sends the person a kind direct message. No AI is used.
 */
export class Testers {
  constructor(private readonly d: TesterDeps) {}

  private line(key: LineKey, vars?: Vars): string {
    return tIn(this.d.settings.get().discord.language, key, vars);
  }

  /** Posts the "Become a tester" button in a channel. */
  async postButton(channelId: string): Promise<void> {
    const g = this.d.guild();
    if (!g) throw new Error("CamelBot is not on your server yet.");
    const c = g.channels.cache.get(channelId);
    if (!c?.isSendable()) throw new Error("That channel is gone or CamelBot cannot write there.");
    const button = new ButtonBuilder().setCustomId(APPLY).setLabel(this.line("discord.tester.button")).setStyle(ButtonStyle.Success);
    await c.send({ content: this.line("discord.tester.invite"), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)] });
    this.d.activity.add("system", `Discord: tester button posted in #${"name" in c ? c.name : "?"}`);
  }

  /** Handles a tester button or form; false when the interaction is not one of these. */
  async handle(i: Interaction): Promise<boolean> {
    if (i.isButton() && i.customId === APPLY) await this.open(i);
    else if (i.isModalSubmit() && i.customId === FORM) await this.submit(i);
    else if (i.isButton() && /^tester:(yes|no):\d+$/.test(i.customId)) await this.answer(i);
    else return false;
    return true;
  }

  private problem(member: GuildMember | null): string | null {
    const s = this.d.settings.get().discord.testers;
    if (!s.enabled || !s.roleId || !s.requestsChannelId) return this.line("discord.tester.closed");
    if (member?.roles.cache.has(s.roleId)) return this.line("discord.tester.already");
    const at = this.pending(member?.id ?? "");
    if (at !== null && this.d.now() - at < WAIT_MS) return this.line("discord.tester.waiting");
    return null;
  }

  private async open(i: ButtonInteraction): Promise<void> {
    const member = i.guild?.members.cache.get(i.user.id) ?? null;
    const problem = this.problem(member);
    if (problem) {
      await i.reply({ content: problem, flags: MessageFlags.Ephemeral });
      return;
    }
    const what = new TextInputBuilder().setCustomId("what").setLabel(this.line("discord.tester.what")).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500);
    const devices = new TextInputBuilder().setCustomId("devices").setLabel(this.line("discord.tester.devices")).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(200);
    const modal = new ModalBuilder()
      .setCustomId(FORM)
      .setTitle(this.line("discord.tester.button").slice(0, 45))
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(what), new ActionRowBuilder<TextInputBuilder>().addComponents(devices));
    await i.showModal(modal);
  }

  private async submit(i: ModalSubmitInteraction): Promise<void> {
    const g = this.d.guild();
    const member = g?.members.cache.get(i.user.id) ?? null;
    const problem = this.problem(member);
    const s = this.d.settings.get().discord.testers;
    const c = g?.channels.cache.get(s.requestsChannelId);
    if (problem || !g || !member || !c?.isSendable()) {
      await i.reply({ content: problem ?? this.line("discord.tester.closed"), flags: MessageFlags.Ephemeral });
      return;
    }
    const what = i.fields.getTextInputValue("what").trim();
    const devices = i.fields.getTextInputValue("devices").trim();
    const kick = this.d.kickOf(member.id);
    const day = (ms: number | null) => (ms ? `<t:${Math.floor(ms / 1000)}:D>` : "?");
    const fields = [
      { name: this.line("discord.tester.what"), value: what.slice(0, 1024) || "-" },
      ...(devices ? [{ name: this.line("discord.tester.devices"), value: devices.slice(0, 1024) }] : []),
      { name: this.line("discord.tester.since"), value: day(member.user.createdTimestamp), inline: true },
      { name: this.line("discord.tester.joined"), value: day(member.joinedTimestamp), inline: true },
      ...(kick ? [{ name: this.line("discord.tester.kick"), value: kick, inline: true }] : []),
    ];
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tester:yes:${member.id}`).setLabel(this.line("discord.tester.approve")).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`tester:no:${member.id}`).setLabel(this.line("discord.tester.decline")).setStyle(ButtonStyle.Secondary),
    );
    await c.send({
      content: `<@${member.id}>`,
      embeds: [{ title: this.line("discord.tester.request", { user: member.displayName }).slice(0, 256), color: 0x53fc18, fields, thumbnail: { url: member.displayAvatarURL() } }],
      components: [row],
      allowedMentions: { parse: [] },
    });
    this.setPending(member.id, this.d.now());
    this.d.activity.add("system", `Discord: ${member.displayName} asked to become a tester`);
    await i.reply({ content: this.line("discord.tester.sent"), flags: MessageFlags.Ephemeral });
  }

  private async answer(i: ButtonInteraction): Promise<void> {
    const [, verdict, id] = i.customId.split(":") as [string, "yes" | "no", string];
    const g = this.d.guild();
    const by = g?.members.cache.get(i.user.id);
    if (!g || !by || !mayAnswer(by, this.d.kingId())) {
      await i.reply({ content: this.line("discord.tester.notAllowed"), flags: MessageFlags.Ephemeral });
      return;
    }
    const s = this.d.settings.get().discord.testers;
    const who = g.members.cache.get(id) ?? (await g.members.fetch(id).catch(() => null));
    this.setPending(id, null);
    const note = this.line(verdict === "yes" ? "discord.tester.approved" : "discord.tester.declined", { by: by.displayName });
    const embed = i.message.embeds[0]?.toJSON();
    await i.update({ embeds: embed ? [{ ...embed, color: verdict === "yes" ? 0x53fc18 : 0x6b6b6b, footer: { text: note } }] : [], content: i.message.content, components: [] });
    if (!who) {
      await i.followUp({ content: this.line("discord.tester.gone"), flags: MessageFlags.Ephemeral });
      return;
    }
    if (verdict === "no") {
      await who.send(this.line("discord.tester.declinedDm", { server: g.name })).catch(() => undefined);
      this.d.activity.add("system", `Discord: ${by.displayName} declined ${who.displayName}'s tester request`);
      return;
    }
    try {
      await who.roles.add(s.roleId, `CamelBot: tester request approved by ${by.displayName}`);
    } catch (err) {
      await i.followUp({ content: `Could not give the role: ${(err as Error).message}`, flags: MessageFlags.Ephemeral });
      return;
    }
    this.d.activity.add("system", `Discord: ${by.displayName} approved ${who.displayName} as a tester`);
    const welcome = s.welcomeChannelId ? g.channels.cache.get(s.welcomeChannelId) : undefined;
    if (welcome?.isSendable()) {
      await welcome.send({ content: this.line("discord.tester.welcome", { user: `<@${who.id}>` }), allowedMentions: { users: [who.id] } }).catch((err: Error) => this.d.log.warn({ err: err.message }, "Discord: tester welcome not posted"));
    }
  }

  /** When this person's open request was sent (ms), or null. */
  private pending(id: string): number | null {
    const row = this.d.db.prepare("SELECT value FROM kv WHERE key = ?").get(`tester_request:${id}`) as { value: string } | undefined;
    return row ? Number(row.value) : null;
  }

  private setPending(id: string, at: number | null): void {
    if (at === null) this.d.db.prepare("DELETE FROM kv WHERE key = ?").run(`tester_request:${id}`);
    else this.d.db.prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(`tester_request:${id}`, String(at), at);
  }
}
