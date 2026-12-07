import type { Plugin } from "../core/commands.js";
import { formatDuration } from "../core/liveState.js";
import { atLeast } from "../core/roles.js";
import { foldTr } from "../core/text.js";
import { chatLang, t, type LineKey } from "../i18n/i18n.js";
import type { Services } from "../services.js";

/** Open-Meteo's weather codes, as lines in the chat language. */
const WEATHER: Record<number, LineKey> = {
  0: "weather.clear",
  1: "weather.mostlyClear",
  2: "weather.partlyCloudy",
  3: "weather.overcast",
  45: "weather.fog",
  48: "weather.rimeFog",
  51: "weather.lightDrizzle",
  53: "weather.drizzle",
  55: "weather.denseDrizzle",
  56: "weather.freezingDrizzle",
  57: "weather.freezingDrizzle",
  61: "weather.lightRain",
  63: "weather.rain",
  65: "weather.heavyRain",
  66: "weather.freezingRain",
  67: "weather.freezingRain",
  71: "weather.lightSnow",
  73: "weather.snow",
  75: "weather.heavySnow",
  77: "weather.snowGrains",
  80: "weather.lightShowers",
  81: "weather.showers",
  82: "weather.heavyShowers",
  85: "weather.snowShowers",
  86: "weather.heavySnowShowers",
  95: "weather.thunderstorm",
  96: "weather.hail",
  99: "weather.hail",
};

/** Current weather from Open-Meteo (free, no key). */
export async function fetchWeather(
  fetchImpl: typeof fetch,
  city: string,
): Promise<{ place: string; temp: number; feels: number; wind: number; text: string } | undefined> {
  const geo = (await fetchImpl(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=${encodeURIComponent(chatLang().slice(0, 2))}&format=json`,
    { signal: AbortSignal.timeout(8000) },
  ).then((r) => r.json())) as { results?: Array<{ name: string; latitude: number; longitude: number; country?: string }> };
  const place = geo.results?.[0];
  if (!place) return undefined;
  const wx = (await fetchImpl(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto`,
    { signal: AbortSignal.timeout(8000) },
  ).then((r) => r.json())) as { current?: { temperature_2m: number; apparent_temperature: number; weather_code: number; wind_speed_10m: number } };
  const c = wx.current;
  if (!c) return undefined;
  return {
    place: place.name,
    temp: Math.round(c.temperature_2m),
    feels: Math.round(c.apparent_temperature),
    wind: Math.round(c.wind_speed_10m),
    text: t(WEATHER[c.weather_code] ?? "weather.odd"),
  };
}

export function infoPlugin(
  s: Pick<Services, "config" | "live" | "api" | "fetchImpl" | "now" | "log">,
  /** The panel's settings (time zone, weather city). */
  place: () => { timezone: string; weatherCity: string } = () => ({ timezone: s.config.timezone ?? "UTC", weatherCity: s.config.weatherCity ?? "" }),
): Plugin {
  return {
    name: "info",
    commands: [
      {
        name: "saat",
        en: "time",
        aliases: ["time"],
        description: "The time where the streamer is",
        cooldownSeconds: 5,
        async run(ctx) {
          const time = new Intl.DateTimeFormat(chatLang(), { timeZone: place().timezone, hour: "2-digit", minute: "2-digit" }).format(s.now());
          await ctx.reply(ctx.role === "patron" ? t("info.time.owner", { time, address: ctx.owner.address }) : t("info.time", { time }));
        },
      },
      {
        name: "hava",
        en: "weather",
        aliases: ["weather", "havadurumu"],
        description: "Weather: !weather [city]",
        cooldownSeconds: 10,
        async run(ctx) {
          const city = ctx.argText || place().weatherCity;
          if (!city) {
            await ctx.reply(t("info.weather.noCity"));
            return;
          }
          try {
            const w = await fetchWeather(s.fetchImpl, city);
            await ctx.reply(
              w ? t("info.weather", w) : t("info.weather.notFound", { city }),
            );
          } catch (err) {
            s.log.warn({ err }, "weather lookup failed");
            await ctx.reply(t("info.weather.down"));
          }
        },
      },
      {
        name: "başlık",
        en: "title",
        aliases: ["title"],
        description: "The stream title (mods change it: !title <new>)",
        cooldownSeconds: 5,
        async run(ctx) {
          if (!ctx.argText || !atLeast(ctx.role, "moderator")) {
            await ctx.reply(s.live.title ? t("info.title", { title: s.live.title }) : t("info.title.unknown"));
            return;
          }
          await s.api.updateChannel({ stream_title: ctx.argText.slice(0, 140) });
          s.live.title = ctx.argText.slice(0, 140);
          await ctx.reply(ctx.role === "patron" ? t("info.title.set.owner", { address: ctx.owner.address }) : t("info.title.set"));
        },
      },
      {
        name: "kategori",
        en: "category",
        aliases: ["category", "oyun", "game"],
        description: "The stream category (mods change it: !category <name>)",
        cooldownSeconds: 5,
        async run(ctx) {
          if (!ctx.argText || !atLeast(ctx.role, "moderator")) {
            await ctx.reply(s.live.category ? t("info.category", { category: s.live.category }) : t("info.category.unknown"));
            return;
          }
          const found = await s.api.searchCategories(ctx.argText);
          const pick = found.find((c) => foldTr(c.name) === foldTr(ctx.argText)) ?? found[0];
          if (!pick) {
            await ctx.reply(t("info.category.notFound", { name: ctx.argText }));
            return;
          }
          await s.api.updateChannel({ category_id: pick.id });
          s.live.category = pick.name;
          await ctx.reply(t("info.category", { category: pick.name }));
        },
      },
      {
        name: "uptime",
        aliases: ["sure", "yayinsuresi"],
        description: "How long the stream has been live",
        cooldownSeconds: 10,
        async run(ctx) {
          const up = s.live.uptimeMs();
          await ctx.reply(up !== undefined ? t("info.uptime", { time: formatDuration(up) }) : t("info.uptime.offline"));
        },
      },
      {
        name: "top",
        aliases: ["kicks", "kicksıralaması", "kickstop"],
        description: "KICKs leaderboard: !top (this week), !top month, !top all",
        cooldownSeconds: 10,
        async run(ctx) {
          const which = foldTr(ctx.args[0] ?? "");
          const period = /^(ay|month|aylik)/.test(which) ? "month" : /^(tum|hepsi|all|lifetime|genel)/.test(which) ? "lifetime" : "week";
          const label = t(period === "month" ? "info.top.month" : period === "lifetime" ? "info.top.all" : "info.top.week");
          const board = await s.api.kicksLeaderboard(10);
          const list = board[period].slice(0, 5);
          if (!list.length) {
            await ctx.reply(t("info.top.empty", { period: label }));
            return;
          }
          const rows = list.map((e, i) => `${i + 1}) ${e.username} ${e.gifted_amount.toLocaleString(chatLang())}`).join(" · ");
          await ctx.reply(t("info.top", { period: label, rows }));
        },
      },
    ],
  };
}
