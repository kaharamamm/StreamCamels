import { z } from "zod";

/**
 * Overlay designs (owner, 12 Dec 2026: "we are gonna let them customize everything and gave them default designs +
 * mine specific design + whatever they design"). A design sets the colours, fonts, shapes, where and how alerts
 * appear, and the words on every overlay page. StreamCamels ships its own; the streamer makes as many as they like
 * (copying any design to start) and picks one. Sounds stay per alert kind, apart from the design.
 */
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "A colour like #53fc18");

export const FONTS = ["inter", "space-grotesk", "jetbrains-mono", "montserrat", "poppins", "rubik", "bebas-neue", "barlow", "barlow-semi-condensed"] as const;
/** How an alert card is built: Control Room (an icon tile and lines) or Kaharamamm (the mascot in a pose for each alert,
 *  the value big, a hard shadow in the main colour; the owner's Iron logo design, 12-13 Dec 2026). */
export const LOOKS = ["control-room", "kaharamamm"] as const;
/** What the scene screens stand on: StreamCamels' plain layout, or the noir streamer room at night (the owner's
 *  painted room with the live chat on its monitor, 13 Dec 2026). */
export const SCENE_ROOMS = ["plain", "noir"] as const;
export const ALERT_PLACES = ["top", "top-left", "top-right", "center", "bottom", "bottom-left", "bottom-right"] as const;
/** How an alert comes in and leaves; the last six came with the owner's Iron logo designs (12 Dec 2026). */
export const ALERT_MOTIONS = ["drop", "pop", "slide", "fade", "slam", "shutter", "slice", "clank", "stamp", "build"] as const;

export const designSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(40),
  look: z.enum(LOOKS).default("control-room"),
  /** The scene screens' room (Starting soon, Be right back, Ending). */
  scene: z.enum(SCENE_ROOMS).default("plain"),
  colors: z
    .object({
      /** Live, new, done: tiles, labels, bars (Kick green). */
      accent: color.default("#53fc18"),
      /** Text and icons on the accent. */
      onAccent: color.default("#061a02"),
      /** Numbers, money alerts and CamelBot's own lines (amber). */
      money: color.default("#f5b53d"),
      onMoney: color.default("#241703"),
      /** Cards and the scene screens' ground. */
      card: color.default("#0d0f12"),
      cardOpacity: z.number().min(0).max(1).default(0.94),
      text: color.default("#e6eaf0"),
      muted: color.default("#97a1ae"),
      line: color.default("#2f3540"),
    })
    .prefault({}),
  fonts: z
    .object({
      text: z.enum(FONTS).default("inter"),
      /** Countdowns, big amounts, goal numbers. */
      numbers: z.enum(FONTS).default("space-grotesk"),
      /** The small labels (NEW FOLLOWER, NOW PLAYING). */
      labels: z.enum(FONTS).default("jetbrains-mono"),
    })
    .prefault({}),
  /** Corner rounding of cards, in px. */
  radius: z.number().int().min(0).max(32).default(12),
  /** Card outline, in px (0: none). */
  border: z.number().int().min(0).max(6).default(1),
  alerts: z
    .object({
      place: z.enum(ALERT_PLACES).default("top"),
      /** 0.6 to 1.6 times the normal size. */
      size: z.number().min(0.6).max(1.6).default(1),
      motion: z.enum(ALERT_MOTIONS).default("drop"),
      label: z.boolean().default(true),
      icon: z.boolean().default(true),
      countUp: z.boolean().default(true),
      /** Kaharamamm look: gift boxes, lira notes and the Kick coin around the card. */
      effects: z.boolean().default(true),
    })
    .prefault({}),
  /** Overlay words that replace the chat-language ones (overlay.* keys, {n} and the like kept). */
  words: z.record(z.string().regex(/^overlay\.[a-zA-Z.]+$/), z.string().trim().max(120)).default({}),
});
export type Design = z.infer<typeof designSchema>;

/** StreamCamels' own design: the approved Control Room look (12 Dec 2026). */
export const DEFAULT_DESIGN: Design = designSchema.parse({ id: "streamcamels", name: "StreamCamels" });

/** The owner's own design (Iron logo, 12-13 Dec 2026): Kaharamamm alerts in the studio's colours, built in. */
export const KAHARAMAMM_DESIGN: Design = designSchema.parse({
  id: "kaharamamm",
  name: "Kaharamamm",
  look: "kaharamamm",
  scene: "noir",
  colors: { accent: "#e4322b", onAccent: "#f4f2ec", money: "#f2b73a", onMoney: "#0f0f0f", card: "#0f0f0f", cardOpacity: 1, text: "#f4f2ec", muted: "#a6a6a0", line: "#2c2c2c" },
  fonts: { text: "barlow", numbers: "barlow-semi-condensed", labels: "barlow-semi-condensed" },
  radius: 0,
  border: 0,
  alerts: { motion: "build" },
});

/** The designs that come with StreamCamels; they cannot be changed, only copied. */
export const BUILTIN_DESIGNS: readonly Design[] = [DEFAULT_DESIGN, KAHARAMAMM_DESIGN];

/** The design in use: the one picked, else StreamCamels' own. */
export function activeDesign(pick: string, own: readonly Design[]): Design {
  return BUILTIN_DESIGNS.find((d) => d.id === pick) ?? own.find((d) => d.id === pick) ?? DEFAULT_DESIGN;
}
