import { existsSync } from "node:fs";
import { CamelBot } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { AppLink, type ParentPort } from "./core/appLink.js";
import { createLogger } from "./logger.js";
import { crashHandler } from "./util/crash.js";

if (existsSync(".env")) process.loadEnvFile(".env");

let config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(`${err.message}\n\nCopy .env.example to .env and fill it in (see README.md).`);
    process.exit(1);
  }
  throw err;
}

const log = createLogger(config.logLevel);
/** Set by the desktop app (desktop/main.ts), which shows the panel in its own window and sends this header. */
const appToken = process.env.CAMELBOT_APP_TOKEN || undefined;
// The desktop app's message port (src/core/appLink.ts): it asks "stop" (Quit) and "restart" (the tray's Restart) and
// sends its state (updates, channels); it hears start stages, the signed-in account and what the panel asks of it.
const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;
const link = port ? new AppLink(port) : null;
const bot = new CamelBot(config, {
  log,
  onRestart: () => void shutdown("restart"),
  ...(appToken ? { appToken } : {}),
  // Test runs of the app next to the real one keep OBS untouched.
  ...(process.env.CAMELBOT_OBS === "off" ? { obs: false } : {}),
  // The desktop app's first start opens OBS; its restarts (tray, crash) do not.
  ...(process.env.CAMELBOT_FIRST_START === "1" ? { openObsAtStart: true } : {}),
  ...(link ? { appLink: link } : {}),
  // The app started with a new key: what the old one encrypted goes aside (src/settings/newKey.ts).
  ...(process.env.CAMELBOT_NEW_KEY ? { newKeyAt: process.env.CAMELBOT_NEW_KEY } : {}),
  // A channel just added in the app starts with this PC's keys (the Kick app, AI, voice, OBS) from the one before.
  ...(process.env.CAMELBOT_COPY_KEYS_FROM ? { copyKeysFrom: process.env.CAMELBOT_COPY_KEYS_FROM } : {}),
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "shutting down");
  await bot.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => log.error({ err }, "unhandled rejection"));
process.on("uncaughtException", crashHandler({ log, stop: () => bot.stop(), exit: (code) => process.exit(code) }));

port?.on("message", (e) => {
  if (e.data === "stop" || e.data === "restart") void shutdown(String(e.data));
  else link?.receive(e.data);
});
link?.send({ hello: true });

await bot.start();
