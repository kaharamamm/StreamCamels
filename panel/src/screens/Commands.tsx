import { PANEL_HELP } from "../help";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ChatText, Confirm, Header, Toggle, cols, Help } from "../components";
import { chatPlain } from "../emotes";
import { ago, thousands } from "../format";
import { useInChat } from "../lines";
import { useLive, useNow } from "../store";
import { Dialog } from "./stream/parts";
import { GiveawayPanel } from "./Giveaway";

type Role = "viewer" | "subscriber" | "og" | "vip" | "moderator" | "patron";
interface BuiltIn {
  name: string;
  /** Its name in the chat language (the other one is among the aliases). */
  shown: string;
  aliases: string[];
  description: string;
  defaultRole: Role;
  minRole: Role;
  enabled: boolean;
  removed: boolean;
  defaultCooldown: number;
  cooldownSeconds: number;
  userCooldownSeconds: number;
}
interface Custom {
  name: string;
  response: string;
  minRole: Role;
  uses: number;
  cooldown: number;
  createdBy: string;
  updatedAt: number;
}
interface Timer {
  id: number;
  message: string;
  intervalMinutes: number;
  minChatLines: number;
  lastSentAt: number;
  enabled: boolean;
  createdBy: string;
}
interface Poll {
  question: string;
  options: Array<{ text: string; votes: number }>;
  voters: number;
  endsAt: number;
}
interface Data {
  builtIn: BuiltIn[];
  custom: Custom[];
  timers: Timer[];
  poll: Poll | null;
  minTimerMinutes: number;
  maxPollOptions: number;
}

const ROLES: Array<[Role, string]> = [
  ["viewer", "Everyone"],
  ["subscriber", "Subs and up"],
  ["og", "OGs and up"],
  ["vip", "VIPs and up"],
  ["moderator", "Mods and you"],
  ["patron", "Only you"],
];
const roleLabel = (r: Role) => ROLES.find(([x]) => x === r)?.[1] ?? r;

function RoleSelect({ value, onChange, label }: { value: Role; onChange: (r: Role) => void; label: string }) {
  return (
    <label>
      <span className="sr-only">{label}</span>
      <select className="field compact" value={value} onChange={(e) => onChange(e.target.value as Role)}>
        {ROLES.map(([r, l]) => (
          <option key={r} value={r}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Seconds between uses a command can wait. */
const WAITS = [0, 5, 10, 30, 60, 300];
const waitLabel = (s: number) => (s === 0 ? "No wait" : s < 60 ? `${s} s` : `${s / 60} min`);

/** `each`: the command's own wait per person, which stays when the shared wait is off. */
function WaitSelect({ value, extra, each = 0, onChange, label }: { value: number; extra?: number; each?: number; onChange: (s: number) => void; label: string }) {
  const options = [...new Set([...WAITS, value, ...(extra === undefined ? [] : [extra])])].sort((a, b) => a - b);
  return (
    <label>
      <span className="sr-only">{label}</span>
      <select className="field compact" style={{ width: 112 }} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((s) => (
          <option key={s} value={s}>
            {s === 0 && each > 0 ? `${waitLabel(each)} each` : waitLabel(s)}
          </option>
        ))}
      </select>
    </label>
  );
}

const CUSTOM_COLS = cols("120px minmax(0,1fr) 110px 64px 56px 110px", "minmax(0,0.8fr) minmax(0,1.2fr) 84px");
const TIMER_COLS = cols("50px minmax(0,1fr) 90px 90px 110px", "50px minmax(0,1fr) 64px 84px");
const BUILTIN_COLS = cols("50px minmax(0,0.9fr) minmax(0,1.4fr) 150px 140px 28px", "50px minmax(0,1fr) 140px 28px");
const REMOVED_COLS = cols("minmax(0,0.9fr) minmax(0,1.4fr) 110px", "minmax(0,1fr) 110px");

/** "2 min ago", ticking on its own so the whole table does not redraw every second. */
function Ago({ at }: { at: number }) {
  return <>{ago(at, useNow(1000))}</>;
}

function SecondsLeft({ endsAt }: { endsAt: number }) {
  return <>{Math.max(0, Math.ceil((endsAt - useNow(1000)) / 1000))}</>;
}

export function Commands() {
  const { notify, live, changed } = useLive();
  const say = useInChat();
  const [data, setData] = useState<Data | null>(null);
  const [editCmd, setEditCmd] = useState<{ oldName: string | null; name: string; response: string; minRole: Role; cooldown: number } | null>(null);
  const [editTimer, setEditTimer] = useState<{ id: number | null; message: string; minutes: number; lines: number } | null>(null);
  const [removing, setRemoving] = useState<{ kind: "cmd"; name: string } | { kind: "timer"; id: number } | null>(null);
  const [q, setQ] = useState("");
  const [pollQ, setPollQ] = useState("");
  const [pollOpts, setPollOpts] = useState("");
  const [pollMin, setPollMin] = useState(2);

  const load = useCallback(() => {
    api<Data>("/api/commands")
      .then(setData)
      .catch((err: Error) => notify(err.message, true));
  }, [notify]);
  // Commands, timers and polls changed in chat or by an order show up here at once.
  useEffect(load, [load, changed.commands]);
  // While a poll is open, its counts update every few seconds.
  useEffect(() => {
    if (!data?.poll) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [data?.poll, load]);

  const post = async (path: string, body: unknown, done?: string) => {
    try {
      await api(path, { method: "POST", body });
      if (done) notify(done);
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  const kept = (data?.builtIn ?? []).filter((c) => !c.removed);
  const removed = (data?.builtIn ?? []).filter((c) => c.removed);
  const filtered = kept.filter((c) => {
    const s = q.trim().toLowerCase();
    return !s || c.name.includes(s) || c.shown.includes(s) || c.aliases.some((a) => a.includes(s)) || c.description.toLowerCase().includes(s);
  });
  const offCount = kept.filter((c) => !c.enabled).length;
  const pollOptions = pollOpts.split("\n").map((o) => o.trim()).filter(Boolean);

  return (
    <main className="main">
      <Header title="Bot Commands" />

      <div className="split">
        <div className="col-main">
          <section className="panel" aria-label="Your commands">
            <div className="panel-pad row" style={{ justifyContent: "space-between" }}>
              <h2 className="section-title">
                Your commands <Help entry={PANEL_HELP.yourCommands} />
              </h2>
              <button type="button" className="btn primary small" onClick={() => setEditCmd({ oldName: null, name: "", response: "", minRole: "viewer", cooldown: 5 })}>
                New command
              </button>
            </div>
            <div className="table-head" style={CUSTOM_COLS}>
              <span>Command</span>
              <span>CamelBot says</span>
              <span className="wide-only">Who</span>
              <span className="wide-only">Wait</span>
              <span className="wide-only">Used</span>
              <span />
            </div>
            {data?.custom.length ? (
              data.custom.map((c) => (
                <div key={c.name} className="table-row" style={CUSTOM_COLS}>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    !{c.name}
                  </span>
                  <span style={{ color: "var(--text-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={c.response}>
                    {c.response}
                  </span>
                  <span className="muted wide-only">{roleLabel(c.minRole)}</span>
                  <span className="muted wide-only">{waitLabel(c.cooldown)}</span>
                  <span className="mono wide-only">{thousands(c.uses)}</span>
                  <span className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                    <button type="button" className="btn small" onClick={() => setEditCmd({ oldName: c.name, name: c.name, response: c.response, minRole: c.minRole, cooldown: c.cooldown })}>
                      Edit
                    </button>
                    <button type="button" className="link-btn" aria-label={`Remove !${c.name}`} onClick={() => setRemoving({ kind: "cmd", name: c.name })}>
                      ×
                    </button>
                  </span>
                </div>
              ))
            ) : (
              <div className="panel-pad faint">{data ? say("None yet. Mods can also add them in chat with !komut ekle.") : "…"}</div>
            )}
          </section>

          <section className="panel" aria-label="Timed messages">
            <div className="panel-pad row" style={{ justifyContent: "space-between" }}>
              <span className="stack" style={{ gap: 2 }}>
                <h2 className="section-title">
                  Timed messages <Help entry={PANEL_HELP.timers} />
                </h2>
                <span className="faint" style={{ fontSize: 12 }}>
                  Sent only while you are live, and only when people chatted since the last one.
                </span>
              </span>
              <button type="button" className="btn primary small" onClick={() => setEditTimer({ id: null, message: "", minutes: 20, lines: 5 })}>
                New timed message
              </button>
            </div>
            <div className="table-head" style={TIMER_COLS}>
              <span>On</span>
              <span>Message</span>
              <span>Every</span>
              <span className="wide-only">Last sent</span>
              <span />
            </div>
            {data?.timers.length ? (
              data.timers.map((t) => (
                <div key={t.id} className="table-row" style={{ ...TIMER_COLS, opacity: t.enabled ? 1 : 0.6 }}>
                  <Toggle checked={t.enabled} onChange={(v) => void post(`/api/timers/${t.id}`, { enabled: v }, v ? "Timed message on" : "Timed message off")} label="" />
                  <span style={{ color: "var(--text-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={chatPlain(t.message)}>
                    <ChatText text={t.message} />
                  </span>
                  <span className="mono">{t.intervalMinutes} min</span>
                  <span className="muted wide-only">{t.lastSentAt && t.lastSentAt > 0 ? <Ago at={t.lastSentAt} /> : "never"}</span>
                  <span className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                    <button type="button" className="btn small" onClick={() => setEditTimer({ id: t.id, message: t.message, minutes: t.intervalMinutes, lines: t.minChatLines })}>
                      Edit
                    </button>
                    <button type="button" className="link-btn" aria-label={`Remove timed message ${t.id}`} onClick={() => setRemoving({ kind: "timer", id: t.id })}>
                      ×
                    </button>
                  </span>
                </div>
              ))
            ) : (
              <div className="panel-pad faint">{data ? "None yet. Good for your socials, rules or Discord link." : "…"}</div>
            )}
          </section>

          <section className="panel" aria-label="CamelBot's commands">
            <div className="panel-pad row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <span className="stack" style={{ gap: 2 }}>
                <h2 className="section-title">
                  CamelBot's commands <Help entry={PANEL_HELP.builtinCommands} />
                </h2>
                <span className="faint" style={{ fontSize: 12 }}>
                  {data ? `${kept.length} commands${offCount ? ` · ${offCount} off` : ""}${removed.length ? ` · ${removed.length} removed` : ""}. Off or removed commands answer nothing.` : "…"}
                </span>
              </span>
              <label className="search" style={{ width: 200 }}>
                <span className="sr-only">Search commands</span>
                <input type="search" placeholder="Find a command" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
            </div>
            <div className="table-head" style={BUILTIN_COLS}>
              <span>On</span>
              <span>Command</span>
              <span className="wide-only">What it does</span>
              <span>Who can use it</span>
              <span className="wide-only">Wait</span>
              <span />
            </div>
            {filtered.map((c) => (
              <div key={c.name} className="table-row" style={{ ...BUILTIN_COLS, opacity: c.enabled ? 1 : 0.6 }}>
                <Toggle checked={c.enabled} onChange={(v) => void post("/api/commands/builtin", { name: c.name, enabled: v }, `!${c.shown} ${v ? "on" : "off"}`)} label="" />
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    !{c.shown}
                  </span>
                  {c.aliases.length ? (
                    <span className="faint mono" style={{ fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={c.aliases.map((a) => `!${a}`).join(" ")}>
                      {c.aliases.map((a) => `!${a}`).join(" ")}
                    </span>
                  ) : null}
                  <span className="muted narrow-only" style={{ fontSize: 12 }}>
                    {c.description}
                  </span>
                </span>
                <span className="muted wide-only">{c.description}</span>
                <span className="row" style={{ gap: 4 }}>
                  <RoleSelect value={c.minRole} label={`Who can use !${c.shown}`} onChange={(r) => void post("/api/commands/builtin", { name: c.name, minRole: r }, `!${c.shown}: ${roleLabel(r).toLowerCase()}`)} />
                  {c.minRole !== c.defaultRole ? (
                    <button type="button" className="link-btn" title={`Back to the default (${roleLabel(c.defaultRole)})`} aria-label={`Reset who can use !${c.shown}`} onClick={() => void post("/api/commands/builtin", { name: c.name, minRole: c.defaultRole }, "Back to the default")}>
                      ↺
                    </button>
                  ) : null}
                </span>
                <span className="row wide-only" style={{ gap: 4 }}>
                  <WaitSelect value={c.cooldownSeconds} extra={c.defaultCooldown} each={c.userCooldownSeconds} label={`Wait between uses of !${c.shown}`} onChange={(s) => void post("/api/commands/builtin", { name: c.name, cooldown: s }, `!${c.shown}: ${waitLabel(s).toLowerCase()}`)} />
                  {c.cooldownSeconds !== c.defaultCooldown ? (
                    <button type="button" className="link-btn" title={`Back to the default (${waitLabel(c.defaultCooldown)})`} aria-label={`Reset the wait for !${c.shown}`} onClick={() => void post("/api/commands/builtin", { name: c.name, cooldown: null }, "Back to the default")}>
                      ↺
                    </button>
                  ) : null}
                </span>
                <button type="button" className="link-btn" title={`Remove !${c.shown} from the list`} aria-label={`Remove !${c.shown}`} onClick={() => void post("/api/commands/builtin", { name: c.name, removed: true }, `!${c.shown} removed (Removed commands brings it back)`)}>
                  ×
                </button>
              </div>
            ))}
            {q.trim() && !filtered.length ? <div className="panel-pad faint">No command matches “{q.trim()}”.</div> : null}
          </section>

          {removed.length ? (
            <details className="panel removed-cmds">
              <summary className="panel-pad row" style={{ justifyContent: "space-between" }}>
                <span className="section-title">Removed commands · {removed.length}</span>
                <span className="faint" style={{ fontSize: 12 }}>
                  They answer nothing; their names are free for your own commands.
                </span>
              </summary>
              {removed.map((c) => (
                <div key={c.name} className="table-row" style={REMOVED_COLS}>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    !{c.shown}
                  </span>
                  <span className="muted wide-only">{c.description}</span>
                  <span className="row" style={{ justifyContent: "flex-end" }}>
                    <button type="button" className="btn small" onClick={() => void post("/api/commands/builtin", { name: c.name, removed: false }, `!${c.shown} is back`)}>
                      Bring back
                    </button>
                  </span>
                </div>
              ))}
            </details>
          ) : null}
        </div>

        <div className="col-side">
          <section className="panel panel-pad stack" aria-label="Poll" style={{ gap: 10 }}>
            <h2 className="section-title">
              Polls <Help entry={PANEL_HELP.chatPoll} />
            </h2>
            {data?.poll ? (
              <>
                <span style={{ fontWeight: 600 }}>{data.poll.question}</span>
                {data.poll.options.map((o, i) => {
                  const pct = data.poll && data.poll.voters ? Math.round((o.votes / data.poll.voters) * 100) : 0;
                  return (
                    <div key={i} className="stack" style={{ gap: 4 }}>
                      <span className="row" style={{ justifyContent: "space-between" }}>
                        <span>
                          <span className="mono faint">{i + 1}</span> {o.text}
                        </span>
                        <span className="mono">
                          {o.votes} · {pct}%
                        </span>
                      </span>
                      <span className="meter">
                        <span style={{ width: `${pct}%`, background: "var(--green)" }} />
                      </span>
                    </div>
                  );
                })}
                <span className="row" style={{ justifyContent: "space-between" }}>
                  <span className="muted">
                    {data.poll.voters} voted · <SecondsLeft endsAt={data.poll.endsAt} /> s left
                  </span>
                  <button type="button" className="btn small" onClick={() => void post("/api/polls/end", {}, "Poll ended; results posted in chat")}>
                    End now
                  </button>
                </span>
              </>
            ) : (
              <form
                className="stack"
                style={{ gap: 8 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void post("/api/polls/start", { question: pollQ, options: pollOptions, minutes: pollMin }, "Poll posted in chat").then((ok) => {
                    if (ok) {
                      setPollQ("");
                      setPollOpts("");
                    }
                  });
                }}
              >
                <input className="field" placeholder="Question" aria-label="Question" maxLength={120} value={pollQ} onChange={(e) => setPollQ(e.target.value)} />
                <textarea className="field" rows={4} placeholder={`Options, one per line (2 to ${data?.maxPollOptions ?? 5})`} aria-label="Options" value={pollOpts} onChange={(e) => setPollOpts(e.target.value)} />
                <span className="row" style={{ justifyContent: "space-between" }}>
                  <label className="row" style={{ gap: 6 }}>
                    <span className="muted">Open for</span>
                    <select className="field compact" value={pollMin} onChange={(e) => setPollMin(Number(e.target.value))}>
                      {[1, 2, 3, 5, 10, 15, 30].map((m) => (
                        <option key={m} value={m}>
                          {m} min
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="btn primary" disabled={!pollQ.trim() || pollOptions.length < 2 || pollOptions.length > (data?.maxPollOptions ?? 5)}>
                    Start poll
                  </button>
                </span>
                <span className="faint" style={{ fontSize: 12 }}>
                  {live?.isLive ? "Viewers vote by typing the option number." : "You are offline: the poll still goes to chat."}
                </span>
              </form>
            )}
          </section>

          <GiveawayPanel joinWord={data?.builtIn.find((c) => c.name === "katil")?.shown ?? "join"} />

          <section className="panel panel-pad stack" aria-label="Words in replies" style={{ gap: 6 }}>
            <h2 className="section-title">Words you can use in replies</h2>
            <span className="kv">
              <span className="mono">{"{user}"}</span>
              <span>who typed the command</span>
              <span className="mono">{"{target}"}</span>
              <span>the name after the command, e.g. !hug @ali</span>
              <span className="mono">{"{count}"}</span>
              <span>how many times it was used</span>
            </span>
          </section>
        </div>
      </div>

      {editCmd ? (
        <Dialog title={editCmd.oldName ? `Edit !${editCmd.oldName}` : "New command"} onClose={() => setEditCmd(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void post("/api/commands/custom", { ...editCmd, oldName: editCmd.oldName ?? undefined }, editCmd.oldName ? "Saved" : `!${editCmd.name.replace(/^!/, "")} is ready`).then((ok) => ok && setEditCmd(null));
            }}
          >
            <label>
              <span className="label">Name (what viewers type after !)</span>
              <input className="field mono" autoFocus maxLength={25} placeholder="discord" value={editCmd.name} onChange={(e) => setEditCmd({ ...editCmd, name: e.target.value })} />
            </label>
            <label>
              <span className="label">CamelBot says</span>
              <textarea className="field" rows={3} maxLength={450} placeholder="Discord: https://discord.gg/..." value={editCmd.response} onChange={(e) => setEditCmd({ ...editCmd, response: e.target.value })} />
            </label>
            <label>
              <span className="label">Who can use it</span>
              <select className="field" value={editCmd.minRole} onChange={(e) => setEditCmd({ ...editCmd, minRole: e.target.value as Role })}>
                {ROLES.map(([r, l]) => (
                  <option key={r} value={r}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Wait between uses</span>
              <select className="field" value={editCmd.cooldown} onChange={(e) => setEditCmd({ ...editCmd, cooldown: Number(e.target.value) })}>
                {[...new Set([...WAITS, editCmd.cooldown])].sort((a, b) => a - b).map((s) => (
                  <option key={s} value={s}>
                    {waitLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <div className="row end">
              <button type="button" className="btn" onClick={() => setEditCmd(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={!editCmd.name.trim() || !editCmd.response.trim()}>
                Save
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {editTimer ? (
        <Dialog title={editTimer.id ? `Edit timed message #${editTimer.id}` : "New timed message"} onClose={() => setEditTimer(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const body = { message: editTimer.message, intervalMinutes: editTimer.minutes, minChatLines: editTimer.lines };
              void post(editTimer.id ? `/api/timers/${editTimer.id}` : "/api/timers", body, "Saved").then((ok) => ok && setEditTimer(null));
            }}
          >
            <label>
              <span className="label">Message</span>
              <textarea className="field" autoFocus rows={3} maxLength={450} value={editTimer.message} onChange={(e) => setEditTimer({ ...editTimer, message: e.target.value })} />
            </label>
            <div className="row">
              <label className="grow">
                <span className="label">Every (minutes, at least {data?.minTimerMinutes ?? 5})</span>
                <input className="field mono" type="number" min={data?.minTimerMinutes ?? 5} max={600} value={editTimer.minutes} onChange={(e) => setEditTimer({ ...editTimer, minutes: Number(e.target.value) })} />
              </label>
              <label className="grow">
                <span className="label">Only after this many chat lines</span>
                <input className="field mono" type="number" min={0} max={100} value={editTimer.lines} onChange={(e) => setEditTimer({ ...editTimer, lines: Number(e.target.value) })} />
              </label>
            </div>
            <div className="row end">
              <button type="button" className="btn" onClick={() => setEditTimer(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={!editTimer.message.trim() || editTimer.minutes < (data?.minTimerMinutes ?? 5)}>
                Save
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {removing ? (
        <Confirm
          title={removing.kind === "cmd" ? `Remove !${removing.name}?` : `Remove timed message #${removing.id}?`}
          text="This can't be undone."
          action="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const r = removing;
            setRemoving(null);
            if (r.kind === "cmd") void post("/api/commands/custom/remove", { name: r.name }, "Removed");
            else void post(`/api/timers/${r.id}/remove`, {}, "Removed");
          }}
        />
      ) : null}
    </main>
  );
}
