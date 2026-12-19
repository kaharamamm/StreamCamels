/** Settings → System, the desktop app's part: the Kick channels on this PC, signing out, and StreamCamels updates. */
import { useState } from "react";
import { api } from "../../api";
import { Confirm } from "../../components";
import { ago } from "../../format";
import { useLive, useNow } from "../../store";
import { Toggle } from "../../components";
import { Field, Seg } from "./parts";
import type { ChannelProfile, DesktopChange, UpdateState } from "../../../../src/core/appLink";

/** A channel's name: its Kick address once signed in; before that, its place in the list. */
export const channelName = (c: ChannelProfile, list: ChannelProfile[]) =>
  c.channel ? `kick.com/${c.channel}` : c.streamer ?? `Channel ${list.findIndex((x) => x.id === c.id) + 1}`;

/** Signs the streamer and the bot account out of Kick on this PC; CamelBot restarts into the sign-in step. */
export function SignOut() {
  const { notify } = useLive();
  const [ask, setAsk] = useState(false);
  const go = async () => {
    setAsk(false);
    try {
      await api("/api/kick/sign-out", { method: "POST", body: {} });
      notify("Signed out. CamelBot restarts; sign in again on the setup screen.");
      window.location.hash = "#/setup";
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  return (
    <>
      <button type="button" className="text-btn" onClick={() => setAsk(true)}>
        sign out
      </button>
      {ask ? (
        <Confirm
          title="Sign out of Kick?"
          text="The streamer and the bot account are signed out on this PC, and CamelBot stops answering until you sign in again. Your settings, viewers and points stay here."
          action="Sign out"
          onCancel={() => setAsk(false)}
          onConfirm={() => void go()}
        />
      ) : null}
    </>
  );
}

/** Every Kick channel on this PC; one is open at a time. */
export function ChannelRows() {
  const { app, notify, live } = useLive();
  const [ask, setAsk] = useState<{ kind: "add" } | { kind: "open" | "remove"; channel: ChannelProfile } | null>(null);
  if (!app?.inApp) return null;
  const send = async (path: string, body: object, done: string) => {
    setAsk(null);
    try {
      await api(path, { method: "POST", body });
      notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const first = app.profiles[0]?.id;
  return (
    <>
      <h3 className="section-title">Channels</h3>
      {app.profiles.map((c) => {
        const open = c.id === app.profile;
        return (
          <Field key={c.id} label={channelName(c, app.profiles)} hint={c.signedIn ? (open ? "Open now" : "Signed in") : c.channel || c.streamer ? "Signed out" : "Not set up yet"}>
            <span className="row">
              {open ? (
                <span className="pill p-green">open</span>
              ) : (
                <button type="button" className="btn small" onClick={() => setAsk({ kind: "open", channel: c })}>
                  Open
                </button>
              )}
              {!open && c.id !== first ? (
                <button type="button" className="btn small" onClick={() => setAsk({ kind: "remove", channel: c })}>
                  Remove
                </button>
              ) : null}
            </span>
          </Field>
        );
      })}
      <Field label="Another channel" hint="Its own sign-in, settings, viewers and points. This PC's keys (Kick app, AI, voice, OBS) come along.">
        <button type="button" className="btn small" onClick={() => setAsk({ kind: "add" })}>
          Add a channel
        </button>
      </Field>
      {ask?.kind === "add" ? (
        <Confirm
          title="Add a channel?"
          text={`CamelBot restarts into the new channel's setup${live?.isLive ? " (you are live: this stream loses CamelBot for a while)" : ""}. Come back here or to the tray icon to switch.`}
          action="Add a channel"
          onCancel={() => setAsk(null)}
          onConfirm={() => void send("/api/app/channels/add", {}, "Adding a channel…")}
        />
      ) : null}
      {ask?.kind === "open" ? (
        <Confirm
          title={`Open ${channelName(ask.channel, app.profiles)}?`}
          text={`CamelBot restarts with that channel's sign-in and settings${live?.isLive ? " (you are live: this stream loses CamelBot)" : ""}.`}
          action="Open"
          onCancel={() => setAsk(null)}
          onConfirm={() => void send("/api/app/channels/switch", { id: ask.channel.id }, `Opening ${channelName(ask.channel, app.profiles)}…`)}
        />
      ) : null}
      {ask?.kind === "remove" ? (
        <Confirm
          title={`Remove ${channelName(ask.channel, app.profiles)}?`}
          text="Its sign-in, settings, viewers, points, sounds and history are deleted from this PC. This cannot be undone."
          action="Remove"
          onCancel={() => setAsk(null)}
          onConfirm={() => void send("/api/app/channels/remove", { id: ask.channel.id }, `${channelName(ask.channel, app.profiles)} removed`)}
        />
      ) : null}
    </>
  );
}

function updateLine(u: UpdateState, now: number): string {
  switch (u.status) {
    case "off":
      return "Waiting to look for a new version.";
    case "idle":
    case "checking":
      return "Looking for a new version…";
    case "available":
      return `Version ${u.available} is out. You have ${u.version}; Download gets it, then one restart installs it.`;
    case "up-to-date":
      return `Version ${u.version} is the newest${u.checkedAt ? ` (checked ${ago(u.checkedAt, now)})` : ""}.`;
    case "downloading":
      return `Downloading ${u.available ?? "the new version"}… ${u.percent ?? 0}%`;
    case "ready":
      return `Version ${u.available} is ready. You have ${u.version}; it also installs when you quit StreamCamels.`;
    case "error":
      return u.error ?? "The last look for updates failed.";
  }
}

/** StreamCamels' own updates: downloaded in the background, installed with one restart. */
export function UpdateRows() {
  const { app, notify } = useLive();
  const now = useNow(30_000);
  if (!app?.inApp || !app.update.possible) return null;
  const u = app.update;
  const post = async (path: string, done?: string) => {
    try {
      await api(path, { method: "POST", body: {} });
      if (done) notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  return (
    <>
      <h3 className="section-title">Updates</h3>
      <Field label={`StreamCamels ${u.version}`} hint={updateLine(u, now)}>
        {u.status === "available" ? (
          <button type="button" className="btn primary" onClick={() => void post("/api/app/update/download", `Downloading ${u.available}…`)}>
            Download
          </button>
        ) : u.status === "ready" ? (
          <button type="button" className="btn primary" onClick={() => void post("/api/app/update/install")}>
            Restart to update
          </button>
        ) : u.status === "up-to-date" || u.status === "error" ? (
          <button type="button" className="btn small" onClick={() => void post("/api/app/update/check", "Looking for a new version…")}>
            Check now
          </button>
        ) : null}
      </Field>
    </>
  );
}

/**
 * Settings → Start and close: what StreamCamels does on its own on this PC (users asked to switch these off). The app
 * keeps them (app.json, desktop/main.ts); each change applies at once, and the tray's two switches follow.
 */
export function DesktopRows() {
  const { app, notify, settings } = useLive();
  const d = app?.inApp ? app.desktop : undefined;
  const set = async (change: DesktopChange) => {
    try {
      await api("/api/app/desktop", { method: "POST", body: change });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  // CamelBot's own setting (every channel keeps its own), saved at once like the switches above.
  const obsAtStart = settings?.obs.autoStart;
  const setObs = async (on: boolean) => {
    try {
      await api("/api/settings/obs", { method: "PATCH", body: { autoStart: on } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const obsRow =
    obsAtStart === undefined ? null : (
      <Field label="Open OBS when StreamCamels starts" hint="Minimized to the tray. Closing OBS later leaves it closed.">
        <Toggle checked={obsAtStart} onChange={(v) => void setObs(v)} label="" />
      </Field>
    );
  if (!d) {
    return (
      <>
        <span className="faint">Starting with the PC, the tray and updates belong to the StreamCamels app; this copy runs without it.</span>
        {obsRow}
      </>
    );
  }
  const pc = d.linux ? "log in" : "sign in to Windows";
  return (
    <>
      <Field label={d.linux ? "Start when I log in" : "Start with Windows"} hint={`StreamCamels and CamelBot start when you ${pc}. Off: they start when you open StreamCamels.`}>
        <Toggle checked={d.startAtLogin} onChange={(v) => void set({ startAtLogin: v })} label="" />
      </Field>
      {d.startAtLogin ? (
        <Field label="When it starts by itself" hint="In the tray, CamelBot runs and the window stays closed until you click the icon.">
          <Seg
            label="When it starts by itself"
            value={d.showAtLogin ? "open" : "tray"}
            options={[
              ["tray", "Stay in the tray"],
              ["open", "Open the window"],
            ]}
            onChange={(v) => void set({ showAtLogin: v === "open" })}
          />
        </Field>
      ) : null}
      <Field label="Minimize button" hint={d.minimizeToTray ? "The window hides; the icon in the tray opens it again." : "The window goes to the taskbar like any other."}>
        <Seg
          label="Minimize button"
          value={d.minimizeToTray ? "tray" : "taskbar"}
          options={[
            ["tray", "Hide to the tray"],
            ["taskbar", "To the taskbar"],
          ]}
          onChange={(v) => void set({ minimizeToTray: v === "tray" })}
        />
      </Field>
      <Field label="Close button" hint={d.closeToTray ? "CamelBot keeps your chat and Discord going; Quit in the tray icon's menu ends it." : "StreamCamels and CamelBot stop. While you are live, it asks first."}>
        <Seg
          label="Close button"
          value={d.closeToTray ? "tray" : "quit"}
          options={[
            ["tray", "Keep running in the tray"],
            ["quit", "Quit StreamCamels"],
          ]}
          onChange={(v) => void set({ closeToTray: v === "tray" })}
        />
      </Field>
      {app?.inApp && app.update.possible ? (
        <Field label="New versions" hint={d.autoUpdate ? "Downloaded in the background; installed when you restart or quit." : "StreamCamels says when one is out (under Updates) and downloads it when you press Download."}>
          <Seg
            label="New versions"
            value={d.autoUpdate ? "auto" : "ask"}
            options={[
              ["auto", "Download by themselves"],
              ["ask", "Ask me first"],
            ]}
            onChange={(v) => void set({ autoUpdate: v === "auto" })}
          />
        </Field>
      ) : null}
      {obsRow}
    </>
  );
}
