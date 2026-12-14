import { useRef, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Header, Help } from "../components";
import { clock, thousands } from "../format";
import { PANEL_HELP } from "../help";
import { useLive } from "../store";
import { Delta, fmt, hm, niceMax, plural } from "./Earnings";
import { ICON, Svg } from "./clips";
import { P, Path } from "./stream/parts";

type Range = "stream" | "last" | "7d" | "30d" | "all";

interface Numbers {
  avg: number | null;
  peak: number | null;
  messages: number;
  chatters: number;
  newChatters: number;
  follows: number;
  subs: number;
}
interface StreamRow extends Numbers {
  start: number;
  end: number;
  live: boolean;
  minutes: number;
}
interface Goal {
  key: "hours" | "average" | "chatters" | "subs";
  need: number;
  have: number | null;
}
interface Tier {
  id: "streamer" | "verified" | "partner";
  goals: Goal[];
}
interface Point {
  at: number;
  viewers: number | null;
  messages: number;
}
interface Report {
  range: Range;
  session: { start: number; end: number; live: boolean } | null;
  totals: Numbers & { streams: number; minutes: number };
  previous: (Numbers & { minutes: number }) | null;
  timeline: { step: number; points: Point[] } | null;
  streams: StreamRow[];
  top: Array<{ userId: number; name: string; messages: number }>;
  kick: { tiers: Tier[]; since: number | null; empty: boolean; subsOpen: "kick" | "you" | null; checkedAt: number | null };
  markers: Marker[];
}
interface Marker {
  id: number;
  at: number;
  offset: number;
  note: string;
  by: string;
}

/** Viewers and chat keep one colour each on this screen (the Earnings set, checked for colour-blind separation). */
const C = { viewers: "#338ced", chat: "#00a888" } as const;

const KICK_ACHIEVEMENTS = "https://dashboard.kick.com/achievements";
const TIER: Record<Tier["id"], { name: string; gives: string; own: string; href: string }> = {
  streamer: {
    name: "Streamer",
    gives: "Opens subscriptions on your channel.",
    own: "Hours count from your first stream on Kick.",
    href: "https://help.kick.com/en/articles/12273402-how-to-become-a-kick-affiliate-how-kick-streaming-works",
  },
  verified: {
    name: "Verified (the tick)",
    gives: "Last 30 days. Then you apply by email.",
    own: "Also: 2-step sign-in on, 2 VODs in the last 7 days, no rule breaks in 30 days.",
    href: "https://help.kick.com/en/articles/7135949-how-to-become-verified-on-kick-com",
  },
  partner: {
    name: "Partner program",
    gives: "Last 30 days. Then you apply by email.",
    own: "Also: the tick, 250 followers, 3 VODs in 30 days, social links and a filled-in About.",
    href: "https://help.kick.com/en/articles/8894103-how-to-join-the-kick-partner-program",
  },
};
const GOAL: Record<Goal["key"], string> = { average: "Average viewers", hours: "Hours streamed", chatters: "Different chatters", subs: "Active subs" };

const count = (n: number | null | undefined) => (n === null || n === undefined ? "–" : thousands(n));

/** How the streams are doing: viewers, chat and new people over a stream or a stretch of days, and Kick's next steps. */
export function Statistics() {
  const { live, settings, changed, notify } = useLive();
  const tz = settings?.bot.timezone;
  const isLive = Boolean(live?.isLive);
  const [picked, setPicked] = useState<Range | null>(null);
  const range: Range = picked ?? (isLive ? "stream" : "30d");
  const [r, setR] = useState<Report | null>(null);
  // Only the answer for the range picked now is shown (a slow 30-day answer must not land over "This stream").
  const asked = useRef(range);
  asked.current = range;
  const load = useCallback(() => {
    api<Report>(`/api/stats?range=${range}`)
      .then((report) => asked.current === range && setR(report))
      .catch((err: Error) => notify(err.message, true));
  }, [range, notify]);
  useEffect(load, [load, changed.events, changed.stats, isLive]);
  useEffect(() => {
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  // Kick's numbers (subs) are read every 10 minutes; the button reads them now.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    api("/api/stats/refresh", { method: "POST" })
      .then(load)
      .catch((err: Error) => notify(err.message, true))
      .finally(() => setRefreshing(false));
  };
  const markSubsOpen = (open: boolean) => {
    api("/api/stats/subs-open", { method: "POST", body: { open } })
      .then(load)
      .catch((err: Error) => notify(err.message, true));
  };

  const ranges: Array<[Range, string]> = [
    ["stream", isLive ? "This stream" : "Last stream"],
    ["last", isLive ? "Last stream" : "Stream before"],
    ["7d", "7 days"],
    ["30d", "30 days"],
    ["all", "All"],
  ];
  const t = r?.totals;
  // Nothing to compare with when no stream ran then.
  const p = r?.previous?.minutes ? r.previous : null;
  const perMinute = t && t.minutes >= 5 ? t.messages / t.minutes : null;

  return (
    <main className="main">
      <Header title="Statistics">
        <div className="seg small" role="group" aria-label="Show">
          {ranges.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={range === v} onClick={() => setPicked(v)}>
              {l}
            </button>
          ))}
        </div>
      </Header>

      <section className="earn-tiles stat-tiles" aria-label="Totals">
        <StatTile big label="Average viewers" value={count(t?.avg)} now={t?.avg} before={p?.avg} note={t ? `${plural(t.streams, "stream")} · ${hm(t.minutes)} live` : ""} />
        <StatTile label="Peak viewers" value={count(t?.peak)} now={t?.peak} before={p?.peak} note="" />
        <StatTile label="Chat messages" value={count(t?.messages)} now={t?.messages} before={p?.messages} note={perMinute !== null ? `${perMinute >= 10 ? Math.round(perMinute) : perMinute.toFixed(1)} a minute live` : ""} />
        <StatTile label="Different chatters" value={count(t?.chatters)} now={t?.chatters} before={p?.chatters} note={t ? `${thousands(t.newChatters)} for the first time` : ""} />
        <StatTile label="New followers" value={count(t?.follows)} now={t?.follows} before={p?.follows} note="" />
        <StatTile label="Subs" value={count(t?.subs)} now={t?.subs} before={p?.subs} note="own and gifted" />
      </section>

      {range === "stream" || range === "last" ? <StreamCharts timeline={r?.timeline ?? null} live={Boolean(r?.session?.live)} tz={tz} /> : <StreamsChart rows={r?.streams ?? null} tz={tz} />}

      {(range === "stream" || range === "last") && r?.session ? <MarkerList markers={r.markers} tz={tz} onChange={load} /> : null}

      <section className="panel" aria-label="Your next steps on Kick">
        <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "4px 12px", alignItems: "baseline", borderBottom: "1px solid var(--line)" }}>
          <h2 className="section-title">
            Your next steps on Kick <Help entry={PANEL_HELP.kickSteps} />
          </h2>
          {r?.kick.empty ? (
            <span className="muted">nothing counted yet: it starts with your next stream</span>
          ) : r?.kick.since ? (
            <span className="muted">counted since {fmt(tz, { day: "numeric", month: "short" }).format(r.kick.since)}</span>
          ) : null}
          <span className="spacer" />
          {r?.kick.checkedAt ? <span className="faint small">Kick read at {fmt(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(r.kick.checkedAt)}</span> : null}
          <button type="button" className="btn small" onClick={refresh} disabled={refreshing} aria-label="Read Kick's numbers again">
            <Path d={P.refresh} size={14} />
            {refreshing ? "Reading…" : "Refresh"}
          </button>
          <a href={KICK_ACHIEVEMENTS} target="_blank" rel="noreferrer">
            Kick's own count (Achievements) ↗
          </a>
        </div>
        <div className="stat-tiers">
          {r?.kick.tiers.map((x) => (
            <TierCard key={x.id} tier={x} subsOpen={x.id === "streamer" ? (r?.kick.subsOpen ?? null) : null} onSubsOpen={markSubsOpen} />
          ))}
        </div>
      </section>

      <div className="split">
        <section className="panel" aria-label="Streams" style={{ flex: "999 1 560px", minWidth: 0 }}>
          <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)", alignItems: "baseline" }}>
            <h2 className="section-title">Streams</h2>
            <span className="muted">{t ? plural(t.streams, "stream") : ""}</span>
          </div>
          <StreamsTable rows={r?.streams ?? []} tz={tz} />
        </section>
        <section className="panel" aria-label="Most active in chat" style={{ flex: "1 1 280px", maxWidth: 460, minWidth: 0 }}>
          <div className="panel-pad" style={{ borderBottom: "1px solid var(--line)" }}>
            <h2 className="section-title">Most active in chat</h2>
          </div>
          {r?.top.length ? (
            r.top.map((x, i) => (
              <div key={x.userId} className="stat-top">
                <span className="mono faint">{i + 1}</span>
                <span className="earn-fan-name">{x.name}</span>
                <span className="mono">{thousands(x.messages)}</span>
              </div>
            ))
          ) : (
            <div className="panel-pad muted">Nobody yet.</div>
          )}
        </section>
      </div>
    </main>
  );
}

function StatTile({ label, value, now, before, note, big }: { label: string; value: string; now: number | null | undefined; before: number | null | undefined; note: string; big?: boolean }) {
  return (
    <div className="earn-tile">
      <span className="tile-label">{label}</span>
      <span className="earn-tile-row">
        <span className={`earn-tile-value${big ? " stat-big" : ""}`}>{value}</span>
        {now !== null && now !== undefined ? <Delta now={now} before={before} /> : null}
      </span>
      <span className="faint small">{note}</span>
    </div>
  );
}

function TierCard({ tier, subsOpen, onSubsOpen }: { tier: Tier; subsOpen: "kick" | "you" | null; onSubsOpen: (open: boolean) => void }) {
  const x = TIER[tier.id];
  const counted = tier.goals.every((g) => g.have !== null && g.have >= g.need);
  // Subs open on Kick means the first step is done, whatever CamelBot counted (it only counts while it runs).
  const met = counted || subsOpen !== null;
  return (
    <div className="stat-tier">
      <div className="stack" style={{ gap: 2 }}>
        <span className="row" style={{ gap: 8, justifyContent: "space-between" }}>
          <h3>{x.name}</h3>
          {met ? <span className="pill p-green">{tier.id !== "streamer" ? "Numbers reached" : counted ? "Reached" : "Subs open"}</span> : null}
        </span>
        <span className="muted">{x.gives}</span>
      </div>
      {(met && !counted ? [] : tier.goals).map((g) => {
        const done = g.have !== null && g.have >= g.need;
        return (
          <div key={g.key} className="stat-goal">
            <span>{GOAL[g.key]}</span>
            <span className={`stat-goal-have${done ? " met" : ""}`}>
              {done ? "✓ " : ""}
              {count(g.have)} <span className="faint">/ {thousands(g.need)}</span>
            </span>
            <span className={`stat-meter${done ? " met" : ""}`} role="progressbar" aria-label={GOAL[g.key]} aria-valuemin={0} aria-valuemax={g.need} aria-valuenow={Math.min(g.have ?? 0, g.need)}>
              <span style={{ width: `${Math.min(100, ((g.have ?? 0) / g.need) * 100)}%` }} />
            </span>
          </div>
        );
      })}
      {tier.id === "streamer" && !counted ? (
        subsOpen === "kick" ? (
          <span className="muted small">Kick shows subscribers on your channel, so subs are open.</span>
        ) : subsOpen === "you" ? (
          <span className="muted small">
            You marked subs as open.{" "}
            <button type="button" className="btn tiny" onClick={() => onSubsOpen(false)}>
              Undo
            </button>
          </span>
        ) : (
          <span className="row" style={{ gap: 8 }}>
            <button type="button" className="btn small" onClick={() => onSubsOpen(true)}>
              My subs are already open
            </button>
          </span>
        )
      ) : null}
      <span className="stat-own">
        {x.own}{" "}
        <a href={x.href} target="_blank" rel="noreferrer">
          Kick's rules ↗
        </a>
      </span>
    </div>
  );
}

const NOTHING = "Viewers are counted every minute while you are live, from your next stream on. Kick gives no history of past streams.";

function Grid({ max, parts = 4, empty = false }: { max: number; parts?: number; empty?: boolean }) {
  return (
    <>
      {Array.from({ length: parts + 1 }, (_, i) => 1 - i / parts).map((f) => (
        <span key={f} className="earn-grid" style={{ top: `${(1 - f) * 100}%` }}>
          {empty ? null : <span className="earn-grid-label">{thousands(Math.round(max * f * 10) / 10)}</span>}
        </span>
      ))}
    </>
  );
}

/** At least 4, so the grid's quarter lines are whole people. */
const top = (n: number) => Math.max(4, niceMax(n));

/** One stream: viewers as a line, and the chat's pace under it on its own scale; the pointer reads both. */
function StreamCharts({ timeline, live, tz }: { timeline: Report["timeline"]; live: boolean; tz: string | undefined }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = timeline?.points ?? [];
  const n = pts.length;
  const maxV = top(Math.max(0, ...pts.map((x) => x.viewers ?? 0)) * 1.05);
  const maxC = top(Math.max(0, ...pts.map((x) => x.messages)));
  const x = (i: number) => ((i + 0.5) / Math.max(1, n)) * 100;
  let path = "";
  pts.forEach((q, i) => {
    if (q.viewers === null) return;
    const fresh = i === 0 || pts[i - 1]!.viewers === null;
    path += `${fresh ? "M" : "L"}${x(i) * 10} ${(1 - q.viewers / maxV) * 300} `;
  });
  const counted = pts.some((q) => q.viewers !== null);
  const at = hover !== null ? pts[hover] : undefined;
  const time = (ms: number) => fmt(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  const labels = n ? [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (n - 1))).filter((v, i, a) => a.indexOf(v) === i) : [];
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setHover(n ? Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * n))) : null);
  };
  const hooks = { onPointerMove: move, onPointerLeave: () => setHover(null) };
  const cross = hover !== null ? <span className="stat-cross" style={{ left: `${x(hover)}%` }} /> : null;
  return (
    <section className="panel panel-pad stack" aria-label="Viewers and chat" style={{ gap: 10 }}>
      <h2 className="section-title">Viewers{live ? " · live" : ""}</h2>
      <div className="earn-plot stat-plot" {...hooks}>
        <Grid max={maxV} empty={!counted} />
        <svg viewBox="0 0 1000 300" preserveAspectRatio="none" role="img" aria-label="Viewers over the stream">
          <path d={path} fill="none" stroke={C.viewers} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {cross}
        {at && hover !== null && at.viewers !== null ? <span className="stat-dot" style={{ left: `${x(hover)}%`, top: `${(1 - at.viewers / maxV) * 100}%`, background: C.viewers }} /> : null}
        {timeline === null || !counted ? <span className="earn-empty">{NOTHING}</span> : null}
        {at && hover !== null ? (
          <div className="earn-tip" style={hover > n * 0.6 ? { left: "auto", right: `calc(${100 - x(hover)}% + 10px)` } : { left: `calc(${x(hover)}% + 10px)` }}>
            <span className="earn-strong">{time(at.at)}</span>
            <span className="earn-tip-row">
              <span className="earn-swatch" style={{ background: C.viewers }} />
              <span>Viewers</span>
              <span className="mono">{count(at.viewers)}</span>
            </span>
            <span className="earn-tip-row">
              <span className="earn-swatch" style={{ background: C.chat }} />
              <span>Messages{timeline && timeline.step > 1 ? ` in ${timeline.step} min` : ""}</span>
              <span className="mono">{thousands(at.messages)}</span>
            </span>
          </div>
        ) : null}
      </div>
      <h2 className="section-title" style={{ marginTop: 10 }}>
        Chat messages{timeline ? ` · every ${timeline.step === 1 ? "minute" : `${timeline.step} minutes`}` : ""}
      </h2>
      <div className="earn-plot stat-plot low" {...hooks}>
        <Grid max={maxC} parts={2} empty={!n} />
        <div className="earn-cols" style={{ gap: n > 90 ? 1 : 2, pointerEvents: "none" }}>
          {pts.map((q, i) => (
            <span key={q.at} className="earn-col">
              <span style={{ height: `${(q.messages / maxC) * 100}%`, background: C.chat, borderRadius: "2px 2px 0 0", opacity: hover === null || hover === i ? 1 : 0.55 }} />
            </span>
          ))}
        </div>
        {cross}
      </div>
      <div className="earn-axis">
        {labels.map((i) => (
          <span key={i} style={{ left: `${x(i)}%`, ...(i === n - 1 && n > 1 ? { transform: "translateX(-85%)" } : {}) }}>
            {time(pts[i]!.at)}
          </span>
        ))}
      </div>
    </section>
  );
}

/** Several streams: each one's average as a column, its peak as a line above it. */
function StreamsChart({ rows, tz }: { rows: StreamRow[] | null; tz: string | undefined }) {
  const [hover, setHover] = useState<number | null>(null);
  const list = [...(rows ?? [])].reverse();
  const n = list.length;
  const max = top(Math.max(0, ...list.map((s) => Math.max(s.peak ?? 0, s.avg ?? 0))) * 1.05);
  const at = hover !== null ? list[hover] : undefined;
  const day = (ms: number, long = false) => fmt(tz, long ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : { day: "numeric", month: "short" }).format(ms);
  const every = Math.max(1, Math.ceil(n / 10));
  return (
    <section className="panel panel-pad stack" aria-label="Viewers by stream" style={{ gap: 10 }}>
      <div className="row" style={{ flexWrap: "wrap", gap: "8px 16px" }}>
        <h2 className="section-title">Viewers by stream</h2>
        <span className="earn-key">
          <span className="earn-swatch" style={{ background: C.viewers }} /> Average
        </span>
        <span className="earn-key">
          <span className="stat-key-peak" /> Peak
        </span>
      </div>
      <div className="earn-plot stat-plot" onMouseLeave={() => setHover(null)}>
        <Grid max={max} empty={!n} />
        <div className="earn-cols" style={{ gap: n > 31 ? 2 : 6 }}>
          {list.map((s, i) => (
            <button
              key={s.start}
              type="button"
              className={`earn-col stat-col${i === hover ? " on" : ""}${s.live ? " now" : ""}`}
              aria-label={`${day(s.start, true)}: average ${count(s.avg)}, peak ${count(s.peak)}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
            >
              {s.avg !== null ? <span className="stat-bar" style={{ height: `${(s.avg / max) * 100}%`, background: C.viewers }} /> : null}
              {s.peak !== null ? <span className="stat-peak" style={{ bottom: `${(s.peak / max) * 100}%` }} /> : null}
            </button>
          ))}
        </div>
        {rows !== null && !n ? <span className="earn-empty">{NOTHING}</span> : null}
        {at && hover !== null ? (
          <div className="earn-tip" style={hover > n * 0.6 ? { left: "auto", right: `calc(${((n - hover) / n) * 100}% + 6px)` } : { left: `calc(${((hover + 1) / n) * 100}% + 6px)` }}>
            <span className="earn-strong">{day(at.start, true)}</span>
            <span className="faint">{hm(at.minutes)} live</span>
            {(
              [
                ["Average viewers", at.avg],
                ["Peak viewers", at.peak],
                ["Messages", at.messages],
                ["Different chatters", at.chatters],
              ] as Array<[string, number | null]>
            ).map(([label, v]) => (
              <span key={label} className="earn-tip-total" style={{ borderTop: 0, paddingTop: 0, fontWeight: 400 }}>
                <span>{label}</span>
                <span className="mono">{count(v)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="earn-axis">
        {list.map((s, i) =>
          i % every === 0 ? (
            <span key={s.start} style={{ left: `${((i + 0.5) / n) * 100}%`, transform: "translateX(-50%)" }}>
              {day(s.start)}
            </span>
          ) : null,
        )}
      </div>
    </section>
  );
}

function StreamsTable({ rows, tz }: { rows: StreamRow[]; tz: string | undefined }) {
  if (!rows.length) return <div className="panel-pad muted">No stream counted yet.</div>;
  return (
    <div className="earn-table-wrap">
      <div className="earn-table">
        <div className="earn-tr earn-th stat-tr">
          <span>Stream</span>
          <span>Live</span>
          <span>Average</span>
          <span>Peak</span>
          <span>Messages</span>
          <span>Chatters</span>
          <span>New</span>
          <span>Follows</span>
          <span>Subs</span>
        </div>
        {rows.map((s) => (
          <div key={s.start} className="earn-tr stat-tr">
            <span className="earn-sans">
              {fmt(tz, { weekday: "short", day: "numeric", month: "short" }).format(s.start)}
              {s.live ? <span className="earn-live-chip">LIVE</span> : null}
            </span>
            <span className="faint">{`${Math.floor(s.minutes / 60)}:${String(s.minutes % 60).padStart(2, "0")}`}</span>
            <span className="earn-strong">{count(s.avg)}</span>
            <span>{count(s.peak)}</span>
            <span>{thousands(s.messages)}</span>
            <span>{thousands(s.chatters)}</span>
            <span className="faint">{thousands(s.newChatters)}</span>
            <span>{thousands(s.follows)}</span>
            <span>{thousands(s.subs)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Video chapters as YouTube reads them: the first one at 0:00. */
function chapters(markers: Marker[]): string {
  const time = (ms: number) => clock(ms).replace(/^0:/, "");
  return ["0:00 Start", ...markers.map((m) => `${time(m.offset)} ${m.note || "Marker"}`)].join("\n");
}

/** The moments marked in this stream (!mark, "camelbot mark that", the Stream screen), ready to copy as video chapters. */
function MarkerList({ markers, tz, onChange }: { markers: Marker[]; tz: string | undefined; onChange: () => void }) {
  const { notify } = useLive();
  const copy = () =>
    void navigator.clipboard.writeText(chapters(markers)).then(
      () => notify("Copied as video chapters"),
      () => notify("Could not copy", true),
    );
  const remove = (id: number) =>
    void api(`/api/markers/${id}/remove`, { method: "POST", body: {} })
      .then(onChange)
      .catch((err: Error) => notify(err.message, true));
  return (
    <section className="panel" aria-label="Markers">
      <div className="panel-pad row" style={{ borderBottom: markers.length ? "1px solid var(--line)" : undefined }}>
        <h2 className="section-title">
          Markers <Help entry={PANEL_HELP.markers} />
        </h2>
        <span className="spacer" />
        {markers.length ? (
          <button type="button" className="btn small" onClick={copy}>
            Copy as video chapters
          </button>
        ) : (
          <span className="faint">None in this stream.</span>
        )}
      </div>
      {markers.map((m) => (
        <div key={m.id} className="table-row marker-row">
          <span className="mono">{clock(m.offset)}</span>
          <span>{m.note || <span className="faint">No note</span>}</span>
          <span className="faint wide-only">
            {m.by === "you" ? "you" : m.by} · {fmt(tz, { hour: "2-digit", minute: "2-digit" }).format(m.at)}
          </span>
          <button type="button" className="icon-btn small" aria-label="Remove marker" title="Remove" onClick={() => remove(m.id)}>
            <Svg d={ICON.trash} />
          </button>
        </div>
      ))}
    </section>
  );
}
