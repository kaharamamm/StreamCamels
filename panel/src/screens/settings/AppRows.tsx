/** Settings → System, the desktop app's part: the Kick channels on this PC, signing out, and StreamCamels updates. */
import { useState } from "react";
import { api } from "../../api";
import { Confirm } from "../../components";
import { ago } from "../../format";
import { useLive, useNow } from "../../store";
import { Field } from "./parts";
import type { ChannelProfile, UpdateState } from "../../../../src/core/appLink";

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
        {u.status === "ready" ? (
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
