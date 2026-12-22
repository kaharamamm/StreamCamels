import { resolve } from "node:path";
import { z } from "zod";

export const KICK_API_BASE = "https://api.kick.com/public/v1";
export const KICK_ID_BASE = "https://id.kick.com";

/** The webhook port of the real app; a test copy runs on another one. */
export const DEFAULT_PUBLIC_PORT = 3001;

/** Empty values in .env ("KEY=") count as not set. */
const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const envSchema = z.object({
  APP_SECRET: z.string().min(32, "must be at least 32 characters (see .env.example)"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PUBLIC_PORT),
  DATA_DIR: z.string().min(1).default("./data"),
  /** What every channel on this PC shares (the browser download, Dota knowledge, OBS's script); default DATA_DIR. */
  SHARED_DIR: z.string().trim().default(""),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** The streamer's own Kick developer app. Optional here: the desktop app's first start (or Settings) stores them. */
  KICK_CLIENT_ID: z.string().trim().default(""),
  KICK_CLIENT_SECRET: z.string().trim().default(""),
  /** Unset = CamelBot's own /callback on PORT (http://localhost:<PORT>/callback). */
  KICK_REDIRECT_URI: z.url().optional(),
  /** Only until the streamer signs in: CamelBot then serves the signed-in streamer's channel. */
  KICK_CHANNEL_SLUG: z.string().trim().default(""),
  BOT_NAME: z.string().min(1).default("CamelBot"),
  /** First-run values for the panel's settings; unset = English, the PC's time zone and no weather city. */
  LANGUAGE: z.string().trim().optional(),
  TIMEZONE: z.string().trim().optional(),
  WEATHER_CITY: z.string().trim().optional(),
  ANTHROPIC_API_KEY: optionalSecret,
  AI_MODEL: z.string().min(1).default("claude-opus-5-6"),
  /** Empty or unset = no daily limit (the owner's choice); the monthly credits are the only ceiling. */
  AI_DAILY_BUDGET_USD: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v || !v.trim()) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) {
        ctx.addIssue({ code: "custom", message: "must be a number of US dollars, or empty for no limit" });
        return z.NEVER;
      }
      return n;
    }),
  GEMINI_API_KEY: optionalSecret,
  GEMINI_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
  /** OBS → Tools → WebSocket Server Settings. Can also be set in the panel (Settings). */
  OBS_WEBSOCKET_PASSWORD: optionalSecret,
  STEAM_API_KEY: optionalSecret,
});

export interface KickConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  channelSlug: string;
  apiBase: string;
  idBase: string;
}

export interface AiConfig {
  anthropicApiKey: string | undefined;
  /** Claude model id: claude-opus-5-6 (chosen), claude-opus-5-5, claude-sonnet-5-6, claude-sonnet-5-5, claude-haiku-5-5 (cheapest/fastest). */
  model: string;
  /** Optional daily cap for paid AI spend in USD. Undefined = no limit. */
  dailyBudgetUsd: number | undefined;
  geminiApiKey: string | undefined;
  geminiModel: string;
}

export interface Config {
  appSecret: string;
  port: number;
  publicPort: number;
  dataDir: string;
  /** The desktop app gives each channel its own data folder; these stay shared. Same as dataDir without channels. */
  sharedDir: string;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  botName: string;
  /** First-run chat language, time zone and weather city (.env); the panel owns them after that. */
  language: string | undefined;
  timezone: string | undefined;
  weatherCity: string | undefined;
  kick: KickConfig;
  ai: AiConfig;
  obsPassword: string | undefined;
  /** Steam Web API key: who is in Dota right now, live match players. */
  steamApiKey: string | undefined;
}

export class ConfigError extends Error {}

/** Reads and validates settings from the environment. Throws ConfigError listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new ConfigError(`Settings in .env are missing or invalid:\n${problems}`);
  }
  const e = parsed.data;
  return {
    appSecret: e.APP_SECRET,
    port: e.PORT,
    publicPort: e.PUBLIC_PORT,
    dataDir: resolve(e.DATA_DIR),
    sharedDir: resolve(e.SHARED_DIR || e.DATA_DIR),
    logLevel: e.LOG_LEVEL,
    botName: e.BOT_NAME,
    language: e.LANGUAGE || undefined,
    timezone: e.TIMEZONE || undefined,
    weatherCity: e.WEATHER_CITY || undefined,
    ai: {
      anthropicApiKey: e.ANTHROPIC_API_KEY,
      model: e.AI_MODEL,
      dailyBudgetUsd: e.AI_DAILY_BUDGET_USD,
      geminiApiKey: e.GEMINI_API_KEY,
      geminiModel: e.GEMINI_MODEL,
    },
    obsPassword: e.OBS_WEBSOCKET_PASSWORD,
    steamApiKey: e.STEAM_API_KEY,
    kick: {
      clientId: e.KICK_CLIENT_ID,
      clientSecret: e.KICK_CLIENT_SECRET,
      redirectUri: e.KICK_REDIRECT_URI ?? `http://localhost:${e.PORT}/callback`,
      channelSlug: e.KICK_CHANNEL_SLUG.toLowerCase(),
      apiBase: KICK_API_BASE,
      idBase: KICK_ID_BASE,
    },
  };
}
