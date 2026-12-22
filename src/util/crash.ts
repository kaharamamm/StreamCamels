import type { Logger } from "../logger.js";

/** The code CamelBot ends with after an error nothing caught; the desktop app starts it again (desktop/main.ts). */
export const CRASH_CODE = 1;
/** How long a clean stop may take after a crash: something in it may be what broke. */
const STOP_MS = 4000;

/**
 * What to do with an error nothing caught: the state in memory cannot be trusted any more, so the reason goes into the
 * log, the database and the connections close (a few seconds at most) and CamelBot ends. The desktop app starts it
 * again; after three quick ends in a row it shows this reason on its "could not start" screen.
 */
export function crashHandler(d: { log: Pick<Logger, "fatal">; stop: () => Promise<void>; exit: (code: number) => void }): (err: unknown) => void {
  let crashed = false;
  return (err) => {
    d.log.fatal({ err: err instanceof Error ? err : new Error(String(err)) }, "CamelBot stopped by an unexpected error");
    // A second one while stopping: no more waiting.
    if (crashed) return d.exit(CRASH_CODE);
    crashed = true;
    setTimeout(() => d.exit(CRASH_CODE), STOP_MS).unref();
    // Promise.resolve first, so a stop that throws at once ends here too.
    void Promise.resolve()
      .then(() => d.stop())
      .catch(() => undefined)
      .finally(() => d.exit(CRASH_CODE));
  };
}
