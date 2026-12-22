import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type ActivityEntry, type ChatEntry, type HealthSummary, type LinkView, type LiveView, type ObsSnapshot, type Settings } from "./api";
import type { AppInfo } from "../../src/core/appLink";
import { isZone, pcZone } from "./zones";

/** The desktop app's state (updates, channels); inApp false in a browser or without the app. */
export type AppState = ({ inApp: true } & AppInfo) | { inApp: false };

const MAX_LINES = 300;

/** The PC CamelBot runs on (not the device showing the panel). */
export type PcSystem = "windows" | "linux";

export interface Toast {
  id: number;
  text: string;
  error: boolean;
}

interface LiveData {
  /** The live connection to CamelBot is open. */
  online: boolean;
  live: LiveView | null;
  link: LinkView | null;
  /** What the health check found broken (every screen's notice). */
  health: HealthSummary | null;
  setHealth(s: HealthSummary): void;
  obs: ObsSnapshot | null;
  settings: Settings | null;
  app: AppState | null;
  system: PcSystem;
  /** null while alerts play; paused, how many wait (a shortcut or the panel paused them). */
  alertsWaiting: number | null;
  chat: ChatEntry[];
  activity: ActivityEntry[];
  toasts: Toast[];
  notify(text: string, error?: boolean): void;
  /** Goes up each time CamelBot says this kind of data changed (chat order, kick.com, another screen): reload on it. */
  changed: Record<ChangeTopic, number>;
  /** Seeds chat and activity from a full fetch (the live stream only carries new lines). */
  seed(chat: ChatEntry[], activity: ActivityEntry[]): void;
}

export type ChangeTopic = "commands" | "people" | "moderation" | "songs" | "rewards" | "voice" | "donations" | "sounds" | "lines" | "discord" | "events" | "stats" | "giveaway";
const NO_CHANGES: Record<ChangeTopic, number> = { commands: 0, people: 0, moderation: 0, songs: 0, rewards: 0, voice: 0, donations: 0, sounds: 0, lines: 0, discord: 0, events: 0, stats: 0, giveaway: 0 };

/** Dates are written with this zone on every screen, and one the browser does not know would break each of them. */
const readable = (s: Settings): Settings => (isZone(s.bot.timezone) ? s : { ...s, bot: { ...s.bot, timezone: pcZone() } });

const Ctx = createContext<LiveData | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(false);
  const [live, setLive] = useState<LiveView | null>(null);
  const [link, setLink] = useState<LinkView | null>(null);
  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [obs, setObs] = useState<ObsSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [app, setApp] = useState<AppState | null>(null);
  const [system, setSystem] = useState<PcSystem>("windows");
  const [alertsWaiting, setAlertsWaiting] = useState<number | null>(null);
  const [chat, setChat] = useState<ChatEntry[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [changed, setChanged] = useState<Record<ChangeTopic, number>>(NO_CHANGES);
  const toastId = useRef(0);

  const notify = useCallback((text: string, error = false) => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 7000 : 3500);
  }, []);

  const seed = useCallback((c: ChatEntry[], a: ActivityEntry[]) => {
    setChat((prev) => mergeById(c, prev).slice(-MAX_LINES));
    setActivity((prev) => mergeById(a, prev, true).slice(0, MAX_LINES));
  }, []);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onopen = () => setOnline(true);
    es.onerror = () => setOnline(false);
    const on = <T,>(name: string, fn: (data: T) => void) =>
      es.addEventListener(name, (e) => {
        try {
          fn(JSON.parse((e as MessageEvent<string>).data) as T);
        } catch {
          /* a broken frame is skipped */
        }
      });
    let greeted = false;
    on<{ live: LiveView; link?: LinkView; health?: HealthSummary; obs: ObsSnapshot; settings: Settings; system?: PcSystem; alertsWaiting?: number | null }>("hello", (h) => {
      setLive(h.live);
      setAlertsWaiting(h.alertsWaiting ?? null);
      setLink(h.link ?? null);
      setHealth(h.health ?? null);
      setObs(h.obs);
      setSettings(readable(h.settings));
      setSystem(h.system === "linux" ? "linux" : "windows");
      // A hello after the first one is a reconnect (CamelBot restarted): every open screen reloads its lists.
      if (greeted) setChanged((c) => Object.fromEntries(Object.keys(NO_CHANGES).map((k) => [k, (c[k as ChangeTopic] ?? 0) + 1])) as Record<ChangeTopic, number>);
      greeted = true;
    });
    on<LiveView>("live", setLive);
    on<{ waiting: number | null }>("alertHold", ({ waiting }) => setAlertsWaiting(waiting));
    on<LinkView>("link", setLink);
    on<HealthSummary>("health", setHealth);
    on<ObsSnapshot>("obs", setObs);
    on<Settings>("settings", (s) => setSettings(readable(s)));
    on<{ change: "add" | "update"; entry: ChatEntry }>("chat", ({ change, entry }) =>
      setChat((prev) => (change === "add" ? [...prev, entry].slice(-MAX_LINES) : prev.map((c) => (c.id === entry.id ? entry : c)))),
    );
    on<ActivityEntry>("activity", (entry) => setActivity((prev) => [entry, ...prev].slice(0, MAX_LINES)));
    on<{ topic: ChangeTopic }>("changed", ({ topic }) => setChanged((c) => ({ ...c, [topic]: (c[topic] ?? 0) + 1 })));
    on<AppInfo>("app", (info) => setApp({ inApp: true, ...info }));
    // Also after each reconnect: CamelBot restarted (a channel change, an update) and the app's state may be new.
    const loadApp = () => void api<AppState>("/api/app").then(setApp).catch(() => undefined);
    es.addEventListener("hello", loadApp);
    return () => es.close();
  }, []);

  // A downloaded update is announced once per version; Settings → System and the tray icon install it.
  useEffect(() => {
    if (!app?.inApp || app.update.status !== "ready" || !app.update.available) return;
    if (localStorage.getItem("updateNoted") === app.update.available) return;
    localStorage.setItem("updateNoted", app.update.available);
    notify(`StreamCamels ${app.update.available} is ready. Restart to update in Settings → System or from the tray icon.`);
  }, [app, notify]);

  const value = useMemo(
    () => ({ online, live, link, health, setHealth, obs, settings, app, system, alertsWaiting, chat, activity, toasts, notify, seed, changed }),
    [online, live, link, health, obs, settings, app, system, alertsWaiting, chat, activity, toasts, notify, seed, changed],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLive(): LiveData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLive outside LiveProvider");
  return v;
}

/** Joins two lists by id, newest data winning; chat is oldest-first, activity newest-first. */
function mergeById<T extends { id: number }>(fresh: T[], prev: T[], newestFirst = false): T[] {
  const map = new Map<number, T>();
  for (const x of prev) map.set(x.id, x);
  for (const x of fresh) map.set(x.id, x);
  return [...map.values()].sort((a, b) => (newestFirst ? b.id - a.id : a.id - b.id));
}

/** Current time, ticking every second (for timers like "LIVE 1:35:12"). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** The live chat panel beside Overview: shown or hidden (remembered on this PC). */
export const ChatRailContext = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({ open: true, setOpen: () => undefined });
export const useChatRail = () => useContext(ChatRailContext);
