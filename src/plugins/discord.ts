import type { Plugin } from "../core/commands.js";
import type { DiscordBot } from "../discord/discord.js";
import { t } from "../i18n/i18n.js";

/** "!bağla 123456" / "!link 123456": links the Kick account to the Discord account that got the code with /link. */
export function discordPlugin(discord: DiscordBot): Plugin {
  return {
    name: "discord",
    commands: [
      {
        name: "bağla",
        en: "link",
        aliases: ["link"],
        description: "Links your Discord account: get a code with /link on the Discord server (Kick subs get the sub role)",
        async run(ctx) {
          const user = ctx.sender.username;
          const code = (ctx.args[0] ?? "").replace(/\D/g, "");
          if (!code) return ctx.reply(t("discord.link.how", { user }));
          const name = discord.redeem(code, { userId: ctx.sender.user_id, username: user });
          await ctx.reply(name ? t("discord.link.done", { user, discord: name }) : t("discord.link.bad", { user }));
        },
      },
    ],
  };
}
