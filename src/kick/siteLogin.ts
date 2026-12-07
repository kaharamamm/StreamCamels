import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Logger } from "../logger.js";
import { outsideEnv } from "../util/platform.js";

/**
 * Getting CamelBot's kick.com login without a terminal: the Chromium that the hidden kick.com page needs, and a
 * visible login window, for the panel's buttons (Settings → System → Mod tools).
 */

/** Where Playwright's browsers go: set once, before Playwright is first loaded (it reads this only then). */
export function useBrowsersPath(path: string): void {
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= path;
}

/** True when Playwright's Chromium is in the browsers folder. */
export async function browserInstalled(): Promise<boolean> {
  try {
    const { chromium } = await import("playwright");
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

/**
 * Downloads Playwright's Chromium (about 150 MB, from Playwright's own servers) into the browsers folder.
 * Runs Playwright's own installer with the runtime CamelBot runs on (Node, or Electron acting as Node).
 */
export function installBrowser(log: Logger): Promise<void> {
  const cli = join(dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js");
  return new Promise((resolve, reject) => {
    const out: string[] = [];
    const child = spawn(process.execPath, [cli, "install", "chromium"], {
      env: { ...outsideEnv(), ELECTRON_RUN_AS_NODE: "1" },
      windowsHide: true,
    });
    const keep = (b: Buffer) => {
      out.push(b.toString());
      if (out.length > 40) out.shift();
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolve();
      const last = out.join("").trim().split(/\r?\n/).filter(Boolean).pop() ?? `exit code ${code}`;
      log.warn({ code, out: out.join("").slice(-2000) }, "browser install failed");
      reject(new Error(`The browser download failed: ${last}`));
    });
  });
}

export interface LoginResult {
  username: string;
  /** Playwright storage state (cookies) of the logged-in account. Store it encrypted. */
  state: string;
}

/**
 * Opens a normal Chromium window on kick.com/login. The person logs in themselves (password, 2FA, any check Kick
 * shows); nothing is typed for them. Resolves when the login is seen, or null when the window is closed or time runs out.
 */
export async function loginWindow(opts: { timeoutMs?: number; onOpen?: () => void } = {}): Promise<LoginResult | null> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: false, env: outsideEnv() });
  try {
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    opts.onOpen?.();
    await page.goto("https://kick.com/login", { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => page.goto("https://kick.com/").catch(() => null));
    const deadline = Date.now() + (opts.timeoutMs ?? 15 * 60_000);
    while (Date.now() < deadline && browser.isConnected()) {
      await new Promise((r) => setTimeout(r, 2000));
      const token = (await context.cookies("https://kick.com").catch(() => [])).find((c) => c.name === "session_token")?.value;
      if (!token || token.length < 20) continue;
      const username = await page
        .evaluate(async (t) => {
          const r = await fetch("/api/v1/user", { headers: { Accept: "application/json", Authorization: `Bearer ${decodeURIComponent(t)}` }, credentials: "include" });
          if (!r.ok) return null;
          return ((await r.json()) as { username?: string }).username ?? null;
        }, token)
        .catch(() => null);
      if (username) {
        const state = JSON.stringify(await context.storageState());
        await page.waitForTimeout(1200).catch(() => undefined);
        return { username, state };
      }
    }
    return null;
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export interface SiteTools {
  installed?: () => Promise<boolean>;
  install?: (log: Logger) => Promise<void>;
  login?: () => Promise<LoginResult | null>;
}

/** The panel's view of the two buttons: downloading the browser and the login window. One of each at a time. */
export class SiteSetup {
  private installing = false;
  private windowOpen = false;
  private error: string | null = null;

  constructor(
    private readonly d: {
      log: Logger;
      /** Saves a login the window saw (KickSite.useSession). */
      save: (r: LoginResult) => Promise<void>;
    } & SiteTools,
  ) {}

  async state() {
    return { installed: await (this.d.installed ?? browserInstalled)(), installing: this.installing, window: this.windowOpen, error: this.error };
  }

  /** Starts the download; the panel polls state(). False when one is already running. */
  startInstall(): boolean {
    if (this.installing) return false;
    this.installing = true;
    this.error = null;
    void (this.d.install ?? installBrowser)(this.d.log)
      .catch((err: Error) => {
        this.error = err.message;
      })
      .finally(() => {
        this.installing = false;
      });
    return true;
  }

  /** Opens the login window; resolves at once with why not, or null when it opened. */
  async startLogin(): Promise<string | null> {
    if (this.windowOpen) return "The kick.com login window is already open.";
    if (!(await (this.d.installed ?? browserInstalled)())) return "Download the browser first.";
    this.windowOpen = true;
    this.error = null;
    void (this.d.login ?? (() => loginWindow()))()
      .then((r) => (r ? this.d.save(r) : undefined))
      .catch((err: Error) => {
        this.error = err.message;
      })
      .finally(() => {
        this.windowOpen = false;
      });
    return null;
  }
}
