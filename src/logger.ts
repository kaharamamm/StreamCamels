import { pino, type Logger } from "pino";

export type { Logger };

export function createLogger(level: string): Logger {
  const pretty = process.stdout.isTTY;
  return pino({
    level,
    redact: {
      paths: ["*.access_token", "*.refresh_token", "*.client_secret", "*.authorization", "*.Authorization"],
      censor: "[hidden]",
    },
    ...(pretty
      ? {
          transport: {
            target: "pino-pretty",
            options: { translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
          },
        }
      : {}),
  });
}

/** Silent logger for tests. */
export function silentLogger(): Logger {
  return pino({ level: "silent" });
}
