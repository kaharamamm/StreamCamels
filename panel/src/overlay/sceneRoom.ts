import { capsWord, el, messageNodes, type ChatLine } from "./common";

/*
 * The noir room behind the scene screens (owner, 13 Dec 2026: the room laid out in Blender, painted over in the noir
 * style, "they all look good now"). The painting is 1920×1080; everything that moves sits on it at the painting's own
 * positions: the stars and a shooting star in the sky, windows across the street switching their lights off and on,
 * the PC's lights cycling colour, the string lights twinkling, the live chat on the monitor and the stream's numbers
 * on the second screen. Pictures: the owner's design pack, /design-pack/scene-art/noir (src/overlays/designPack.ts;
 * from the studio library, StreamCamels-Noir-Scenes).
 */
export type RoomKind = "starting" | "brb" | "ending";
export interface RoomStat {
  name: string;
  value: string;
  tone?: "" | "amber" | "green";
  /** The live-for clock, moved on every second. */
  live?: boolean;
}
export interface RoomSupporter {
  who: string;
  what: string;
  money: boolean;
}

type Pt = [number, number];
// From the room's camera (noir-*.json in the library): the two screens' corners, clockwise from the top left.
const SCREEN: Pt[] = [[875.8, 504.7], [1067.1, 502.7], [1067.2, 614.2], [875.9, 619.3]];
const SCREEN2: Pt[] = [[681.9, 504.6], [865.1, 505.6], [865.2, 619.3], [682.0, 632.5]];
// Lit windows across the street [x, y, w, h]; each goes dark now and then.
const WINDOWS: Array<[number, number, number, number]> = [[1076, 387, 8, 12], [894, 396, 14, 28], [746, 400, 17, 36], [1009, 403, 10, 22], [1060, 413, 10, 13], [849, 438, 16, 26], [696, 449, 14, 32], [1009, 466, 10, 22], [1076, 469, 8, 13], [1009, 370, 11, 24], [945, 378, 14, 15]];
// Shooting star lines inside the visible sky [x, y, angle, length].
const PATHS: Array<[number, number, number, number]> = [[842, 203, 24.7, 147], [818, 188, -13.6, 204], [816, 183, 20.9, 186], [874, 195, 20.8, 155], [910, 175, 12.5, 158], [825, 166, 13.5, 160], [811, 185, -14.6, 151], [814, 168, 18.7, 228], [808, 171, -17.1, 219], [802, 187, -28.7, 202]];
// The painted stars [x, y, brightness].
const STARS: Array<[number, number, number]> = [[715.8, 142.4, 5], [727.3, 164.4, 56], [772, 163.5, 2], [889.7, 166.3, 3], [868.5, 171, 2], [820, 173.7, 7], [776.8, 178.4, 5], [751.2, 181.2, 6], [950.5, 181, 6], [847.6, 187.3, 27], [877.5, 184.5, 4], [715.1, 192.7, 15], [945.9, 196.8, 22], [1068.5, 202.5, 4], [875.3, 205.3, 3], [1016.9, 213.9, 54], [973.5, 213.5, 4], [839.7, 216.9, 11], [1051.7, 218.3, 3], [947.7, 228, 24], [857.9, 232.6, 13], [889.8, 231.6, 5], [981.5, 234.5, 12], [1056.3, 237.7, 3], [858.7, 241.7, 3], [876.7, 241.7, 3], [1006, 243.5, 2], [1002.7, 244.7, 3], [1073.6, 247.9, 7], [994.7, 251.7, 3], [1018, 253, 5], [956.5, 256.5, 12], [937, 257, 5], [1066, 271, 5], [853.8, 283.5, 11], [880.5, 287.5, 4], [893.5, 288.5, 4], [964.5, 293.5, 4], [954.5, 307.3, 19], [861.9, 310.8, 32], [877.5, 336.5, 14], [808.5, 336.5, 4], [850.9, 339.8, 23], [773, 347.5, 2], [793.5, 351, 2], [1024, 306, 6], [825, 369, 9], [750, 354, 9], [988, 189, 4], [931, 287, 2], [853, 366, 4], [830, 328, 6], [818, 410, 2], [931, 332, 4], [752, 141, 3], [798, 151, 6], [1033, 231, 2], [996, 290, 3], [893, 315, 4], [1067, 301, 2], [1042, 198, 3], [837, 392, 6], [838, 157, 6], [802, 378, 9], [858, 402, 9], [897, 200, 2], [989, 313, 9], [1013, 192, 2], [1031, 271, 3]];
// The string light bulbs on the shelf.
const BULBS: Pt[] = [[1584.8, 233.5], [1591.6, 229.8], [1595.6, 244], [1596.1, 253.3], [1596.2, 259.8], [1337.4, 276.4], [1326.2, 270.5], [1584.2, 272.3], [1588, 269], [1721, 270], [1667.5, 275], [1647, 277], [1329.8, 281.2], [1659.9, 286.1], [1701.5, 282], [1333.8, 287], [1326.4, 291], [1606.3, 290.9], [1774.8, 294.2], [1324.2, 297.7], [1584.5, 293], [1447, 296], [1541, 297], [1551, 296], [1491.4, 301.3], [1631.1, 306.8], [1438.5, 305], [1664.1, 312.2], [1738.6, 311.5], [1350.9, 314], [1530.7, 316.5], [1414.5, 321.1], [1699.8, 320.3], [1347.4, 320.6], [1501, 322.5], [1596.3, 324.9], [1562.3, 327.1], [1751.8, 356.8], [1440.1, 335.1], [1738.4, 356.4], [1471.3, 337.6], [1556, 356]];

/** A box of w×h px mapped onto four corners in the painting (the screens are seen at an angle). */
function quad(q: Pt[], w: number, h: number): string {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q as [Pt, Pt, Pt, Pt];
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, k = (dx1 * sy - sx * dy1) / det;
  const a = x1 - x0 + g * x1, b = x3 - x0 + k * x3, d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
  return `width:${w}px;height:${h}px;transform:matrix3d(${[a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1].map((v) => +v.toFixed(6)).join(",")})`;
}

const NAME_COLOURS = ["#8fd1ff", "#9be38f", "#ffc46b", "#d3a6ff", "#ff9fb3"];
function nameColour(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) | 0;
  return NAME_COLOURS[Math.abs(h) % NAME_COLOURS.length]!;
}
const EASE = "cubic-bezier(.2,.7,.2,1)";

export class NoirRoom {
  readonly node = el("div", "nr");
  readonly title = el("div", "nr-title");
  readonly count = el("div", "nr-count");
  readonly sub = el("div", "nr-sub");
  readonly bottom = el("div", "nr-np");
  private readonly canvas = el("div", "nr-cv");
  private readonly room = el("div", "nr-room");
  private readonly screens = el("div", "nr-scrs");
  private readonly offs = el("div", "nr-offs");
  private readonly pcs = el("div", "nr-pcs");
  private readonly bulbs = el("div", "nr-bls");
  private readonly blk = el("div", "nr-blk");
  private readonly mon: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly glow = el("i", "nr-glow");
  private readonly shoot = el("i", "nr-shoot");
  private live: HTMLElement | null = null;
  private lastLine: number | string | null = null;
  private shooting = 0;
  private path = 0;

  constructor(private readonly kind: RoomKind) {
    const art = (f: string) => `/design-pack/scene-art/noir/${f}`;
    const mask = (f: string) => `-webkit-mask-image:url(${art(f)});mask-image:url(${art(f)})`;
    const base = el("img", "nr-lay") as HTMLImageElement;
    base.src = art(`${kind}.jpg`);
    base.alt = "";
    const sky = el("div", "nr-sky");
    sky.setAttribute("style", mask("sky.png"));
    sky.innerHTML = STARS.map(([x, y, a], i) => `<i class="nr-st${a > 26 ? " big" : ""}" style="left:${x}px;top:${y}px;--s:${Math.min(18, 5 + a * 0.32)}px;--t:${(2.2 + ((i * 0.61) % 3.4)).toFixed(2)}s;--d:${(-((i * 0.83) % 5)).toFixed(2)}s"><b></b></i>`).join("");
    sky.append(this.shoot);
    const windows = el("div");
    windows.innerHTML = WINDOWS.map(([x, y, w, h], i) => `<i class="nr-wl" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:url(${art(`${kind}-off.png`)}) ${-x}px ${-y}px/1920px 1080px no-repeat;--t:${(16 + ((i * 7.3) % 22)).toFixed(1)}s;--d:${(-((i * 5.1) % 30)).toFixed(1)}s"></i>`).join("");
    this.mon = el("div", `nr-slot ${kind === "ending" ? "nr-sup" : "nr-chat"}`);
    this.mon.setAttribute("style", quad(SCREEN, 300, 178));
    this.stats = el("div", "nr-slot nr-stats");
    this.stats.setAttribute("style", quad(SCREEN2, 280, 196));
    const sw = SCREEN[1]![0] - SCREEN[0]![0];
    this.glow.setAttribute("style", `left:${SCREEN[0]![0] - 160}px;top:${SCREEN[0]![1] - 120}px;width:${sw + 320}px;height:${SCREEN[3]![1] - SCREEN[0]![1] + 240}px`);
    this.screens.append(this.mon, this.stats, this.glow);
    const off1 = el("div", "nr-slot");
    off1.setAttribute("style", quad(SCREEN, 300, 178));
    const off2 = el("div", "nr-slot");
    off2.setAttribute("style", quad(SCREEN2, 280, 196));
    this.offs.append(off1, off2);
    // The PC's lights: the painting tinted by the light colour, added where the PC shines.
    const tint = el("div", "nr-pct");
    tint.setAttribute("style", mask(`${kind}-pc.png`));
    const lit = el("div", "nr-lay nr-pcl");
    lit.setAttribute("style", mask(`${kind}-pc.png`));
    const litImg = el("img") as HTMLImageElement;
    litImg.src = art(`${kind}.jpg`);
    litImg.alt = "";
    lit.append(litImg, el("i"));
    this.pcs.append(tint, lit);
    this.bulbs.innerHTML = BULBS.map(([x, y], i) => `<i class="nr-bl" style="left:${x}px;top:${y}px;--t:${(1.8 + ((i * 0.47) % 1.9)).toFixed(2)}s;--d:${(-((i * 0.59) % 2)).toFixed(2)}s"></i>`).join("");
    this.room.append(base, sky, windows, this.screens, this.offs, this.pcs, this.bulbs);
    const txt = el("div", "nr-txt");
    txt.append(this.title, this.count, this.sub, this.bottom);
    this.canvas.append(this.room, txt, this.blk);
    this.node.append(this.canvas);
    this.node.classList.add(`nr-${kind}`);
    const fit = () => (this.canvas.style.transform = `scale(${Math.min(innerWidth / 1920, innerHeight / 1080)})`);
    addEventListener("resize", fit);
    fit();
  }

  /** Shown or not (the design's room); the shooting stars only fly while it is. */
  show(on: boolean): void {
    this.node.hidden = !on;
    clearTimeout(this.shooting);
    if (on) this.shooting = window.setTimeout(() => this.fly(), 2500);
  }

  private fly(): void {
    const [x, y, a0, len] = PATHS[(this.path++ * 7) % PATHS.length]!;
    const ang = Math.abs(a0), dir = a0 < 0 ? -1 : 1;
    const dx = Math.cos((ang * Math.PI) / 180) * len * dir, dy = Math.sin((ang * Math.PI) / 180) * len;
    const off = dir < 0 ? 0 : -170, rot = dir < 0 ? -ang : ang;
    this.shoot.style.transformOrigin = dir < 0 ? "0 50%" : "100% 50%";
    this.shoot.style.background = `linear-gradient(${dir < 0 ? 270 : 90}deg,rgba(255,250,235,0),#fffaf0)`;
    this.shoot.animate([{ opacity: 0, transform: `translate(${x + off}px,${y}px) rotate(${rot}deg)` }, { opacity: 1, offset: 0.15 }, { opacity: 0, transform: `translate(${x + off + dx}px,${y + dy}px) rotate(${rot}deg)` }], { duration: 900, easing: "ease-in" });
    this.shooting = window.setTimeout(() => this.fly(), 6000 + Math.random() * 6000);
  }

  /** The live chat on the monitor (the last few lines); a new line makes the screen flicker a little. */
  setChat(lines: ChatLine[], empty = ""): void {
    if (this.kind === "ending") this.mon.className = "nr-slot nr-chat";
    if (!lines.length && empty) {
      this.mon.replaceChildren(el("div", "nr-msg nr-empty", empty));
      this.lastLine = null;
      return;
    }
    this.mon.replaceChildren(
      ...lines.slice(-6).map((l) => {
        const row = el("div", `nr-msg${l.bot ? " bot" : ""}`);
        const who = el("span", "nr-who", l.username);
        if (!l.bot) who.style.color = nameColour(l.username);
        row.append(who, ...messageNodes(l.content));
        return row;
      }),
    );
    const last = lines[lines.length - 1]?.id ?? null;
    if (last !== this.lastLine && this.lastLine !== null) {
      this.glow.classList.remove("flash");
      void this.glow.offsetWidth;
      this.glow.classList.add("flash");
    }
    this.lastLine = last;
  }

  /** The Ending screen's monitor: the day's supporters. */
  setSupporters(title: string, people: RoomSupporter[]): void {
    this.mon.className = "nr-slot nr-sup";
    const rows = people.slice(0, 5).map((p) => {
      const row = el("div", "nr-p");
      row.append(el("b", "", p.who), el("span", p.money ? "nr-a" : "", p.what));
      return row;
    });
    this.mon.replaceChildren(capsWord(el("div", "nr-k", title)), ...rows);
  }

  /** The second screen: up to three numbers. */
  setStats(items: RoomStat[]): void {
    this.live = null;
    this.stats.replaceChildren(
      ...items.slice(0, 3).map((s) => {
        const box = el("div");
        const v = el("div", `nr-v${s.tone ? ` ${s.tone}` : ""}`, s.value);
        if (s.live) this.live = v;
        box.append(capsWord(el("div", "nr-k", s.name)), v);
        return box;
      }),
    );
  }

  setLive(text: string): void {
    if (this.live) this.live.textContent = text;
  }

  private texts(): HTMLElement[] {
    return [this.title, this.count, this.sub, this.bottom].filter((t) => !t.hidden);
  }

  /** Comes in from black: the room settles, the screens flicker on, the PC and string lights come up, the words slide in. */
  intro(): void {
    this.reset();
    this.blk.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1200, easing: "ease-in-out", fill: "both" });
    this.room.animate([{ transform: "scale(1.05)" }, { transform: "scale(1)" }], { duration: 2400, easing: EASE, fill: "both" });
    this.offs.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0, offset: 0.36 }, { opacity: 0.85, offset: 0.42 }, { opacity: 0, offset: 0.52 }, { opacity: 0 }], { duration: 1500, fill: "both" });
    this.screens.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 0.9, offset: 0.36 }, { opacity: 0.15, offset: 0.42 }, { opacity: 1, offset: 0.52 }, { opacity: 1 }], { duration: 1500, fill: "both" });
    this.pcs.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1200, delay: 600, easing: "ease-out", fill: "both" });
    this.bulbs.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 700, delay: 800, fill: "both" });
    this.texts().forEach((t, k) => t.animate([{ clipPath: "inset(-20px 100% -20px 0)", transform: "translateX(-40px)", opacity: 0 }, { opacity: 1, offset: 0.3 }, { clipPath: "inset(-20px -40px -20px -20px)", transform: "none", opacity: 1 }], { duration: 650, delay: 950 + k * 140, easing: EASE, fill: "both" }));
  }

  /** Goes out to black before CamelBot switches scenes: the words slide out, the screens flicker off. */
  outro(): void {
    this.reset();
    this.texts().forEach((t, k) => t.animate([{ clipPath: "inset(-20px -40px -20px -20px)", transform: "none", opacity: 1 }, { opacity: 1, offset: 0.7 }, { clipPath: "inset(-20px 100% -20px 0)", transform: "translateX(-40px)", opacity: 0 }], { duration: 450, delay: k * 70, easing: "ease-in", fill: "both" }));
    this.screens.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0.2, offset: 0.5 }, { opacity: 0.7, offset: 0.56 }, { opacity: 0, offset: 0.64 }, { opacity: 0 }], { duration: 900, fill: "both" });
    this.offs.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 0.8, offset: 0.5 }, { opacity: 0.3, offset: 0.56 }, { opacity: 1, offset: 0.64 }, { opacity: 1 }], { duration: 900, fill: "both" });
    this.room.animate([{ transform: "scale(1)" }, { transform: "scale(1.07)" }], { duration: 1300, easing: "ease-in", fill: "both" });
    this.blk.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 1300, easing: "ease-in", fill: "both" });
  }

  /** Back to the room as it stands (after an outro whose switch failed). */
  reset(): void {
    for (const e of [this.blk, this.room, this.offs, this.screens, this.pcs, this.bulbs, this.title, this.count, this.sub, this.bottom]) for (const a of e.getAnimations()) a.cancel();
  }
}
