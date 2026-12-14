import { capsLang } from "./capitals";
import { chatParts } from "../emotes";
import { FONT_STACKS } from "./fonts";
import type { AlertTier } from "./tiers";

export type { AlertTier };

/** Shared by the overlay pages (OBS browser sources): live feed, settings, icons, sounds, Kick emotes. */
export type AlertType = "follow" | "sub" | "gift" | "kicks" | "raid" | "reward" | "donation";

export interface Alert {
  id: number;
  type: AlertType;
  who: string;
  amount: number | null;
  message: string | null;
  title: string | null;
  /** Donations: the platform ("BynoGame") and whether it is past the bigger-alert amount. */
  source?: string | null;
  big?: boolean;
  /** Played from the panel's Test button. */
  test?: boolean;
}

export interface OverlayConfig {
  alertSeconds: number;
  volume: number;
  sounds: Record<string, string>;
  chatLines: number;
  chatSeconds: number;
  botName: string;
  /** The chat language and the overlay's words in it ({n} and the like filled in by say). */
  lang: string;
  lines: Record<string, string>;
  /** The design in use (src/overlays/designs.ts). */
  design?: Design;
  /** Donations: the bigger alert from this much (in the King's currency), and that currency. */
  bigFrom?: number;
  currency?: string;
  /** The hard shadow under the boxes, in pixels; null = the design's own. */
  shadow?: number | null;
  /** Where alerts show and how big, the streamer's own over the design's (settings overlays.alertSpot). */
  alertSpot?: AlertSpot;
}

/** The streamer's own alert place and size; null keeps the design's. "free": the card's middle at x, y (shares of the screen). */
export interface AlertSpot {
  place: string | null;
  x: number;
  y: number;
  size: number | null;
}

/** A design: colours, fonts, shapes, how alerts appear, and words that replace the chat-language ones. */
export interface Design {
  id: string;
  name: string;
  /** How alert cards are built: Control Room or Kaharamamm. */
  look?: string;
  /** The scene screens' room: plain or noir. */
  scene?: string;
  colors: { accent: string; onAccent: string; money: string; onMoney: string; card: string; cardOpacity: number; text: string; muted: string; line: string };
  fonts: { text: string; numbers: string; labels: string };
  radius: number;
  border: number;
  alerts: { place: string; size: number; motion: string; label: boolean; icon: boolean; countUp: boolean; effects?: boolean; kinds?: Partial<Record<AlertType, AlertTier[]>> };
  words: Record<string, string>;
}

/** One look of an alert kind (src/overlays/designs.ts alertTierSchema): null is the tier below's, then the design's. */
let active: Design | null = null;
/** The design the page is drawn in (null until the server sends one: StreamCamels' own then). */
export function design(): Design | null {
  return active;
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Puts a design on the page: its colours, fonts and shapes as the CSS tokens, and its alert choices as classes. */
export function applyDesign(d: Design | null | undefined): void {
  if (!d) return;
  active = d;
  const r = document.documentElement;
  const c = d.colors;
  const set = (k: string, v: string) => r.style.setProperty(k, v);
  set("--sc-accent", c.accent);
  set("--sc-on-accent", c.onAccent);
  set("--sc-money", c.money);
  set("--sc-on-money", c.onMoney);
  set("--sc-ground", c.card);
  set("--sc-card", rgba(c.card, c.cardOpacity));
  set("--sc-text", c.text);
  set("--sc-muted", c.muted);
  set("--sc-line", c.line);
  set("--sc-radius", `${d.radius}px`);
  set("--sc-border", `${d.border}px`);
  set("--sc-scale", String(d.alerts.size));
  set("--sc-font-text", FONT_STACKS[d.fonts.text] ?? FONT_STACKS.inter!);
  set("--sc-font-num", FONT_STACKS[d.fonts.numbers] ?? FONT_STACKS["space-grotesk"]!);
  set("--sc-font-label", FONT_STACKS[d.fonts.labels] ?? FONT_STACKS["jetbrains-mono"]!);
  r.dataset.place = d.alerts.place;
  r.dataset.motion = d.alerts.motion;
  r.dataset.look = d.look ?? "control-room";
  r.classList.toggle("no-label", !d.alerts.label);
  r.classList.toggle("no-icon", !d.alerts.icon);
}

/** An overlay word in the chat language (or the design's own word), its {marks} filled in (the key itself when the server sent none). */
/** A goal's numbers in the chat language; donations as money in the streamer's currency (goal bar, camera strip). */
export function goalNumber(n: number, s: GoalState, lang: string): string {
  if (s.currency) {
    try {
      return new Intl.NumberFormat(lang, { style: "currency", currency: s.currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
    } catch {
      /* an unknown currency code: plain number */
    }
  }
  return new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(n);
}

export function say(cfg: OverlayConfig | undefined, key: string, vars: Record<string, string | number> = {}): string {
  const line = active?.words[key] || cfg?.lines[key] || key;
  return line.replace(/\{(\w+)\}/g, (mark, name: string) => (name in vars ? String(vars[name]) : mark));
}

export const ICONS: Record<AlertType, string> = {
  follow: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  sub: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  gift: "M4 10h16v10H4zM2 7h20v3H2zM12 7v13M12 7c-2 0-4-1-4-3s3-1 4 3c1-4 4-5 4-3s-2 3-4 3",
  kicks: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8v8M10 12l4-4M10 12l4 4",
  raid: "M3 12h12M11 8l4 4-4 4M15 4h4v16h-4",
  reward: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18",
  donation: "M2 6h20v12H2zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 10v4M18 10v4",
};

export function icon(type: AlertType, size: number): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[type]);
  svg.append(path);
  return svg;
}

/**
 * Capitals for one of StreamCamels' own words: the chat language's (the page's), except a word the design gives, which
 * may be in another language and takes its own text's (capitals.ts). A Turkish word such as "hediye" has no letter
 * that only Turkish uses, so guessing from the text would give it English capitals.
 */
export function capsWord<E extends HTMLElement>(e: E): E {
  const text = e.textContent ?? "";
  // No lang of its own (not lang="", which means "unknown" and drops the page's capitals) keeps the page's language.
  setLang(e, active && Object.values(active.words).includes(text) ? capsLang(text, document.documentElement.lang) : undefined);
  return e;
}

/** Capitals for a viewer's, a song's or the streamer's own text (not one of StreamCamels' words): its own language's. */
export function caps<E extends HTMLElement>(e: E, chatLang: string | undefined = document.documentElement.lang): E {
  setLang(e, capsLang(e.textContent ?? "", chatLang));
  return e;
}

function setLang(e: HTMLElement, lang: string | undefined): void {
  if (lang) e.lang = lang;
  else e.removeAttribute("lang");
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Kick emotes ([emote:123:Name]) become images; everything else stays text (never HTML). */
export function messageNodes(content: string): Node[] {
  return chatParts(content).map((p) => {
    if ("text" in p) return document.createTextNode(p.text);
    const img = document.createElement("img");
    img.className = "emote";
    img.alt = p.emote;
    img.src = p.src;
    return img;
  });
}

/** The goal bar's numbers (src/overlays/goal.ts). */
export interface GoalState {
  kind: string;
  title: string;
  have: number;
  need: number;
  currency: string | null;
  reached: boolean;
  since: number | null;
  last: string | null;
}

/** What the scene screens show (src/overlays/scenes.ts). */
export interface SceneSupporter {
  who: string;
  type: "gift" | "donation" | "kicks" | "sub" | "raid";
  amount: number | null;
  title: string | null;
}
/** One scene screen's background and parts (src/settings/settings.ts sceneLook). */
export interface SceneLook {
  background: "design" | "color" | "picture" | "video";
  color: string;
  file: string | null;
  darken: number;
  countdown: "s" | "m" | "l" | "off";
  nowPlaying: boolean;
  goal: boolean;
  chat: boolean;
  latest: boolean;
  footer: boolean;
}

export interface SceneState {
  channel: string;
  title: string;
  category: string;
  live: boolean;
  startedAt: number | null;
  peak: number;
  currency: string;
  latestFollower: { who: string; at: number } | null;
  latestSub: { who: string; months: number | null; at: number } | null;
  stream: { from: number; follows: number; subs: number; gifted: number; topGifter: { who: string; n: number } | null; supporters: SceneSupporter[] };
  settings: { startMinutes: number; brbMinutes: number; brbText: string; nextStream: string; footer: string; afterStart: string; afterBrb: string; music?: Record<string, boolean>; musicVolume?: number; screens?: Partial<Record<string, SceneLook>> };
}

/** Live feed from CamelBot; reconnects by itself. */
/** What the song player in OBS should be doing (sent by CamelBot on every change). */
export interface SongsState {
  /** username is the playlist's name when source is "playlist" (background music). */
  current: { id: number; videoId: string; title: string; author: string; username: string; source?: string; seconds: number; startAt: number } | null;
  paused: boolean;
  volume: number;
  showCard: boolean;
  waiting?: number;
}

export function connect(handlers: {
  settings?: (c: OverlayConfig) => void;
  alert?: (a: Alert) => void;
  chat?: (d: { change: "add" | "update"; entry: ChatLine }) => void;
  skip?: () => void;
  songs?: (s: SongsState) => void;
  tts?: (t: { url: string; who: string; text: string }) => void;
  ttsSkip?: () => void;
  sound?: (s: SoundCue) => void;
  soundStop?: (s: { playId: number | null }) => void;
  goal?: (g: GoalState) => void;
  scene?: (s: SceneState) => void;
  sceneTimer?: (t: { kind: string | null }) => void;
  sceneOutro?: (t: { kind: string }) => void;
}): void {
  // A WebSocket, not an event stream: OBS's browser keeps at most 6 connections to one address and each event stream
  // held one, so past six overlays the rest never connected (src/panel/hub.ts). It comes back on its own.
  const listeners = new Map<string, Array<(data: never) => void>>();
  const on = (name: string, fn: (data: never) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]);
  let wait = 1000;
  const open = () => {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/overlay/socket`);
    ws.onopen = () => (wait = 1000);
    ws.onmessage = (e: MessageEvent<string>) => {
      let frame: { event?: string; data?: unknown };
      try {
        frame = JSON.parse(e.data) as { event?: string; data?: unknown };
      } catch {
        return; // a broken frame
      }
      for (const fn of listeners.get(frame.event ?? "") ?? []) {
        try {
          fn(frame.data as never);
        } catch {
          /* one handler's error must not stop the others */
        }
      }
    };
    ws.onclose = () => {
      setTimeout(open, wait);
      wait = Math.min(wait * 2, 5000);
    };
  };
  open();
  // The design comes with the settings. The panel's design editor shows a design before it is saved by sending it
  // to its preview pages (same site only); null goes back to the saved one.
  let cfg: OverlayConfig | null = null;
  let draft = false;
  on("settings", (c: OverlayConfig) => {
    cfg = c;
    // Capitals follow the chat language (an English stream must not get Turkish dotted İ in its labels).
    if (c.lang) document.documentElement.lang = c.lang;
    if (!draft) applyDesign(c.design);
    if (typeof c.shadow === "number") document.documentElement.style.setProperty("--sc-shadow", `${c.shadow}px`);
    else document.documentElement.style.removeProperty("--sc-shadow");
    handlers.settings?.(c);
  });
  window.addEventListener("message", (e: MessageEvent<{ scDesign?: Design | null }>) => {
    if (e.origin !== location.origin || !e.data || !("scDesign" in e.data)) return;
    draft = !!e.data.scDesign;
    applyDesign(e.data.scDesign ?? cfg?.design);
    if (cfg) handlers.settings?.(cfg);
  });
  if (handlers.alert) on("alert", handlers.alert);
  if (handlers.chat) on("chat", handlers.chat);
  if (handlers.skip) on("skip", handlers.skip);
  if (handlers.songs) on("songs", handlers.songs);
  if (handlers.tts) on("tts", handlers.tts);
  if (handlers.ttsSkip) on("tts-skip", handlers.ttsSkip);
  if (handlers.sound) on("sound", handlers.sound);
  if (handlers.soundStop) on("sound-stop", handlers.soundStop);
  if (handlers.goal) on("goal", handlers.goal);
  if (handlers.scene) on("scene", handlers.scene);
  if (handlers.sceneTimer) on("sceneTimer", handlers.sceneTimer);
  if (handlers.sceneOutro) on("sceneOutro", handlers.sceneOutro);
}

/** What CamelBot sends the alerts page to play: a clip from the library, or a shared YouTube link (start to end, in seconds). */
export type SoundCue =
  | { playId: number; kind?: "sound" | "video"; url: string; volume: number; name: string; who: string }
  | { playId: number; kind: "link"; site: "youtube"; videoId: string; aspect?: number | null; start: number; end: number; volume: number; name: string; who: string };

export interface YtPlayer {
  loadVideoById(o: { videoId: string; startSeconds?: number; endSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  setVolume(v: number): void;
  getCurrentTime(): number;
  getPlayerState(): number;
  destroy(): void;
  /** Not in YouTube's docs, but the known way to drop the captions it turns on by itself. */
  unloadModule?(name: string): void;
}
export interface YtNamespace {
  Player: new (
    el: string | HTMLElement,
    o: {
      width: number | string;
      height: number | string;
      videoId?: string;
      playerVars: Record<string, number>;
      events: { onReady?: () => void; onStateChange?: (e: { data: number }) => void; onError?: (e: { data: number }) => void };
    },
  ) => YtPlayer;
}
declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}
/** YouTube player states. */
export const YT_ENDED = 0;
export const YT_PLAYING = 1;

let ytLoading: Promise<YtNamespace> | undefined;
/** YouTube's player API, loaded once per page (the song player at start, the alerts page at its first shared video). */
export function loadYouTube(): Promise<YtNamespace> {
  ytLoading ??= new Promise<YtNamespace>((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT as YtNamespace);
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = () => {
      ytLoading = undefined;
      tag.remove();
      reject(new Error("YouTube's player did not load"));
    };
    document.head.append(tag);
  });
  return ytLoading;
}

/** Tells CamelBot how a sound went (it gives paid plays back when one could not play). */
export function reportSound(event: "ready" | "started" | "ended" | "error", playId: number | null = null): void {
  void fetch("/api/sounds/player", { method: "POST", headers: { "content-type": "application/json", "x-camelbot": "panel" }, body: JSON.stringify({ event, playId }) }).catch(() => undefined);
}

export interface ChatLine {
  id: number;
  username: string;
  role: string | null;
  content: string;
  bot: boolean;
  deleted: boolean;
}

let audio: AudioContext | undefined;

/** The last way out: a chime per alert type, when neither an uploaded sound nor StreamCamels' own file plays. */
const CHIMES: Record<AlertType, number[]> = {
  follow: [660, 880],
  sub: [523, 659, 784],
  gift: [784, 988, 1175],
  kicks: [880, 1109, 1319, 1760],
  raid: [392, 523, 659, 784],
  reward: [698, 880, 1047],
  donation: [659, 784, 988, 1319],
};

/**
 * The alert's sound: the streamer's own upload, else StreamCamels' own (made with ElevenLabs, 12 Dec 2026; a big
 * donation has its own sting), else the chime.
 */
export function playSound(type: AlertType, cfg: OverlayConfig, big = false, tier?: { sound: string | null; volume: number | null }): void {
  const volume = tier?.volume ?? cfg.volume;
  // An alert tier's own sound: none, one of StreamCamels' own, or the streamer's file.
  if (tier?.sound) {
    if (tier.sound === "none") return;
    const url = tier.sound.startsWith("builtin:") ? `/alert-sounds/${tier.sound.slice(8)}.mp3` : `/overlay-sounds/${encodeURIComponent(tier.sound)}`;
    const a = new Audio(url);
    a.volume = volume;
    void a.play().catch(() => chime(type, { ...cfg, volume }));
    return;
  }
  // A big donation: its own sound, else the donation's own, else StreamCamels' big sting.
  const bigOne = type === "donation" && big;
  const file = bigOne ? (cfg.sounds.donation_big ?? cfg.sounds.donation) : cfg.sounds[type];
  const own = `/alert-sounds/${bigOne ? "donation_big" : type}.mp3`;
  const play = (url: string, fallback: () => void) => {
    const a = new Audio(url);
    a.volume = volume;
    // A missing or broken file fails with an error event (or a rejected play): try the next one.
    let done = false;
    const next = () => {
      if (done) return;
      done = true;
      fallback();
    };
    a.addEventListener("error", next, { once: true });
    void a.play().catch(next);
  };
  const ownThenChime = () => play(own, () => chime(type, { ...cfg, volume }));
  if (file) play(`/overlay-sounds/${encodeURIComponent(file)}`, ownThenChime);
  else ownThenChime();
}

function chime(type: AlertType, cfg: OverlayConfig): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    const start = ctx.currentTime + 0.02;
    CHIMES[type].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const t = start + i * 0.11;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.25 * cfg.volume, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  } catch {
    /* no audio here */
  }
}
