import { useCallback, useEffect, useState } from "react";
import { api, type Settings as AllSettings } from "../api";
import { Header, Help, Tile, Toggle } from "../components";
import { PANEL_HELP } from "../help";
import { useChatLines } from "../lines";
import { useLive } from "../store";
import { AutoPosts, StudioProducts, TesterRequests } from "./DiscordAuto";
import { Num, Seg, SecretRow, type Source } from "./settings/parts";

type DiscordSettings = AllSettings["discord"];

interface Person {
  id: string;
  name: string;
  king?: boolean;
}

export interface Status {
  state: "off" | "connecting" | "ready" | "error";
  problem: string | null;
  configured: boolean;
  bot: { id: string; name: string; avatar: string | null } | null;
  invite: string | null;
  servers: Array<{ id: string; name: string; icon: string | null }>;
  server: { id: string; name: string; icon: string | null; members: number; admin: boolean; above: { count: number; names: string[] } } | null;
  owner: { id: string; name: string | null; avatar: string | null; from: "you" | "app" | "server" } | null;
  members: Person[];
  textChannels: Array<{ id: string; name: string }>;
  forums: Array<{ id: string; name: string }>;
  voiceChannels: Array<{ id: string; name: string; people: Person[] }>;
  /** mod: has moderator rights; tooHigh: at or above CamelBot's role. Neither can be the sub role. */
  roles: Array<{ id: string; name: string; color: string; mod: boolean; tooHigh: boolean }>;
  voice: { channel: { id: string; name: string } | null; speaking: boolean; stt: "groq" | "gemini" | null; heard: { clips: number; seconds: number } };
  links: number;
}

interface Link {
  discordId: string;
  discordName: string;
  kickUserId: number;
  kickUsername: string;
  linkedAt: number;
}

const STATE: Record<Status["state"], [string, string]> = {
  off: ["Not set up", "off"],
  connecting: ["Connecting…", "wait"],
  ready: ["Online", ""],
  error: ["Needs you", "bad"],
};
const OWNER_FROM: Record<"you" | "app" | "server", string> = { you: "picked by you", app: "made the bot", server: "owns the server" };

/**
 * CamelBot on the King's Discord server: setting it up (token, invite, server, his account), voice, the live message,
 * talking and moderation, and the Kick sub role with the linked accounts.
 */
export function Discord() {
  const { settings, notify, changed } = useLive();
  const [st, setSt] = useState<Status | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [secrets, setSecrets] = useState<Record<string, Source>>({});
  const [joinTo, setJoinTo] = useState("");
  const lines = useChatLines();

  const load = useCallback(() => {
    api<Status>("/api/discord")
      .then(setSt)
      .catch(() => undefined);
    api<Link[]>("/api/discord/links")
      .then(setLinks)
      .catch(() => undefined);
    api<{ secrets: Record<string, Source> }>("/api/system")
      .then((s) => setSecrets(s.secrets))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load, changed.discord]);
  // While it connects, look again every few seconds.
  useEffect(() => {
    if (st?.state !== "connecting") return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [st?.state, load]);

  const s = settings?.discord;
  /** Returns what the server kept, or null when it was not saved (the reason is on screen then). */
  const patch = async (p: Partial<DiscordSettings>, done = "Saved"): Promise<DiscordSettings | null> => {
    try {
      const { discord } = await api<{ discord: DiscordSettings }>("/api/settings/discord", { method: "PATCH", body: p });
      notify(done);
      return discord;
    } catch (err) {
      notify((err as Error).message, true);
      return null;
    }
  };
  const post = async (path: string, done: string, body?: unknown) => {
    try {
      await api(path, { method: "POST", ...(body !== undefined ? { body } : {}) });
      notify(done);
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const [label, tone] = STATE[st?.state ?? "off"];
  const server = st?.server ?? null;
  const ready = st?.state === "ready";
  const here = st?.voice.channel ?? null;
  const kingIn = st?.voiceChannels.find((c) => c.people.some((p) => p.king)) ?? null;
  const subRoleBad = st?.roles.find((r) => r.id === s?.subRoleId && (r.mod || r.tooHigh)) ?? null;

  return (
    <main className="main">
      <Header title="Discord">
        {server ? <span className="muted">{server.name}</span> : null}
      </Header>

      <section className="tiles" aria-label="Discord at a glance">
        <Tile label="CamelBot" value={label} note={st?.bot ? st.bot.name : "no bot yet"} tone={ready ? "green" : st?.state === "error" ? "warn" : undefined} />
        <Tile label="Server" value={server ? String(server.members) : "–"} note={server ? `members on ${server.name}` : "not invited yet"} />
        <Tile label="Voice" value={here ? here.name : "–"} note={here ? (st?.voice.speaking ? "talking" : s?.listen ? "listening" : "not listening") : "not in a voice channel"} tone={here ? "green" : undefined} />
        <Tile label="Heard today" value={st ? String(st.voice.heard.clips) : "…"} note={st ? `${Math.round(st.voice.heard.seconds / 60)} min of speech to text` : ""} />
        <Tile label="Linked" value={st ? String(st.links) : "…"} note="Kick accounts" />
      </section>

      <div className="split">
        <div className="col-main" style={{ gap: 16 }}>
          <section className="panel" aria-label="Setup">
            <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
              <h2 className="section-title">
                Setup <Help entry={PANEL_HELP.discordSetup} />
              </h2>
              <span className="spacer" />
              {st?.configured && st.state !== "connecting" ? (
                <button type="button" className="btn small" onClick={() => void post("/api/discord/connect", "Connecting to Discord")}>
                  Connect again
                </button>
              ) : null}
            </div>

            <div className="platform">
              <span className={`dot ${tone}`} />
              <span className="platform-text">
                <span className="platform-name">CamelBot's Discord bot</span>
                <span className={st?.state === "error" ? "c-warn" : "faint"}>
                  {st?.problem ?? (ready && st.bot ? `Online as ${st.bot.name}` : st?.configured ? "Connecting…" : "Make a bot for CamelBot and paste its token below")}
                </span>
              </span>
            </div>
            <div className="panel-pad discord-token">
              <SecretRow name="discordBotToken" source={secrets.discordBotToken ?? "none"} onSaved={load} />
            </div>

            <div className="platform discord-server">
              <span className={`dot ${server ? (server.admin ? "" : "bad") : "off"}`} />
              <span className="platform-text">
                <span className="platform-name">On your server</span>
                <span className={server && !server.admin ? "c-warn" : "faint"}>
                  {server
                    ? server.admin
                      ? st && st.servers.length > 1
                        ? `Administrator · active here, idle on the other ${st.servers.length - 1}`
                        : `${server.name} · Administrator`
                      : `${server.name} · no Administrator permission: invite it again`
                    : st?.servers.length
                      ? "Pick the server CamelBot works in"
                      : ready
                        ? "Invite it to your server with Administrator"
                        : "After the bot is online"}
                </span>
              </span>
              {st && st.servers.length > 1 ? (
                <select className="field" aria-label="Server" value={server?.id ?? ""} onChange={(e) => void post("/api/discord/server", "Server changed", { id: e.target.value })}>
                  {server ? null : <option value="">Pick a server</option>}
                  {st.servers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {st?.invite && (!server || !server.admin) ? (
                <a className="btn small primary" href={st.invite} target="_blank" rel="noreferrer">
                  Invite CamelBot
                </a>
              ) : st?.invite && ready ? (
                <a className="btn small" href={st.invite} target="_blank" rel="noreferrer">
                  Add to a server
                </a>
              ) : null}
            </div>

            <div className="platform">
              <span className={`dot ${st?.owner?.name ? "" : "off"}`} />
              <span className="platform-text">
                <span className="platform-name">Your Discord account</span>
                <span className="faint">{st?.owner?.name ? `${st.owner.name} · ${OWNER_FROM[st.owner.from]}. Only this account gives orders.` : "Shown once CamelBot is on your server"}</span>
              </span>
              {server && st?.members.length ? (
                <select className="field discord-owner" aria-label="Your Discord account" value={st.owner?.id ?? ""} onChange={(e) => void patch({ ownerId: e.target.value }, "Your account changed")}>
                  {st.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            {server?.above.count ? (
              <div className="platform">
                <span className="dot wait" />
                <span className="platform-text">
                  <span className="platform-name">CamelBot's role is below some people's</span>
                  <span className="faint">
                    {server.above.names.join(", ")}
                    {server.above.count > server.above.names.length ? ` and ${server.above.count - server.above.names.length} more` : ""}: CamelBot cannot kick, ban, time out or rename them. Server
                    Settings → Roles: drag CamelBot above their roles.
                  </span>
                </span>
              </div>
            ) : null}
          </section>

          {server && s ? (
            <section className="panel" aria-label="Voice">
              <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "8px 12px", borderBottom: "1px solid var(--line)" }}>
                <h2 className="section-title">
                  Voice <Help entry={PANEL_HELP.discordVoice} />
                </h2>
                <span className="spacer" />
                <select className="field" aria-label="Voice channel to join" value={joinTo} onChange={(e) => setJoinTo(e.target.value)}>
                  <option value="">{kingIn ? `Where you are (${kingIn.name})` : "Where you are"}</option>
                  {st?.voiceChannels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn small primary" onClick={() => void post("/api/discord/voice/join", "CamelBot joined", { channelId: joinTo || null })}>
                  Join
                </button>
                {here ? (
                  <button type="button" className="btn small" onClick={() => void post("/api/discord/voice/leave", "CamelBot left")}>
                    Leave
                  </button>
                ) : null}
              </div>
              <div className="discord-rooms">
                {st?.voiceChannels.filter((c) => c.people.length || c.id === here?.id).length ? (
                  st.voiceChannels
                    .filter((c) => c.people.length || c.id === here?.id)
                    .map((c) => (
                      <div key={c.id} className="discord-room">
                        <span className="discord-room-name">{c.name}</span>
                        <span className="discord-people">
                          {c.id === here?.id ? <span className="pill p-green">CamelBot</span> : null}
                          {c.people.map((p) => (
                            <span key={p.id} className={`pill ${p.king ? "p-king" : "p-muted"}`} title={p.king ? "You" : undefined}>
                              {p.name}
                            </span>
                          ))}
                        </span>
                      </div>
                    ))
                ) : (
                  <span className="faint">Nobody is in a voice channel.</span>
                )}
              </div>
              <div className="panel-pad stack" style={{ gap: 10, borderTop: "1px solid var(--line)" }}>
                <div className="setting">
                  <span className="stack" style={{ gap: 2 }}>
                    <span>Listen in voice</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      Whoever says “{settings?.bot.name ?? "CamelBot"}” gets an answer out loud. Your spoken orders run like typed ones.
                    </span>
                  </span>
                  <Toggle label="" checked={s.listen} onChange={(v) => void patch({ listen: v }, v ? "CamelBot listens in voice" : "CamelBot stopped listening")} />
                </div>
                <div className="setting">
                  <span>Listens to</span>
                  <Seg label="Listens to" value={s.listenTo} onChange={(v) => void patch({ listenTo: v })} options={[["everyone", "Everyone"], ["king", "Only you"]]} />
                </div>
                <div className="setting">
                  <span className="stack" style={{ gap: 2 }}>
                    <span>Go on without its name</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      After it answers someone, they can keep talking to it this long.
                    </span>
                  </span>
                  <Num value={s.followupSeconds} min={0} max={120} unit="s" onChange={(n) => void patch({ followupSeconds: Math.max(0, Math.min(120, Math.round(n))) })} />
                </div>
                <SecretRow name="groqApiKey" source={secrets.groqApiKey ?? "none"} onSaved={load} />
                <span className="faint" style={{ fontSize: 12 }}>
                  {st?.voice.stt === "groq"
                    ? "Groq turns speech into text."
                    : st?.voice.stt === "gemini"
                      ? "Gemini turns speech into text for now (slower). A Groq key makes answers quicker."
                      : "Listening needs a Groq key (or the Gemini key under Settings → AI)."}
                </span>
              </div>
            </section>
          ) : null}

          {server && s ? <LiveMessage s={s} st={st} placeholder={lines.word("discord.live")} onSave={patch} onTest={() => void post("/api/discord/live/test", "Test message posted")} /> : null}

          {server && s && st ? <StudioProducts s={s} st={st} onSave={patch} /> : null}
        </div>

        <div className="col-side">
          {s ? (
            <section className="panel panel-pad stack" aria-label="Talking and moderation" style={{ gap: 10 }}>
              <h2 className="section-title">
                Talking and moderation <Help entry={PANEL_HELP.discordTalk} />
              </h2>
              <div className="setting">
                <span className="stack" style={{ gap: 2 }}>
                  <span>Answers anyone</span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    who says its name, mentions or replies to it. You always get an answer.
                  </span>
                </span>
                <Toggle label="" checked={s.replies} onChange={(v) => void patch({ replies: v })} />
              </div>
              <div className="setting">
                <span className="stack" style={{ gap: 2 }}>
                  <span>Moderates text channels</span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    banned words, spam and floods, with your Kick rules (Settings → Moderation). Links are fine here. Admins and mods are never touched.
                  </span>
                </span>
                <Toggle label="" checked={s.automod} onChange={(v) => void patch({ automod: v })} />
              </div>
            </section>
          ) : null}

          {server && s && st ? <TesterRequests s={s} st={st} onSave={patch} /> : null}

          {server && s && st ? <AutoPosts s={s} st={st} onSave={patch} /> : null}

          {server && s ? (
            <section className="panel" aria-label="Sub role">
              <div className="panel-pad stack" style={{ gap: 10, borderBottom: "1px solid var(--line)" }}>
                <h2 className="section-title">
                  Kick sub role <Help entry={PANEL_HELP.discordSubs} />
                </h2>
                <span className="faint" style={{ fontSize: 12 }}>
                  Viewers type /link on your server and the code in Kick chat. Kick subs get the role; it goes when the sub ends.
                </span>
                <span className="row" style={{ gap: 8 }}>
                  <select className="field" aria-label="Sub role" style={{ flex: 1, minWidth: 0 }} value={s.subRoleId} onChange={(e) => void patch({ subRoleId: e.target.value }, e.target.value ? "Sub role picked" : "No sub role")}>
                    <option value="">No role</option>
                    {st?.roles.map((r) => (
                      <option key={r.id} value={r.id} disabled={(r.mod || r.tooHigh) && r.id !== s.subRoleId}>
                        {r.name}
                        {r.mod ? " · mod rights" : r.tooHigh ? " · above CamelBot" : ""}
                      </option>
                    ))}
                  </select>
                  {!s.subRoleId || subRoleBad ? (
                    <button type="button" className="btn small primary" onClick={() => void post("/api/discord/sub-role", "Sub role made")}>
                      Make one
                    </button>
                  ) : null}
                </span>
                {subRoleBad ? (
                  <span className="c-warn" style={{ fontSize: 12 }}>
                    {subRoleBad.mod
                      ? `${subRoleBad.name} has moderator rights, so CamelBot does not use it: every linked sub would get them, and linked mods who do not sub would lose it. Pick a plain role or make one.`
                      : `${subRoleBad.name} is at or above CamelBot's role, so CamelBot cannot give it. Drag CamelBot above it, or pick another role.`}
                  </span>
                ) : null}
              </div>
              {links.length ? (
                links.map((l) => (
                  <div key={l.discordId} className="platform">
                    <span className="platform-text">
                      <span className="platform-name">{l.discordName}</span>
                      <span className="faint">Kick: {l.kickUsername}</span>
                    </span>
                    <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={() => void api(`/api/discord/links/${l.discordId}`, { method: "DELETE" }).then(load, (err: Error) => notify(err.message, true))}>
                      unlink
                    </button>
                  </div>
                ))
              ) : (
                <div className="panel-pad faint">Nobody has linked yet.</div>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}

/** The "live now" message: where it goes, who it pings and what it says (saved with one button). */
function LiveMessage({ s, st, placeholder, onSave, onTest }: { s: DiscordSettings; st: Status | null; placeholder: string; onSave: (p: Partial<DiscordSettings>, done?: string) => Promise<unknown>; onTest: () => void }) {
  const [text, setText] = useState(s.notify.text);
  useEffect(() => setText(s.notify.text), [s.notify.text]);
  const set = (p: Partial<DiscordSettings["notify"]>, done?: string) => void onSave({ notify: { ...s.notify, ...p } }, done);
  const ping = s.notify.mention === "everyone" || s.notify.mention === "here" || s.notify.mention === "" ? s.notify.mention : "role";
  return (
    <section className="panel panel-pad stack" aria-label="Live message" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8 }}>
        <h2 className="section-title">
          Live message <Help entry={PANEL_HELP.discordLive} />
        </h2>
        <span className="spacer" />
        <Toggle label="Post when you go live" checked={s.notify.enabled} onChange={(v) => set({ enabled: v }, v ? "Live message on" : "Live message off")} />
      </div>
      <div className="setting">
        <span>Channel</span>
        <select className="field" aria-label="Channel for the live message" value={s.notify.channelId} onChange={(e) => set({ channelId: e.target.value })}>
          <option value="">Pick a channel</option>
          {st?.textChannels.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="setting">
        <span>Ping</span>
        <span className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <Seg
            label="Ping"
            value={ping}
            onChange={(v) => set({ mention: v === "role" ? (st?.roles[0]?.id ?? "") : v })}
            options={[
              ["", "Nobody"],
              ["here", "@here"],
              ["everyone", "@everyone"],
              ["role", "A role"],
            ]}
          />
          {ping === "role" ? (
            <select className="field" aria-label="Role to ping" value={s.notify.mention} onChange={(e) => set({ mention: e.target.value })}>
              {st?.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  @{r.name}
                </option>
              ))}
            </select>
          ) : null}
        </span>
      </div>
      <textarea className="field" rows={2} maxLength={500} aria-label="Live message text" placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row" style={{ gap: 8 }}>
        <span className="faint" style={{ fontSize: 12 }}>
          Empty = CamelBot's own line. Marks: <span className="mono">{"{name} {title} {category} {link}"}</span>
        </span>
        <span className="spacer" />
        <button type="button" className="btn small" disabled={!s.notify.channelId} onClick={onTest}>
          Send a test
        </button>
        {text !== s.notify.text ? (
          <button type="button" className="btn small primary" onClick={() => set({ text })}>
            Save
          </button>
        ) : null}
      </div>
    </section>
  );
}
