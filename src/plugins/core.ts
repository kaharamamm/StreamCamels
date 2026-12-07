import { displayName, type Plugin } from "../core/commands.js";
import { t } from "../i18n/i18n.js";

/**
 * Always-on basics, in the chat language (i18n). To the streamer (the King) CamelBot is a professional assistant; to
 * everyone else, a sharp-tongued mod.
 */
export const corePlugin: Plugin = {
  name: "core",
  commands: [
    {
      name: "ping",
      description: "Is CamelBot up?",
      cooldownSeconds: 5,
      async run(ctx) {
        await ctx.reply(ctx.role === "patron" ? t("core.ping.owner", { address: ctx.owner.address }) : t("core.ping"));
      },
    },
    {
      name: "komutlar",
      en: "commands",
      aliases: ["commands", "yardım", "help"],
      description: "The commands you can use",
      userCooldownSeconds: 30,
      async run(ctx) {
        const list = ctx
          .available()
          .map((c) => `!${displayName(c)}`)
          .join(", ");
        await ctx.reply(t(ctx.role === "patron" ? "core.commands.owner" : "core.commands", { list }));
      },
    },
  ],
};
