import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { Database } from "../db/database.js";
import type { SecretName, SecretStore } from "../settings/settings.js";

export interface SystemDeps {
  db: Database;
  secrets: SecretStore;
  /** Where camelbot.db lives (the open channel's folder). */
  dataDir: string;
  /** Where the desktop app writes camelbot.log (shared by every channel on this PC). */
  sharedDir: string;
  projectRoot: string;
  publicPort: number;
  accounts(): { streamer: string | null; bot: string | null; channel: string };
  aiProviders(): Array<{ name: string; available: boolean }>;
  now: () => number;
}

export interface LogLine {
  at: number | null;
  level: "debug" | "info" | "warn" | "error" | "fatal" | "plain";
  text: string;
  extra: string | null;
}

const LEVELS: Record<number, LogLine["level"]> = { 20: "debug", 30: "info", 40: "warn", 50: "error", 60: "fatal" };
const SKIP_KEYS = new Set(["level", "time", "pid", "hostname", "msg", "v"]);

/** Reads the end of a file without loading all of it. */
function tail(file: string, bytes: number): string {
  const size = statSync(file).size;
  const fd = openSync(file, "r");
  try {
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** Turns pino's JSON lines (and the runner's plain lines) into something a person can read. */
export function parseLog(raw: string, limit: number): LogLine[] {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > limit) lines.splice(0, lines.length - limit);
  return lines.map((line) => {
    // The runner's own marker carries cmd's date in the console code page (garbled as UTF-8), so show it plainly.
    if (/^-+ .*starting CamelBot -+$/.test(line)) return { at: null, level: "plain", text: "── CamelBot started ──", extra: null };
    if (!line.startsWith("{")) return { at: null, level: "plain", text: line, extra: null };
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      const rest = Object.fromEntries(Object.entries(o).filter(([k]) => !SKIP_KEYS.has(k)));
      const err = rest.err as { message?: string } | undefined;
      return {
        at: typeof o.time === "number" ? o.time : null,
        level: LEVELS[Number(o.level)] ?? "info",
        text: String(o.msg ?? err?.message ?? ""),
        extra: Object.keys(rest).length ? JSON.stringify(rest).slice(0, 600) : null,
      };
    } catch {
      return { at: null, level: "plain", text: line, extra: null };
    }
  });
}

const SECRETS: SecretName[] = ["anthropicApiKey", "geminiApiKey", "obsPassword", "steamApiKey", "elevenLabsApiKey", "discordBotToken", "groqApiKey", "kickClientId", "kickClientSecret"];

/** A text file next to package.json (the licence, the open-source notices), or null when it is missing. */
function rootText(root: string, name: string): string | null {
  const file = join(root, name);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/** The Settings page's System part: what is running, the accounts, the log, and a restart. */
export function registerSystem(app: FastifyInstance, d: SystemDeps): void {
  let version = "?";
  try {
    version = (JSON.parse(readFileSync(join(d.projectRoot, "package.json"), "utf8")) as { version: string }).version;
  } catch {
    // not fatal
  }

  app.get("/api/system", async () => {
    const dbFile = join(d.dataDir, "camelbot.db");
    const lastHook = d.db.prepare("SELECT MAX(received_at) AS at FROM webhook_events").get() as { at: number | null };
    return {
      version,
      node: process.version,
      pid: process.pid,
      startedAt: Math.round(d.now() - process.uptime() * 1000),
      dataDir: d.dataDir,
      dbMb: existsSync(dbFile) ? Math.round((statSync(dbFile).size / 1024 / 1024) * 10) / 10 : null,
      accounts: d.accounts(),
      ai: d.aiProviders(),
      secrets: Object.fromEntries(SECRETS.map((n) => [n, d.secrets.source(n)])),
      webhook: { local: `http://127.0.0.1:${d.publicPort}/webhooks/kick`, lastAt: lastHook.at },
    };
  });

  /** Help → About: the version, the licence and the open-source parts' licences. */
  app.get("/api/about", async () => {
    const notices = rootText(d.projectRoot, "THIRD-PARTY-NOTICES.txt");
    return {
      version,
      licence: rootText(d.projectRoot, "LICENSE"),
      parts: notices ? Number(/^Parts: (\d+)$/m.exec(notices)?.[1] ?? 0) || null : null,
    };
  });
  app.get("/api/about/notices", async (_req, reply) => {
    const text = rootText(d.projectRoot, "THIRD-PARTY-NOTICES.txt");
    if (text === null) return reply.code(404).send({ error: "The open-source notices are made when the app is built (npm run notices)." });
    return { text };
  });

  app.get<{ Querystring: { lines?: string; level?: string } }>("/api/system/log", async (req) => {
    const file = join(d.sharedDir, "camelbot.log");
    if (!existsSync(file)) return { file, lines: [], note: "No log file yet. StreamCamels writes it while CamelBot runs." };
    const limit = Math.min(1000, Math.max(20, Number(req.query.lines ?? 300) || 300));
    let lines = parseLog(tail(file, 512 * 1024), 4000);
    if (req.query.level === "problems") lines = lines.filter((l) => l.level === "warn" || l.level === "error" || l.level === "fatal");
    return { file, lines: lines.slice(-limit), note: null };
  });
}
