import type { LinkView } from "../kick/eventLink.js";
import type { FunnelResult, TunnelState } from "../kick/tunnel.js";
import type { Check, CheckGroup, Probe } from "./health.js";

/** Kick unreachable, timing out or failing on its side: not a sign-in problem (signing in again would not help). */
function kickDown(err: unknown): boolean {
  const e = err as { name?: string; message?: string; status?: number };
  return e?.name === "TimeoutError" || e?.name === "AbortError" || /fetch failed/i.test(e?.message ?? "") || (typeof e?.status === "number" && e.status >= 500);
}

type Account = "streamer" | "bot";

/** What the checks read and do; app.ts passes the real parts, tests pass fakes. */
export interface ProbeDeps {
  now: () => number;
  /** The signed-in username, or null. */
  username: (a: Account) => string | null;
  /** One small Kick request with this account's token (refreshed if needed); throws why it failed. */
  tryToken: (a: Account) => Promise<void>;
  /** Event names Kick is not sending to CamelBot (a missing subscription). */
  missingEvents: () => Promise<string[]>;
  subscribe: () => Promise<{ created: string[]; failed: Array<{ name: string; error: string }> }>;
  tunnel: () => Promise<TunnelState>;
  publicPort: number;
  /** The real app (a test copy never takes the public address). */
  main: boolean;
  link: () => LinkView;
  fixLink: () => Promise<FunnelResult>;
  /** Asks the public address from outside, through Tailscale's relay; null when that could not be tried. */
  reachable: (host: string) => Promise<boolean | null>;
  botModerator: () => boolean | null;
  site: () => { configured: boolean; lastError: string | null; user: string | null };
  obs: () => { enabled: boolean; connected: boolean; serverOff: boolean; version: string | null };
  obsInstalled: () => Promise<boolean>;
  openObs: () => Promise<string>;
  findObs: () => Promise<string>;
  /** The alerts page in OBS reported in the last moments. */
  alertsAnswering: () => boolean;
  fixAlerts: () => Promise<string>;
  claude: () => { key: boolean; paused: boolean };
  /** A free request with the Anthropic key; throws why it failed. */
  tryClaude: () => Promise<void>;
  discord: () => { configured: boolean; state: string; problem: string | null; server: string | null };
  restartDiscord: () => Promise<void>;
  feeds: Array<{ id: string; name: string; status: () => { configured: boolean; connected: boolean; lastError: string | null }; restart: () => void }>;
  /** Rewards CamelBot could not set on Kick, by title. */
  rewardErrors: () => Array<{ title: string; error: string }>;
  syncRewards: () => Promise<void>;
  /** SQLite's own check: "ok", or what it found. */
  databaseCheck: () => string;
  /** Settings groups that could not be read and went back to their defaults. */
  unreadableSettings: () => string[];
}

const ago = (at: number, now: number): string => {
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

const signIn = (a: Account) => ({ label: "Sign in again", href: `/login?account=${a}` });

const check = (id: string, group: CheckGroup, title: string, state: Check["state"], detail: string, more: Partial<Check> = {}): Check => ({ id, group, title, state, detail, ...more });

/** Every check, in the order the screen shows them. */
export function buildProbes(d: ProbeDeps): Probe[] {
  const kick = (id: string, title: string, state: Check["state"], detail: string, more?: Partial<Check>) => check(id, "Kick", title, state, detail, more);
  const streamer = () => d.username("streamer");
  // The address's repair also asks Kick for its events again, so a deaf link has one button.
  const fixLink = async () => {
    const r = await d.fixLink();
    if (!r.ok) throw new Error(r.error);
    return "Kick's chat and events come to StreamCamels again.";
  };

  return [
    {
      id: "streamer",
      run: async () => {
        const name = streamer();
        if (!name) return kick("streamer", "Your Kick account", "problem", "Not signed in, so CamelBot cannot see or write in your chat.", { open: { label: "Sign in", href: "/login?account=streamer" } });
        try {
          await d.tryToken("streamer");
          return kick("streamer", "Your Kick account", "ok", `Signed in as ${name}.`);
        } catch (err) {
          if (kickDown(err)) return kick("streamer", "Your Kick account", "problem", "Kick is not answering right now; CamelBot keeps trying.");
          return kick("streamer", "Your Kick account", "problem", `Kick refused the sign-in (${(err as Error).message}).`, { open: signIn("streamer") });
        }
      },
    },
    {
      id: "events",
      run: async () => {
        if (!streamer()) return null;
        const missing = await d.missingEvents();
        return missing.length
          ? kick("events", "Kick sends your chat and events", "problem", `Kick is not sending ${missing.length === 1 ? "one kind" : `${missing.length} kinds`} of events (${missing.slice(0, 3).join(", ")}${missing.length > 3 ? "…" : ""}).`, { fix: "Ask Kick again" })
          : kick("events", "Kick sends your chat and events", "ok", "Chat, follows, subs, KICKs, rewards, stream start and bans.");
      },
      fix: async () => {
        const r = await d.subscribe();
        if (r.failed.length) throw new Error(`Kick refused: ${r.failed.map((f) => `${f.name} (${f.error})`).join(", ")}`);
        return r.created.length ? `Kick sends ${r.created.length} more kinds of events again.` : "Kick already sends everything.";
      },
    },
    {
      id: "address",
      run: async () => {
        if (!streamer()) return null;
        const t = await d.tunnel();
        const setup = { label: "Open setup", href: "#/setup" };
        if (!t.installed) return kick("address", "Public address", "problem", "Tailscale is not installed, so Kick cannot reach this PC.", { open: setup });
        if (!t.running) return kick("address", "Public address", "problem", "Tailscale is signed out or closed, so Kick cannot reach this PC.", { open: setup });
        if (t.port === null) return kick("address", "Public address", "problem", "Tailscale Funnel is off, so Kick cannot reach this PC.", { fix: "Turn it on" });
        if (!t.funnel) {
          return d.main
            ? kick("address", "Public address", "problem", `It leads to port ${t.port} on this PC instead of StreamCamels, so CamelBot hears nothing.`, { fix: "Point it here" })
            : kick("address", "Public address", "off", `It belongs to the StreamCamels on port ${t.port}; this test copy leaves it there.`);
        }
        return kick("address", "Public address", "ok", "Tailscale Funnel leads to StreamCamels.");
      },
      fix: fixLink,
    },
    {
      id: "reach",
      run: async (deep) => {
        if (!streamer() || !deep) return null;
        const t = await d.tunnel();
        if (!t.funnel || !t.host) return null;
        const ok = await d.reachable(t.host);
        if (ok === null) return kick("reach", "Reachable from the internet", "off", "Could not be tested from this PC.");
        return ok
          ? kick("reach", "Reachable from the internet", "ok", "A test from outside reached StreamCamels.")
          : kick("reach", "Reachable from the internet", "problem", "Tailscale's public address does not reach this PC.", { fix: "Connect again" });
      },
      fix: fixLink,
    },
    {
      id: "heard",
      run: async () => {
        if (!streamer()) return null;
        const v = d.link();
        if (v.problem === "silent") return kick("heard", "Kick's messages arrive", "problem", "A message was sent in your chat, but Kick never delivered it to StreamCamels.", { fix: "Connect again" });
        return kick("heard", "Kick's messages arrive", "ok", v.lastAt ? `The last one came ${ago(v.lastAt, d.now())}.` : "None has come yet; write in your chat to test it.");
      },
      fix: fixLink,
    },
    {
      id: "bot",
      run: async () => {
        const name = d.username("bot");
        if (!name || !streamer()) return null;
        try {
          await d.tryToken("bot");
        } catch (err) {
          if (kickDown(err)) return kick("bot", "CamelBot's Kick account", "problem", "Kick is not answering right now; CamelBot keeps trying.");
          return kick("bot", "CamelBot's Kick account", "problem", `Kick refused CamelBot's sign-in (${(err as Error).message}).`, { open: signIn("bot") });
        }
        return d.botModerator() === false
          ? kick("bot", "CamelBot's Kick account", "problem", `${name} is not a moderator in your channel, so chat modes, polls and timeouts fail.`, { open: { label: "Show me how", href: "#/setup" } })
          : kick("bot", "CamelBot's Kick account", "ok", d.botModerator() ? `${name}, moderator in your channel.` : `Signed in as ${name}.`);
      },
    },
    {
      id: "site",
      run: async () => {
        const s = d.site();
        if (!s.configured) return null;
        if (s.lastError && /expired|missing/i.test(s.lastError)) return kick("site", "kick.com login (mod tools)", "problem", "CamelBot's kick.com login has expired.", { open: { label: "Log in again", href: "#/settings" } });
        // An answer such as "not allowed" is about that one order; no answer at all means none of the mod tools work.
        return s.lastError && /did not answer|could not open/i.test(s.lastError)
          ? kick("site", "kick.com login (mod tools)", "problem", `Chat modes, polls and predictions failed the last time: ${s.lastError}. CamelBot tries again with your next order.`)
          : kick("site", "kick.com login (mod tools)", "ok", s.user ? `Logged in as ${s.user}.` : "Saved.");
      },
    },
    {
      id: "obs",
      run: async () => {
        const o = d.obs();
        if (!o.enabled) return null;
        if (o.connected) return check("obs", "OBS", "OBS", "ok", o.version ? `Connected to OBS ${o.version}.` : "Connected.");
        if (o.serverOff) return check("obs", "OBS", "OBS", "problem", "OBS is open, but CamelBot cannot reach it.", { fix: "Find OBS" });
        if (!(await d.obsInstalled())) return check("obs", "OBS", "OBS", "off", "OBS is not on this PC.", { open: { label: "Download OBS", href: "https://obsproject.com/download" } });
        return check("obs", "OBS", "OBS", "off", "OBS is closed.", { fix: "Open OBS" });
      },
      fix: async () => {
        const o = d.obs();
        return o.serverOff ? d.findObs() : d.openObs();
      },
    },
    {
      id: "alerts",
      run: async () => {
        if (!d.obs().connected) return null;
        return d.alertsAnswering()
          ? check("alerts", "OBS", "Alerts page in OBS", "ok", "Alerts, sounds and read-aloud can play.")
          : check("alerts", "OBS", "Alerts page in OBS", "problem", "It is missing or not answering, so alerts, sounds and read-aloud cannot play.", { fix: "Add or reload it" });
      },
      fix: () => d.fixAlerts(),
    },
    {
      id: "claude",
      run: async (deep) => {
        const c = d.claude();
        if (!c.key) return null;
        const billing = { label: "Open Anthropic billing", href: "https://console.anthropic.com/settings/billing" };
        if (c.paused) return check("claude", "AI", "Claude (chat replies)", "problem", "Your Anthropic account has no credits left; the free backup answers for now.", { open: billing });
        if (!deep) return check("claude", "AI", "Claude (chat replies)", "ok", "Key saved.");
        try {
          await d.tryClaude();
          return check("claude", "AI", "Claude (chat replies)", "ok", "The key works.");
        } catch (err) {
          const msg = (err as Error).message;
          return /401|invalid x-api-key|authentication/i.test(msg)
            ? check("claude", "AI", "Claude (chat replies)", "problem", "Anthropic refused the key.", { open: { label: "Change the key", href: "#/settings" } })
            : check("claude", "AI", "Claude (chat replies)", "problem", `Could not reach Anthropic (${msg.slice(0, 120)}).`);
        }
      },
    },
    {
      id: "discord",
      run: async () => {
        const s = d.discord();
        if (!s.configured) return null;
        if (s.state === "ready") return check("discord", "Connections", "Discord", "ok", s.server ? `On ${s.server}.` : "Connected.");
        if (s.state === "connecting") return check("discord", "Connections", "Discord", "off", "Connecting…");
        return check("discord", "Connections", "Discord", "problem", s.problem ?? "Not connected.", { fix: "Connect again" });
      },
      fix: async () => {
        await d.restartDiscord();
        return "Discord connected again.";
      },
    },
    ...d.feeds.map(
      (f): Probe => ({
        id: f.id,
        run: async () => {
          const s = f.status();
          if (!s.configured) return null;
          return s.connected
            ? check(f.id, "Connections", f.name, "ok", "Connected; donations come in.")
            : check(f.id, "Connections", f.name, "problem", s.lastError ? `Not connected: ${s.lastError}.` : "Not connected, so donations are missed.", { fix: "Connect again" });
        },
        fix: async () => {
          f.restart();
          return `${f.name} connects again.`;
        },
      }),
    ),
    {
      id: "rewards",
      run: async () => {
        if (!streamer()) return null;
        const errors = d.rewardErrors();
        if (!errors.length) return null;
        return check("rewards", "Connections", "Channel-point rewards", "problem", `${errors.length === 1 ? `"${errors[0]!.title}"` : `${errors.length} rewards`} could not be set on Kick: ${errors[0]!.error.slice(0, 120)}`, { fix: "Try again" });
      },
      fix: async () => {
        await d.syncRewards();
        const left = d.rewardErrors();
        if (left.length) throw new Error(left[0]!.error);
        return "The rewards are set on Kick.";
      },
    },
    {
      id: "data",
      run: async () => {
        const db = d.databaseCheck();
        if (db !== "ok") return check("data", "StreamCamels", "Your data", "problem", `The database reports damage (${db.slice(0, 120)}). Your Kick and OBS settings may be affected.`);
        const lost = d.unreadableSettings();
        if (lost.length) return check("data", "StreamCamels", "Your data", "problem", `Some settings could not be read and are back to their defaults: ${lost.join(", ")}. Set them again in Settings.`, { open: { label: "Open Settings", href: "#/settings" } });
        return check("data", "StreamCamels", "Your data", "ok", "The database and your settings read back without damage.");
      },
    },
  ];
}
