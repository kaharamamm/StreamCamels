import type { Plugin } from "../core/commands.js";
import { t, type LineKey, type Say } from "../i18n/i18n.js";
import { clockText, type RequestFail, type RequestResult, type SongQueue } from "../songs/songs.js";

const FAIL: Record<RequestFail, LineKey> = {
  off: "songs.fail.off",
  role: "songs.fail.role",
  offline: "songs.fail.offline",
  empty: "songs.fail.empty",
  link: "songs.fail.link",
  full: "songs.fail.full",
  perUser: "songs.fail.perUser",
  notFound: "songs.fail.notFound",
  unplayable: "songs.fail.unplayable",
  embed: "songs.fail.embed",
  live: "songs.fail.live",
  long: "songs.fail.long",
  age: "songs.fail.age",
  unsafe: "songs.fail.unsafe",
  dupe: "songs.fail.dupe",
  error: "songs.fail.error",
};

/** Why a request was refused, as CamelBot says it in chat (say = english for the panel). */
export function failText(
  code: RequestFail,
  opts: { maxMinutes: number; perUser: number; queueMax: number; reason?: string | undefined },
  say: Say = t,
): string {
  return say(FAIL[code], { max: opts.queueMax, n: opts.perUser, minutes: opts.maxMinutes, reason: opts.reason ? ` (${opts.reason})` : "" });
}

/** The answer to a request, success or not. */
export function requestText(username: string, r: RequestResult, s: { maxMinutes: number; perUser: number; queueMax: number }): string {
  if (!r.ok) return `@${username} ${failText(r.code, { ...s, reason: r.reason })}`;
  if (r.position === 0) return `@${username} ${t("songs.now", { title: r.song.title })}`;
  const minutes = Math.round(r.waitSeconds / 60);
  const wait = minutes > 0 ? t("songs.queued.wait", { minutes }) : "";
  return `@${username} ${t("songs.queued", { title: r.song.title, position: r.position, wait })}`;
}

/** !sr, !queue, !np, !wrongsong for everyone; !skip, !pause, !resume, !volume for mods (each with its Turkish name). */
export function songsPlugin(songs: SongQueue, settings: () => { maxMinutes: number; perUser: number; queueMax: number }): Plugin {
  return {
    name: "songs",
    commands: [
      {
        name: "sr",
        aliases: ["şarkı", "song", "songrequest", "istek"],
        description: "Request a song: !sr song name or a YouTube link",
        userCooldownSeconds: 10,
        async run(ctx) {
          const r = await songs.request({ query: ctx.argText, userId: ctx.sender.user_id, username: ctx.sender.username, role: ctx.role, source: "chat" });
          await ctx.reply(requestText(ctx.sender.username, r, settings()).replace(`@${ctx.sender.username} `, ""));
        },
      },
      {
        name: "sıra",
        en: "queue",
        aliases: ["sıradaki", "songs", "şarkılar"],
        description: "The songs coming up",
        cooldownSeconds: 10,
        async run(ctx) {
          const q = songs.queue();
          const c = songs.current();
          if (!q.length) {
            await ctx.reply(c ? t("songs.queue.emptyPlaying", { title: c.title, user: c.username }) : t("songs.queue.empty"));
            return;
          }
          const next = q
            .slice(0, 3)
            .map((s, i) => `${i + 1}) ${s.title} (${s.username})`)
            .join(" · ");
          await ctx.reply(t("songs.queue", { n: q.length, time: clockText(q.reduce((a, s) => a + s.seconds, 0)), next }));
        },
      },
      {
        name: "çalan",
        en: "np",
        aliases: ["nowplaying", "şarkıne", "hangişarkı"],
        description: "The song playing now",
        cooldownSeconds: 10,
        async run(ctx) {
          const c = songs.current();
          await ctx.reply(
            c
              ? t("songs.np", { title: c.title, user: c.username, at: clockText(songs.position()), length: clockText(c.seconds), link: `youtu.be/${c.videoId}` })
              : t("songs.none"),
          );
        },
      },
      {
        name: "şarkımısil",
        en: "wrongsong",
        aliases: ["şarkıiptal", "yanlışşarkı"],
        description: "Take back your latest request",
        userCooldownSeconds: 5,
        async run(ctx) {
          const s = songs.removeLatestOf(ctx.sender.user_id);
          await ctx.reply(s ? t("songs.wrong", { title: s.title }) : t("songs.wrong.none"));
        },
      },
      {
        name: "atla",
        en: "skip",
        aliases: ["geç"],
        description: "Skip the song playing (mods)",
        minRole: "moderator",
        async run(ctx) {
          const s = songs.skip();
          await ctx.reply(s ? t("songs.skipped", { title: s.title }) : t("songs.none"));
        },
      },
      {
        name: "duraklat",
        en: "pause",
        aliases: ["durdur"],
        description: "Pause the song (mods)",
        minRole: "moderator",
        async run(ctx) {
          await ctx.reply(songs.pause() ? t("songs.paused") : t("songs.pause.none"));
        },
      },
      {
        name: "devam",
        en: "resume",
        aliases: ["play"],
        description: "Resume the paused song (mods)",
        minRole: "moderator",
        async run(ctx) {
          await ctx.reply(songs.resume() ? t("songs.resumed") : t("songs.resume.none"));
        },
      },
      {
        name: "ses",
        en: "volume",
        aliases: ["vol"],
        description: "Song volume: !volume 0-100 (mods)",
        minRole: "moderator",
        async run(ctx) {
          const n = Number(ctx.args[0]);
          if (!Number.isFinite(n)) {
            await ctx.reply(t("songs.volume.usage"));
            return;
          }
          await ctx.reply(t("songs.volume", { n: songs.setVolume(n) }));
        },
      },
    ],
  };
}
