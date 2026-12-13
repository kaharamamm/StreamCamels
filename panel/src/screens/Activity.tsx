import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ActivityEntry, type ActivityKind } from "../api";
import { ChatText, Header } from "../components";
import { timeOf } from "../format";
import { useLive } from "../store";

const KINDS: Array<[ActivityKind, string]> = [
  ["order", "Your orders"],
  ["reply", "Replies"],
  ["welcome", "Welcomes"],
  ["ai", "AI"],
  ["mod", "Moderation"],
  ["repeat", "Repeats"],
  ["kick", "Kick events"],
  ["timer", "Timers"],
  ["obs", "OBS"],
  ["dota", "Dota"],
  ["system", "System"],
  ["error", "Errors"],
];

function day(at: number, tz: string | undefined): string {
  return new Date(at).toLocaleDateString("en-GB", { timeZone: tz ?? "Europe/Istanbul", weekday: "short", day: "numeric", month: "short" });
}

/** Everything CamelBot did, newest first, live. */
export function Activity() {
  const { settings, activity: liveItems, notify } = useLive();
  const tz = settings?.bot.timezone;
  const [kinds, setKinds] = useState<ActivityKind[]>([]);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ActivityEntry[] | null>(null);
  const [done, setDone] = useState(false);
  const [paused, setPaused] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const query = useCallback(
    (before?: number) => {
      const qs = new URLSearchParams({ limit: "200" });
      if (kinds.length) qs.set("kinds", kinds.join(","));
      if (q.trim()) qs.set("q", q.trim());
      if (before) qs.set("before", String(before));
      return api<ActivityEntry[]>(`/api/activity?${qs.toString()}`);
    },
    [kinds, q],
  );
  useEffect(() => {
    const t = setTimeout(() => {
      query()
        .then((r) => {
          setRows(r);
          setDone(r.length < 200);
        })
        .catch((err: Error) => notify(err.message, true));
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [query, q, notify]);

  // New lines arrive through the live connection; they join the list unless paused.
  const top = rows?.[0]?.id ?? 0;
  const matches = useCallback(
    (a: ActivityEntry) => (!kinds.length || kinds.includes(a.kind)) && (!q.trim() || `${a.text} ${JSON.stringify(a.details ?? {})}`.toLowerCase().includes(q.trim().toLowerCase())),
    [kinds, q],
  );
  const fresh = useMemo(() => liveItems.filter((a) => a.id > top && matches(a)), [liveItems, top, matches]);
  const visibleFresh = paused === null ? fresh : fresh.filter((a) => a.id <= paused);
  const waiting = fresh.length - visibleFresh.length;
  const all = [...visibleFresh, ...(rows ?? [])];

  const older = async () => {
    const last = rows?.[rows.length - 1];
    if (!last) return;
    try {
      const r = await query(last.id);
      setRows([...(rows ?? []), ...r]);
      setDone(r.length < 200);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const toggle = (k: ActivityKind) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]));

  let lastDay = "";
  return (
    <main className="main">
      <Header title="Activity" />
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        <button type="button" className="chip" aria-pressed={kinds.length === 0} onClick={() => setKinds([])}>
          Everything
        </button>
        {KINDS.map(([k, label]) => (
          <button key={k} type="button" className="chip" aria-pressed={kinds.includes(k)} onClick={() => toggle(k)}>
            <span className={`chip-dot k-${k}`} />
            {label}
          </button>
        ))}
        <span className="spacer" />
        <span className="row">
          <label className="search" style={{ width: 200 }}>
            <span className="sr-only">Search activity</span>
            <input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <button type="button" className="btn" aria-pressed={paused !== null} onClick={() => setPaused(paused === null ? (fresh[0]?.id ?? top) : null)}>
            {paused === null ? "Pause" : waiting ? `Resume · ${waiting} new` : "Resume"}
          </button>
        </span>
      </div>

      <section className="log" aria-label="Activity" style={{ gap: 2 }}>
        {rows === null ? <span className="faint">…</span> : null}
        {rows !== null && !all.length ? <span className="faint">Nothing matches.</span> : null}
        {all.map((a) => {
          const d = day(a.at, tz);
          const header = d !== lastDay ? d : null;
          lastDay = d;
          const details = a.details ? Object.entries(a.details) : [];
          return (
            <div key={a.id}>
              {header ? <div className="log-day">{header}</div> : null}
              <button type="button" className="log-line log-btn" aria-expanded={details.length ? open === a.id : undefined} onClick={() => details.length && setOpen(open === a.id ? null : a.id)}>
                <span className="faint">{timeOf(a.at, tz, true)}</span>
                <span className={`kind k-${a.kind}`}>{a.kind}</span>
                <span className="text" style={open === a.id ? { whiteSpace: "normal" } : undefined}>
                  <ChatText text={a.text} />
                  {details.length && open !== a.id ? <span className="faint"> ▸</span> : null}
                </span>
              </button>
              {open === a.id && details.length ? (
                <div className="log-details kv">
                  {details.flatMap(([k, v]) => [
                    <span key={`${k}-k`}>{k}</span>,
                    <span key={`${k}-v`} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      <ChatText text={v} />
                    </span>,
                  ])}
                </div>
              ) : null}
            </div>
          );
        })}
        {rows?.length && !done ? (
          <div style={{ paddingTop: 10 }}>
            <button type="button" className="btn small" onClick={() => void older()}>
              Older
            </button>
          </div>
        ) : null}
      </section>
    </main>
  );
}
