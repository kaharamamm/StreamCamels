import type { Plugin } from "../core/commands.js";
import { foldTr } from "../core/text.js";
import { t } from "../i18n/i18n.js";
import type { Moderator } from "../moderation/moderator.js";
import type { Services } from "../services.js";

/** Banned-word list, memory controls and a status report. */
export function modToolsPlugin(s: Services, moderator: Moderator): Plugin {
  return {
    name: "mod-tools",
    commands: [
      {
        name: "yasak",
        en: "banword",
        aliases: ["ban-word", "yasakli"],
        description: "Banned phrases: !banword add|threat|tts|remove <phrase>, !banword count (mods)",
        minRole: "moderator",
        async run(ctx) {
          const [action, ...rest] = ctx.args;
          const verb = foldTr(action ?? "");
          const phrase = rest.join(" ");
          if (verb === "sayi" || verb === "count" || verb === "liste" || verb === "list") {
            await ctx.reply(t("mod.banword.count", { n: moderator.termCount() }));
          } else if (["ekle", "add", "tehdit", "threat", "okuma", "tts"].includes(verb) && phrase) {
            const kind = verb === "tehdit" || verb === "threat" ? "threat" : verb === "okuma" || verb === "tts" ? "tts" : "slur";
            // Under two letters is not saved: say how to use it instead of "added".
            if (moderator.addTerm(phrase, kind, ctx.sender.username)) await ctx.say(t("mod.banword.added"));
            else await ctx.reply(t("mod.banword.usage"));
          } else if (["sil", "remove", "delete"].includes(verb) && phrase) {
            await ctx.reply(t(moderator.removeTerm(phrase) ? "mod.banword.removed" : "mod.banword.unknown"));
          } else {
            await ctx.reply(t("mod.banword.usage"));
          }
        },
      },
      {
        name: "unut",
        en: "forget",
        aliases: ["forget"],
        description: "CamelBot forgets you (the streamer: !forget @someone)",
        userCooldownSeconds: 10,
        async run(ctx) {
          const target = ctx.args[0];
          if (target && ctx.role === "patron") {
            const who = await s.viewers.idByUsername(target);
            if (!who) {
              await ctx.reply(t("mod.forget.unknown", { name: target, address: ctx.owner.address }));
              return;
            }
            s.memory.forget(who.userId);
            await ctx.reply(t("mod.forget.owner", { name: who.username, address: ctx.owner.address }));
            return;
          }
          s.memory.forget(ctx.sender.user_id);
          await ctx.reply(t("mod.forget"));
        },
      },
      {
        name: "hatırla",
        en: "remember",
        aliases: ["remember"],
        description: "CamelBot remembers you again",
        userCooldownSeconds: 10,
        async run(ctx) {
          s.memory.remember(ctx.sender.user_id);
          await ctx.reply(t("mod.remember"));
        },
      },
      {
        name: "durum",
        en: "status",
        aliases: ["status"],
        description: "CamelBot's status (mods)",
        minRole: "moderator",
        async run(ctx) {
          const ai = s.ai.status();
          const providers = ai.providers.map((p) => `${p.name} ${t(p.available ? "status.ready" : "status.off")}`).join(", ");
          await ctx.reply(
            t("mod.status", {
              model: s.config.ai.model,
              providers,
              spent: ai.spentTodayUsd.toFixed(3),
              limit: ai.dailyLimitUsd === undefined ? t("mod.status.noLimit") : ` / $${ai.dailyLimitUsd}`,
              live: t(s.live.isLive ? "mod.status.live" : "mod.status.offline"),
            }),
          );
        },
      },
    ],
  };
}
