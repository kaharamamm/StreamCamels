import "./fonts";
import "./overlay.css";
import { connect, loadYouTube, say, YT_ENDED, type OverlayConfig, type SongsState, type YtNamespace, type YtPlayer } from "./common";

/**
 * The song player for OBS (browser source with "Control audio via OBS" if you want it on its own mixer track).
 * Plays what CamelBot says (the queue lives in CamelBot), shows a small now-playing card, and reports back:
 * "ready" and "progress" every few seconds (so CamelBot knows a player is open), "ended" and "error".
 */

const card = document.getElementById("songs") as HTMLElement;
const titleEl = document.getElementById("np-title") as HTMLElement;
const whoEl = document.getElementById("np-who") as HTMLElement;
const labelEl = document.getElementById("np-label") as HTMLElement;
const bar = document.getElementById("np-progress") as HTMLElement;

let player: YtPlayer | undefined;
let cfg: OverlayConfig | undefined;
let state: SongsState | undefined;
let loadedId: number | null = null;
let label = "";
let who = "";
let lastAt: number | null = null;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** The label with where the song is ("SONG REQUEST · 1:12 / 3:54") and who asked with how many wait. */
function texts(at: number | null): void {
  const c = state?.current;
  if (at !== null) lastAt = at;
  at = c ? lastAt : null;
  labelEl.textContent = c && at !== null ? `${label} · ${clock(at)} / ${clock(c.seconds)}` : label;
  const waiting = state?.waiting ?? 0;
  whoEl.textContent = waiting > 0 ? `${who} · ${say(cfg, "overlay.song.waiting", { n: waiting })}` : who;
}

function report(event: "ready" | "progress" | "ended" | "error", extra: Record<string, unknown> = {}): void {
  void fetch("/api/songs/player", {
    method: "POST",
    headers: { "content-type": "application/json", "x-camelbot": "panel" },
    body: JSON.stringify({ event, songId: loadedId, ...extra }),
  }).catch(() => undefined);
}

function apply(): void {
  if (!player || !state) return;
  const c = state.current;
  player.setVolume(state.volume);
  if (!c) {
    if (loadedId !== null) player.stopVideo();
    loadedId = null;
    card.classList.add("hidden");
    return;
  }
  if (c.id !== loadedId) {
    loadedId = c.id;
    player.loadVideoById({ videoId: c.videoId, startSeconds: c.startAt });
    titleEl.textContent = c.title;
    // Background music names its playlist; a request names who asked for it.
    const bg = c.source === "playlist";
    label = say(cfg, bg ? "overlay.song.playlist" : "overlay.song.request");
    who = bg ? c.username : say(cfg, "overlay.song.by", { user: c.username });
    texts(c.startAt);
  } else texts(null);
  card.classList.toggle("hidden", false);
  card.classList.toggle("ghost", !state.showCard);
  if (state.paused) player.pauseVideo();
  else player.playVideo();
}

function start(YT: YtNamespace): void {
  player = new YT.Player("player", {
    width: 480,
    height: 270,
    playerVars: { autoplay: 1, controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3 },
    events: {
      onReady: () => {
        report("ready");
        void fetch("/api/songs/state")
          .then((r) => r.json() as Promise<SongsState>)
          .then((s) => {
            state = s;
            apply();
          })
          .catch(() => undefined);
      },
      onStateChange: (e) => {
        if (e.data === YT_ENDED && loadedId !== null) {
          report("ended");
          loadedId = null;
        }
      },
      // 2 bad id, 5 cannot play here, 100 removed, 101/150 not allowed outside YouTube.
      onError: (e) => {
        report("error", { code: e.data });
        loadedId = null;
      },
    },
  });
}

// Every few seconds: where the song is (and "I am here" when nothing plays).
setInterval(() => {
  if (!player) return;
  const at = loadedId !== null ? player.getCurrentTime() : 0;
  if (loadedId !== null && state?.current) {
    bar.style.width = `${Math.min(100, (at / Math.max(1, state.current.seconds)) * 100)}%`;
    texts(at);
  }
  report(loadedId !== null ? "progress" : "ready", { at });
}, 4000);

connect({
  settings: (c) => {
    // The words arrive with the settings; a card already showing gets them on the next song.
    cfg = c;
  },
  songs: (s) => {
    state = s;
    apply();
  },
});

/** YouTube's player, tried again until it loads (OBS often opens this page before the internet is there). */
function load(): void {
  void loadYouTube().then(start, () => setTimeout(load, 10_000));
}
load();
