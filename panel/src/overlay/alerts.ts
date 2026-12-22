import "./fonts";
import "./overlay.css";
import { caps, capsWord, design, connect, type AlertSpot, el, icon, loadYouTube, messageNodes, playSound, reportSound, say, YT_ENDED, YT_PLAYING, type Alert, type AlertType, type OverlayConfig, type SoundCue, type YtPlayer } from "./common";
import { lookFor, type Look } from "./tiers";

/** A tier's own words with {name}, {amount}, {count} and {message} filled in (the amount counts up like the card's). */
function fillWords(tpl: string, a: Alert, amount: string): Array<string | Node> {
  const out: Array<string | Node> = [];
  for (const part of tpl.split(/(\{name\}|\{amount\}|\{count\}|\{message\})/)) {
    if (part === "{name}") out.push(el("b", "", a.who));
    else if (part === "{amount}") {
      if (!amount) continue;
      const s = el("span", "amt");
      if (design()?.alerts.countUp !== false) countUp(s, amount);
      else s.textContent = amount;
      out.push(s);
    } else if (part === "{count}") out.push(a.amount === null ? "" : a.amount.toLocaleString(cfg?.lang));
    else if (part === "{message}") out.push(...messageNodes(a.message ?? ""));
    else if (part) out.push(part);
  }
  return out;
}

/** Black or white, whichever reads on a colour. */
function onColour(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.55 ? "#0b0b0b" : "#ffffff";
}

/** A tier's colour on its card: the tile, label and amount (both the main and money colours, so any kind takes it). */
function paint(card: HTMLElement, look: Look): void {
  const d = design();
  if (!look.color || !d) return;
  const c = look.color === "accent" ? d.colors.accent : look.color === "money" ? d.colors.money : look.customColor;
  const on = look.color === "accent" ? d.colors.onAccent : look.color === "money" ? d.colors.onMoney : onColour(c);
  for (const k of ["--sc-accent", "--sc-money"]) card.style.setProperty(k, c);
  for (const k of ["--sc-on-accent", "--sc-on-money"]) card.style.setProperty(k, on);
}

/** A tier's picture or video; a video loops while the alert shows, at the alert's volume (silent in the panel). */
function media(file: string, look: Look, className: string): HTMLElement {
  const url = `/alert-media/${encodeURIComponent(file)}`;
  if (/\.(mp4|webm)$/.test(file)) {
    const v = document.createElement("video");
    v.className = className;
    v.src = url;
    v.loop = true;
    v.playsInline = true;
    v.muted = preview;
    v.volume = look.volume ?? cfg?.volume ?? 0.7;
    // OBS lets pages play sound; a browser that does not gets the picture without it.
    void v.play().catch(() => {
      v.muted = true;
      void v.play().catch(() => undefined);
    });
    return v;
  }
  const img = document.createElement("img");
  img.className = className;
  img.src = url;
  img.alt = "";
  return img;
}

/**
 * The Kaharamamm card is drawn about twice the default card's height (its character stands over it), so at size 1 it
 * takes about the same room on stream as the default card (owner, 14 Dec 2026: "too big ... our default alerts sizes
 * are actually good").
 */
const LOOK_SCALE: Record<string, number> = { kaharamamm: 0.7 };

/** The panel's place editor shows a spot while it is dragged, before it is saved (undefined: the saved one). */
let spotDraft: AlertSpot | null | undefined;
const spot = (): AlertSpot | null => (spotDraft === undefined ? (cfg?.alertSpot ?? null) : spotDraft);

/**
 * Where the card shows, how it moves and its size, for this alert only (one card plays at a time): the alert's own
 * (alerts editor), else the streamer's own (place editor), else the design's.
 */
let motionNow: string | null = null;
function stageLook(look: Look | null): void {
  const d = design();
  const s = spot();
  const r = document.documentElement;
  const place = look?.place ?? s?.place ?? d?.alerts.place ?? "top";
  r.dataset.place = place;
  if (place === "free" && s) {
    r.style.setProperty("--al-fx", String(s.x));
    r.style.setProperty("--al-fy", String(s.y));
  }
  r.dataset.motion = look?.motion ?? d?.alerts.motion ?? "drop";
  r.style.setProperty("--sc-scale", String((look?.size ?? s?.size ?? d?.alerts.size ?? 1) * (LOOK_SCALE[d?.look ?? ""] ?? 1)));
  motionNow = look?.motion ?? null;
}

/** In the chat language (the server sends the words): the viewers read it. */
function words(a: Alert): { verb: string; amount: string; sub: string } {
  const n = a.amount ?? 0;
  const w = (key: string, vars?: Record<string, string | number>) => say(cfg, key, vars);
  const num = (x: number) => x.toLocaleString(cfg?.lang);
  switch (a.type) {
    case "follow":
      return { verb: w("overlay.follow.verb"), amount: "", sub: w("overlay.follow.sub") };
    case "sub":
      return {
        verb: w("overlay.sub.verb"),
        amount: n > 1 ? w("overlay.sub.month", { n }) : "",
        sub: n > 1 ? w("overlay.sub.months", { n }) : w("overlay.sub.joined"),
      };
    case "gift":
      return { verb: w("overlay.gift.verb"), amount: n === 1 ? w("overlay.gift.amount1") : w("overlay.gift.amount", { n: num(n) }), sub: w("overlay.gift.sub") };
    case "kicks":
      return { verb: w("overlay.kicks.verb"), amount: w("overlay.kicks.amount", { n: num(n) }), sub: a.message ? `“${a.message}”` : "" };
    case "raid":
      return { verb: w("overlay.raid.verb"), amount: n === 1 ? w("overlay.raid.amount1") : n ? w("overlay.raid.amount", { n: num(n) }) : "", sub: w("overlay.raid.sub") };
    case "reward":
      return { verb: w("overlay.reward.verb"), amount: a.title ?? "", sub: a.message ? `“${a.message}”` : "" };
    case "donation": {
      // The title is the amount as given ($5, ₺150); its worth in the King's currency only decides how big the alert is.
      const amt = a.title ?? num(n);
      const source = a.source ?? "";
      return {
        verb: w("overlay.donation.verb"),
        amount: amt,
        sub: a.message ? `“${a.message}”` : source ? w("overlay.donation.via", { source }) : "",
      };
    }
  }
}

/** A viewer's message in quotes, with Kick's emote codes ([emote:123:Name]) shown as the emotes, as in the chat box. */
function quoted<E extends HTMLElement>(box: E, message: string): E {
  box.append("“", ...messageNodes(message), "”");
  return box;
}

/**
 * Counts the number in an amount up from 0 as the card lands ("500 KICK", "10 subs", "₺1.500"), keeping the text
 * around it and its thousands mark. Amounts with decimals ($5.50) show as they are.
 */
function countUp(node: HTMLElement, text: string): void {
  const m = /\d{1,3}(?:([.,\u00a0 ])\d{3})+(?![.,]?\d)|\d+(?![.,]\d)/.exec(text);
  const target = m ? Number(m[0].replace(/\D/g, "")) : 0;
  // A decimal part ($5.50, ₺1.500,50) would count its cents ("$5.9" on the way to "$5.50"): shown as it is.
  if (!m || target < 2 || /\d[.,]\d{1,2}(?!\d)/.test(text)) {
    node.textContent = text;
    return;
  }
  const sep = m[1] ?? "";
  const show = (n: number) => {
    const digits = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    node.textContent = text.slice(0, m.index) + digits + text.slice(m.index + m[0].length);
  };
  const start = performance.now();
  const ms = 900;
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / ms);
    show(Math.round(target * (1 - Math.pow(1 - p, 3))));
    if (p < 1) requestAnimationFrame(step);
  };
  show(0);
  // Starts when the card has landed.
  setTimeout(() => requestAnimationFrame(step), motionMs().land);
}

/** How long the design's motion takes to land the card and to take it away, in ms. */
function motionMs(): { land: number; out: number } {
  const m = motionNow ?? design()?.alerts.motion;
  if (design()?.look === "kaharamamm") {
    // The Kaharamamm card arrives in parts (shadow, plate, Kaharamamm, each line), so it lands later and leaves in parts.
    const KH: Record<string, { land: number; out: number }> = {
      slam: { land: 450, out: 350 },
      shutter: { land: 700, out: 400 },
      slice: { land: 500, out: 600 },
      clank: { land: 500, out: 400 },
      stamp: { land: 550, out: 350 },
      build: { land: 800, out: 650 },
    };
    return (m && KH[m]) || { land: 450, out: 400 };
  }
  const MS: Record<string, { land: number; out: number }> = {
    slam: { land: 300, out: 300 },
    shutter: { land: 400, out: 450 },
    slice: { land: 350, out: 600 },
    clank: { land: 450, out: 450 },
    stamp: { land: 300, out: 400 },
    build: { land: 650, out: 500 },
  };
  return (m && MS[m]) || { land: 250, out: 450 };
}

/** Money (KICKs, donations) gets an amber tile; follows, subs, gifts, raids and rewards stay Kick green. */
const MONEY = new Set(["kicks", "donation"]);

function controlRoom(a: Alert, seconds: number, look: Look): HTMLElement {
  const w = words(a);
  const big = Boolean(a.big);
  const card = el("div", `alert cr ${a.type}${MONEY.has(a.type) ? " money" : ""}${big ? " big" : ""}`);
  if (big) card.append(el("div", "cr-top"));
  if (look.media?.place === "card") {
    const top = el("div", "al-media");
    top.append(media(look.media.file, look, ""));
    card.append(top);
  }
  const body = el("div", "cr-body");
  const tile = el("span", `cr-icon${look.media?.place === "tile" ? " has-media" : ""}`);
  tile.append(look.media?.place === "tile" ? media(look.media.file, look, "") : icon(a.type, big ? 50 : 34));
  const text = el("div", "cr-text");
  text.append(el("span", "cr-label", look.label ?? say(cfg, big ? "overlay.donation.big" : `overlay.${a.type}.label`)));
  const line = el("div", "cr-line");
  if (look.title) line.append(...fillWords(look.title, a, w.amount));
  else line.append(el("b", "", a.who), " ", el("span", "verb", w.verb));
  text.append(line);
  if (look.line) text.append(el("div", "cr-sub"));
  if (look.line) text.lastElementChild?.append(...fillWords(look.line, a, w.amount));
  if (w.amount && !look.title) {
    const amt = el("span", big ? "cr-big-amt" : "amt");
    if (design()?.alerts.countUp !== false) countUp(amt, w.amount);
    else amt.textContent = w.amount;
    if (big) text.append(amt);
    else line.append(" ", amt);
  }
  if (w.sub && !look.line) text.append(a.message ? quoted(el("div", "cr-sub quote"), a.message) : el("div", "cr-sub", w.sub));
  body.append(tile, text);
  const bar = el("div", "cr-bar");
  const fill = el("span");
  fill.style.animationDuration = `${seconds}s`;
  bar.append(fill);
  card.append(body, bar);
  return card;
}

/*
 * Kaharamamm (the owner's Iron logo design, 12-13 Dec 2026): the mascot in a pose for each alert beside a plate with a
 * hard shadow in the design's main colour; the label between two short bars, the name, and the value made big.
 * Gifted subs rain gift boxes, KICKs get the Kick coin, donations change pose and rain with the amount (lira notes for
 * a streamer in lira, gold coins otherwise). The pictures come from the owner's design pack (src/overlays/designPack.ts),
 * served at /design-pack/overlay-art/kaharamamm.
 */
const ART = "/design-pack/overlay-art/kaharamamm/";
const POSE: Record<AlertType, string> = { follow: "pose-follow", sub: "pose-sub", gift: "pose-gift", kicks: "pose-kicks", raid: "pose-raid", reward: "pose-kicks", donation: "pose-don1" };
const NOTES = ["lira-200", "lira-100", "lira-50", "lira-20"];

function picture(name: string, className = ""): HTMLImageElement {
  const img = el("img", className);
  img.src = ART + (name.includes(".") ? name : `${name}.webp`);
  img.alt = "";
  img.decoding = "async";
  return img;
}

/** A donation's size: big past the bigger-alert amount, medium from a quarter of it, small below that. */
function donationSize(a: Alert): "small" | "medium" | "big" {
  if (a.big) return "big";
  const from = cfg?.bigFrom ?? 0;
  return from > 0 && (a.amount ?? 0) >= from / 4 ? "medium" : "small";
}

interface Rain {
  x0?: number;
  span?: number;
  dur?: number;
  spread?: number;
  rot?: number;
  noflip?: boolean;
  fall?: number;
}
/** Things falling behind the card, from just above it, once it is built (the board's numbers, per piece). */
function rain(box: HTMLElement, count: number, make: (i: number) => HTMLElement, o: Rain = {}): void {
  for (let i = 0; i < count; i++) {
    const d = make(i);
    d.classList.add("kh-drop");
    d.style.left = `${(o.x0 ?? 120) + ((i * 157) % (o.span ?? 1100))}px`;
    d.style.top = `${-60 - (i % 5) * 46}px`;
    d.style.setProperty("--dur", `${(o.dur ?? 2.2) + (i % 4) * 0.35}s`);
    d.style.setProperty("--d", `${((i * 0.21) % (o.spread ?? 1.8)).toFixed(2)}s`);
    d.style.setProperty("--rot", `${(i % 2 ? 1 : -1) * (o.rot ?? 90 + ((i * 37) % 220))}deg`);
    d.style.setProperty("--flip", `${o.noflip ? 0 : (i % 3) * 160}deg`);
    d.style.setProperty("--fallh", `${o.fall ?? 560}px`);
    box.append(d);
  }
}

function kaharamamm(a: Alert, look: Look): HTMLElement {
  const n = a.amount ?? 0;
  const d = design();
  const w = (key: string, vars?: Record<string, string | number>) => say(cfg, key, vars);
  const num = (x: number) => x.toLocaleString(cfg?.lang);
  const size = a.type === "donation" ? donationSize(a) : null;
  const effects = d?.alerts.effects !== false;
  const art = d?.alerts.icon !== false;
  const wrap = el("div", `alert kh ${a.type}${MONEY.has(a.type) ? " money" : ""}${size ? ` don-${size}` : ""}${art ? "" : " no-art"}`);
  const card = el("div", "kh-card");
  card.style.setProperty("--fxd", `${motionMs().land + 350}ms`);
  const fx = el("div", "kh-fx");
  const plate = el("div", "kh-pl");
  // Kick names are Latin letters, digits and _, so they take plain capitals whatever the chat language. A test
  // alert's "Test izleyici" and an anonymous gifter's "Anonim" are StreamCamels' words (the chat language's); a
  // donor's name is typed on the donation site, so its capitals follow its own letters.
  const name = el("span", "kh-n", a.who);
  if (a.type === "donation") caps(name, cfg?.lang);
  else if (!a.test && a.who !== cfg?.lines["thanks.anonymous"]) name.lang = "en";
  if (look.title) name.replaceChildren(...fillWords(look.title, a, words(a).amount));
  plate.append(el("span", "kh-k", look.label ?? (size === "big" ? w("overlay.donation.big") : w(`overlay.${a.type}.label`))), name);

  // The value: a big number and its unit, or one line when there is no number (a follow, a first sub, a reward).
  let big = "";
  let unit = "";
  switch (a.type) {
    case "follow":
      unit = w("overlay.follow.sub");
      break;
    case "sub":
      if (n > 1) [big, unit] = [num(n), w("overlay.sub.unit")];
      else unit = w("overlay.sub.joined");
      break;
    case "gift":
      [big, unit] = [num(n), w(n === 1 ? "overlay.gift.unit1" : "overlay.gift.unit")];
      break;
    case "kicks":
      [big, unit] = [num(n), w("overlay.kicks.unit")];
      break;
    case "raid":
      if (n > 0) [big, unit] = [num(n), w(n === 1 ? "overlay.raid.unit1" : "overlay.raid.unit")];
      else unit = w("overlay.raid.sub");
      break;
    case "reward":
      unit = a.title ?? "";
      break;
    case "donation":
      big = a.title ?? num(n);
      break;
  }
  if (big || unit) {
    // A number sits at the card's right beside the name, so the card stays a wide, short strip; a line of words stays under the name.
    const v = el("div", big ? "kh-v" : "kh-v words");
    if (big) {
      const b = el("span", `kh-big${big.length > 10 ? " l3" : big.length > 8 ? " l2" : big.length > 6 ? " l1" : ""}`);
      if (d?.alerts.countUp !== false) countUp(b, big);
      else b.textContent = big;
      v.append(b);
    }
    if (unit) {
      // A reward's own name is the streamer's text; every other unit is one of StreamCamels' words.
      const u = el("span", big ? "kh-unit" : "kh-line", unit);
      v.append(a.type === "reward" ? caps(u, cfg?.lang) : capsWord(u));
    }
    plate.append(v);
  }
  const msg = a.message ?? (a.type === "donation" && a.source ? w("overlay.donation.via", { source: a.source }) : "");
  if (look.line) {
    const box = el("div", "kh-msg");
    box.append(...fillWords(look.line, a, words(a).amount));
    plate.append(box);
  } else if (msg) {
    const box = el("div", `kh-msg${msg.length > 70 ? " long" : ""}`);
    plate.append(a.message ? quoted(box, a.message) : Object.assign(box, { textContent: msg }));
  }
  if (look.media && look.media.place !== "screen") {
    const top = el("div", "al-media kh-media");
    top.append(media(look.media.file, look, ""));
    wrap.append(top);
  }
  card.append(fx, el("div", "kh-sh"), plate);

  if (art) {
    const pose = size === "big" ? "pose-don3" : size === "medium" ? "pose-don2" : POSE[a.type];
    const box = el("div", "kh-art");
    const fig = el("div", "kh-fig");
    if (a.type === "raid") {
      // Three red copies running behind him: the caravan he brings.
      for (const i of [3, 2, 1]) {
        const g = picture(pose, "kh-ghost");
        g.style.setProperty("--i", String(i));
        g.style.setProperty("--o", (0.62 - i * 0.15).toFixed(2));
        fig.append(g);
      }
    }
    fig.append(picture(pose));
    if (a.type === "kicks" && effects) fig.append(picture("kick-coin.svg", "kh-coin"));
    box.append(fig);
    card.append(box);
  }
  if (effects) {
    if (a.type === "gift") rain(fx, Math.min(14, Math.max(4, n)), () => picture("giftbox", "box"), { x0: 330, span: 620, noflip: true, rot: 24 });
    if (size === "medium" || size === "big") {
      const lira = (cfg?.currency ?? "") === "TRY";
      const make = (i: number) => (lira ? picture(NOTES[i % 4]!, "note") : el("span", "gold"));
      if (size === "medium") rain(fx, 6, make, { spread: 2.4 });
      else rain(fx, 34, make, { x0: -120, span: 1500, spread: 2.6, fall: 640 });
    }
  }
  wrap.append(card);
  return wrap;
}

let cfg: OverlayConfig | undefined;
const queue: Alert[] = [];
let current: { el: HTMLElement; screen: HTMLElement | null; look: Look; timer: ReturnType<typeof setTimeout> } | undefined;
const stage = document.getElementById("stage") as HTMLElement;

function next(): void {
  if (current || !cfg || !queue.length) return;
  const a = queue.shift() as Alert;
  const look = lookFor(a, design()?.alerts.kinds, cfg.bigFrom ?? 0);
  // A big donation stays a little longer, unless its tier says how long.
  const seconds = look.seconds ?? cfg.alertSeconds + (a.big ? 3 : 0);
  stageLook(look);
  const card = design()?.look === "kaharamamm" ? kaharamamm(a, look) : controlRoom(a, seconds, look);
  paint(card, look);
  let screen: HTMLElement | null = null;
  if (look.media?.place === "screen") {
    screen = el("div", "al-screen");
    screen.append(media(look.media.file, look, ""));
    stage.append(screen);
  }
  stage.append(card);
  playSound(a.type, cfg, a.big, look);
  // The place editor keeps its sample on screen to be dragged.
  current = { el: card, screen, look, timer: setTimeout(finish, hold ? 2_147_000_000 : seconds * 1000) };
}

function finish(): void {
  // Once: a skip while the card is already leaving (its own timer ran out) must not end the next card early or start two.
  if (!current || current.el.classList.contains("out")) return;
  const shown = current;
  clearTimeout(shown.timer);
  shown.el.classList.add("out");
  shown.screen?.classList.add("out");
  setTimeout(() => {
    shown.el.remove();
    shown.screen?.remove();
    if (current === shown) {
      current = undefined;
      stageLook(null);
    }
    setTimeout(next, 400);
  }, motionMs().out);
}

/** Messages read aloud for the "CamelBot okusun" reward, one after another. */
const speech: string[] = [];
let speaking: HTMLAudioElement | null = null;
function speakNext(): void {
  if (speaking) return;
  const url = speech.shift();
  if (!url) return;
  const a = new Audio(url);
  speaking = a;
  a.volume = cfg?.volume ?? 0.7;
  const done = () => {
    if (speaking !== a) return;
    speaking = null;
    speakNext();
  };
  a.onended = done;
  a.onerror = done;
  void a.play().catch(done);
}
/** The King's "!stop tts" or the panel's Skip: the current message stops, the next one plays. */
function skipSpeech(): void {
  const a = speaking;
  if (!a) return;
  a.pause();
  speaking = null;
  speakNext();
}

/**
 * CamelBot's sounds and videos (!efekt, !video, their rewards, paid ones) and the shared YouTube links the King
 * approved: CamelBot sends one at a time and waits for "ended". A video fills the screen under the alerts, so an alert
 * that comes meanwhile still shows.
 */
let effect: { playId: number; stop: () => void } | null = null;
function playEffect(s: SoundCue): void {
  stopEffect(null);
  if (s.kind === "link") return playLink(s);
  let media: HTMLMediaElement;
  if (s.kind === "video") {
    const v = document.createElement("video");
    v.className = "clip-video";
    v.playsInline = true;
    v.src = s.url;
    document.body.insertBefore(v, stage);
    media = v;
  } else media = new Audio(s.url);
  media.volume = Math.min(1, Math.max(0, s.volume));
  const mine = {
    playId: s.playId,
    stop: () => {
      media.onended = media.onerror = media.onplaying = null;
      media.pause();
      removeVideo(media);
    },
  };
  effect = mine;
  let reported = false;
  const end = (event: "ended" | "error") => {
    if (reported) return;
    reported = true;
    if (effect === mine) effect = null;
    removeVideo(media);
    reportSound(event, s.playId);
  };
  media.onplaying = () => {
    media.classList.add("on");
    reportSound("started", s.playId);
  };
  media.onended = () => end("ended");
  media.onerror = () => end("error");
  void media.play().catch(() => end("error"));
}
/** A video fades out, then leaves the page. */
function removeVideo(media: HTMLMediaElement): void {
  if (!(media instanceof HTMLVideoElement)) return;
  media.classList.remove("on");
  setTimeout(() => {
    media.removeAttribute("src");
    media.load();
    media.remove();
  }, 200);
}
/**
 * A shared YouTube link, full screen from where it was linked to its end (YouTube stops it there). It counts as
 * started once YouTube says it plays, so a video that never starts is given back.
 */
function playLink(s: Extract<SoundCue, { kind: "link" }>): void {
  // The picture keeps its shape (a Short stays tall) and the stream shows around it, as with CamelBot's own videos.
  const box = el("div", "clip-video clip-link");
  const frame = el("div", "clip-frame");
  const a = s.aspect && s.aspect > 0.2 && s.aspect < 5 ? s.aspect : 16 / 9;
  frame.style.width = `min(100vw, ${(100 * a).toFixed(3)}vh)`;
  frame.style.height = `min(100vh, ${(100 / a).toFixed(3)}vw)`;
  const slot = el("div");
  frame.append(slot);
  box.append(frame);
  document.body.insertBefore(box, stage);
  let player: YtPlayer | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  let over = false;
  const close = () => {
    over = true;
    clearTimeout(timer);
    box.classList.remove("on");
    setTimeout(() => {
      try {
        player?.destroy();
      } catch {
        /* already gone */
      }
      box.remove();
    }, 200);
  };
  const mine = { playId: s.playId, stop: close };
  effect = mine;
  const end = (event: "ended" | "error") => {
    if (over) return;
    close();
    if (effect === mine) effect = null;
    reportSound(event, s.playId);
  };
  loadYouTube().then(
    (YT) => {
      if (over) return;
      player = new YT.Player(slot, {
        width: "100%",
        height: "100%",
        videoId: s.videoId,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0, start: Math.floor(s.start), end: Math.ceil(s.end) },
        events: {
          onReady: () => {
            // Stopped while it loaded: it must not start now.
            if (over) return;
            player?.setVolume(Math.round(Math.min(1, Math.max(0, s.volume)) * 100));
            player?.playVideo();
          },
          onStateChange: (e) => {
            if (over) return;
            if (e.data === YT_PLAYING && !started) {
              started = true;
              try {
                player?.unloadModule?.("captions");
                player?.unloadModule?.("cc");
              } catch {
                /* no captions */
              }
              box.classList.add("on");
              reportSound("started", s.playId);
              // YouTube stops at the end by itself; this is in case it never says so.
              timer = setTimeout(() => end("ended"), (s.end - s.start) * 1000 + 1500);
            } else if (e.data === YT_ENDED) end("ended");
          },
          onError: () => end("error"),
        },
      });
    },
    () => end("error"),
  );
}
function stopEffect(playId: number | null): void {
  if (!effect || (playId !== null && effect.playId !== playId)) return;
  effect.stop();
  effect = null;
}
// The panel's preview (?preview=1) shows the cards only: viewers' sounds, videos and read-aloud play in OBS's copy,
// and CamelBot must not count the panel as the player (a paid sound "played" where only the streamer hears it).
const preview = new URLSearchParams(location.search).has("preview");
// The panel's place editor (?preview=1&hold=1): its sample stays until the next one.
const hold = preview && new URLSearchParams(location.search).has("hold");
if (hold) document.documentElement.classList.add("sc-hold");
// CamelBot plays sounds only while this page says it is open.
if (!preview) {
  reportSound("ready");
  setInterval(() => reportSound("ready"), 10_000);
}

// The panel's alerts editor plays its samples in its own preview, and clears it to play a changed one at once.
if (preview)
  window.addEventListener("message", (e: MessageEvent<{ scAlert?: Alert; scClear?: boolean; scSpot?: AlertSpot | null }>) => {
    if (e.origin !== location.origin || !e.data) return;
    if ("scSpot" in e.data) {
      // null: back to the saved spot.
      spotDraft = e.data.scSpot ?? undefined;
      stageLook(current?.look ?? null);
    }
    if (e.data.scClear) {
      queue.length = 0;
      if (current) {
        clearTimeout(current.timer);
        current.el.remove();
        current.screen?.remove();
        current = undefined;
        stageLook(null);
      }
    }
    if (e.data.scAlert) {
      queue.push(e.data.scAlert);
      next();
    }
  });

connect({
  settings: (c) => {
    cfg = c;
    // A new design mid-card puts the page back to its own place and motion: the card keeps its tier's.
    if (current) stageLook(current.look);
    next();
  },
  alert: (a) => {
    queue.push(a);
    next();
  },
  skip: finish,
  ...(preview
    ? {}
    : {
        tts: (t: { url: string }) => {
          speech.push(t.url);
          speakNext();
        },
        ttsSkip: skipSpeech,
        sound: playEffect,
        soundStop: (s: { playId: number | null }) => stopEffect(s.playId),
      }),
});
