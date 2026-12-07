import type { Plugin } from "../core/commands.js";
import type { DotaService } from "../dota/dota.js";
import { t } from "../i18n/i18n.js";
import type { Logger } from "../logger.js";

/** Dota answers for chat. Data comes from Dota itself (which account, the live game) and OpenDota (rank, matches). */
export function dotaPlugin(dota: DotaService, log: Logger): Plugin {
  const safely = async (fn: () => Promise<string> | string): Promise<string> => {
    try {
      return await fn();
    } catch (err) {
      log.warn({ err: (err as Error).message }, "dota command failed");
      return t("dota.unavailable");
    }
  };
  return {
    name: "dota",
    start: () => dota.start(),
    stop: () => dota.stop(),
    commands: [
      {
        name: "rank",
        aliases: ["mmr", "medal", "madalya", "elo", "rütbe"],
        description: "Rank (or !rank smurf / a friend's name)",
        cooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(await safely(() => dota.rankLine(ctx.argText || undefined)));
        },
      },
      {
        name: "wl",
        aliases: ["skor", "winloss", "galibiyet"],
        description: "Wins and losses this stream (or today)",
        cooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(await safely(() => dota.wlLine()));
        },
      },
      {
        name: "sonmaç",
        en: "lastgame",
        aliases: ["lastmatch", "lg", "sonoyun"],
        description: "The last game",
        cooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(await safely(() => dota.lastGameLine()));
        },
      },
      {
        name: "parti",
        en: "party",
        aliases: ["kiminle"],
        description: "Which account, and who the streamer plays with",
        cooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(await safely(() => dota.partyLine()));
        },
      },
      {
        name: "hesap",
        en: "account",
        aliases: ["dotabuff", "opendota", "profil"],
        description: "The current Dota account",
        cooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(await safely(() => dota.accountLine()));
        },
      },
    ],
  };
}
