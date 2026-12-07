import type { Command, Plugin } from "../core/commands.js";
import { atLeast } from "../core/roles.js";
import type { Settings } from "../settings/settings.js";
import type { ClipKind, PlayFail, Sounds } from "../sounds/sounds.js";
import { chatLang, t } from "../i18n/i18n.js";
import { money } from "../util/money.js";

/** Why a sound or video did not go in line, in chat. */
export function soundFailText(code: PlayFail, input: string, waitSeconds?: number, kind: ClipKind = "sound"): string {
  const seconds = waitSeconds ?? 0;
  switch (code) {
    case "empty":
      return t(`sounds.fail.empty.${kind}`);
    case "unknown":
      return t(`sounds.fail.unknown.${kind}`, { name: input.slice(0, 30) });
    case "disabled":
      return t(`sounds.fail.disabled.${kind}`);
    case "noPlayer":
      return t(`sounds.fail.noPlayer.${kind}`);
    case "full":
      return t("sounds.fail.full");
    case "viewerCooldown":
      return t("sounds.fail.viewerCooldown", { seconds });
    case "soundCooldown":
      return t(`sounds.fail.soundCooldown.${kind}`, { seconds });
  }
}

/** What the commands need per kind: its settings (everyone, sub's play), its reward and its paid rule. */
export interface ClipRules {
  open: { everyone: boolean; subsGrant: boolean };
  reward: { enabled: boolean; title: string };
  paid: Settings["donations"]["sound"];
  /** The King's currency, for the donation price. */
  currency: string;
}

/**
 * !sounds / !videos list CamelBot's sounds and videos and how to play them; !sfx <name> / !video <name> play one:
 * the King and mods always, a new sub once, everyone when the King opens it. Paid plays (points, KICKs, donations)
 * come through their own paths.
 */
export function soundsPlugin(sounds: Sounds, rules: () => Record<ClipKind, ClipRules>): Plugin {
  /** The ways a viewer can play one right now. */
  const ways = (kind: ClipKind): string[] => {
    const r = rules()[kind];
    return [
      ...(r.reward.enabled ? [t("sounds.way.reward", { title: r.reward.title })] : []),
      ...(r.paid.enabled ? [t(`sounds.way.paid.${kind}`, { kicks: r.paid.minKicks, money: money(r.paid.min, r.currency, chatLang()) })] : []),
      ...(r.open.subsGrant ? [t(`sounds.way.sub.${kind}`)] : []),
    ];
  };
  const how = (kind: ClipKind): string => {
    if (rules()[kind].open.everyone) return t(`sounds.how.open.${kind}`);
    const w = ways(kind);
    return w.length ? t("sounds.how", { ways: w.join(", ") }) : t("sounds.how.modsOnly");
  };
  const commands = (kind: ClipKind, names: { list: string; listEn: string; listAliases: string[]; play: string; playEn: string; playAliases: string[]; description: string }): Command[] => [
    {
      name: names.list,
      en: names.listEn,
      aliases: names.listAliases,
      description: `CamelBot's ${kind === "sound" ? "sounds" : "videos"} and how to play them`,
      cooldownSeconds: 10,
      async run(ctx) {
        const all = sounds.list(kind).filter((s) => s.enabled).map((s) => s.name);
        if (!all.length) {
          await ctx.reply(t(`sounds.none.${kind}`));
          return;
        }
        let list = "";
        for (const n of all) {
          if ((list + n).length > 300) {
            list += ", …";
            break;
          }
          list += list ? `, ${n}` : n;
        }
        await ctx.reply(t(`sounds.list.${kind}`, { list, how: how(kind) }));
      },
    },
    {
      name: names.play,
      en: names.playEn,
      aliases: names.playAliases,
      description: names.description,
      async run(ctx) {
        const text = ctx.argText.trim();
        const king = ctx.role === "patron";
        const mod = atLeast(ctx.role, "moderator");
        const open = rules()[kind].open;
        const grant = !mod && sounds.hasGrant(ctx.sender.user_id, kind);
        if (!mod && !grant && !open.everyone) {
          const w = ways(kind);
          await ctx.reply(w.length ? t(`sounds.closed.${kind}`, { ways: w.join(", ") }) : t(`sounds.closed.modsOnly.${kind}`));
          return;
        }
        // A sub's free play is used only when it really goes in line.
        const res = sounds.request({ text, username: ctx.sender.username, source: grant ? "sub" : "chat", limits: king ? "none" : mod ? "mod" : "free", kind });
        if (!res.ok) {
          await ctx.reply(soundFailText(res.code, text, res.waitSeconds, kind));
          return;
        }
        // Quiet when it works: the clip itself is the answer.
        if (grant) sounds.useGrant(ctx.sender.user_id, kind);
      },
    },
  ];
  return {
    name: "sounds",
    commands: [
      ...commands("sound", {
        list: "efektler",
        listEn: "sounds",
        listAliases: ["sesefektleri", "sfxlist"],
        play: "efekt",
        playEn: "sfx",
        playAliases: ["sound"],
        description: "Play a sound on stream: !sfx <name> (mods, a new sub, or everyone when open)",
      }),
      ...commands("video", {
        list: "videolar",
        listEn: "videos",
        listAliases: [],
        play: "video",
        playEn: "video",
        playAliases: ["vid"],
        description: "Play a full-screen video on stream: !video <name> (mods, a new sub, or everyone when open)",
      }),
    ],
  };
}
