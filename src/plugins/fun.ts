import type { Plugin } from "../core/commands.js";
import { t } from "../i18n/i18n.js";

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

export function funPlugin(rng: () => number = Math.random): Plugin {
  return {
    name: "fun",
    commands: [
      {
        name: "zar",
        en: "roll",
        aliases: ["roll", "random"],
        description: "Roll a number: !roll, !roll 20, !roll 1 6",
        userCooldownSeconds: 5,
        async run(ctx) {
          const nums = ctx.args.map(Number).filter((n) => Number.isInteger(n));
          let [min, max] = [1, 100];
          if (nums.length >= 2) [min, max] = [Math.min(nums[0] as number, nums[1] as number), Math.max(nums[0] as number, nums[1] as number)];
          else if (nums.length === 1) max = nums[0] as number;
          if (max - min < 1 || max > 1_000_000 || min < -1_000_000) {
            await ctx.reply(t("fun.roll.bad"));
            return;
          }
          const n = randInt(rng, min, max);
          if (ctx.role === "patron") {
            await ctx.reply(t("fun.roll.owner", { n }));
            return;
          }
          const span = max - min;
          await ctx.reply(n >= min + span * 0.9 ? t("fun.roll.high", { n }) : n <= min + span * 0.1 ? t("fun.roll.low", { n }) : `${n}.`);
        },
      },
      {
        name: "yazıtura",
        en: "coinflip",
        aliases: ["coinflip", "coin"],
        description: "Heads or tails",
        userCooldownSeconds: 5,
        async run(ctx) {
          await ctx.reply(t("fun.coin", undefined, rng));
        },
      },
      {
        name: "8ball",
        aliases: ["fal"],
        description: "Magic 8-ball: !8ball <question>",
        userCooldownSeconds: 10,
        async run(ctx) {
          if (!ctx.argText) {
            await ctx.reply(t("fun.8ball.empty"));
            return;
          }
          await ctx.reply(t("fun.8ball", undefined, rng));
        },
      },
    ],
  };
}
