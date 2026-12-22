/**
 * StreamCamels, the desktop app (Electron), for Windows and Linux. It runs CamelBot, the bot (dist/server.mjs), in a
 * background process, shows the panel in its own window, keeps running in the tray when the window closes, and can start
 * when the user signs in.
 *
 * Two ways to run:
 * - from the repository (`npm run app`): the repository's .env and data/ folder, as `npm start` uses them;
 * - installed (or with STREAMCAMELS_HOME set, for tests): everything in one data folder (%APPDATA%\StreamCamels, or
 *   ~/.config/StreamCamels on Linux), with a secret made on first start and kept encrypted by the system (Windows, or
 *   the Linux keyring).
 *
 * Each Kick channel on the PC has its own data (settings, sign-ins, viewers, points); the first one keeps the data folder
 * itself, an added one gets channels\<id> in it. One channel runs at a time. The installed app also updates itself from
 * the releases on GitHub (electron-updater), in the background, and installs when told to or when it quits.
 */
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, screen, session, shell, Tray, utilityProcess, type UtilityProcess } from "electron";
import { autoUpdater } from "electron-updater";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppInfo, ChannelProfile, DesktopChange, DesktopPrefs, ToApp, ToBot, UpdateState } from "../src/core/appLink.js";
import { AppLog } from "./appLog.js";
import { KeyUnreadable, loadSecret, replaceSecret } from "./appSecret.js";
import { LoadProgress, usableTimes } from "./loadProgress.js";
import { placeOnScreen } from "./windowPlace.js";

const APP_ID = "com.mcvcgames.streamcamels";
const root = app.getAppPath();
const testHome = process.env.STREAMCAMELS_HOME || "";
/** Installed, or a test run with its own folder: one data folder holds everything. Otherwise the repository's. */
const ownFolder = app.isPackaged || Boolean(testHome);
const port = Number(process.env.PORT || 3000);
/** Started by the system at sign-in: stay in the tray. */
const startHidden = process.argv.includes("--hidden");
const linux = process.platform === "linux";

app.setName("StreamCamels");
// The AppImage on Ubuntu 24.04 and newer: AppArmor stops Chromium's sandbox from starting (the .deb installs a profile
// that allows it; an AppImage cannot). The window only shows StreamCamels' own pages; links open in the browser.
if (linux && process.env.APPIMAGE) {
  try {
    if (readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim() === "1") app.commandLine.appendSwitch("no-sandbox");
  } catch {
    // no such setting: the sandbox starts as usual
  }
}
if (testHome) app.setPath("userData", join(testHome, "electron"));
const dataDir = testHome || (app.isPackaged ? app.getPath("userData") : join(root, "data"));
mkdirSync(dataDir, { recursive: true });
const logFile = join(dataDir, "camelbot.log");
const log = new AppLog(logFile, join(dataDir, "camelbot.old.log"));
// A mistake in the app's own code goes into the log instead of Windows' "A JavaScript error occurred in the main
// process" box, which holds the whole app (tray, quitting, an update's installer) until someone presses OK.
process.on("uncaughtException", (err) => log.write(`[app] ${(err as Error | undefined)?.stack ?? String(err)}\n`));
const stateFile = join(dataDir, "app.json");

interface AppState {
  window?: { x?: number; y?: number; width: number; height: number; maximized: boolean };
  /** The "still running" note was shown once. */
  trayNoteShown?: boolean;
  /**
   * Start at sign-in was set once on the first start of an installed app (until 0.3.10). Since 19 Dec 2026 nothing is
   * set: a new install starts only when opened, until the streamer switches it on (Settings → Start and close).
   */
  loginItemSet?: boolean;
  /** Minimizing hides the window to the tray, like closing it (owner, 7 Dec 2026: "like how OBS stays there"). Default on. */
  minimizeToTray?: boolean;
  /** The close button hides the window to the tray (default) or quits. */
  closeToTray?: boolean;
  /** Started at sign-in: open the window instead of staying in the tray. Default off. */
  showAtLogin?: boolean;
  /** New versions download by themselves. Default on. */
  autoUpdate?: boolean;
  /**
   * When StreamCamels last started with a new key (its old one could not be read, or was gone). Each channel's database
   * then puts what the old key encrypted aside, once (src/settings/newKey.ts).
   */
  newKeyAt?: string;
  /** How long each start step took the last time (ms), for the loading bar (desktop/loadProgress.ts). */
  loadTimes?: number[];
}
const readState = (): AppState => {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8")) as AppState;
  } catch {
    return {};
  }
};
/** Written to a side file and swapped in, so a crash mid-write never leaves a half file (and lost channels). */
function writeWhole(file: string, text: string): void {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}
let state = readState();
const saveState = (patch: Partial<AppState>) => {
  state = { ...state, ...patch };
  writeWhole(stateFile, JSON.stringify(state, null, 2));
};

/** The secret that encrypts CamelBot's stored keys and tokens (desktop/appSecret.ts). */
const secretFile = join(dataDir, "app-secret.bin");
/** Read once at start (only when StreamCamels keeps its own data folder). */
let appSecret = "";
/** The key file is there but the system cannot read it: only then the window offers a new key. */
let keyUnreadable = false;

/** Reads the secret; when the system cannot decrypt it (Linux: a locked or missing keyring), says so on the window. */
async function readSecret(): Promise<boolean> {
  try {
    const { secret, made } = await loadSecret(secretFile, safeStorage);
    // Its file was gone though there is data: what the lost key encrypted cannot be read any more.
    if (made && existsSync(join(dataDir, "camelbot.db"))) saveState({ newKeyAt: new Date().toISOString() });
    appSecret = secret;
    keyUnreadable = false;
    return true;
  } catch (err) {
    keyUnreadable = err instanceof KeyUnreadable;
    const why = `StreamCamels could not read its encrypted key (${(err as Error).message}).`;
    if (!keyUnreadable) showProblem(why);
    else if (linux) showProblem(`${why} Unlock your keyring (log out and in again), then press Try again. If it never opens again, start with a new key.`, true);
    else showProblem(`${why} This happens after a Windows password reset, or when the data folder came from another PC. Try again first; if it stays, start with a new key.`, true);
    return false;
  }
}

/** "Start with a new key" on the problem screen: says what is lost and what stays, and asks, before anything changes. */
async function startWithNewKey(): Promise<void> {
  if (!keyUnreadable || appSecret || server) return;
  const options = {
    type: "warning" as const,
    buttons: ["Start with a new key", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    title: "StreamCamels",
    message: "Start with a new key?",
    detail:
      "Your sign-ins and keys were encrypted with the old key, so you sign in to Kick again and enter your Kick app, AI, voice, Discord, OBS and donation keys again" +
      `${channels.list.length > 1 ? ", on every channel" : ""}.\n\nEverything else stays: settings, viewers, points, memories, sounds and designs.\n\nThe old key file is kept under another name in the data folder.`,
  };
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  if (response !== 0) return;
  try {
    // Written down first: if the new file then fails, the old key still opens everything and nothing goes aside.
    saveState({ newKeyAt: new Date().toISOString() });
    const kept = await replaceSecret(secretFile, safeStorage);
    log.write(`[app] started with a new key; the old one is kept as ${kept}\n`);
  } catch (err) {
    showProblem(`The new key could not be saved (${(err as Error).message}). Nothing was changed.`, true);
    return;
  }
  for (const c of channels.list) c.signedIn = false;
  saveChannels();
  await begin(true);
}

// ---------------------------------------------------------------- channels

interface StoredChannel extends ChannelProfile {
  /** Added from another channel: its database, for this PC's keys on the first start (then dropped). */
  copyKeysFrom?: string;
}
interface Channels {
  active: string;
  list: StoredChannel[];
}
const channelsFile = join(dataDir, "channels.json");
const FIRST = "main";
function readChannels(): Channels {
  try {
    const c = JSON.parse(readFileSync(channelsFile, "utf8")) as Channels;
    if (c.list?.some((p) => p.id === c.active)) return c;
  } catch {
    // none yet: the data folder is the one channel
  }
  return { active: FIRST, list: [{ id: FIRST, channel: null, streamer: null, signedIn: false, addedAt: Date.now() }] };
}
let channels = readChannels();
const saveChannels = () => writeWhole(channelsFile, JSON.stringify(channels, null, 2));
/** The first channel keeps the data folder as it always was; an added one has its own folder in it. */
const channelDir = (id: string) => (id === FIRST ? dataDir : join(dataDir, "channels", id));
const activeChannel = () => channels.list.find((c) => c.id === channels.active) ?? channels.list[0]!;
/** Its Kick channel once signed in; before that, its place in the list. */
const channelName = (c: ChannelProfile) => c.channel ?? c.streamer?.toLowerCase() ?? `Channel ${channels.list.findIndex((x) => x.id === c.id) + 1}`;
/** The stream is live on the open channel (CamelBot says so): restarts ask first. */
let live = false;

// ---------------------------------------------------------------- updates

/** Test runs point the updater at a local folder of releases instead (scripts, never the installed app). */
const updateTestUrl = process.env.STREAMCAMELS_UPDATE_URL ?? "";
/**
 * The releases are public on github.com/kaharamamm/StreamCamels (package.json "publish", copied into the installed
 * app's app-update.yml), so no token. A test copy (STREAMCAMELS_HOME) never looks there: it would download a real
 * update and install it over this PC's StreamCamels when it quits.
 */
let update: UpdateState = { status: "off", version: app.getVersion(), possible: Boolean(updateTestUrl) || (app.isPackaged && !testHome) };
let updateTimer: NodeJS.Timeout | null = null;

function setUpdate(patch: Partial<UpdateState>): void {
  update = { ...update, ...patch };
  updateTray();
  sendAppInfo();
}

/** What went wrong, in words for the panel. */
function updateProblem(err: Error): string {
  const m = err.message || String(err);
  if (/\b404\b|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND/i.test(m)) return "No release found on GitHub yet.";
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|net::/i.test(m)) return "Could not reach GitHub. It tries again later.";
  return m.split("\n")[0]!.slice(0, 200);
}

function setUpUpdater(): void {
  if (!update.possible) return;
  autoUpdater.autoDownload = state.autoUpdate ?? true;
  // Quitting from the tray installs a downloaded update; it never restarts by itself while running. Test runs never
  // install: their "update" is a real installer that would land on this PC's StreamCamels.
  autoUpdater.autoInstallOnAppQuit = !updateTestUrl;
  autoUpdater.logger = {
    info: (m: unknown) => log.write(`[update] ${String(m)}\n`),
    warn: (m: unknown) => log.write(`[update] ${String(m)}\n`),
    error: (m: unknown) => log.write(`[update] ${String(m)}\n`),
    debug: () => undefined,
  };
  autoUpdater.on("checking-for-update", () => setUpdate({ status: "checking", error: undefined }));
  autoUpdater.on("update-not-available", () => setUpdate({ status: "up-to-date", checkedAt: Date.now(), available: undefined, percent: undefined }));
  autoUpdater.on("update-available", (info) =>
    setUpdate({ status: autoUpdater.autoDownload ? "downloading" : "available", available: info.version, percent: autoUpdater.autoDownload ? 0 : undefined, checkedAt: Date.now() }),
  );
  autoUpdater.on("download-progress", (p) => {
    const percent = Math.floor(p.percent);
    if (percent !== update.percent) setUpdate({ status: "downloading", percent });
  });
  autoUpdater.on("update-downloaded", (info) => setUpdate({ status: "ready", available: info.version, percent: 100 }));
  autoUpdater.on("error", (err) => updateFailed(err));
  if (updateTestUrl) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.setFeedURL({ provider: "generic", url: updateTestUrl });
  }
  update = { ...update, status: "idle" };
  // A first look a little after the start, then every six hours.
  setTimeout(() => void checkForUpdates(), 20_000).unref();
  updateTimer = setInterval(() => void checkForUpdates(), 6 * 60 * 60 * 1000);
  updateTimer.unref();
}

async function checkForUpdates(): Promise<void> {
  if (!update.possible || update.status === "checking" || update.status === "downloading" || update.status === "ready") return;
  await autoUpdater.checkForUpdates().catch((err: Error) => updateFailed(err));
}

/** Download, when updates do not download by themselves: the version found is fetched now. */
async function downloadUpdate(): Promise<void> {
  if (update.status !== "available") return;
  setUpdate({ status: "downloading", percent: 0 });
  await autoUpdater.downloadUpdate().catch((err: Error) => updateFailed(err));
}

/** A Linux test build before the first Linux release: GitHub has no latest-linux.yml yet, so there is nothing newer. */
function updateFailed(err: Error): void {
  if (linux && /latest-linux\.yml/.test(err.message) && /\b404\b|CHANNEL_FILE_NOT_FOUND|Cannot find/i.test(err.message)) {
    setUpdate({ status: "up-to-date", checkedAt: Date.now(), available: undefined, percent: undefined, error: undefined });
    return;
  }
  setUpdate({ status: "error", error: updateProblem(err), checkedAt: Date.now() });
}

/** Asks before a restart while the stream is live. */
async function okWhileLive(message: string, action: string, detail = "CamelBot stops for about 20 seconds: chat, alerts and sounds pause."): Promise<boolean> {
  if (!live) return true;
  const options = { type: "question" as const, buttons: [action, "Not now"], defaultId: 1, cancelId: 1, title: "StreamCamels", message, detail };
  const { response } = win && win.isVisible() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  return response === 0;
}

/**
 * Windows installs an update while StreamCamels is closed, with nothing on screen. A note says so, so nobody opens the
 * old version meanwhile: the installer closes it again (8 Dec 2026, the 0.3.2 to 0.3.4 update).
 */
function sayUpdating(reopens: boolean): void {
  if (process.platform !== "win32" || !Notification.isSupported()) return;
  new Notification({
    title: `Updating StreamCamels to ${update.available}`,
    body: reopens ? "It opens again by itself when the update is in. No need to open it." : "Wait a moment before you open it again: the update is going in.",
    icon: iconPath,
    silent: true,
  }).show();
}

/**
 * Restart to update: CamelBot stops cleanly, then the installer shows only its progress window and opens the new
 * version (build/installer.nsh). A quiet install showed nothing on screen while it ran (9 Dec 2026).
 */
async function installUpdate(): Promise<void> {
  if (update.status !== "ready" || quitting) return;
  const away = "StreamCamels closes for about 20 seconds while the update goes in: chat, alerts and sounds pause.";
  if (!(await okWhileLive(`You are live. Restart StreamCamels to update to ${update.available}?`, "Restart and update", away))) return;
  quitting = true;
  tray?.setToolTip("StreamCamels · updating");
  await stopServer();
  sayUpdating(true);
  await log.end();
  autoUpdater.quitAndInstall(false, true);
}

// ---------------------------------------------------------------- the bot process

/** Sent by the window with every request, so the panel opens only here (see src/panel/api.ts). */
const appToken = randomBytes(24).toString("hex");
let server: UtilityProcess | null = null;
let serverUp = false;
let quitting = false;
let startedAt = 0;
let quickExits = 0;
const recent: string[] = [];

function remember(chunk: Buffer): void {
  log.write(chunk);
  for (const line of chunk.toString("utf8").split(/\r?\n/)) if (line.trim()) recent.push(line);
  if (recent.length > 60) recent.splice(0, recent.length - 60);
}

/** Why the bot stopped right after starting, in a line for the "could not start" screen. */
function startProblem(): string {
  const text = recent.join("\n");
  if (/EADDRINUSE/.test(text)) {
    const m = /EADDRINUSE[^\n]*?:(\d{2,5})/.exec(text);
    return `Port ${m?.[1] ?? port} is used by another program. Is StreamCamels already open, or CamelBot running from npm start?`;
  }
  // The error that ended it (src/util/crash.ts logs it as fatal, level 60), before anything said while stopping.
  const fatal = recent.filter((l) => l.startsWith('{"level":60,')).at(-1);
  const lines = recent.filter((l) => /error|invalid|missing|cannot|failed/i.test(l));
  const last = (fatal ?? lines.at(-1) ?? recent.at(-1) ?? "It stopped without saying why.").trim();
  try {
    const j = JSON.parse(last) as { msg?: string; err?: { message?: string } };
    return j.err?.message || j.msg || last;
  } catch {
    return last.slice(0, 400);
  }
}

/** Only the app's first start of CamelBot opens OBS; restarts from the tray or after a crash leave it as it is. */
let firstStart = true;

/** What the loading screen shows: the step StreamCamels, then CamelBot, is on, and how long steps took last time. */
const loading = new LoadProgress(usableTimes(state.loadTimes));
function sendLoad(): void {
  if (win && win.webContents.getURL().includes("loading.html")) win.webContents.send("app:step", loading.state());
}
function setStep(text: string): void {
  loading.set(text);
  sendLoad();
}

function startServer(): void {
  serverUp = false;
  startedAt = Date.now();
  recent.length = 0;
  log.write(`----- ${new Date().toISOString()} starting CamelBot -----\n`);
  const env: Record<string, string> = { ...(process.env as Record<string, string>), CAMELBOT_APP_TOKEN: appToken };
  delete env.ELECTRON_RUN_AS_NODE;
  env.CAMELBOT_FIRST_START = firstStart ? "1" : "0";
  firstStart = false;
  // The open channel's folder; what all channels share (the browser download, Dota knowledge, OBS's script, the log)
  // stays in the data folder.
  const channel = activeChannel();
  const dir = channelDir(channel.id);
  mkdirSync(dir, { recursive: true });
  if (ownFolder || channel.id !== FIRST) env.DATA_DIR = dir;
  env.SHARED_DIR = dataDir;
  if (ownFolder) env.APP_SECRET = appSecret;
  if (ownFolder && state.newKeyAt) env.CAMELBOT_NEW_KEY = state.newKeyAt;
  if (channel.copyKeysFrom) {
    env.CAMELBOT_COPY_KEYS_FROM = channel.copyKeysFrom;
    delete channel.copyKeysFrom;
    saveChannels();
  }
  live = false;
  server = utilityProcess.fork(join(root, "dist", "server.mjs"), [], {
    // From the repository the bot reads its .env there; installed, its own folder (which has none).
    cwd: ownFolder ? dir : root,
    env,
    stdio: "pipe",
    serviceName: "CamelBot",
  });
  setStep("Starting CamelBot");
  server.on("message", (m: unknown) => onBotMessage(m));
  server.stdout?.on("data", remember);
  server.stderr?.on("data", remember);
  server.on("exit", (code) => {
    server = null;
    serverUp = false;
    // The keys go back to the other programs until CamelBot (or the next channel's) asks again.
    shortcutKeys = [];
    takeShortcuts();
    updateTray();
    if (quitting || switching) return;
    const quick = Date.now() - startedAt < 15_000;
    quickExits = quick ? quickExits + 1 : 0;
    log.write(`----- ${new Date().toISOString()} CamelBot stopped (code ${code}) -----\n`);
    // Three quick stops in a row: something is wrong; say what instead of trying forever.
    if (quickExits >= 3) return showProblem(startProblem());
    // Stopped while the loading screen shows: its bar starts over for the next try.
    if (win?.webContents.getURL().includes("loading.html")) {
      loading.begin("Starting CamelBot again");
      showLoading();
    }
    setTimeout(() => !quitting && !server && startServer(), quick ? 3000 : 1500);
  });
  void waitUntilUp();
  updateTray();
}

/**
 * Global shortcuts (src/core/shortcuts.ts): CamelBot says which keys to take; a press goes back to it by id. A key
 * another program already holds cannot be taken: CamelBot hears which, so Settings → Shortcuts can say so.
 */
let shortcutKeys: Array<{ id: string; key: string }> = [];
let shortcutsPaused = false;
let shortcutsPauseTimer: ReturnType<typeof setTimeout> | undefined;
let shortcutsTaken: string[] = [];
function takeShortcuts(): void {
  globalShortcut.unregisterAll();
  const taken: string[] = [];
  if (server && !shortcutsPaused) {
    const mine = new Set<string>();
    for (const { id, key } of shortcutKeys) {
      // The same key twice: the panel already warns; only the first one runs.
      if (mine.has(key.toLowerCase())) continue;
      let ok = false;
      try {
        ok = globalShortcut.register(key, () => server?.postMessage({ shortcut: id } satisfies ToBot));
      } catch {
        ok = false;
      }
      if (ok) mine.add(key.toLowerCase());
      else taken.push(id);
    }
  }
  if (shortcutsPaused) return;
  if (taken.join() !== shortcutsTaken.join()) {
    shortcutsTaken = taken;
    sendAppInfo();
  }
}
function pauseShortcuts(on: boolean): void {
  clearTimeout(shortcutsPauseTimer);
  shortcutsPaused = on;
  // The panel may close while it waits for a key: the keys come back by themselves.
  if (on) shortcutsPauseTimer = setTimeout(() => pauseShortcuts(false), 60_000);
  takeShortcuts();
}

/** What CamelBot tells the app (src/core/appLink.ts). */
function onBotMessage(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const m = raw as ToApp;
  if ("stage" in m && typeof m.stage === "string") setStep(m.stage.slice(0, 40));
  else if ("hello" in m) sendAppInfo();
  else if ("account" in m && m.account && typeof m.account === "object") {
    const c = activeChannel();
    c.channel = typeof m.account.channel === "string" ? m.account.channel : null;
    c.streamer = typeof m.account.streamer === "string" ? m.account.streamer : null;
    c.signedIn = m.account.signedIn === true;
    saveChannels();
    updateTray();
    sendAppInfo();
  } else if ("live" in m) live = m.live === true;
  else if ("shortcuts" in m && Array.isArray(m.shortcuts)) {
    shortcutKeys = m.shortcuts.filter((s) => s && typeof s.id === "string" && typeof s.key === "string" && s.key).slice(0, 40);
    takeShortcuts();
  } else if ("shortcutsPaused" in m) pauseShortcuts(m.shortcutsPaused === true);
  else if ("update" in m) void (m.update === "install" ? installUpdate() : m.update === "download" ? downloadUpdate() : checkForUpdates());
  else if ("desktop" in m && m.desktop && typeof m.desktop === "object") setDesktop(m.desktop);
  else if ("profile" in m) {
    if (m.profile === "add") void addChannel();
    else if (m.profile === "switch" && typeof m.id === "string") void openChannel(m.id);
    else if (m.profile === "remove" && typeof m.id === "string") removeChannel(m.id);
  }
}

/** What the app does on its own (Settings → Start and close, and the tray). */
const desktopPrefs = (): DesktopPrefs => ({
  startAtLogin: startsAtLogin(),
  showAtLogin: state.showAtLogin ?? false,
  minimizeToTray: state.minimizeToTray ?? !linux,
  closeToTray: state.closeToTray ?? true,
  autoUpdate: state.autoUpdate ?? true,
  linux,
});

/** A switch changed in the panel: only true or false is taken, each on its own. */
function setDesktop(change: DesktopChange): void {
  const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  const login = flag(change.startAtLogin);
  if (login !== undefined && app.isPackaged && !testHome) {
    try {
      setStartsAtLogin(login);
    } catch (err) {
      log.write(`[app] start at sign-in: ${(err as Error).message}\n`);
    }
  }
  const patch: Partial<AppState> = {};
  for (const key of ["showAtLogin", "minimizeToTray", "closeToTray", "autoUpdate"] as const) {
    const v = flag(change[key]);
    if (v !== undefined) patch[key] = v;
  }
  if (Object.keys(patch).length) saveState(patch);
  if (patch.autoUpdate !== undefined && update.possible) {
    autoUpdater.autoDownload = patch.autoUpdate;
    // Switched back on while a version waits: it downloads now.
    if (patch.autoUpdate && update.status === "available") void downloadUpdate();
  }
  updateTray();
  sendAppInfo();
}

const appInfo = (): AppInfo => ({
  update,
  desktop: desktopPrefs(),
  profiles: channels.list.map(({ copyKeysFrom: _drop, ...c }) => c),
  profile: channels.active,
  shortcutsTaken,
});
function sendAppInfo(): void {
  server?.postMessage({ app: appInfo() } satisfies ToBot);
}

/** Opening another channel: CamelBot stops here and starts again with that channel's data. */
let switching = false;
async function openChannel(id: string): Promise<void> {
  if (id === channels.active || switching || quitting || !channels.list.some((c) => c.id === id)) return;
  if (!(await okWhileLive(`You are live on ${channelName(activeChannel())}. Open another channel?`, "Open it"))) return;
  switching = true;
  loading.begin("Changing the channel");
  showLoading();
  await stopServer();
  channels.active = id;
  saveChannels();
  switching = false;
  quickExits = 0;
  startServer();
}

/** A new channel starts with this PC's keys (the Kick app, AI, voice, OBS) and its own sign-in and settings. */
async function addChannel(): Promise<void> {
  if (switching || quitting) return;
  const id = randomBytes(4).toString("hex");
  channels.list.push({ id, channel: null, streamer: null, signedIn: false, addedAt: Date.now(), copyKeysFrom: join(channelDir(channels.active), "camelbot.db") });
  saveChannels();
  await openChannel(id);
}

/** Removes an added channel and its data from this PC (the panel asks first). The first and the open one stay. */
function removeChannel(id: string): void {
  if (id === FIRST || id === channels.active) return;
  channels.list = channels.list.filter((c) => c.id !== id);
  saveChannels();
  rmSync(channelDir(id), { recursive: true, force: true });
  updateTray();
  sendAppInfo();
}

/** Asks CamelBot whether it is up for as long as it runs: a first start on a busy PC can take minutes. */
async function waitUntilUp(): Promise<void> {
  const mine = server;
  for (let i = 0; mine && server === mine; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      // Only our own CamelBot counts: another one (npm start) may already hold the port.
      if (res.ok && ((await res.json()) as { pid?: number }).pid === mine.pid) {
        serverUp = true;
        quickExits = 0;
        updateTray();
        void showPanel();
        return;
      }
    } catch {
      // not listening yet
    }
    // Four times a second for the first half minute, then once a second.
    await new Promise((r) => setTimeout(r, i < 120 ? 250 : 1000));
  }
}

/** Asks the bot to stop cleanly; after 8 seconds it is ended. */
function stopServer(): Promise<void> {
  const child = server;
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, 8000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.postMessage("stop" satisfies ToBot);
  });
}

function restartServer(): void {
  if (server) server.postMessage("restart" satisfies ToBot);
  else {
    quickExits = 0;
    loading.begin();
    startServer();
    showLoading();
  }
}

// ---------------------------------------------------------------- the window

let win: BrowserWindow | null = null;
/** The window was maximized last time. Maximizing also shows it, so it waits for the first time the window opens. */
let maximizeOnShow = false;
function showWindow(w: BrowserWindow): void {
  if (maximizeOnShow) {
    maximizeOnShow = false;
    w.maximize();
  }
  w.show();
}
const panelUrl = `http://127.0.0.1:${port}/`;
const iconPath = join(root, "build", "icon.png");

/** The system buttons over our title bar: the panel's darkest colour, its text colour for the symbols. 34 px high; the
 *  pages draw a 2 px red line under it (camelbotApp.titleBar in desktop/preload.ts). */
const TITLE_BAR = { color: "#0d0f12", symbolColor: "#e6eaf0", height: 34 };

function createWindow(): BrowserWindow {
  const saved = state.window;
  const w = new BrowserWindow({
    width: saved?.width ?? 1440,
    height: saved?.height ?? 900,
    // Its old place, unless that is on a screen that is gone.
    ...placeOnScreen(saved, screen.getAllDisplays().map((d) => d.workArea)),
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: "StreamCamels",
    backgroundColor: "#0D0F12",
    icon: iconPath,
    autoHideMenuBar: true,
    // Our own title bar (owner's pick "B Wordmark", 13 Dec 2026): the pages draw it, the system keeps its own
    // minimise, maximise and close buttons on top (Windows and Linux; snap layouts and double-click still work).
    titleBarStyle: "hidden",
    titleBarOverlay: TITLE_BAR,
    webPreferences: { preload: join(root, "dist", "desktop", "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  w.setMenu(null);
  maximizeOnShow = saved?.maximized === true;
  w.once("ready-to-show", () => {
    if (!startHidden || state.showAtLogin) showWindow(w);
  });

  const remember = () => {
    if (w.isMinimized()) return;
    const b = w.getNormalBounds();
    saveState({ window: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: maximizeOnShow || w.isMaximized() } });
  };
  // Closing keeps StreamCamels running in the tray; Quit there ends it. Minimizing does the same unless switched off.
  const toTray = () => {
    w.hide();
    if (!state.trayNoteShown && tray) {
      tray.displayBalloon({ iconType: "custom", icon: nativeImage.createFromPath(iconPath), title: "StreamCamels is still running", content: "CamelBot keeps your chat and Discord going. Quit from this icon." });
      saveState({ trayNoteShown: true });
    }
  };
  w.on("close", (e) => {
    remember();
    if (quitting) return;
    e.preventDefault();
    if (state.closeToTray ?? true) toTray();
    else void closeQuits();
  });
  w.on("minimize", () => {
    if (state.minimizeToTray ?? !linux) toTray();
  });
  // Windows is shutting down or signing out: let the bot close its database and connections.
  w.on("session-end", () => {
    quitting = true;
    void stopServer();
  });

  // Links leave the app for the browser; so does Kick's sign-in (the user is signed in to Kick there).
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  w.webContents.on("will-navigate", (e, url) => {
    const u = new URL(url);
    const local = u.origin === new URL(panelUrl).origin || u.origin === `http://localhost:${port}`;
    if (local && !["/login", "/accounts", "/callback"].includes(u.pathname)) return;
    e.preventDefault();
    if (/^https?:$/.test(u.protocol)) void shell.openExternal(local ? `${panelUrl.replace(/\/$/, "")}${u.pathname}${u.search}` : url);
  });
  w.on("page-title-updated", (e) => {
    // The panel's own titles ("Overview · StreamCamels") are fine; the loading page keeps "StreamCamels".
    if (!w.webContents.getURL().startsWith(panelUrl)) e.preventDefault();
  });
  return w;
}

function showLoading(): void {
  void win?.loadFile(join(root, "desktop", "loading.html"));
}

/** `newKey`: the page also offers to start with a new key (startWithNewKey). */
function showProblem(reason: string, newKey = false): void {
  // Also in the log, so Open the log has something to show when StreamCamels stopped before CamelBot ever started.
  log.write(`----- ${new Date().toISOString()} could not start: ${reason} -----\n`);
  void win?.loadFile(join(root, "desktop", "loading.html"), { query: { problem: reason, ...(newKey ? { newkey: "1" } : {}) } });
  if (win && !win.isVisible()) showWindow(win);
}

async function showPanel(): Promise<void> {
  if (!win) return;
  // A restart keeps the panel page: it reconnects by itself.
  if (win.webContents.getURL().startsWith(panelUrl)) return;
  // The loading screen fills its bar and fades out first (a quarter of a second), so the panel does not cut in.
  if (win.webContents.getURL().includes("loading.html")) {
    const took = loading.finish();
    if (took) saveState({ loadTimes: took });
    await win.webContents.executeJavaScript("window.leave ? window.leave() : null").catch(() => undefined);
  }
  // A channel nobody is signed in to (new, or signed out) opens on the setup screen.
  void win?.loadURL(`${panelUrl}#/${activeChannel().signedIn ? "overview" : "setup"}`);
}

/** The close button when it quits: asked first while live, since chat, alerts and sounds stop with it. */
async function closeQuits(): Promise<void> {
  const detail = "CamelBot stops with it: chat, alerts and sounds stop until you open StreamCamels again.";
  if (await okWhileLive("You are live. Quit StreamCamels?", "Quit", detail)) await quit();
}

function openWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  showWindow(win);
  win.focus();
}

/** The tray's Health check: the window on that screen (the panel page switches screens by its address's #). */
function openHealth(): void {
  openWindow();
  if (win?.webContents.getURL().startsWith(panelUrl)) void win.webContents.executeJavaScript('window.location.hash = "#/health"').catch(() => undefined);
}

// ---------------------------------------------------------------- the tray

let tray: Tray | null = null;

function loginItemOptions() {
  // From the repository Windows starts electron.exe with the project folder; installed, StreamCamels.exe itself.
  return app.isPackaged ? { args: ["--hidden"] } : { path: process.execPath, args: [root, "--hidden"] };
}

/** Linux has no login items in Electron: desktops start what ~/.config/autostart lists (the XDG autostart folder). */
const autostartFile = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "autostart", "streamcamels.desktop");
/** A desktop-entry argument: quoted, with " ` $ and \ escaped (the Desktop Entry spec). */
const desktopArg = (a: string) => `"${a.replace(/(["`$\\])/g, "\\$1")}"`;
function linuxAutostart(on: boolean): void {
  if (!on) return rmSync(autostartFile, { force: true });
  // The AppImage is started by its own file; the .deb (or the repository's Electron) by the program itself.
  const command = process.env.APPIMAGE ? [process.env.APPIMAGE] : app.isPackaged ? [process.execPath] : [process.execPath, root];
  mkdirSync(join(autostartFile, ".."), { recursive: true });
  const exec = [...command.map(desktopArg), "--hidden"].join(" ");
  writeFileSync(autostartFile, `[Desktop Entry]\nType=Application\nName=StreamCamels\nExec=${exec}\nIcon=streamcamels\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
}

/**
 * At start, an existing Linux start-at-login entry is pointed at this copy again: an AppImage update saves the new
 * version under a new name (the version is in it) and deletes the old file, and the .rpm or .deb may replace the
 * AppImage. A failed write keeps the entry as it was.
 */
function refreshLinuxAutostart(): void {
  if (!linux || !app.isPackaged || testHome || !existsSync(autostartFile)) return;
  try {
    linuxAutostart(true);
  } catch {
    /* kept as it was */
  }
}

const startsAtLogin = () => (linux ? existsSync(autostartFile) : app.getLoginItemSettings(loginItemOptions()).openAtLogin);
const setStartsAtLogin = (on: boolean) => (linux ? linuxAutostart(on) : app.setLoginItemSettings({ openAtLogin: on, ...loginItemOptions() }));

function updateTray(): void {
  if (!tray) return;
  const status = serverUp ? "running" : server ? "starting" : "stopped";
  const many = channels.list.length > 1;
  tray.setToolTip(`StreamCamels · ${many ? `${channelName(activeChannel())} · ` : ""}${status}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `StreamCamels · ${status}`, enabled: false },
      ...(update.status === "ready" ? [{ label: `Restart to update to ${update.available}`, click: () => void installUpdate() }] : []),
      { label: "Open StreamCamels", click: openWindow },
      { label: "Open OBS", enabled: serverUp, click: () => void openObs() },
      { label: "Health check", enabled: serverUp, click: openHealth },
      { label: "Restart CamelBot", click: restartServer },
      {
        label: "Channel",
        submenu: [
          ...channels.list.map((c) => ({
            label: `${channelName(c)}${c.signedIn ? "" : c.channel || c.streamer ? " (signed out)" : " (not set up)"}`,
            type: "radio" as const,
            checked: c.id === channels.active,
            click: () => void openChannel(c.id),
          })),
          { type: "separator" as const },
          { label: "Add a channel", click: () => void addChannel() },
        ],
      },
      { type: "separator" },
      { label: linux ? "Start when I log in" : "Start with Windows", type: "checkbox", checked: startsAtLogin(), click: (item) => setDesktop({ startAtLogin: item.checked }) },
      // Linux: off unless chosen, since some desktops show no tray icon to come back from.
      { label: "Minimize to the tray", type: "checkbox", checked: state.minimizeToTray ?? !linux, click: (item) => setDesktop({ minimizeToTray: item.checked }) },
      { type: "separator" },
      { label: "Quit StreamCamels", click: () => void quit() },
    ]),
  );
}

/** The tray's Open OBS: CamelBot opens it minimized to the tray; without OBS on this PC, its download page opens. */
async function openObs(): Promise<void> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/obs/launch`, {
      method: "POST",
      headers: { "x-camelbot": "panel", "x-camelbot-app": appToken, "content-type": "application/json" },
      body: "{}",
    });
    const { result } = (await res.json()) as { result?: string };
    if (result === "not-installed") await shell.openExternal("https://obsproject.com/download");
  } catch {
    // CamelBot is not up; the item is greyed out then anyway.
  }
}

async function quit(): Promise<void> {
  if (quitting && !server) return app.quit();
  if (updateTimer) clearInterval(updateTimer);
  quitting = true;
  tray?.setToolTip("StreamCamels · stopping");
  await stopServer();
  // A downloaded update installs as StreamCamels quits (autoInstallOnAppQuit).
  if (update.status === "ready" && !updateTestUrl) sayUpdating(false);
  await log.end();
  app.quit();
}

// ---------------------------------------------------------------- start

let began = false;
/** The start once the secret can be read: at once, or after Try again or a new key on the problem screen. */
async function begin(again = false): Promise<void> {
  if (ownFolder && !appSecret && !(await readSecret())) return;
  if (!began) {
    began = true;
    setUpUpdater();
    refreshLinuxAutostart();
    updateTray();
  }
  if (!server) {
    if (again) loading.begin();
    startServer();
  }
  // The first start shows the loading screen already.
  if (again) showLoading();
}

// `StreamCamels --quit` (or electron . --quit) closes the running app the normal way: the bot stops first. Asking for
// the lock is what tells the running app (second-instance); with nothing running, --quit just ends.
if (!app.requestSingleInstanceLock() || process.argv.includes("--quit")) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => (argv.includes("--quit") ? void quit() : openWindow()));
  app.setAppUserModelId(APP_ID);
  nativeTheme.themeSource = "dark";

  ipcMain.handle("app:retry", async () => {
    quickExits = 0;
    await begin(true);
  });
  ipcMain.handle("app:new-key", () => startWithNewKey());
  ipcMain.handle("app:open-log", async () => {
    // No log yet (it failed before anything was written): make the file, so the button never does nothing.
    try {
      if (!existsSync(logFile)) appendFileSync(logFile, "");
    } catch {
      // the folder cannot be written: show the folder instead
    }
    const error = await shell.openPath(logFile);
    if (error) shell.showItemInFolder(existsSync(logFile) ? logFile : dataDir);
  });
  ipcMain.handle("app:step", () => loading.state());

  void app.whenReady().then(async () => {
    // The window identifies itself to CamelBot; other programs and browsers on this PC do not have the token.
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`http://127.0.0.1:${port}/*`, `http://localhost:${port}/*`] }, (details, done) => {
      details.requestHeaders["x-camelbot-app"] = appToken;
      done({ requestHeaders: details.requestHeaders });
    });

    tray = new Tray(join(root, "desktop", "tray.png"));
    tray.on("click", openWindow);
    tray.on("double-click", openWindow);

    win = createWindow();
    showLoading();
    await begin();
  });

  // Every window closed still leaves StreamCamels running in the tray.
  app.on("window-all-closed", () => undefined);
  app.on("before-quit", (e) => {
    if (quitting && !server) return;
    e.preventDefault();
    void quit();
  });
}
