import type { Plugin } from "../core/commands.js";
import { atLeast } from "../core/roles.js";
import { chatLang, t } from "../i18n/i18n.js";
import { money } from "../util/money.js";
import type { VoiceBox } from "../voice/voices.js";

/** The voice menu in chat: !voices for everyone, !voice (mods, the King, or a sub's switch), !voicereset, !stop. */
export function voicePlugin(
  voices: VoiceBox,
  rules: () => { holdMinutes: number; menu: Array<{ name: string }>; prices: { enabled: boolean; min: number; minKicks: number; currency: string } },
  skipSpeech: () => void,
): Plugin {
  return {
    name: "voice",
    commands: [
      {
        name: "sesler",
        en: "voices",
        aliases: ["sesmenu", "seslistesi"],
        description: "CamelBot's voices and how to switch them",
        cooldownSeconds: 10,
        async run(ctx) {
          const r = rules();
          const cur = voices.current();
          if (!cur || !r.menu.length) {
            await ctx.reply(t("voice.menu.notReady"));
            return;
          }
          const paid = r.prices.enabled ? t("voice.menu.paid", { kicks: r.prices.minKicks, money: money(r.prices.min, r.prices.currency, chatLang()) }) : "";
          await ctx.reply(t("voice.menu", { current: cur.name, list: r.menu.map((m) => m.name).join(", "), paid }));
        },
      },
      {
        name: "sesdeğiştir",
        en: "voice",
        aliases: ["camelses", "camelvoice"],
        description: "Switch CamelBot's voice: !voice <name> (mods, or a new sub or gifter)",
        userCooldownSeconds: 5,
        async run(ctx) {
          const name = ctx.argText.trim();
          if (!name) {
            await ctx.reply(t("voice.switch.empty"));
            return;
          }
          const mod = atLeast(ctx.role, "moderator");
          if (!mod && !voices.hasGrant(ctx.sender.user_id)) {
            await ctx.reply(t("voice.switch.denied"));
            return;
          }
          // The sub's switch is spent only on a voice that exists.
          if (!voices.find(name)) {
            await ctx.reply(t("voice.switch.unknown", { name: name.slice(0, 30) }));
            return;
          }
          // Spent before the wait (a second !voice meanwhile finds none), given back when nothing changed ("already
          // that voice", a full line).
          const grant = mod ? null : voices.grantOf(ctx.sender.user_id);
          if (!mod) voices.useGrant(ctx.sender.user_id);
          const res = await voices.request(name, ctx.sender.username, ctx.role === "patron" ? "king" : mod ? "mod" : "sub");
          if (!res.ok && grant) voices.giveBack(ctx.sender.user_id, grant);
          if (!res.ok) await ctx.reply(t(res.code === "same" ? "voice.switch.same" : res.code === "busy" ? "voice.switch.busy" : "voice.switch.none"));
          else if (!res.applied) await ctx.reply(t("voice.switch.queued", { voice: res.voice.name, minutes: Math.max(1, Math.round(res.waitMs / 60_000)) }));
          else await ctx.reply(t("voice.switch.done", { voice: res.voice.name }));
        },
      },
      {
        name: "sessıfırla",
        en: "voicereset",
        aliases: ["sesreset", "normalses"],
        description: "Put CamelBot back in its own voice (mods)",
        minRole: "moderator",
        async run(ctx) {
          await voices.reset(ctx.sender.username);
          await ctx.reply(t("voice.reset"));
        },
      },
      {
        name: "stop",
        aliases: ["dur"],
        description: "Skip the message being read aloud: !stop tts (streamer only)",
        minRole: "patron",
        async run() {
          skipSpeech();
        },
      },
    ],
  };
}
