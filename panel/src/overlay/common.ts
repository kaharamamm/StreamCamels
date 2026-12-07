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
}

export interface OverlayConfig {
  theme: "control-room" | "sand-banner";
  alertSeconds: number;
  volume: number;
  sounds: Record<string, string>;
  chatLines: number;
  chatSeconds: number;
  botName: string;
  /** The chat language and the overlay's words in it ({n} and the like filled in by say). */
  lang: string;
  lines: Record<string, string>;
}

/** An overlay word in the chat language, its {marks} filled in (the key itself when the server sent none). */
export function say(cfg: OverlayConfig | undefined, key: string, vars: Record<string, string | number> = {}): string {
  const line = cfg?.lines[key] ?? key;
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

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Kick emotes ([emote:123:Name]) become images; everything else stays text (never HTML). */
export function messageNodes(content: string): Node[] {
  const out: Node[] = [];
  const re = /\[emote:(\d+):([^\]]*)\]/g;
  let last = 0;
  for (let m = re.exec(content); m; m = re.exec(content)) {
    if (m.index > last) out.push(document.createTextNode(content.slice(last, m.index)));
    const img = document.createElement("img");
    img.className = "emote";
    img.alt = m[2] ?? "";
    img.src = `https://files.kick.com/emotes/${m[1]}/fullsize`;
    out.push(img);
    last = m.index + m[0].length;
  }
  if (last < content.length) out.push(document.createTextNode(content.slice(last)));
  return out;
}

/** Live feed from CamelBot; reconnects by itself (EventSource does). */
/** What the song player in OBS should be doing (sent by CamelBot on every change). */
export interface SongsState {
  /** username is the playlist's name when source is "playlist" (background music). */
  current: { id: number; videoId: string; title: string; author: string; username: string; source?: string; seconds: number; startAt: number } | null;
  paused: boolean;
  volume: number;
  showCard: boolean;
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
}): void {
  const es = new EventSource("/api/overlay/events");
  const on = (name: string, fn: (data: never) => void) =>
    es.addEventListener(name, (e) => {
      try {
        fn(JSON.parse((e as MessageEvent<string>).data) as never);
      } catch {
        /* skip a broken frame */
      }
    });
  if (handlers.settings) on("settings", handlers.settings);
  if (handlers.alert) on("alert", handlers.alert);
  if (handlers.chat) on("chat", handlers.chat);
  if (handlers.skip) on("skip", handlers.skip);
  if (handlers.songs) on("songs", handlers.songs);
  if (handlers.tts) on("tts", handlers.tts);
  if (handlers.ttsSkip) on("tts-skip", handlers.ttsSkip);
  if (handlers.sound) on("sound", handlers.sound);
  if (handlers.soundStop) on("sound-stop", handlers.soundStop);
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

/** Placeholder chime per alert type (until the owner uploads real sounds made with ElevenLabs). */
const CHIMES: Record<AlertType, number[]> = {
  follow: [660, 880],
  sub: [523, 659, 784],
  gift: [784, 988, 1175],
  kicks: [880, 1109, 1319, 1760],
  raid: [392, 523, 659, 784],
  reward: [698, 880, 1047],
  donation: [659, 784, 988, 1319],
};

export function playSound(type: AlertType, cfg: OverlayConfig): void {
  const file = cfg.sounds[type];
  if (file) {
    const a = new Audio(`/overlay-sounds/${encodeURIComponent(file)}`);
    a.volume = cfg.volume;
    void a.play().catch(() => undefined);
    return;
  }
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
