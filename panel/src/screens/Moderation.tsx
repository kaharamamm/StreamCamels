import { PANEL_HELP } from "../help";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ChatText, Confirm, Header, cols, Help } from "../components";
import { chatPlain } from "../emotes";
import { timeOf } from "../format";
import { useLive, useNow } from "../store";

type Filter = "all" | "auto" | "you" | "timeouts" | "bans";
interface LogEntry {
  id: number;
  at: number;
  userId: number | null;
  username: string | null;
  action: string;
  reason: string;
  detail: string | null;
  by: string;
}
interface Data {
  rules: {
    slurs: { today: number; firstMinutes: number; repeatMinutes: number };
    links: { today: number; from: string; ladder: number[] };
    spam: { today: number; repeats: number; seconds: number; flood: number; floodSeconds: number; ladder: number[] };
    repeat: { today: number; times: number; minutes: number; steps: Array<{ action: string; minutes?: number }> };
  };
  log: LogEntry[];
  timedOut: Array<{ userId: number; username: string; endsAt: number }>;
  banned: Array<{ userId: number; username: string; at: number; by: string; reason: string }>;
  terms: Array<{ term: string; kind: string; addedBy: string }>;
}

const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["auto", "Automatic"],
  ["you", "By you"],
  ["timeouts", "Timeouts"],
  ["bans", "Bans"],
];
const WHY: Record<string, string> = {
  slur: "Slur",
  threat: "Threat",
  link: "Link from a non-sub",
  spam: "Same message again and again",
  flood: "Flooding the chat",
  repeat: "Same question to CamelBot",
  panel: "You, from the panel",
  order: "Your order to CamelBot",
  "kick.com": "Done on kick.com",
};

/** "Why · by" for the narrow layout, without saying the same thing twice ("Your order to CamelBot · you"). */
const byLine = (reason: string, by: string) =>
  (WHY[reason] ?? reason) + ((by === "you" && (reason === "order" || reason === "panel")) || by === "kick.com" ? "" : ` · ${by}`);
const ROLE: Record<string, string> = { viewer: "everyone", subscriber: "subs, VIPs and mods", vip: "VIPs and mods", moderator: "mods only", patron: "only you" };

function length(min: number): string {
  if (min >= 1440 && min % 1440 === 0) return `${min / 1440} d`;
  if (min >= 60 && min % 60 === 0) return `${min / 60} h`;
  return `${min} min`;
}
function ladder(steps: number[]): string {
  return steps.map((m) => (m === 0 ? "warn" : length(m))).join(" → ");
}
function actionLabel(a: string): { text: string; tone: "warn" | "red" | "green" } {
  if (a === "delete+warn") return { text: "Deleted · warned", tone: "warn" };
  if (a === "warn") return { text: "Warned", tone: "warn" };
  if (a === "delete") return { text: "Deleted", tone: "warn" };
  if (a === "ban") return { text: "Banned", tone: "red" };
  if (a === "unban") return { text: "Unbanned", tone: "green" };
  const m = /^timeout (\d+)m$/.exec(a);
  if (m) return { text: `Timeout ${length(Number(m[1]))}`, tone: "red" };
  return { text: a, tone: "warn" };
}
function left(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min left`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left`;
}

const LOG_COLS = cols("60px minmax(0,0.9fr) 130px minmax(0,1.7fr) 52px 76px", "52px minmax(0,1fr) 112px 64px");

export function Moderation() {
  const { settings, activity, notify } = useLive();
  const tz = settings?.bot.timezone;
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState<"slur" | "threat" | "tts">("slur");
  const [termView, setTermView] = useState<"chat" | "tts">("chat");
  const [unban, setUnban] = useState<{ userId: number; username: string; timeout: boolean } | null>(null);

  const load = useCallback(() => {
    api<Data>(`/api/moderation?filter=${filter}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
      .then(setData)
      .catch((err: Error) => notify(err.message, true));
  }, [filter, q, notify]);

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  // Anything moderation-related happening refreshes the screen.
  const lastMod = activity.find((a) => a.kind === "mod" || a.kind === "repeat")?.id;
  useEffect(() => {
    if (lastMod) load();
  }, [lastMod, load]);

  const post = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, { method: "POST", body });
      notify(done);
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  const r = data?.rules;
  const rules = r
    ? [
        { name: "Slurs and threats", today: r.slurs.today, when: "A banned word, any spelling", steps: `delete + ${length(r.slurs.firstMinutes)} → ${length(r.slurs.repeatMinutes)}` },
        { name: "Links", today: r.links.today, when: `Allowed from ${ROLE[r.links.from] ?? r.links.from}`, steps: `delete + ${ladder(r.links.ladder)}` },
        { name: "Spam and floods", today: r.spam.today, when: `Same message ${r.spam.repeats}× in ${r.spam.seconds} s, or ${r.spam.flood} in ${r.spam.floodSeconds} s`, steps: `delete + ${ladder(r.spam.ladder)}` },
        {
          name: "Repeat questions",
          today: r.repeat.today,
          when: `Same question to CamelBot ${r.repeat.times}× in ${r.repeat.minutes} min`,
          steps: r.repeat.steps.map((s) => (s.action === "timeout" ? length(s.minutes ?? 10) : s.action)).join(" → "),
        },
      ]
    : [];
  const active = new Map<number, "timeout" | "ban">();
  for (const t of data?.timedOut ?? []) active.set(t.userId, "timeout");
  for (const b of data?.banned ?? []) active.set(b.userId, "ban");

  return (
    <main className="main">
      <Header title="Moderation" />

      <section className="tiles" aria-label="Rules">
        {rules.map((x) => (
          <div key={x.name} className="tile" style={{ gap: 6 }}>
            <span className="row" style={{ justifyContent: "space-between" }}>
              <span style={{ fontWeight: 600 }}>{x.name}</span>
              <span className={`mono ${x.today ? "c-warn" : "faint"}`} title="today">
                {x.today}
              </span>
            </span>
            <span className="muted">{x.when}</span>
            <span className="mono" style={{ fontSize: 12, color: "var(--text-2)" }}>
              {x.steps}
            </span>
          </div>
        ))}
      </section>

      <div className="split">
        <section className="col-main" aria-label="Mod log" style={{ gap: 10 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
            <h2 className="section-title">
                Mod log <Help entry={PANEL_HELP.modLog} />
              </h2>
            <div className="seg" role="group" aria-label="Show">
              {FILTERS.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
            <span className="spacer" />
            <label className="search" style={{ width: 220 }}>
              <span className="sr-only">Search the log</span>
              <input type="search" placeholder="Name or words" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          <div className="panel">
            <div className="table-head" style={LOG_COLS}>
              <span>Time</span>
              <span>Person</span>
              <span>Action</span>
              <span className="wide-only">Why · what they wrote</span>
              <span className="wide-only">By</span>
              <span />
            </div>
            {data?.log.length ? (
              data.log.map((l) => {
                const a = actionLabel(l.action);
                const hidden = l.reason === "slur" || l.reason === "threat";
                const state = l.userId !== null ? active.get(l.userId) : undefined;
                const canUndo = state && ((state === "ban" && l.action === "ban") || (state === "timeout" && l.action.startsWith("timeout")));
                return (
                  <div key={l.id} className="table-row" style={LOG_COLS}>
                    <span className="mono faint" style={{ fontSize: 12 }}>
                      {timeOf(l.at, tz)}
                    </span>
                    <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.username ?? "—"}</span>
                      <span className="faint narrow-only" style={{ fontSize: 12 }}>
                        {byLine(l.reason, l.by)}
                      </span>
                    </span>
                    <span>
                      <span className={`pill p-${a.tone}`}>{a.text}</span>
                    </span>
                    <span className="wide-only" style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <span>{WHY[l.reason] ?? l.reason}</span>
                      {l.detail ? (
                        <span className="faint" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={hidden ? undefined : chatPlain(l.detail)}>
                          {hidden ? "[hidden: matched a banned word]" : <ChatText text={l.detail} />}
                        </span>
                      ) : null}
                    </span>
                    <span className="muted wide-only">{l.by}</span>
                    <span>
                      {canUndo && l.userId !== null ? (
                        <button type="button" className="btn small" onClick={() => setUnban({ userId: l.userId as number, username: l.username ?? "?", timeout: state === "timeout" })}>
                          {state === "ban" ? "Unban" : "End"}
                        </button>
                      ) : null}
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="panel-pad faint">{data ? "Nothing here yet." : "…"}</div>
            )}
          </div>
        </section>

        <div className="col-side">
          <section className="panel panel-pad stack" aria-label="Timed out now" style={{ gap: 8 }}>
            <h2 className="section-title">Timed out now</h2>
            {data?.timedOut.length ? (
              data.timedOut.map((t) => (
                <div key={t.userId} className="row" style={{ justifyContent: "space-between" }}>
                  <span>
                    <span style={{ fontWeight: 600 }}>{t.username}</span>{" "}
                    <span className="mono c-red" style={{ fontSize: 12 }}>
                      {left(t.endsAt - now)}
                    </span>
                  </span>
                  <button type="button" className="btn small" onClick={() => setUnban({ userId: t.userId, username: t.username, timeout: true })}>
                    End now
                  </button>
                </div>
              ))
            ) : (
              <span className="faint">Nobody.</span>
            )}
          </section>

          <section className="panel panel-pad stack" aria-label="Banned" style={{ gap: 8 }}>
            <h2 className="section-title">Banned</h2>
            {data?.banned.length ? (
              data.banned.map((b) => (
                <div key={b.userId} className="row" style={{ justifyContent: "space-between" }}>
                  <span style={{ display: "flex", flexDirection: "column" }}>
                    <span style={{ fontWeight: 600 }}>{b.username}</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {WHY[b.reason] ?? b.reason} · {new Date(b.at).toLocaleDateString("en-GB", { timeZone: tz })}
                    </span>
                  </span>
                  <button type="button" className="btn small" onClick={() => setUnban({ userId: b.userId, username: b.username, timeout: false })}>
                    Unban
                  </button>
                </div>
              ))
            ) : (
              <span className="faint">Nobody banned by CamelBot or you.</span>
            )}
          </section>

          <section className="panel panel-pad stack" aria-label="Banned words" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 className="section-title">
                Banned words <Help entry={PANEL_HELP.bannedWords} />
              </h2>
              <div className="seg" role="group" aria-label="Which list">
                <button type="button" aria-pressed={termView === "chat"} onClick={() => setTermView("chat")}>
                  Chat {data ? `(${data.terms.filter((t) => t.kind !== "tts").length})` : ""}
                </button>
                <button type="button" aria-pressed={termView === "tts"} onClick={() => setTermView("tts")}>
                  Read aloud {data ? `(${data.terms.filter((t) => t.kind === "tts").length})` : ""}
                </button>
              </div>
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (term.trim()) void post("/api/mod/terms", { term: term.trim(), kind }, "Added").then((ok) => ok && setTerm(""));
              }}
            >
              <label className="grow">
                <span className="sr-only">Word or phrase</span>
                <input className="field" style={{ width: "100%" }} placeholder="Word or phrase" value={term} onChange={(e) => setTerm(e.target.value)} />
              </label>
              <label>
                <span className="sr-only">Kind</span>
                <select className="field" value={kind} onChange={(e) => setKind(e.target.value as "slur" | "threat" | "tts")}>
                  <option value="slur">Slur</option>
                  <option value="threat">Threat</option>
                  <option value="tts">Read-aloud only</option>
                </select>
              </label>
              <button type="submit" className="btn" disabled={!term.trim()}>
                Add
              </button>
            </form>
            <div className="term-list">
              {data?.terms.filter((t) => (termView === "tts") === (t.kind === "tts")).map((t) => (
                <div key={t.term} className="row" style={{ justifyContent: "space-between", padding: "5px 0", borderTop: "1px solid var(--line-soft)" }}>
                  <span className="mono blur-word" tabIndex={0} title="Hover to read" style={{ fontSize: 12, color: "var(--text-2)" }}>
                    {t.term}
                  </span>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="faint" style={{ fontSize: 11 }}>
                      {t.kind === "tts" ? "read aloud" : t.kind}
                    </span>
                    <button type="button" className="link-btn" aria-label={`Remove ${t.term}`} onClick={() => void post("/api/mod/terms/remove", { term: t.term }, "Removed")}>
                      ×
                    </button>
                  </span>
                </div>
              ))}
            </div>
            <span className="faint" style={{ fontSize: 12 }}>
              Matches leetspeak, stretched letters and spacing. Chat: deleted with a timeout; normal swearing stays allowed. Read aloud: never read by CamelBot's voice (chat may still say them).
            </span>
          </section>
        </div>
      </div>

      {unban ? (
        <Confirm
          title={unban.timeout ? `End ${unban.username}'s timeout?` : `Unban ${unban.username}?`}
          text={unban.timeout ? "They can chat again right away." : "They can chat again right away. CamelBot keeps their strikes for the rules' memory time."}
          action={unban.timeout ? "End timeout" : "Unban"}
          onCancel={() => setUnban(null)}
          onConfirm={() => {
            const u = unban;
            setUnban(null);
            void post("/api/mod/unban", { userId: u.userId, username: u.username }, u.timeout ? "Timeout ended" : `${u.username} unbanned`);
          }}
        />
      ) : null}
    </main>
  );
}
