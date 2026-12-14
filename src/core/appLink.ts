/**
 * The desktop app (desktop/main.ts) runs CamelBot in a utility process; they talk over its message port. The app owns
 * what belongs to the PC (updates, the list of channels); CamelBot owns its channel (sign-in, settings, chat).
 * Without the app (npm start) there is no port and none of this exists.
 */

/** StreamCamels' own updates, published as releases the app downloads in the background. */
export interface UpdateState {
  /**
   * off: updates are not possible here (not the installed app, or a test copy);
   * idle → checking → up-to-date | downloading → ready (restart to install); error: the last check failed.
   */
  status: "off" | "idle" | "checking" | "up-to-date" | "downloading" | "ready" | "error";
  /** The running version. */
  version: string;
  /** This copy can update itself: the installed app (a copy run from the repository updates with git). */
  possible: boolean;
  /** The new version, while it downloads and once it is ready. */
  available?: string;
  percent?: number;
  error?: string;
  checkedAt?: number;
}

/** One Kick channel on this PC, with its own data folder (settings, sign-ins, viewers, points). */
export interface ChannelProfile {
  id: string;
  /** kick.com/<channel>; null until a streamer signs in there. */
  channel: string | null;
  streamer: string | null;
  signedIn: boolean;
  addedAt: number;
}

export interface AppInfo {
  update: UpdateState;
  profiles: ChannelProfile[];
  /** The open channel's id. */
  profile: string;
  /** Shortcuts whose key another program holds (their ids): the app could not take it. */
  shortcutsTaken?: string[];
}

/** What CamelBot tells the app. */
export type ToApp =
  | { stage: string }
  | { hello: true }
  /** Whose channel this is (kept after signing out) and whether they are signed in now. */
  | { account: { streamer: string | null; channel: string | null; signedIn: boolean } }
  | { live: boolean }
  | { update: "check" | "install" }
  | { profile: "switch" | "remove"; id: string }
  | { profile: "add" }
  /** The keys to take (empty when shortcuts are off). */
  | { shortcuts: Array<{ id: string; key: string }> }
  /** While the panel waits for a new key, the taken keys are let go so the key press reaches the panel. */
  | { shortcutsPaused: boolean };

/** What the app tells CamelBot: stop, restart, or the app's state (after hello and whenever it changes). */
export type ToBot = "stop" | "restart" | { app: AppInfo } | { shortcut: string };

export interface ParentPort {
  on(event: "message", fn: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

/** CamelBot's end of the link. */
export class AppLink {
  info: AppInfo | null = null;
  private readonly listeners = new Set<(info: AppInfo) => void>();
  private readonly pressed = new Set<(id: string) => void>();

  constructor(private readonly port: ParentPort) {}

  send(message: ToApp): void {
    this.port.postMessage(message);
  }

  /** Called with every message from the app; true when it was the app's state. */
  receive(data: unknown): boolean {
    const shortcut = (data as { shortcut?: unknown } | null)?.shortcut;
    if (typeof shortcut === "string") {
      for (const fn of this.pressed) fn(shortcut);
      return false;
    }
    const app = (data as { app?: unknown } | null)?.app;
    if (!app || typeof app !== "object") return false;
    this.info = app as AppInfo;
    for (const fn of this.listeners) fn(this.info);
    return true;
  }

  subscribe(fn: (info: AppInfo) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** A global shortcut was pressed (its id). */
  onShortcut(fn: (id: string) => void): () => void {
    this.pressed.add(fn);
    return () => this.pressed.delete(fn);
  }
}
