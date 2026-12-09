import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppLog } from "../desktop/appLog.js";

/** The app's log file: the updater writes to it after the app ended it (0.3.2 to 0.3.4 showed an error box). */
describe("the app's log", () => {
  const dirs: string[] = [];
  const folder = () => {
    const d = mkdtempSync(join(tmpdir(), "applog-"));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("takes a line after it was ended, as the updater writes during Restart to update", async () => {
    const d = folder();
    const log = new AppLog(join(d, "camelbot.log"), join(d, "camelbot.old.log"));
    const errors: unknown[] = [];
    const onError = (err: unknown) => errors.push(err);
    process.on("uncaughtException", onError);
    try {
      log.write("starting CamelBot\n");
      await log.end();
      log.write("[update] Install on explicit quitAndInstall\n");
      await log.end();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off("uncaughtException", onError);
    }
    expect(errors).toEqual([]);
    expect(readFileSync(join(d, "camelbot.log"), "utf8")).toBe("starting CamelBot\n[update] Install on explicit quitAndInstall\n");
  });

  it("ends twice and ends before any line without trouble", async () => {
    const d = folder();
    const log = new AppLog(join(d, "camelbot.log"), join(d, "camelbot.old.log"));
    await log.end();
    await log.end();
    expect(existsSync(join(d, "camelbot.log"))).toBe(false);
  });

  it("keeps one old log when the file is over its size", async () => {
    const d = folder();
    writeFileSync(join(d, "camelbot.log"), "x".repeat(50));
    const log = new AppLog(join(d, "camelbot.log"), join(d, "camelbot.old.log"), 10);
    log.write("new\n");
    await log.end();
    expect(readFileSync(join(d, "camelbot.old.log"), "utf8")).toBe("x".repeat(50));
    expect(readFileSync(join(d, "camelbot.log"), "utf8")).toBe("new\n");
  });

  it("drops a line it cannot write instead of failing", async () => {
    const d = folder();
    // A folder where the file should be: opening it fails.
    const log = new AppLog(d, join(d, "old.log"));
    const errors: unknown[] = [];
    const onError = (err: unknown) => errors.push(err);
    process.on("uncaughtException", onError);
    try {
      log.write("lost\n");
      await new Promise((r) => setTimeout(r, 50));
      log.write("lost again\n");
      await log.end();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off("uncaughtException", onError);
    }
    expect(errors).toEqual([]);
  });
});
