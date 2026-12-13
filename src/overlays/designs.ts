import { z } from "zod";

/**
 * Overlay designs (owner, 12 Dec 2026: "we are gonna let them customize everything and gave them default designs +
 * mine specific design + whatever they design"). A design sets the colours, fonts, shapes, where and how alerts
 * appear, and the words on every overlay page. StreamCamels ships its own; the streamer makes as many as they like
 * (copying any design to start) and picks one. Sounds stay per alert kind, apart from the design.
 */
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "A colour like #53fc18");

export const FONTS = ["inter", "space-grotesk", "jetbrains-mono", "montserrat", "poppins", "rubik", "bebas-neue"] as const;
export const ALERT_PLACES = ["top", "top-left", "top-right", "center", "bottom", "bottom-left", "bottom-right"] as const;
/** How an alert comes in and leaves; the last six came with the owner's Iron logo designs (12 Dec 2026). */
export const ALERT_MOTIONS = ["drop", "pop", "slide", "fade", "slam", "shutter", "slice", "clank", "stamp", "build"] as const;

export const designSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(40),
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
    })
    .prefault({}),
  /** Overlay words that replace the chat-language ones (overlay.* keys, {n} and the like kept). */
  words: z.record(z.string().regex(/^overlay\.[a-zA-Z.]+$/), z.string().trim().max(120)).default({}),
});
export type Design = z.infer<typeof designSchema>;

/** StreamCamels' own design: the approved Control Room look (12 Dec 2026). */
export const DEFAULT_DESIGN: Design = designSchema.parse({ id: "streamcamels", name: "StreamCamels" });

/** The designs that come with StreamCamels; they cannot be changed, only copied. */
export const BUILTIN_DESIGNS: readonly Design[] = [DEFAULT_DESIGN];

/** The design in use: the one picked, else StreamCamels' own. */
export function activeDesign(pick: string, own: readonly Design[]): Design {
  return BUILTIN_DESIGNS.find((d) => d.id === pick) ?? own.find((d) => d.id === pick) ?? DEFAULT_DESIGN;
}
