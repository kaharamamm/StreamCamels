import type { SecretName } from "./screens/settings/parts";

/** A box on a picture, in the picture's own pixels: left, top, right, bottom. */
export type Box = [number, number, number, number];

/** A screenshot of the site, in panel/public/guides. Personal details and keys are covered with black boxes. */
export interface Shot {
  src: string;
  w: number;
  h: number;
  /** What to press or look at, drawn as green boxes. */
  marks: Box[];
}

/** A value the panel fills in for a Copy button. */
export type CopyValue = "redirectUri" | "webhookUrl" | "modCommand";

export interface GuideStep {
  title: string;
  /** Plain text; **these words** are shown bold (button and menu names). */
  text: string;
  open?: { label: string; url: string };
  copy?: Array<{ label: string; value: CopyValue }>;
  /** The Discord invite link, once the bot is online. */
  invite?: boolean;
  /** The paste box: the guide's keys, or the stream server and key. */
  save?: boolean;
  /** Ticked once the panel knows it is done. */
  doneWhen?: "saved" | "invited" | "moderator";
  /** One picture, or two side by side. */
  shots?: Shot[];
}

export type GuideId = "discord" | "claude" | "elevenlabs" | "gemini" | "groq" | "steam" | "kick-app" | "stream-key" | "mod" | "alerts" | "tiers" | "share-design";

export interface Guide {
  id: GuideId;
  group: "Kick" | "AI and voice" | "Discord" | "Games" | "Overlays";
  title: string;
  site: string;
  minutes: number;
  note?: string;
  /** The keys its paste box saves. */
  keys?: SecretName[];
  /** The paste box saves OBS's stream server and key instead. */
  streamKey?: boolean;
  /** StreamCamels cannot work without it (Help shows "To do" until it is saved). */
  needed?: boolean;
  steps: GuideStep[];
  /** When this guide was last checked, when not GUIDES_CHECKED. */
  checked?: string;
  /** A problem only some people meet, folded shut at the end. */
  trouble?: { title: string; text: string; shots?: Shot[] };
}

/** When the steps and pictures were last checked against the sites. */
export const GUIDES_CHECKED = "8 Dec 2026";

const shot = (src: string, w: number, h: number, ...marks: Box[]): Shot => ({ src: `/guides/${src}.webp`, w, h, marks });

/** The step-by-step guides: everything set up on another site, and StreamCamels' own overlay tools, in Help's order. */
export const GUIDES: Guide[] = [
  {
    id: "kick-app",
    group: "Kick",
    title: "Make your Kick app",
    site: "Kick",
    minutes: 5,
    keys: ["kickClientId", "kickClientSecret"],
    needed: true,
    steps: [
      {
        title: "Turn on two-factor authentication",
        text: "Kick shows its Developer tab only with it on. In **Settings** → **Security** press **Enable 2FA** and confirm with your authenticator app's code. When it is on, Kick shows this:",
        open: { label: "Open Kick security", url: "https://kick.com/settings/security" },
        doneWhen: "saved",
        shots: [shot("kick-1-2fa", 850, 155, [2, 65, 844, 145])],
      },
      {
        title: "Create an app",
        text: "Open **Settings** → **Developer** and press **Create new**.",
        open: { label: "Open Kick developer settings", url: "https://kick.com/settings/developer" },
        doneWhen: "saved",
        shots: [shot("kick-2-developer", 995, 440, [494, 54, 590, 102], [854, 218, 969, 250])],
      },
      {
        title: "Fill it in",
        text: "Any name and description, for example **StreamCamels**. Copy the **Redirect URL** and the **Webhook URL** from here, turn **Enable webhooks** on, tick **every scope**, then press **Create App**.",
        copy: [
          { label: "Redirect URL", value: "redirectUri" },
          { label: "Webhook URL", value: "webhookUrl" },
        ],
        doneWhen: "saved",
        shots: [shot("kick-3-create", 850, 877, [17, 320, 829, 356], [793, 376, 829, 396], [17, 412, 829, 448], [10, 468, 836, 730], [736, 826, 829, 858])],
      },
      {
        title: "Copy the Client ID and Client secret",
        text: "Kick opens your app. Copy the **Client ID** with its copy button, then the **Client Secret** (press **Regenerate** if it is hidden).",
        doneWhen: "saved",
        shots: [shot("kick-4-app", 850, 227, [17, 176, 411, 212], [435, 176, 829, 212])],
      },
      { title: "Paste both into StreamCamels", text: "Paste them here and press **Save**. Keep the secret to yourself.", save: true, doneWhen: "saved" },
    ],
  },
  {
    id: "stream-key",
    group: "Kick",
    title: "Copy your Kick stream key",
    site: "Kick dashboard",
    minutes: 1,
    streamKey: true,
    needed: true,
    steps: [
      {
        title: "Copy the stream URL and key",
        text: "Open your Kick dashboard → **Stream URL & Key** and copy both. Never show the key on stream: anyone with it can stream to your channel.",
        open: { label: "Open Stream URL & Key", url: "https://dashboard.kick.com/channel/stream" },
        doneWhen: "saved",
        shots: [shot("kick-5-streamkey", 980, 275, [8, 58, 248, 106], [290, 70, 966, 114], [290, 212, 964, 256])],
      },
      { title: "Paste them into StreamCamels", text: "Paste them here and press **Save**. CamelBot puts them into OBS for you; OBS must be open.", save: true, doneWhen: "saved" },
    ],
  },
  {
    id: "mod",
    group: "Kick",
    title: "Make CamelBot a moderator",
    site: "Kick",
    minutes: 1,
    note: "Only when CamelBot has its own Kick account. Without one it writes as you, and you may do everything already.",
    steps: [
      {
        title: "Send /mod with its name in your chat",
        text: "Open your channel on kick.com, paste this into the chat box and send it. Chat modes, polls, pins and timeouts need it.",
        open: { label: "Open kick.com", url: "https://kick.com/" },
        copy: [{ label: "Command", value: "modCommand" }],
        doneWhen: "moderator",
        shots: [shot("kick-6-mod", 420, 150, [20, 52, 400, 98])],
      },
    ],
  },
  {
    id: "claude",
    group: "AI and voice",
    title: "Get a Claude API key",
    site: "Claude Console",
    minutes: 4,
    note: "CamelBot's replies are paid per use from credit you buy on Claude Console. AI shows what CamelBot spends.",
    keys: ["anthropicApiKey"],
    needed: true,
    steps: [
      {
        title: "Add credit",
        text: "Sign in to Claude Console (or make an account). Open **Spending & usage** → **Billing** and press **Buy credits**. A key works only while there is credit.",
        open: { label: "Open Claude Console billing", url: "https://platform.claude.com/settings/billing" },
        doneWhen: "saved",
        shots: [shot("claude-4-billing", 1189, 300, [8, 114, 247, 150], [1088, 178, 1182, 206])],
      },
      {
        title: "Create a key",
        text: "Open **API keys** and press **Create key**.",
        open: { label: "Open API keys", url: "https://platform.claude.com/settings/keys" },
        doneWhen: "saved",
        shots: [shot("claude-1-keys", 995, 300, [880, 18, 991, 46])],
      },
      {
        title: "Choose Somewhere else",
        text: "Claude asks where your code runs. StreamCamels needs a key, so choose **Somewhere else**.",
        doneWhen: "saved",
        shots: [shot("claude-2-where", 527, 485, [272, 287, 498, 457])],
      },
      {
        title: "Name it and set it never to expire",
        text: "Name it **StreamCamels** and set **Expires** to **Never**: the 30-day default would stop CamelBot after a month. Leave the rest, press **Create key** and copy the key (it shows once).",
        doneWhen: "saved",
        shots: [shot("claude-3-form", 521, 618, [26, 92, 496, 120], [26, 158, 488, 186], [405, 564, 496, 592])],
      },
      { title: "Paste it into StreamCamels", text: "Paste the key here and press **Save**. It is stored encrypted on this PC.", save: true, doneWhen: "saved" },
    ],
  },
  {
    id: "elevenlabs",
    group: "AI and voice",
    title: "Get an ElevenLabs key",
    site: "ElevenLabs",
    minutes: 3,
    keys: ["elevenLabsApiKey"],
    steps: [
      {
        title: "Create a key",
        text: "Sign in to ElevenLabs, open **MCP and API** → **API keys** and press **Create Key**.",
        open: { label: "Open ElevenLabs API keys", url: "https://elevenlabs.io/app/developers/api-keys" },
        doneWhen: "saved",
        shots: [shot("eleven-1-keys", 1000, 480, [277, 74, 356, 116], [868, 276, 992, 316])],
      },
      {
        title: "Name it and allow Text to Speech",
        text: "Name it **StreamCamels**, keep **Expire After: Never** and **Restrict Key** on, and set **Text to Speech** to **Access**.",
        doneWhen: "saved",
        shots: [shot("eleven-2-form", 511, 475, [28, 112, 483, 148], [303, 188, 483, 224], [399, 432, 479, 460])],
      },
      {
        title: "Allow Voices and Voice Generation",
        text: "Scroll down: **Voices** to **Write** and **Voice Generation** to **Access** (CamelBot designs and saves its own voice). Press **Create Key** and copy it.",
        doneWhen: "saved",
        shots: [shot("eleven-3-voices", 511, 340, [399, 13, 479, 41], [399, 117, 479, 145], [390, 284, 495, 324])],
      },
      { title: "Paste it into StreamCamels", text: "Paste the key here and press **Save**.", save: true, doneWhen: "saved" },
    ],
  },
  {
    id: "gemini",
    group: "AI and voice",
    title: "Get a Gemini key (backup)",
    site: "Google AI Studio",
    minutes: 2,
    note: "Free. CamelBot uses it when Claude is down, and for Discord voice when there is no Groq key.",
    keys: ["geminiApiKey"],
    steps: [
      {
        title: "Create a key",
        text: "Sign in to Google AI Studio with your Google account, open **API Keys** and press **Create API key**.",
        open: { label: "Open Google AI Studio", url: "https://aistudio.google.com/app/apikey" },
        doneWhen: "saved",
        shots: [shot("gemini-1-keys", 1174, 280, [8, 116, 211, 148], [1006, 28, 1152, 60])],
      },
      {
        title: "Name it and pick a project",
        text: "Name it **StreamCamels**. Under the project, pick yours or choose **Create project**. Press **Create key** and copy it.",
        doneWhen: "saved",
        shots: [shot("gemini-2-create", 525, 360, [27, 112, 493, 144], [40, 268, 480, 304])],
      },
      { title: "Paste it into StreamCamels", text: "Paste the key here and press **Save**.", save: true, doneWhen: "saved" },
    ],
  },
  {
    id: "groq",
    group: "AI and voice",
    title: "Get a Groq key (voice chat)",
    site: "GroqCloud",
    minutes: 2,
    note: "Free. CamelBot uses it to understand what people say in Discord voice.",
    keys: ["groqApiKey"],
    steps: [
      {
        title: "Create a key",
        text: "Sign in to GroqCloud, open **API Keys** and press **Create API Key**.",
        open: { label: "Open GroqCloud", url: "https://console.groq.com/keys" },
        doneWhen: "saved",
        shots: [shot("groq-1-keys", 1000, 215, [808, 20, 966, 60])],
      },
      {
        title: "Name it",
        text: "Name it **StreamCamels**, keep **No expiration**, press **Submit** and copy the key.",
        doneWhen: "saved",
        shots: [shot("groq-2-create", 640, 400, [6, 98, 634, 144], [6, 222, 634, 268], [553, 327, 631, 367])],
      },
      { title: "Paste it into StreamCamels", text: "Paste the key here and press **Save**.", save: true, doneWhen: "saved" },
    ],
  },
  {
    id: "discord",
    group: "Discord",
    title: "Make CamelBot's Discord bot",
    site: "Discord Developer Portal",
    minutes: 5,
    keys: ["discordBotToken"],
    steps: [
      {
        title: "Make a new application",
        text: "Open the Developer Portal (sign in with your Discord account) and press **New Application**.",
        open: { label: "Open Discord Developer Portal", url: "https://discord.com/developers/applications" },
        doneWhen: "saved",
        shots: [shot("discord-1-apps", 970, 435, [812, 16, 958, 56])],
      },
      {
        title: "Name it CamelBot",
        text: "Type **CamelBot**, tick the box to accept Discord's terms, then press **Create**. Discord may ask you to prove you are human.",
        doneWhen: "saved",
        shots: [shot("discord-2-name", 480, 290, [25, 101, 455, 141], [23, 159, 47, 183], [244, 225, 455, 265])],
      },
      {
        title: "Copy the bot's token",
        text: "On the left open **Bot**, press **Reset Token**, then **Yes, do it!** (with two-factor on, Discord asks for your code). Copy the token right away: Discord shows it only once.",
        doneWhen: "saved",
        shots: [shot("discord-3a-menu", 250, 359, [32, 272, 233, 308]), shot("discord-3b-token", 585, 131, [14, 84, 117, 122])],
      },
      {
        title: "Paste it into StreamCamels",
        text: "Paste the token here and press **Save**. CamelBot turns on the two Discord switches it needs (Server Members and Message Content) by itself.",
        save: true,
        doneWhen: "saved",
      },
      {
        title: "Invite CamelBot to your server",
        text: "Press **Invite CamelBot**. Discord opens: pick your server, press **Continue**, keep **Administrator** ticked and press **Authorize**.",
        invite: true,
        doneWhen: "invited",
        shots: [shot("discord-5-invite", 480, 620, [62, 443, 418, 493], [241, 562, 458, 608]), shot("discord-6-authorize", 480, 658, [53, 313, 190, 343], [241, 601, 458, 647])],
      },
      {
        title: "Move CamelBot's role up",
        text: "In Discord open your server's menu → **Server Settings** → **Roles**, and drag **CamelBot** above the roles it should moderate. It cannot time out, kick or rename anyone whose role is above its own. Your own role can stay on top.",
        shots: [shot("discord-7-menu", 219, 566, [7, 144, 213, 184]), shot("discord-8-roles", 910, 506, [8, 464, 250, 504], [300, 377, 904, 438])],
      },
    ],
    trouble: {
      title: "The panel says Discord blocked two switches",
      text: "Open your app's **Bot** page again, turn on **Server Members Intent** and **Message Content Intent**, press **Save Changes**, then **Connect again** on the Discord screen.",
      shots: [shot("discord-4-intents", 700, 352, [624, 211, 682, 245], [624, 297, 682, 331])],
    },
  },
  {
    id: "steam",
    group: "Games",
    title: "Get a Steam Web API key",
    site: "Steam",
    minutes: 2,
    keys: ["steamApiKey"],
    steps: [
      {
        title: "Register a key",
        text: "Sign in on Steam's key page. Type a domain name (any name works, for example **localhost**), tick the box to agree to the terms and press **Register**.",
        open: { label: "Open Steam's key page", url: "https://steamcommunity.com/dev/apikey" },
        doneWhen: "saved",
      },
      {
        title: "Copy the key",
        text: "Steam shows **Your Steam Web API Key**. Copy the long code on the line under it.",
        doneWhen: "saved",
        shots: [shot("steam-1-key", 770, 230, [64, 139, 760, 167])],
      },
      { title: "Paste it into StreamCamels", text: "Paste the key here and press **Save**.", save: true, doneWhen: "saved" },
    ],
  },
];

/** Guides for StreamCamels' own screens (site "StreamCamels"): pictures from the panel with sample data. */
GUIDES.push(
  {
    id: "alerts",
    group: "Overlays",
    title: "Make an alert your own",
    site: "StreamCamels",
    checked: "14 Dec 2026",
    minutes: 3,
    note: "On **Stream → Overlays**, in the **Alerts** section. Every change plays in the preview at once and is saved by itself.",
    steps: [
      {
        title: "Use a design of your own",
        text: "StreamCamels' own design can't be changed. Press **Copy and change**: you get a copy that is on stream right away, and its alerts are yours to change.",
        shots: [shot("alerts-1-copy", 702, 98, [18, 45, 147, 81])],
      },
      {
        title: "Pick an alert",
        text: "Pick the alert on the left (on a phone, in the list at the top). The switch next to its name turns it on or off; the first tab, **Any**, is how it always plays.",
        shots: [shot("alerts-2-pick", 702, 295, [5, 245, 211, 289], [288, 10, 355, 36])],
      },
      {
        title: "Write its words",
        text: "Change the **Small label**, the **Main line** and the **Second line**. Press a word like **{name}** or **{amount}** to put it where the cursor is; it is filled in on stream. Leave a line empty for StreamCamels' own words in your chat language.",
        shots: [shot("alerts-3-words", 486, 255, [5, 120, 160, 156])],
      },
      {
        title: "Choose how it comes in",
        text: "**Comes in with** (ten motions), **Place**, **On screen** (seconds), **Size** and **Colour**. The first choice in each list keeps the design's own.",
        shots: [shot("alerts-4-look", 486, 187)],
      },
      {
        title: "Add a picture, video or sound",
        text: "**Upload** a png, jpg, gif, webp, mp4 or webm and pick where it shows: at the top of the card, in its tile or over the whole screen. Under **Sound** pick one of StreamCamels' sounds or **No sound**, **Upload** your own, or **Make** one with ElevenLabs (with your key). **Listen** plays it here.",
        shots: [shot("alerts-5-media", 486, 127, [5, 25, 74, 61], [225, 85, 353, 121])],
      },
      {
        title: "Try it on stream",
        text: "**Test in OBS** plays this alert in OBS, at the tab's amount, from \"Test viewer\". **Reset** puts the alert back to the design's own; your uploaded files stay.",
        shots: [shot("alerts-6-test", 486, 47, [323, 5, 417, 41])],
      },
    ],
  },
  {
    id: "tiers",
    group: "Overlays",
    title: "Bigger alerts for bigger amounts",
    site: "StreamCamels",
    checked: "14 Dec 2026",
    minutes: 2,
    note: "A tier is a second look for the same alert that plays from an amount: money for donations, KICKs, gifted subs, raid viewers, sub months or reward points.",
    steps: [
      {
        title: "Add a tier",
        text: "Pick the alert, then press **+ Add tier**. A new tab appears next to **Any**.",
        shots: [shot("tiers-1-add", 486, 53, [280, 8, 364, 44])],
      },
      {
        title: "Set where it starts",
        text: "Type the amount in **Plays from**. The highest tier an alert reaches plays: with tiers at 50 and 200, a 120 donation plays the 50 one.",
        shots: [shot("tiers-2-from", 244, 67, [5, 26, 121, 62])],
      },
      {
        title: "Change only what should be different",
        text: "Everything says **Same as first** until you change it: a tier can keep the words and only bring a bigger motion, a GIF or its own sound.",
        shots: [shot("tiers-3-same", 486, 187)],
      },
      {
        title: "The big donation",
        text: "Donations always have a **Big one** tab. It starts at the big amount from the **Donations** screen; changing it here changes it there too. **Remove this tier** (or **Back to the first tier's look**) takes a tier away.",
        shots: [shot("tiers-4-big", 486, 53, [135, 6, 276, 46])],
      },
    ],
  },
  {
    id: "share-design",
    group: "Overlays",
    title: "Share a design",
    site: "StreamCamels",
    checked: "14 Dec 2026",
    minutes: 1,
    note: "A design is how all your overlays look, with your alerts, tiers, pictures, videos and sounds. It fits in one file.",
    steps: [
      {
        title: "Save it as a file",
        text: "On **Stream → Overlays → Design**, press **Save as file** on one of your own designs. You get a **.streamcamels** file to keep or send to a friend. StreamCamels' own design isn't saved out.",
        shots: [shot("share-1-save", 239, 157, [69, 102, 162, 138])],
      },
      {
        title: "Add a design someone sent you",
        text: "Press **Import a design**, or drop the file on the dashed box. It is added as a new design of yours and the one on stream stays; press **Use** to put it on stream. StreamCamels only reads settings, pictures and sounds from the file: nothing in it runs.",
        shots: [shot("share-2-import", 702, 199, [478, 6, 595, 42], [469, 48, 697, 193])],
      },
    ],
  },
);

/** The guide for a key field, if there is one. */
export const GUIDE_FOR_KEY: Partial<Record<SecretName, Guide["id"]>> = {
  kickClientId: "kick-app",
  kickClientSecret: "kick-app",
  anthropicApiKey: "claude",
  elevenLabsApiKey: "elevenlabs",
  geminiApiKey: "gemini",
  groqApiKey: "groq",
  discordBotToken: "discord",
  steamApiKey: "steam",
};

export const guideById = (id: Guide["id"]): Guide => GUIDES.find((g) => g.id === id)!;
