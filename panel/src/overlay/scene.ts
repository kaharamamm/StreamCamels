import "./fonts";
import "./overlay.css";
import "./scene.css";
import { caps, capsWord, connect, design, el, messageNodes, say, type ChatLine, type GoalState, type OverlayConfig, type SceneState, type SceneSupporter, type SongsState } from "./common";
import { SceneMusic } from "./sceneMusic";
import { NoirRoom, type RoomStat } from "./sceneRoom";

/**
 * The scene screens (owner, 12 Dec 2026): Starting soon, Be right back and Ending, full-screen pages for their own OBS
 * scenes (?s=starting|brb|ending). The countdown starts when the scene comes on air (OBS tells the page), again from
 * the panel's button, or when the page loads outside OBS.
 */
type Kind = "starting" | "brb" | "ending";
const asked = new URLSearchParams(location.search).get("s");
const kind: Kind = asked === "brb" || asked === "ending" ? asked : "starting";

let cfg: OverlayConfig | undefined;
let scene: SceneState | undefined;
let goal: GoalState | undefined;
let song: SongsState | undefined;
let endsAt = 0;
let totalMs = 0;
const lines: ChatLine[] = [];

const root = document.getElementById("scene") as HTMLElement;
const w = (key: string, vars?: Record<string, string | number>) => say(cfg, `overlay.${key}`, vars);
const num = (n: number) => n.toLocaleString(cfg?.lang);
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (x: number) => String(x).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
};
const ago = (at: number) => {
  const min = Math.floor((Date.now() - at) / 60_000);
  if (min < 1) return w("scene.ago.now");
  if (min < 60) return w("scene.ago.min", { n: min });
  if (min < 48 * 60) return w("scene.ago.hour", { n: Math.floor(min / 60) });
  return w("scene.ago.day", { n: Math.floor(min / 1440) });
};
function money(n: number): string {
  try {
    return new Intl.NumberFormat(cfg?.lang, { style: "currency", currency: scene?.currency ?? "TRY", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
  } catch {
    return num(n);
  }
}

/*
 * Music (owner, 13 Dec 2026): only inside OBS and only while this scene is on air, so a scene waiting in the
 * background is never heard. It loops until the scene goes off air. While it plays, songs wait: CamelBot pauses the
 * song playing and starts none, and goes on with it after (this page tells it every 30 s, so a closed page lets go).
 * It fades out with the page before a scene switch. The panel's preview stays quiet.
 */
const music = new SceneMusic();
const inObs = "obsstudio" in window;
let onAir = false;
let leaving = false;
let claimed = false;
function claim(on: boolean): void {
  claimed = on;
  void fetch("/api/overlay/scene-music", { method: "POST", keepalive: true, headers: { "content-type": "application/json", "x-camelbot": "panel" }, body: JSON.stringify({ kind, on }) }).catch(() => undefined);
}
setInterval(() => {
  if (claimed) claim(true);
}, 30_000);
window.addEventListener("pagehide", () => {
  if (claimed) claim(false);
});
function updateMusic(): void {
  const s = scene?.settings;
  if (!cfg || !s) return;
  const own = cfg.sounds[`scene_${kind}`];
  music.track(own ? `/overlay-sounds/${own}` : `/scene-music/${kind}.ogg`, !own);
  music.setVolume((s.musicVolume ?? 50) / 100);
  const on = inObs && onAir && s.music?.[kind] !== false;
  music.play(on && !leaving);
  if (!on) {
    if (claimed) claim(false);
    return;
  }
  // The songs pause only for music that really plays: a missing or broken track leaves them on.
  void music.ready().then((ok) => {
    const still = inObs && onAir && scene?.settings.music?.[kind] !== false;
    if (ok && still && !claimed) claim(true);
    else if ((!ok || !still) && claimed) claim(false);
  });
}
if (inObs)
  void fetch(`/api/overlay/scene-on-air?s=${kind}`)
    .then((r) => r.json() as Promise<{ onAir: boolean | null }>)
    .then((r) => {
      if (r.onAir !== null) onAir = r.onAir;
      updateMusic();
    })
    .catch(() => undefined);

/** Starts the countdown again from the minutes set in the panel. */
function restart(): void {
  const s = scene?.settings;
  if (!s || kind === "ending") return;
  root.classList.remove("sc-out");
  if (leaving) room.reset();
  leaving = false;
  updateMusic();
  totalMs = (kind === "starting" ? s.startMinutes : s.brbMinutes) * 60_000;
  endsAt = Date.now() + totalMs;
  tick();
}

// The page's parts, filled in by draw() and tick().
const label = el("span", "sc-label");
const big = el("div", "sc-big");
const lead = el("div", "sc-lead");
const leadSub = el("div", "sc-lead-sub");
const stats = el("div", "sc-stats");
const sideTitle = el("span", "sc-label sc-side-title");
const side = el("div", "sc-side-list");
const channel = el("span", "sc-channel");
const footer = el("span", "sc-footer");
const fill = el("div", "sc-fill");
const plain = el("div", "sc-plain");
// The design's room (owner, 13 Dec 2026): the plain layout above, or the painted noir room.
const room = new NoirRoom(kind);
let roomOn: boolean | null = null;
/** Shows the room the design asks for; the noir room comes in with its intro when it appears. */
function applyRoom(): void {
  const on = design()?.scene === "noir";
  if (on === roomOn) return;
  roomOn = on;
  plain.hidden = on;
  room.show(on);
  if (on) room.intro();
}

function build(): void {
  const left = el("div", "sc-left");
  const leadBox = el("div", "sc-lead-box");
  leadBox.append(lead, leadSub);
  left.append(label, big, leadBox, stats);
  const right = el("div", "sc-right");
  right.append(sideTitle, side);
  const main = el("div", "sc-main");
  main.append(left, right);
  const foot = el("div", "sc-foot");
  const ch = el("span", "sc-channel-box");
  ch.append(el("span", "sc-dot"), channel);
  foot.append(ch, footer);
  const bar = el("div", "sc-bar");
  bar.append(fill);
  plain.append(main, foot, bar);
  root.append(plain, room.node);
  root.classList.add(`sc-${kind}`);
}

// What the room's second screen shows, gathered while draw() builds the boxes.
let roomStats: RoomStat[] = [];
function stat(name: string, value: string, sub: string, tone: "" | "amber" | "green" = "", live = false): HTMLElement {
  roomStats.push({ name, value, tone, live });
  const box = el("div", "sc-stat");
  box.append(el("span", "sc-label sc-stat-name", name), el("span", `sc-stat-value${tone ? ` ${tone}` : ""}${live ? " sc-live" : ""}`, value), el("span", "sc-stat-sub", sub));
  return box;
}

/** Everything but the clocks; called when CamelBot sends something new. */
function draw(): void {
  const s = scene;
  if (!s || !cfg) return;
  root.hidden = false;
  applyRoom();
  channel.textContent = s.channel.toUpperCase();
  footer.textContent = s.settings.footer;
  roomStats = [];
  const boxes: HTMLElement[] = [];
  if (kind === "starting") {
    label.textContent = w("scene.starting");
    lead.textContent = s.title;
    leadSub.textContent = s.category;
    if (s.latestFollower) boxes.push(stat(w("scene.latestFollower"), s.latestFollower.who, ago(s.latestFollower.at)));
    if (s.latestSub) boxes.push(stat(w("scene.latestSub"), s.latestSub.who, s.latestSub.months && s.latestSub.months > 1 ? w("scene.month", { n: s.latestSub.months }) : ago(s.latestSub.at), "amber"));
    if (goal) boxes.push(stat(w("scene.goal"), `${num(goal.have)} / ${num(goal.need)}`, goal.title, "amber"));
  } else if (kind === "brb") {
    label.textContent = w("scene.brb");
    lead.textContent = s.settings.brbText;
    leadSub.textContent = "";
    // A song paused for this screen's music is not "now playing".
    const c = song?.paused ? null : song?.current;
    if (c) boxes.push(stat(w("scene.nowPlaying"), c.title, c.source === "playlist" ? c.username : w("song.by", { user: c.username })));
    else if (s.latestFollower) boxes.push(stat(w("scene.latestFollower"), s.latestFollower.who, ago(s.latestFollower.at)));
    if (s.startedAt) boxes.push(stat(w("scene.liveFor"), clock(Date.now() - s.startedAt), s.peak ? w("scene.peak", { n: num(s.peak) }) : "", "", true));
  } else {
    label.textContent = w("scene.ending");
    big.textContent = w("scene.thanks");
    lead.textContent = s.settings.nextStream ? w("scene.next", { when: s.settings.nextStream }) : "";
    leadSub.textContent = "";
    if (s.startedAt) boxes.push(stat(w("scene.liveFor"), clock(Date.now() - s.startedAt), w("scene.today"), "", true));
    const st = s.stream;
    boxes.push(stat(w("scene.newFollowers"), `+${num(st.follows)}`, s.latestFollower && s.latestFollower.at >= st.from ? w("goal.last", { user: s.latestFollower.who }) : "", "green"));
    boxes.push(stat(w("scene.subs"), `+${num(st.subs + st.gifted)}`, w("scene.subsSplit", { a: num(st.subs), b: num(st.gifted) }), "amber"));
    if (st.topGifter) boxes.push(stat(w("scene.topGifter"), st.topGifter.who, w("scene.gifted", { n: num(st.topGifter.n) })));
  }
  stats.replaceChildren(...boxes);
  stats.style.setProperty("--cols", String(Math.max(1, kind === "ending" ? boxes.length : 3)));
  lead.hidden = !lead.textContent;
  leadSub.hidden = !leadSub.textContent;
  drawRoom(s);
  drawSide();
  tick();
}

/** The noir room's words and second screen (the countdown is tick()'s). */
function drawRoom(s: SceneState): void {
  room.title.textContent = kind === "starting" ? w("scene.starting") : kind === "brb" ? w("scene.brb") : w("scene.thanks");
  capsWord(room.title);
  room.sub.textContent = kind === "starting" ? s.title : kind === "brb" ? s.settings.brbText : s.settings.nextStream ? w("scene.nextLabel") : "";
  room.sub.hidden = !room.sub.textContent;
  if (kind === "ending") {
    room.count.textContent = s.settings.nextStream;
    caps(room.count, cfg?.lang);
    room.count.hidden = !s.settings.nextStream;
  }
  // The bottom line: the song while one plays (not one paused for this screen's music), else the commands line, else the channel.
  const c = song?.paused ? null : song?.current;
  if (c && kind !== "ending") {
    const eq = el("span", "nr-eq");
    eq.append(el("i"), el("i"), el("i"));
    room.bottom.replaceChildren(eq, capsWord(el("em", "", w("scene.nowPlaying"))), caps(el("span", "nr-song", `${c.title} · ${c.username}`)));
  } else room.bottom.replaceChildren(caps(el("em", "", s.settings.footer || s.channel)));
  // The Ending screen's numbers: the three that matter most (the top gifter is on the supporters list).
  room.setStats(roomStats.filter((x) => kind !== "ending" || x.name !== w("scene.topGifter")));
}

function supporterText(p: SceneSupporter): string {
  const n = p.amount ?? 0;
  switch (p.type) {
    case "gift":
      return w("scene.gifted", { n: num(n) });
    case "donation":
      return p.title ?? money(n);
    case "kicks":
      return w("kicks.amount", { n: num(n) });
    case "sub":
      return n > 1 ? w("scene.subbed", { n }) : w("scene.subbedNew");
    case "raid":
      return n ? w("scene.raided", { n: num(n) }) : w("scene.raidedNone");
  }
}

/** The right column: chat, or on the Ending screen the day's supporters (chat when nobody supported yet). */
function drawSide(): void {
  const people = scene?.stream.supporters ?? [];
  if (kind === "ending" && people.length) room.setSupporters(w("scene.supporters"), people.map((p) => ({ who: p.who, what: supporterText(p), money: p.type === "gift" || p.type === "donation" || p.type === "kicks" })));
  else room.setChat(lines);
  if (kind === "ending" && people.length) {
    sideTitle.textContent = w("scene.supporters");
    side.className = "sc-side-list sc-people";
    side.replaceChildren(
      ...people.map((p) => {
        const row = el("div", "sc-person");
        row.append(el("b", "", p.who), el("span", p.type === "gift" || p.type === "donation" || p.type === "kicks" ? "amber" : "", supporterText(p)));
        return row;
      }),
    );
    return;
  }
  sideTitle.textContent = w("scene.chat");
  side.className = "sc-side-list sc-chat";
  side.replaceChildren(
    ...lines.slice(-7).map((l) => {
      const row = el("div", `sc-line${l.bot ? " bot" : ""}`);
      const text = el("span");
      text.append(...messageNodes(l.content));
      row.append(el("b", "", l.username), " ", text);
      return row;
    }),
  );
}

/** The clocks, every second. */
function tick(): void {
  if (!scene || !cfg) return;
  // The live-for clock (Be right back, and Ending while the stream is still on) moves every second.
  if (scene.startedAt) {
    const text = clock(Date.now() - scene.startedAt);
    for (const v of stats.querySelectorAll<HTMLElement>(".sc-live")) v.textContent = text;
    room.setLive(text);
  }
  if (kind === "ending") {
    fill.style.width = "100%";
    return;
  }
  const left = endsAt - Date.now();
  const done = totalMs <= 0 || left <= 0;
  for (const t of [big, room.count]) {
    if (kind === "starting") t.textContent = done ? w("scene.soon") : clock(left);
    else {
      t.replaceChildren();
      if (done) t.textContent = w("scene.soon");
      else t.append(`${w("scene.backIn")} `, el("span", "sc-amber", clock(left)));
    }
  }
  big.classList.toggle("sc-soon", done);
  room.count.classList.toggle("soon", done);
  fill.style.width = totalMs > 0 ? `${Math.min(100, Math.max(0, (1 - left / totalMs) * 100))}%` : "100%";
}
setInterval(tick, 1000);
// The latest follower's "2 minutes ago" moves on.
setInterval(draw, 30_000);

// OBS says when the scene comes on air (browser sources only).
window.addEventListener("obsSourceActiveChanged", (e) => {
  onAir = Boolean((e as CustomEvent<{ active: boolean }>).detail?.active);
  if (!onAir) return updateMusic();
  root.classList.remove("sc-out");
  leaving = false;
  restart();
  updateMusic();
  if (roomOn) room.intro();
});

build();
let started = false;
connect({
  settings: (c) => {
    const first = !cfg;
    cfg = c;
    if (first)
      void fetch("/api/overlay/chat?limit=7")
        .then((r) => r.json() as Promise<ChatLine[]>)
        .then((list) => {
          lines.push(...list);
          drawSide();
        })
        .catch(() => undefined);
    draw();
    updateMusic();
  },
  scene: (s) => {
    const before = scene?.settings;
    scene = s;
    // The first state, or the minutes changed in the panel: the countdown starts again.
    if (!started || (before && (before.startMinutes !== s.settings.startMinutes || before.brbMinutes !== s.settings.brbMinutes))) {
      started = true;
      restart();
    }
    draw();
    updateMusic();
  },
  sceneTimer: (t) => {
    if (t.kind === null || t.kind === kind) restart();
  },
  // The countdown ended and CamelBot is about to switch scenes: fade out first.
  sceneOutro: (t) => {
    if (t.kind !== kind) return;
    root.classList.add("sc-out");
    if (roomOn) room.outro();
    leaving = true;
    updateMusic();
    // The switch can fail (OBS busy, the scene deleted): then the page comes back instead of staying on air empty. When
    // it did switch, the page is off air by now, so coming back shows nothing.
    setTimeout(() => {
      root.classList.remove("sc-out");
      room.reset();
      leaving = false;
      updateMusic();
    }, 6000);
  },
  goal: (g) => {
    goal = g;
    if (kind === "starting") draw();
  },
  songs: (s) => {
    song = s;
    draw();
    updateMusic();
  },
  chat: ({ change, entry }) => {
    const i = lines.findIndex((l) => l.id === entry.id);
    if (entry.deleted) {
      if (i >= 0) lines.splice(i, 1);
    } else if (change === "add" && i < 0) {
      lines.push(entry);
      if (lines.length > 30) lines.splice(0, lines.length - 30);
    }
    drawSide();
  },
});
