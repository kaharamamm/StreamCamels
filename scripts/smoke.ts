/**
 * Starts CamelBot with throwaway settings on spare ports, checks it from the outside, then shuts down.
 * Touches no real account: it only downloads Kick's public webhook key. Run: npm run smoke
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CamelBot } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";

const dir = mkdtempSync(join(tmpdir(), "camelbot-smoke-"));
const config = loadConfig({
  APP_SECRET: "smoke-test-secret-".padEnd(48, "x"),
  KICK_CLIENT_ID: "smoke",
  KICK_CLIENT_SECRET: "smoke",
  PORT: "3100",
  PUBLIC_PORT: "3101",
  DATA_DIR: dir,
  LOG_LEVEL: "warn",
});
const bot = new CamelBot(config, { log: createLogger("warn") });

const results: Array<[string, boolean, string]> = [];
async function check(name: string, fn: () => Promise<string>, expect: (v: string) => boolean): Promise<void> {
  try {
    const value = await fn();
    results.push([name, expect(value), value]);
  } catch (err) {
    results.push([name, false, (err as Error).message]);
  }
}
const status = (url: string, init?: RequestInit) => fetch(url, { redirect: "manual", ...init }).then((r) => String(r.status));

try {
  await bot.start();
  await check("public /health", () => status("http://127.0.0.1:3101/health"), (v) => v === "200");
  await check("private /health", () => status("http://127.0.0.1:3100/health"), (v) => v === "200");
  await check("login page is NOT on the public port", () => status("http://127.0.0.1:3101/login"), (v) => v === "404");
  await check("login redirects to Kick", () => status("http://127.0.0.1:3100/login"), (v) => v === "302");
  await check(
    "unsigned webhook is refused",
    () => status("http://127.0.0.1:3101/webhooks/kick", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }),
    (v) => v === "400",
  );
  await check(
    "Kick's real webhook public key downloads and parses",
    async () => (await bot.publicKey.get()).split("\n")[0] ?? "",
    (v) => v.includes("BEGIN PUBLIC KEY"),
  );
} finally {
  await bot.stop();
  rmSync(dir, { recursive: true, force: true });
}

let failed = 0;
for (const [name, ok, value] of results) {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${value})`);
}
console.log(failed ? `\n${failed} check(s) failed` : "\nAll smoke checks passed");
process.exitCode = failed ? 1 : 0;
