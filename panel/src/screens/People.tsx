import { PANEL_HELP } from "../help";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ChatEntry } from "../api";
import { ChatText, Confirm, Header, cols, Help } from "../components";
import { ago, thousands, timeOf } from "../format";
import { useLive, useNow } from "../store";

type Filter = "all" | "regulars" | "new" | "staff" | "subs" | "strikes" | "remembered";
interface Person {
  userId: number;
  username: string;
  nickname: string | null;
  role: string;
  firstSeen: number;
  lastSeen: number;
  messages: number;
  facts: number;
  aiReplies: number;
  strikes: number;
  forget: boolean;
  timedOutUntil: number | null;
  banned: boolean;
}
interface List {
  total: number;
  newToday: number;
  more: boolean;
  people: Person[];
}
interface Detail {
  userId: number;
  username: string;
  role: string;
  firstSeen: number;
  lastSeen: number;
  messages: number;
  profile: { nickname: string | null; facts: string[]; aiReplies: number; hostility: number; forget: boolean };
  strikes: Array<{ at: number; kind: string }>;
  record: Array<{ id: number; at: number; action: string; reason: string; detail: string | null; by: string }>;
  support: Array<{ type: string; times: number; amount: number; last: number }>;
  timedOutUntil: number | null;
  banned: boolean;
  recent: ChatEntry[];
}

const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["regulars", "Regulars"],
  ["new", "New today"],
  ["staff", "Mods & VIPs"],
  ["subs", "Subs"],
  ["strikes", "Strikes"],
  ["remembered", "Remembered"],
];
const ROLE_LABEL: Record<string, string> = { viewer: "Viewer", subscriber: "Sub", og: "OG", vip: "VIP", moderator: "Mod", patron: "You" };
const STRIKE: Record<string, string> = { link: "Link", spam: "Spam", flood: "Flood", slur: "Slur", threat: "Threat", repeat: "Repeat question" };
const SUPPORT: Record<string, (s: { times: number; amount: number }) => string> = {
  follow: () => "Followed",
  sub: (s) => `Subbed ${s.times}×`,
  gift: (s) => `Gifted ${thousands(s.amount)} sub${s.amount === 1 ? "" : "s"}`,
  kicks: (s) => `${thousands(s.amount)} KICKs`,
  reward: (s) => `${s.times} reward${s.times === 1 ? "" : "s"} redeemed`,
};
const TIMEOUTS: Array<[number, string]> = [
  [1, "1 min"],
  [10, "10 min"],
  [60, "1 hour"],
  [1440, "1 day"],
  [10080, "7 days"],
];

function date(at: number, tz: string | undefined): string {
  return new Date(at).toLocaleDateString("en-GB", { timeZone: tz ?? "Europe/Istanbul", day: "numeric", month: "short", year: "numeric" });
}

function StatusPill({ p, now }: { p: { banned: boolean; timedOutUntil: number | null; strikes?: number }; now: number }) {
  if (p.banned) return <span className="pill p-red">Banned</span>;
  if (p.timedOutUntil && p.timedOutUntil > now) return <span className="pill p-red">Timed out</span>;
  if (p.strikes) return <span className="pill p-warn">{p.strikes} strike{p.strikes === 1 ? "" : "s"}</span>;
  return null;
}

export function People() {
  const { settings, notify, activity, changed } = useLive();
  const tz = settings?.bot.timezone;
  const now = useNow(10_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [list, setList] = useState<List | null>(null);
  const [shown, setShown] = useState(100);
  const [selected, setSelected] = useState<number | null>(null);

  const load = useCallback(() => {
    const qs = new URLSearchParams({ filter });
    if (q.trim()) qs.set("q", q.trim());
    api<List>(`/api/people?${qs.toString()}`)
      .then((l) => {
        setList(l);
        setShown(100);
      })
      .catch((err: Error) => notify(err.message, true));
  }, [filter, q, notify]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  const lastMod = activity.find((a) => a.kind === "mod" || a.kind === "repeat")?.id;
  useEffect(() => {
    if (lastMod) load();
  }, [lastMod, load]);
  // Memory changes from chat refresh the list, unless "more" was used (that would jump back to the first 100).
  const longList = useRef(false);
  longList.current = (list?.people.length ?? 0) > 100;
  useEffect(() => {
    if (changed.people && !longList.current) load();
  }, [changed.people, load]);

  const more = async () => {
    if (!list) return;
    const qs = new URLSearchParams({ filter, offset: String(list.people.length) });
    if (q.trim()) qs.set("q", q.trim());
    try {
      const next = await api<List>(`/api/people?${qs.toString()}`);
      setList({ ...next, people: [...list.people, ...next.people] });
      setShown((s) => s + 100);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const grid = cols("minmax(0,1.4fr) 64px 86px 96px 70px 96px", "minmax(0,1fr) 84px 96px");
  return (
    <main className="main">
      <Header title="People" />
      <section className="tiles" aria-label="Totals">
        <div className="tile">
          <span className="tile-label">Known</span>
          <span className="tile-value">{list ? thousands(list.total) : "—"}</span>
          <span className="tile-note">everyone who chatted</span>
        </div>
        <div className="tile">
          <span className="tile-label">New today</span>
          <span className="tile-value">{list ? thousands(list.newToday) : "—"}</span>
          <span className="tile-note">first message today</span>
        </div>
      </section>

      <div className="split">
        <section className="col-main" aria-label="People" style={{ gap: 10 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
            <div className="seg" role="group" aria-label="Show">
              {FILTERS.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
            <span className="spacer" />
            <label className="search" style={{ width: 220 }}>
              <span className="sr-only">Search people</span>
              <input type="search" placeholder="Name or nickname" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          <div className="panel">
            <div className="table-head" style={grid}>
              <span>Name</span>
              <span className="wide-only">Role</span>
              <span className="wide-only">Messages</span>
              <span>Last seen</span>
              <span className="wide-only">Memory</span>
              <span />
            </div>
            {list?.people.length ? (
              list.people.slice(0, shown).map((p) => (
                <button
                  key={p.userId}
                  type="button"
                  className="table-row row-btn"
                  aria-pressed={selected === p.userId}
                  style={grid}
                  onClick={() => setSelected(selected === p.userId ? null : p.userId)}
                >
                  <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                    <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.username}</span>
                    {p.nickname ? <span className="faint" style={{ fontSize: 12 }}>“{p.nickname}”</span> : null}
                  </span>
                  <span className="muted wide-only">{ROLE_LABEL[p.role] ?? p.role}</span>
                  <span className="mono wide-only">{thousands(p.messages)}</span>
                  <span className="muted">{ago(p.lastSeen, now)}</span>
                  <span className="muted wide-only">{p.forget ? "forgotten" : p.facts ? `${p.facts} fact${p.facts === 1 ? "" : "s"}` : "—"}</span>
                  <span>
                    <StatusPill p={p} now={now} />
                  </span>
                </button>
              ))
            ) : (
              <div className="panel-pad faint">{list ? "Nobody here." : "…"}</div>
            )}
            {list?.more ? (
              <div className="panel-pad">
                <button type="button" className="btn small" onClick={() => void more()}>
                  Show more
                </button>
              </div>
            ) : null}
          </div>
        </section>

        <div className="col-side">
          {selected !== null ? (
            <PersonCard key={selected} userId={selected} tz={tz} now={now} onChanged={load} onClose={() => setSelected(null)} />
          ) : (
            <section className="panel panel-pad faint">Pick someone to see what CamelBot remembers about them, their messages and their record.</section>
          )}
        </div>
      </div>
    </main>
  );
}

function PersonCard({ userId, tz, now, onChanged, onClose }: { userId: number; tz: string | undefined; now: number; onChanged: () => void; onClose: () => void }) {
  const { notify, changed } = useLive();
  const [d, setD] = useState<Detail | null>(null);
  const [nick, setNick] = useState("");
  const [facts, setFacts] = useState("");
  const [minutes, setMinutes] = useState(10);
  const [ask, setAsk] = useState<"ban" | "forget" | "unban" | null>(null);

  // What was last loaded into the two fields: a reload only replaces a field the King has not edited.
  const loaded = useRef<{ id: number; nick: string; facts: string } | null>(null);
  const load = useCallback(() => {
    api<Detail>(`/api/people/${userId}`)
      .then((x) => {
        setD(x);
        const fresh = { id: userId, nick: x.profile.nickname ?? "", facts: x.profile.facts.join("\n") };
        const before = loaded.current?.id === userId ? loaded.current : null;
        setNick((cur) => (before && cur !== before.nick ? cur : fresh.nick));
        setFacts((cur) => (before && cur !== before.facts ? cur : fresh.facts));
        loaded.current = fresh;
      })
      .catch((err: Error) => notify(err.message, true));
  }, [userId, notify]);
  // Memory, notes and the record change in chat too (a reply, an order, a timeout): the open card follows.
  useEffect(load, [load, changed.people]);

  const post = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, { method: "POST", body });
      notify(done);
      load();
      onChanged();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  if (!d) return <section className="panel panel-pad faint">…</section>;
  const memoryChanged = (nick.trim() || null) !== d.profile.nickname || facts.split("\n").map((f) => f.trim()).filter(Boolean).join("\n") !== d.profile.facts.join("\n");
  const timedOut = d.timedOutUntil !== null && d.timedOutUntil > now;

  return (
    <>
      <section className="panel panel-pad stack" aria-label={d.username} style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 className="section-title" style={{ fontSize: 16 }}>
            {d.username}
          </h2>
          <button type="button" className="link-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <span className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          <span className="muted">{ROLE_LABEL[d.role] ?? d.role}</span>
          <StatusPill p={{ banned: d.banned, timedOutUntil: d.timedOutUntil, strikes: d.strikes.length }} now={now} />
        </span>
        <div className="kv">
          <span>First seen</span>
          <span>{date(d.firstSeen, tz)}</span>
          <span>Last seen</span>
          <span>{ago(d.lastSeen, now)}</span>
          <span>Messages</span>
          <span className="mono">{thousands(d.messages)}</span>
          <span>CamelBot answered</span>
          <span className="mono">{thousands(d.profile.aiReplies)}×</span>
          {d.profile.hostility ? (
            <>
              <span>Picked fights</span>
              <span className="mono c-warn">{d.profile.hostility}×</span>
            </>
          ) : null}
          {d.support.length ? (
            <>
              <span>Support</span>
              <span>{d.support.map((s) => SUPPORT[s.type]?.(s) ?? s.type).join(" · ")}</span>
            </>
          ) : null}
        </div>
        {d.role === "patron" ? null : (
          <div className="row" style={{ flexWrap: "wrap" }}>
            {d.banned || timedOut ? (
              <button type="button" className="btn" onClick={() => setAsk("unban")}>
                {d.banned ? "Unban" : "End timeout"}
              </button>
            ) : (
              <>
                <label>
                  <span className="sr-only">Timeout length</span>
                  <select className="field compact" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                    {TIMEOUTS.map(([m, l]) => (
                      <option key={m} value={m}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="btn" onClick={() => void post("/api/mod/timeout", { userId: d.userId, username: d.username, minutes }, `${d.username} timed out`)}>
                  Timeout
                </button>
                <button type="button" className="btn danger" onClick={() => setAsk("ban")}>
                  Ban
                </button>
              </>
            )}
          </div>
        )}
      </section>

      <section className="panel panel-pad stack" aria-label="Memory" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 className="section-title">
            What CamelBot remembers <Help entry={PANEL_HELP.memory} />
          </h2>
          {d.profile.forget ? <span className="pill p-warn">Asked to be forgotten</span> : null}
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Calls them
          </span>
          <input className="field" maxLength={40} placeholder="Their username" value={nick} onChange={(e) => setNick(e.target.value)} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Facts, one per line (up to 15)
          </span>
          <textarea className="field" rows={5} value={facts} placeholder="Nothing yet" onChange={(e) => setFacts(e.target.value)} />
        </label>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn primary"
            disabled={!memoryChanged}
            onClick={() => void post(`/api/people/${d.userId}/profile`, { nickname: nick.trim() || null, facts: facts.split("\n").map((f) => f.trim()).filter(Boolean) }, "Memory saved")}
          >
            Save
          </button>
          {d.profile.forget ? (
            <button type="button" className="btn" onClick={() => void post(`/api/people/${d.userId}/forget`, { forget: false }, "CamelBot may remember them again")}>
              Remember again
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => setAsk("forget")}>
              Forget them
            </button>
          )}
        </div>
      </section>

      <section className="panel panel-pad stack" aria-label="Strikes and record" style={{ gap: 8 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 className="section-title" title="Rules only count recent strikes: links and spam an hour, slurs a day, repeat questions as set in Settings.">
            Strikes · last 30 days
          </h2>
          {d.strikes.length ? (
            <button type="button" className="btn small" onClick={() => void post(`/api/people/${d.userId}/strikes/clear`, {}, "Strikes forgiven")}>
              Forgive all
            </button>
          ) : null}
        </div>
        {d.strikes.length ? (
          d.strikes.slice(0, 10).map((s, i) => (
            <span key={i} className="row" style={{ justifyContent: "space-between" }}>
              <span>{STRIKE[s.kind] ?? s.kind}</span>
              <span className="mono faint" style={{ fontSize: 12 }}>
                {date(s.at, tz)} {timeOf(s.at, tz)}
              </span>
            </span>
          ))
        ) : (
          <span className="faint">None.</span>
        )}
        {d.record.length ? (
          <>
            <h2 className="section-title" style={{ marginTop: 6 }}>
              Record
            </h2>
            {d.record.slice(0, 10).map((r) => (
              <span key={r.id} className="row" style={{ justifyContent: "space-between", gap: 10 }}>
                <span style={{ minWidth: 0 }}>
                  {r.action} <span className="faint">· {r.reason}{r.by === "auto" ? "" : ` · ${r.by}`}</span>
                </span>
                <span className="mono faint" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                  {date(r.at, tz)}
                </span>
              </span>
            ))}
          </>
        ) : null}
      </section>

      <section className="panel panel-pad stack" aria-label="Recent messages" style={{ gap: 6 }}>
        <h2 className="section-title">Recent messages</h2>
        {d.recent.length ? (
          d.recent.map((c) => (
            <span key={c.id} style={{ display: "grid", gridTemplateColumns: "46px minmax(0,1fr)", gap: 8, fontSize: 13 }}>
              <span className="mono faint" style={{ fontSize: 12 }}>
                {timeOf(c.at, tz)}
              </span>
              <span style={{ color: c.deleted ? "var(--faint)" : "var(--text-2)", textDecoration: c.deleted ? "line-through" : undefined, overflowWrap: "anywhere" }}>
                <ChatText text={c.content} />
              </span>
            </span>
          ))
        ) : (
          <span className="faint">No messages in the last 60 days.</span>
        )}
      </section>

      {ask === "ban" ? (
        <Confirm
          title={`Ban ${d.username}?`}
          text="They can't chat until you unban them. You can unban here or on the Mod page."
          action="Ban"
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            void post("/api/mod/timeout", { userId: d.userId, username: d.username, minutes: null }, `${d.username} banned`);
          }}
        />
      ) : null}
      {ask === "unban" ? (
        <Confirm
          title={d.banned ? `Unban ${d.username}?` : `End ${d.username}'s timeout?`}
          text="They can chat again right away."
          action={d.banned ? "Unban" : "End timeout"}
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            void post("/api/mod/unban", { userId: d.userId, username: d.username }, "Done");
          }}
        />
      ) : null}
      {ask === "forget" ? (
        <Confirm
          title={`Forget ${d.username}?`}
          text="CamelBot deletes their nickname and facts and stops learning about them. Their chat messages and record stay."
          action="Forget"
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            void post(`/api/people/${d.userId}/forget`, { forget: true }, `${d.username} forgotten`);
          }}
        />
      ) : null}
    </>
  );
}
