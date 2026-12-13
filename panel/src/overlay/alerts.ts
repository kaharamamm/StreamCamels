import "./fonts";
import "./overlay.css";
import { design, connect, el, icon, loadYouTube, playSound, reportSound, say, YT_ENDED, YT_PLAYING, type Alert, type OverlayConfig, type SoundCue, type YtPlayer } from "./common";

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
      return { verb: w("overlay.gift.verb"), amount: w("overlay.gift.amount", { n }), sub: w("overlay.gift.sub") };
    case "kicks":
      return { verb: w("overlay.kicks.verb"), amount: w("overlay.kicks.amount", { n: num(n) }), sub: a.message ? `“${a.message}”` : "" };
    case "raid":
      return { verb: w("overlay.raid.verb"), amount: n ? w("overlay.raid.amount", { n }) : "", sub: w("overlay.raid.sub") };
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

/**
 * Counts the number in an amount up from 0 as the card lands ("500 KICK", "10 subs", "₺1.500"), keeping the text
 * around it and its thousands mark. Amounts with decimals ($5.50) show as they are.
 */
function countUp(node: HTMLElement, text: string): void {
  const m = /\d{1,3}(?:([.,\u00a0 ])\d{3})+(?![.,]?\d)|\d+(?![.,]\d)/.exec(text);
  const target = m ? Number(m[0].replace(/\D/g, "")) : 0;
  if (!m || target < 2) {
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
  const m = design()?.alerts.motion;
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

function controlRoom(a: Alert, seconds: number): HTMLElement {
  const w = words(a);
  const big = Boolean(a.big);
  const card = el("div", `alert cr ${a.type}${MONEY.has(a.type) ? " money" : ""}${big ? " big" : ""}`);
  if (big) card.append(el("div", "cr-top"));
  const body = el("div", "cr-body");
  const tile = el("span", "cr-icon");
  tile.append(icon(a.type, big ? 50 : 34));
  const text = el("div", "cr-text");
  text.append(el("span", "cr-label", say(cfg, big ? "overlay.donation.big" : `overlay.${a.type}.label`)));
  const line = el("div", "cr-line");
  line.append(el("b", "", a.who), " ", el("span", "verb", w.verb));
  text.append(line);
  if (w.amount) {
    const amt = el("span", big ? "cr-big-amt" : "amt");
    if (design()?.alerts.countUp !== false) countUp(amt, w.amount);
    else amt.textContent = w.amount;
    if (big) text.append(amt);
    else line.append(" ", amt);
  }
  if (w.sub) text.append(el("div", `cr-sub${a.message ? " quote" : ""}`, w.sub));
  body.append(tile, text);
  const bar = el("div", "cr-bar");
  const fill = el("span");
  fill.style.animationDuration = `${seconds}s`;
  bar.append(fill);
  card.append(body, bar);
  return card;
}

let cfg: OverlayConfig | undefined;
const queue: Alert[] = [];
let current: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | undefined;
const stage = document.getElementById("stage") as HTMLElement;

function next(): void {
  if (current || !cfg || !queue.length) return;
  const a = queue.shift() as Alert;
  // A big donation stays a little longer.
  const seconds = cfg.alertSeconds + (a.big ? 3 : 0);
  const card = controlRoom(a, seconds);
  stage.append(card);
  playSound(a.type, cfg, a.big);
  current = { el: card, timer: setTimeout(finish, seconds * 1000) };
}

function finish(): void {
  // Once: a skip while the card is already leaving (its own timer ran out) must not end the next card early or start two.
  if (!current || current.el.classList.contains("out")) return;
  const shown = current;
  clearTimeout(shown.timer);
  shown.el.classList.add("out");
  setTimeout(() => {
    shown.el.remove();
    if (current === shown) current = undefined;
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
            player?.setVolume(Math.round(Math.min(1, Math.max(0, s.volume)) * 100));
            player?.playVideo();
          },
          onStateChange: (e) => {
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
// CamelBot plays sounds only while this page says it is open.
reportSound("ready");
setInterval(() => reportSound("ready"), 10_000);

connect({
  settings: (c) => {
    cfg = c;
    next();
  },
  tts: (t) => {
    speech.push(t.url);
    speakNext();
  },
  ttsSkip: skipSpeech,
  alert: (a) => {
    queue.push(a);
    next();
  },
  skip: finish,
  sound: playEffect,
  soundStop: (s) => stopEffect(s.playId),
});
