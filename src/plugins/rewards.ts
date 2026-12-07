import type { Plugin } from "../core/commands.js";
import { t } from "../i18n/i18n.js";
import type { Rewards } from "../rewards/rewards.js";

/** !votes: the hero vote's standings (the "Pick a hero" channel-point reward). */
export function rewardsPlugin(rewards: Rewards): Plugin {
  return {
    name: "rewards",
    commands: [
      {
        name: "oylar",
        en: "votes",
        aliases: ["herooy", "heroes", "herooylari"],
        description: "The hero vote: the most-voted heroes for the streamer's next game",
        cooldownSeconds: 10,
        async run(ctx) {
          const votes = rewards.heroVotes();
          if (!votes.length) {
            await ctx.reply(t("rewards.votes.none", { reward: rewards.look("hero").title }));
            return;
          }
          await ctx.reply(t("rewards.votes", { list: votes.slice(0, 5).map((v, i) => `${i + 1}) ${v.hero} ${v.votes}`).join(" · ") }));
        },
      },
    ],
  };
}
