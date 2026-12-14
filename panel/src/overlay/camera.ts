import "./fonts";
import "./overlay.css";
import { connect, el, goalNumber, say, type GoalState, type OverlayConfig, type SceneState, type SongsState } from "./common";

/**
 * The camera frame (/overlay/camera.html): a frame the camera shows through, and in the "strip" style a bar under it
 * that shows, in turn, what the streamer picked (the song, the latest follower and sub, the goal, the channel, a
 * line of their own). The page is the camera's size plus the strip; StreamCamels puts it over the camera in OBS.
 */
type Item = "song" | "channel" | "follower" | "sub" | "goal" | "text";
interface CameraConfig {
  style: "frame" | "strip";
  items: Item[];
  songFirst: boolean;
  seconds: number;
  text: string;
  color?: "look" | "accent" | "text" | "custom";
  customColor?: string;
  radius?: number | null;
}

const PATHS: Record<Item, string> = {
  song: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  channel: "M4 5h16v11H4zM8 20h8M12 16v4",
  follower: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  sub: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  goal: "M5 21V4M5 4h12l-2 4 2 4H5",
  text: "M4 5h16v11H8l-4 4z",
};

function svg(item: Item): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "22", height: "22", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", PATHS[item]);
  s.append(p);
  return s;
}

const root = document.getElementById("cam") as HTMLElement;
let cfg: (OverlayConfig & { camera?: CameraConfig; cameraFrame?: { thickness: number; shadow: number }; goal?: { on?: boolean } }) | undefined;

/** The frame's width, shadow, colour and corners as CSS tokens (the OBS source is sized to the same width and shadow). */
function frameLook(): void {
  const r = root.style;
  const f = cfg?.cameraFrame;
  const c = cfg?.camera;
  r.setProperty("--cam-t", `${f?.thickness ?? 6}px`);
  r.setProperty("--cam-s", `${f?.shadow ?? 0}px`);
  const color = c?.color === "accent" ? "var(--sc-accent)" : c?.color === "text" ? "var(--sc-text)" : c?.color === "custom" ? (c.customColor ?? "") : "";
  if (color) r.setProperty("--cam-color", color);
  else r.removeProperty("--cam-color");
  if (typeof c?.radius === "number") r.setProperty("--cam-r", `${c.radius}px`);
  else r.removeProperty("--cam-r");
}
let scene: SceneState | undefined;
let songs: SongsState | undefined;
let goal: GoalState | undefined;
let turn = 0;
let shown = "";

/** What one item shows now: its label and line, or null when it has nothing (no song playing, no follower yet). */
function content(item: Item): { label: string; line: string } | null {
  switch (item) {
    case "song": {
      const c = songs?.current;
      if (!c || songs?.paused) return null;
      // Background music names its playlist; a request names who asked for it (as the song card does).
      return { label: say(cfg, "overlay.scene.nowPlaying"), line: `${c.title} · ${c.source === "playlist" ? c.username : say(cfg, "overlay.song.by", { user: c.username })}` };
    }
    case "channel":
      return scene?.channel ? { label: say(cfg, "overlay.camera.channel"), line: scene.channel } : null;
    case "follower":
      return scene?.latestFollower ? { label: say(cfg, "overlay.scene.latestFollower"), line: scene.latestFollower.who } : null;
    case "sub": {
      const s = scene?.latestSub;
      if (!s) return null;
      return { label: say(cfg, "overlay.scene.latestSub"), line: s.months && s.months > 1 ? `${s.who} · ${say(cfg, "overlay.scene.month", { n: s.months })}` : s.who };
    }
    case "goal":
      return goal && goal.title ? { label: say(cfg, "overlay.scene.goal"), line: `${goal.title} · ${goalNumber(goal.have, goal, cfg?.lang ?? "en")} / ${goalNumber(goal.need, goal, cfg?.lang ?? "en")}` } : null;
    case "text":
      return cfg?.camera?.text ? { label: "", line: cfg.camera.text } : null;
  }
}

/** The items to show now, in turn: the song alone while one plays (if it goes first), else everything that has something. */
function now(c: CameraConfig): Array<{ item: Item; label: string; line: string }> {
  const all = c.items.flatMap((item) => {
    const x = content(item);
    return x ? [{ item, ...x }] : [];
  });
  const song = all.find((x) => x.item === "song");
  return c.songFirst && song ? [song] : all;
}

function draw(fade = false): void {
  const c = cfg?.camera;
  if (!c) return;
  if (!root.firstChild) {
    const strip = el("div", "cam-strip");
    const tile = el("span", "cam-tile");
    const text = el("div", "cam-text");
    text.append(el("span", "cam-label"), el("span", "cam-line"));
    strip.append(tile, text);
    root.append(el("div", "cam-frame"), strip);
  }
  root.hidden = false;
  const list = c.style === "strip" ? now(c) : [];
  root.classList.toggle("with-strip", list.length > 0);
  if (!list.length) return;
  const x = list[turn % list.length]!;
  const key = `${x.item}|${x.label}|${x.line}`;
  if (key === shown) return;
  shown = key;
  const strip = root.querySelector(".cam-strip") as HTMLElement;
  const put = () => {
    (strip.querySelector(".cam-tile") as HTMLElement).replaceChildren(svg(x.item));
    const label = strip.querySelector(".cam-label") as HTMLElement;
    label.textContent = x.label;
    label.hidden = !x.label;
    (strip.querySelector(".cam-line") as HTMLElement).textContent = x.line;
    strip.classList.remove("swap");
  };
  if (!fade) return put();
  strip.classList.add("swap");
  setTimeout(put, 250);
}

// The strip turns to the next item every few seconds.
let timer: ReturnType<typeof setInterval> | undefined;
function restart(): void {
  clearInterval(timer);
  timer = setInterval(() => {
    turn++;
    draw(true);
  }, (cfg?.camera?.seconds ?? 10) * 1000);
}

connect({
  settings: (c) => {
    const before = cfg?.camera?.seconds;
    cfg = c;
    shown = "";
    frameLook();
    if (before !== cfg.camera?.seconds) restart();
    draw();
  },
  scene: (s) => {
    scene = s;
    draw();
  },
  songs: (s) => {
    songs = s;
    draw();
  },
  goal: (g) => {
    goal = g;
    draw();
  },
});
