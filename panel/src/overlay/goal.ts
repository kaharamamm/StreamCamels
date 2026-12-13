import "./fonts";
import "./overlay.css";
import { connect, el, say, type GoalState, type OverlayConfig } from "./common";

const root = document.getElementById("goal") as HTMLElement;
let cfg: OverlayConfig | undefined;
let state: GoalState | undefined;

/** The goal's numbers in the chat language; donations as money in the streamer's currency. */
function num(n: number, s: GoalState): string {
  const lang = cfg?.lang ?? "en";
  if (s.currency) {
    try {
      return new Intl.NumberFormat(lang, { style: "currency", currency: s.currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
    } catch {
      /* an unknown currency code: plain number */
    }
  }
  return new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(n);
}

/** A box shorter than the full card (the old 96 px OBS source) gets the one-line bar without the label and the footer. */
const compact = () => window.innerHeight < 140;

/** Draws the bar once, then only moves the fill and the numbers (so the fill slides). */
function draw(): void {
  const s = state;
  if (!s) return;
  if (!root.firstChild) {
    const head = el("div", "goal-head");
    const names = el("div", "goal-names");
    names.append(el("span", "goal-label"), el("span", "goal-title"));
    head.append(names, el("span", "goal-count"));
    const track = el("div", "goal-track");
    track.append(el("span", "goal-fill"));
    root.append(head, track, el("div", "goal-foot"));
  }
  root.hidden = false;
  root.classList.toggle("compact", compact());
  const wasReached = root.classList.contains("reached");
  root.classList.toggle("reached", s.reached);
  // Filled just now: the bar flashes green once.
  if (s.reached && !wasReached && root.dataset.drawn) {
    root.classList.remove("flash");
    void root.offsetWidth;
    root.classList.add("flash");
  }
  root.dataset.drawn = "1";
  (root.querySelector(".goal-label") as HTMLElement).textContent = say(cfg, "overlay.scene.goal");
  (root.querySelector(".goal-title") as HTMLElement).textContent = s.title;
  const count = root.querySelector(".goal-count") as HTMLElement;
  count.replaceChildren(el("span", "goal-have", num(s.have, s)), el("span", "goal-need", `/ ${num(s.need, s)}`));
  if (s.reached) count.append(el("span", "goal-done", say(cfg, "overlay.goal.reached")));
  (root.querySelector(".goal-fill") as HTMLElement).style.width = `${Math.min(100, (s.have / Math.max(1, s.need)) * 100)}%`;
  const foot: string[] = [];
  if (s.last) foot.push(say(cfg, "overlay.goal.last", { user: s.last }));
  if (!s.reached) foot.push(say(cfg, "overlay.goal.left", { n: num(Math.max(0, s.need - s.have), s) }));
  const footEl = root.querySelector(".goal-foot") as HTMLElement;
  footEl.textContent = foot.join(" · ");
  footEl.hidden = !foot.length;
}
window.addEventListener("resize", draw);

connect({
  settings: (c) => {
    cfg = c;
    draw();
  },
  goal: (g) => {
    state = g;
    draw();
  },
});
