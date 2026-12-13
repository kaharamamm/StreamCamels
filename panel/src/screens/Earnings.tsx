import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { api } from "../api";
import { Header, Help } from "../components";
import { cash, currencyName, thousands } from "../format";
import { PANEL_HELP } from "../help";
import { useLive } from "../store";
import { useDraft } from "./settings/parts";

type Range = "stream" | "last" | "7d" | "30d" | "all";
type Group = "hour" | "day" | "week" | "month";

interface Money {
  subs: number;
  kicks: number;
  donations: number;
  total: number;
}
interface Counts {
  subs: number;
  gifted: number;
  kicks: number;
  kickGifts: number;
  biggestKicks: number;
  donations: number;
  donated: number;
  blerp: number;
}
interface Bucket extends Counts {
  start: number;
  minutes: number;
  money: Money;
}
interface StreamRow extends Counts {
  start: number;
  end: number;
  live: boolean;
  minutes: number;
  money: Money;
}
interface Fan {
  name: string;
  subs: number;
  gifted: number;
  kicks: number;
  donated: number;
  total: number;
}
interface Live extends Counts {
  start: number;
  minutes: number;
  money: Money;
  perHour: number | null;
  byHour: Bucket[];
  running: Array<[number, number]>;
  last: { start: number; minutes: number; running: Array<[number, number]> | null; atThisPoint: number | null; total: number } | null;
}
interface Report {
  range: Range;
  group: Group;
  from: number;
  to: number;
  now: number;
  /** usdRate: the King's currency for a dollar (1 for dollars), null until the rate loads. */
  rates: { subUsd: number; kickUsd: number; usdRate: number | null; currency: string };
  ratesDate: string | null;
  session: { start: number; end: number; live: boolean } | null;
  totals: Counts & { money: Money; minutes: number; streams: number; perHour: number | null };
  previous: (Counts & { money: Money }) | null;
  buckets: Bucket[];
  heat: { from: number; cells: Array<Array<number | null>> };
  fans: Fan[];
  byPlatform: Record<string, number>;
  streams: StreamRow[];
  live: Live | null;
}

/** Series colours (checked for colour-blind separation on the panel's surface). */
const C = { subs: "#338ced", kicks: "#00a888", donations: "#e76624", blerp: "#c9a6ff" } as const;
const SERIES: Array<{ key: keyof typeof C & keyof Money; label: string }> = [
  { key: "subs", label: "Subs" },
  { key: "kicks", label: "KICKs" },
  { key: "donations", label: "Donations" },
];
const PLATFORM: Record<string, string> = { bynogame: "BynoGame", streamlabs: "Streamlabs", streamelements: "StreamElements" };
const KICK_REVENUE_HELP = "https://help.kick.com/en/articles/7120642-understanding-your-kick-streamer-dashboard";

/** Money in the King's currency (settings bot.currency): $1,240, ₺150; compact for chart labels ($1.2K). */
function useTl(): (n: number, compact?: boolean) => string {
  const cur = useLive().settings?.bot.currency ?? "USD";
  return (n, compact = false) => cash(n, cur, compact);
}
export const plural = (n: number, one: string, many = `${one}s`) => `${thousands(n)} ${n === 1 ? one : many}`;
export const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min` : `${min} min`);

/** 1, 2, 2.5 or 5 times a power of ten, at least n. */
export function niceMax(n: number): number {
  if (n <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= n) ?? 10) * p;
}

export function fmt(tz: string | undefined, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts });
}

function bucketLabel(at: number, g: Group, tz: string | undefined, long = false): string {
  if (g === "hour") return fmt(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  if (g === "day") return fmt(tz, long ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" }).format(at);
  if (g === "week") return `${long ? "Week of " : ""}${fmt(tz, { day: "numeric", month: "short" }).format(at)}`;
  return fmt(tz, { month: "short", year: "numeric" }).format(at);
}

export function Delta({ now, before, suffix }: { now: number; before: number | null | undefined; suffix?: string }) {
  if (before === null || before === undefined) return null;
  if (before === 0) return now > 0 ? <span className="earn-delta up">new{suffix ? ` ${suffix}` : ""}</span> : null;
  const pct = Math.round((now / before - 1) * 100);
  if (pct === 0) return <span className="earn-delta">±0%{suffix ? ` ${suffix}` : ""}</span>;
  return (
    <span className={`earn-delta ${pct >= 0 ? "up" : "down"}`}>
      {pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}%{suffix ? ` ${suffix}` : ""}
    </span>
  );
}

function Swatch({ color }: { color: string }) {
  return <span className="earn-swatch" style={{ background: color }} aria-hidden="true" />;
}

/** A stacked column: subs at the bottom, then KICKs, then donations; 2 px gaps, rounded top. */
function Stack({ m, max, style }: { m: Money; max: number; style?: CSSProperties }) {
  const parts = SERIES.map((s) => ({ key: s.key, v: m[s.key] })).filter((p) => p.v > 0);
  return (
    <span className="earn-stack" style={style}>
      {parts.reverse().map((p, i) => (
        <span key={p.key} style={{ height: `${(p.v / max) * 100}%`, background: C[p.key], borderRadius: i === 0 ? "4px 4px 0 0" : 0 }} />
      ))}
    </span>
  );
}

/** Subs, KICKs, donations and Blerp plays, with money estimates in the King's currency: by stream, 7 or 30 days or all, by hour, day, week or month. */
export function Earnings() {
  const { changed, settings, live: liveState, notify } = useLive();
  const tl = useTl();
  const cur = settings?.bot.currency ?? "USD";
  const tz = settings?.bot.timezone;
  const isLive = Boolean(liveState?.isLive);
  // Until the streamer picks one, the range follows the stream: this stream while live, else 30 days.
  const [picked, setPicked] = useState<Range | null>(null);
  const range: Range = picked ?? (isLive ? "stream" : "30d");
  const [group, setGroup] = useState<Group | null>(null);
  const [r, setR] = useState<Report | null>(null);
  const rates = useDraft("earnings");
  const ratesKey = settings ? `${settings.earnings.subUsd}/${settings.earnings.kickUsd}` : "";

  const load = useCallback(() => {
    api<Report>(`/api/earnings?range=${range}${group ? `&group=${group}` : ""}`)
      .then(setR)
      .catch((err: Error) => notify(err.message, true));
  }, [range, group, notify]);
  useEffect(load, [load, changed.donations, changed.rewards, ratesKey]);
  // Subs and KICKs arrive without a screen event: look again every 20 s.
  useEffect(() => {
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const ranges: Array<[Range, string]> = [
    ["stream", isLive ? "This stream" : "Last stream"],
    ["last", isLive ? "Last stream" : "Stream before"],
    ["7d", "7 days"],
    ["30d", "30 days"],
    ["all", "All"],
  ];
  const groups: Array<[Group, string]> =
    range === "stream" || range === "last"
      ? [["hour", "Hour"]]
      : [
          ["day", "Day"],
          ["week", "Week"],
          ["month", "Month"],
        ];
  const rangeName = ranges.find(([v]) => v === range)?.[1].toLowerCase() ?? "";
  const vsText = range === "7d" ? "on the 7 days before" : range === "30d" ? "on the 30 days before" : r?.session?.live ? "on last stream at this point" : "on the stream before";
  // "This stream" while live: the live band above already has the total and the vs-last line, so the hero is left out.
  const thisStream = range === "stream" && Boolean(r?.live && r.session?.live);
  const t = r?.totals;
  const p = r?.previous;
  const noRate = r ? r.rates.usdRate === null : false;
  const nothing = r !== null && t !== undefined && t.streams === 0 && t.money.total === 0 && t.blerp === 0 && t.subs === 0 && t.kicks === 0;

  return (
    <main className="main">
      <Header title="Earnings">
        <div className="seg small" role="group" aria-label="Show">
          {ranges.map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={range === v}
              onClick={() => {
                setPicked(v);
                setGroup(null);
              }}
            >
              {l}
            </button>
          ))}
        </div>
      </Header>

      {r?.live ? <LiveBand live={r.live} tz={tz} byHour={!thisStream} /> : null}

      <section className="earn-tiles" aria-label="Totals">
        {thisStream ? null : (
          <div className="earn-hero">
            <span className="tile-label">
              Earned · {range === "7d" || range === "30d" ? `last ${rangeName}` : rangeName} <Help entry={PANEL_HELP.earnings} />
            </span>
            <span className="earn-hero-row">
              <span className="earn-hero-value">{t ? `≈ ${tl(t.money.total)}` : "…"}</span>
              {t && p ? <Delta now={t.money.total} before={p.money.total} suffix={vsText} /> : null}
            </span>
            <span className="muted">
              {t && r ? (
                <>
                  {r.rates.usdRate && r.rates.currency !== "USD" ? `≈ ${cash(t.money.total / r.rates.usdRate, "USD")} · ` : ""}
                  {plural(t.streams, "stream")} · {hm(t.minutes)} live
                  {t.perHour !== null ? (
                    <>
                      {" · "}
                      <span className="earn-strong">{tl(t.perHour)} an hour live</span>
                    </>
                  ) : null}
                </>
              ) : (
                ""
              )}
            </span>
            {t && t.money.total > 0 ? (
              <>
                <span className="earn-split" aria-hidden="true">
                  {SERIES.map((s) => (t.money[s.key] > 0 ? <span key={s.key} style={{ flex: `${t.money[s.key]} 1 0`, background: C[s.key] }} /> : null))}
                </span>
                <span className="earn-legend">
                  {SERIES.map((s) => (
                    <span key={s.key}>
                      <Swatch color={C[s.key]} />
                      {s.label} <span className="mono">{Math.round((t.money[s.key] / t.money.total) * 100)}%</span>
                    </span>
                  ))}
                </span>
              </>
            ) : null}
            <span className="faint small">
              {noRate ? "Dollar rate not loaded yet: subs and KICKs show as counts only. " : "Estimate from your rates below. "}
              <a href={KICK_REVENUE_HELP} target="_blank" rel="noreferrer">
                Kick's dashboard (Revenue) ↗
              </a>{" "}
              has what Kick really pays.
            </span>
          </div>
        )}
        <EarnTile
          color={C.subs}
          label="Subs"
          value={t ? thousands(t.subs + t.gifted) : "…"}
          delta={t && p ? <Delta now={t.subs + t.gifted} before={p.subs + p.gifted} /> : null}
          money={t && !noRate ? `≈ ${tl(t.money.subs)}` : t ? "price after the dollar rate loads" : ""}
          note={t ? `${thousands(t.subs)} own · ${thousands(t.gifted)} gifted` : ""}
          spark={r?.buckets.map((b) => b.subs + b.gifted)}
        />
        <EarnTile
          color={C.kicks}
          label="KICKs"
          value={t ? thousands(t.kicks) : "…"}
          delta={t && p ? <Delta now={t.kicks} before={p.kicks} /> : null}
          money={t && !noRate ? `≈ ${tl(t.money.kicks)}` : ""}
          note={t ? `${plural(t.kickGifts, "gift")}${t.biggestKicks ? ` · biggest ${thousands(t.biggestKicks)}` : ""}` : ""}
          spark={r?.buckets.map((b) => b.kicks)}
        />
        <EarnTile
          color={C.donations}
          label="Donations"
          value={t ? tl(t.donated) : "…"}
          delta={t && p ? <Delta now={t.donated} before={p.donated} /> : null}
          money={t ? plural(t.donations, "donation") : ""}
          note={
            r
              ? Object.entries(r.byPlatform)
                  .map(([k, n]) => `${PLATFORM[k] ?? k} ${n}`)
                  .join(" · ") || "none yet"
              : ""
          }
          spark={r?.buckets.map((b) => b.donated)}
        />
        <EarnTile
          color={C.blerp}
          label="Blerp plays"
          value={t ? thousands(t.blerp) : "…"}
          delta={t && p ? <Delta now={t.blerp} before={p.blerp} /> : null}
          money={settings?.sounds.blerpRewards.length ? "with Kick points" : "mark Blerp's rewards on Sounds"}
          note="Beets and Blerp's pay: on blerp.com"
          spark={r?.buckets.map((b) => b.blerp)}
        />
      </section>

      <EarnChart r={r} tz={tz} groups={groups} onGroup={setGroup} nothing={nothing} />

      <div className="split">
        <section className="panel panel-pad stack earn-heat-panel" aria-label="When it comes in" style={{ flex: "3 1 420px" }}>
          <div className="row" style={{ flexWrap: "wrap", gap: "4px 12px", alignItems: "baseline" }}>
            <h2 className="section-title">
              When it comes in <Help entry={PANEL_HELP.earningsHeat} />
            </h2>
            <span className="muted">
              earned per hour live, by day and hour
              {range === "stream" || range === "last" ? " · last 30 days" : ""}
            </span>
          </div>
          <Heat cells={r?.heat.cells ?? null} />
        </section>
        <section className="panel" aria-label="Top supporters" style={{ flex: "2 1 320px", minWidth: 0 }}>
          <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)", alignItems: "baseline" }}>
            <h2 className="section-title">Top supporters</h2>
            <span className="muted">{rangeName}</span>
          </div>
          <Fans fans={r?.fans ?? []} />
        </section>
      </div>

      <div className="split">
        <section className="panel" aria-label="Streams" style={{ flex: "999 1 560px", minWidth: 0 }}>
          <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)", alignItems: "baseline" }}>
            <h2 className="section-title">Streams</h2>
            <span className="muted">{t ? plural(t.streams, "stream") : ""}</span>
          </div>
          <StreamsTable rows={r?.streams ?? []} tz={tz} />
        </section>

        <section className="panel" aria-label="Rates" style={{ flex: "1 1 320px", maxWidth: 460, minWidth: 0 }}>
          <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
            <h2 className="section-title">
              Rates for the estimate <Help entry={PANEL_HELP.earningsRates} />
            </h2>
          </div>
          <div className="panel-pad stack" style={{ gap: 14 }}>
            <label className="earn-rate">
              <span className="earn-strong">A sub, own or gifted</span>
              <span className="earn-money-input">
                <span className="faint">$</span>
                <input type="number" min={0} max={100} step={0.01} value={rates.draft?.subUsd ?? ""} onChange={(e) => rates.set({ subUsd: Number(e.target.value) })} aria-label="Dollars per sub" />
              </span>
              <span className="faint small earn-rate-note">Kick pays you 95% of the $4.99 sub price.</span>
            </label>
            <label className="earn-rate">
              <span className="earn-strong">One KICK</span>
              <span className="earn-money-input">
                <span className="faint">$</span>
                <input type="number" min={0} max={1} step={0.0001} value={rates.draft?.kickUsd ?? ""} onChange={(e) => rates.set({ kickUsd: Number(e.target.value) })} aria-label="Dollars per KICK" />
              </span>
              <span className="faint small earn-rate-note">About a cent each; Kick publishes no fixed rate. Match it to your payouts.</span>
            </label>
            {cur !== "USD" ? (
              <div className="earn-rate">
                <span className="earn-strong">A dollar in {currencyName(cur).toLowerCase()}</span>
                <span className="mono earn-strong">{r?.rates.usdRate ? cash(r.rates.usdRate, cur) : "…"}</span>
                <span className="faint small earn-rate-note">European Central Bank{r?.ratesDate ? `, ${r.ratesDate}` : ""}; updates by itself.</span>
              </div>
            ) : null}
            <div className="earn-rate">
              <span className="earn-strong">Shown in</span>
              <span className="mono earn-strong">{cur}</span>
              <span className="faint small earn-rate-note">
                {currencyName(cur)}. <a href="#/settings">Change in Settings</a> (Character).
              </span>
            </div>
            <div className="stack faint small" style={{ gap: 4, paddingTop: 12, borderTop: "1px solid var(--line-soft)" }}>
              <span>Donations count as they arrived (other currencies at the same rate), before the platform's fee.</span>
              <span>Blerp plays are counted, not priced: Blerp pays from its own dashboard.</span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn primary" disabled={!rates.dirty} onClick={() => void rates.save()}>
                Save rates
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function EarnTile({ color, label, value, delta, money, note, spark }: { color: string; label: string; value: string; delta: ReactNode; money: string; note: string; spark: number[] | undefined }) {
  const max = Math.max(1, ...(spark ?? []));
  return (
    <div className="earn-tile">
      <span className="tile-label row" style={{ gap: 6 }}>
        <Swatch color={color} />
        {label}
      </span>
      <span className="earn-tile-row">
        <span className="earn-tile-value">{value}</span>
        {delta}
      </span>
      <span className="earn-text-2">{money}</span>
      <span className="faint small" title={note}>
        {note}
      </span>
      {spark && spark.length >= 6 ? (
        <span className="earn-spark" aria-hidden="true">
          {spark.map((v, i) => (
            <span key={i} style={v > 0 ? { height: `${Math.max(8, (v / max) * 100)}%`, background: color } : undefined} />
          ))}
        </span>
      ) : null}
    </div>
  );
}

/** This stream so far, a running total against the last stream, and the money by hour. */
/** The stream going on now; `byHour` is off when the big chart below already shows this stream by the hour. */
function LiveBand({ live, tz, byHour }: { live: Live; tz: string | undefined; byHour: boolean }) {
  const tl = useTl();
  const last = live.last;
  const xMax = Math.max(60, live.minutes, last?.minutes ?? 0) * 1.04;
  const yMax = niceMax(Math.max(live.money.total, last?.total ?? 0) * 1.08);
  const path = (pts: Array<[number, number]>) => pts.map(([x, y], i) => `${i ? "L" : "M"}${(x / xMax) * 1000} ${(1 - y / yMax) * 300}`).join(" ");
  const hourMax = niceMax(Math.max(1, ...live.byHour.map((b) => b.money.total)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const hours = Array.from({ length: Math.floor(xMax / 60) + 1 }, (_, i) => i);
  const vs = last && last.atThisPoint ? Math.round((live.money.total / last.atThisPoint - 1) * 100) : null;
  return (
    <section className="earn-live" aria-label="This stream">
      <div className="earn-live-now">
        <span className="earn-kicker">THIS STREAM SO FAR</span>
        <span className="earn-live-value">≈ {tl(live.money.total)}</span>
        <span className="muted">
          {hm(live.minutes)}
          {live.perHour !== null ? (
            <>
              {" · "}
              <span className="earn-strong">{tl(live.perHour)} an hour</span>
            </>
          ) : null}
        </span>
        {vs !== null ? (
          <span className={`earn-vs ${vs >= 0 ? "up" : "down"}`}>
            {vs >= 0 ? "▲" : "▼"} {Math.abs(vs)}% {vs >= 0 ? "ahead of" : "behind"} last stream at this point
          </span>
        ) : null}
        <span className="earn-chips">
          <span>
            <Swatch color={C.subs} />
            <b className="mono">{thousands(live.subs + live.gifted)}</b> subs
          </span>
          <span>
            <Swatch color={C.kicks} />
            <b className="mono">{thousands(live.kicks)}</b> KICKs
          </span>
          <span>
            <Swatch color={C.donations} />
            <b className="mono">{tl(live.donated)}</b> donated
          </span>
          <span>
            <Swatch color={C.blerp} />
            <b className="mono">{thousands(live.blerp)}</b> Blerp
          </span>
        </span>
      </div>

      <div className="earn-live-run">
        <div className="row" style={{ flexWrap: "wrap", gap: "4px 14px" }}>
          <h2 className="section-title">Earned over the stream</h2>
          <span className="spacer" />
          <span className="earn-key">
            <span className="earn-line-key" /> This stream
          </span>
          {last ? (
            <span className="earn-key">
              <span className="earn-line-key dashed" /> Last stream ({fmt(tz, { weekday: "short", day: "numeric", month: "short" }).format(last.start)})
            </span>
          ) : null}
        </div>
        <div className="earn-run-plot">
          {ticks.map((v) => (
            <span key={v} className="earn-grid" style={{ top: `${(1 - v / yMax) * 100}%` }}>
              <span className="earn-grid-label">{v ? `${v >= 1000 ? `${v / 1000}k` : v}` : "0"}</span>
            </span>
          ))}
          <svg viewBox="0 0 1000 300" preserveAspectRatio="none" role="img" aria-label="Running total this stream against the last stream">
            {last?.running ? <path d={path(last.running)} fill="none" stroke="var(--faint)" strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" /> : null}
            <path d={path(live.running)} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="earn-run-dot" style={{ left: `${(live.minutes / xMax) * 100}%`, top: `${(1 - live.money.total / yMax) * 100}%` }} />
          {last ? (
            <span className="earn-run-end" style={{ top: `${(1 - last.total / yMax) * 100}%` }}>
              {tl(last.total)} at the end
            </span>
          ) : null}
        </div>
        <div className="earn-run-axis">
          {hours.map((h) => (
            <span key={h} style={{ left: `${((h * 60) / xMax) * 100}%` }}>
              {h} h
            </span>
          ))}
        </div>
      </div>

      {byHour ? (
        <div className="earn-live-hours">
          <h2 className="section-title">By the hour</h2>
          <div className="earn-hour-bars">
            {live.byHour.map((b, i) => (
              <div key={b.start} className="earn-hour" title={`${bucketLabel(b.start, "hour", tz)} · ≈ ${tl(b.money.total)}`}>
                <span className="mono small earn-text-2">{b.money.total ? tl(b.money.total) : "–"}</span>
                <Stack m={b.money} max={hourMax} style={{ flex: 1 }} />
                <span className={`mono small ${i === live.byHour.length - 1 ? "c-green" : "faint"}`}>
                  {bucketLabel(b.start, "hour", tz)}
                  {i === live.byHour.length - 1 ? " now" : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function EarnChart({ r, tz, groups, onGroup, nothing }: { r: Report | null; tz: string | undefined; groups: Array<[Group, string]>; onGroup: (g: Group) => void; nothing: boolean }) {
  const tl = useTl();
  const [hover, setHover] = useState<number | null>(null);
  const buckets = r?.buckets ?? [];
  const max = niceMax(Math.max(1, ...buckets.map((b) => b.money.total)));
  const g = r?.group ?? "day";
  const b = hover !== null ? buckets[hover] : undefined;
  const labels = buckets.length ? [0, 0.25, 0.5, 0.75, 1].map((f) => Math.min(buckets.length - 1, Math.round(f * (buckets.length - 1)))).filter((v, i, a) => a.indexOf(v) === i) : [];
  const title = g === "hour" ? "Earned by the hour" : g === "day" ? "Earned by day" : g === "week" ? "Earned by week" : "Earned by month";
  return (
    <section className="panel panel-pad stack" aria-label={title} style={{ gap: 10 }}>
      <div className="row" style={{ flexWrap: "wrap", gap: "8px 16px" }}>
        <h2 className="section-title">{title}</h2>
        {SERIES.map((s) => (
          <span key={s.key} className="earn-key">
            <Swatch color={C[s.key]} />
            {s.label}
          </span>
        ))}
        <span className="spacer" />
        {groups.length > 1 ? (
          <div className="seg small" role="group" aria-label="Group by">
            {groups.map(([v, l]) => (
              <button key={v} type="button" aria-pressed={g === v} onClick={() => onGroup(v)}>
                {l}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="earn-plot" onMouseLeave={() => setHover(null)}>
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => (
          <span key={f} className="earn-grid" style={{ top: `${(1 - f) * 100}%` }}>
            <span className="earn-grid-label">{tl(max * f, max * f >= 1000)}</span>
          </span>
        ))}
        <div className="earn-cols" style={{ gap: buckets.length > 60 ? 1 : buckets.length > 31 ? 2 : 4 }}>
          {buckets.map((x, i) => (
            <button
              key={x.start}
              type="button"
              className={`earn-col${i === hover ? " on" : ""}${r?.session?.live && i === buckets.length - 1 && g !== "month" ? " now" : ""}`}
              aria-label={`${bucketLabel(x.start, g, tz, true)}: about ${tl(x.money.total)}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
            >
              <Stack m={x.money} max={max} style={{ height: "100%" }} />
            </button>
          ))}
        </div>
        {nothing ? (
          <span className="earn-empty">
            Nothing counted yet. CamelBot counts subs, KICKs, donations and Blerp plays as they come in, from your next stream on; Kick gives no history of past earnings.
          </span>
        ) : null}
        {b && hover !== null ? (
          <div
            className="earn-tip"
            style={{
              left: `calc(${((hover + 1) / buckets.length) * 100}% + 6px)`,
              ...(hover > buckets.length * 0.6 ? { left: "auto", right: `calc(${((buckets.length - hover) / buckets.length) * 100}% + 6px)` } : {}),
            }}
          >
            <span className="earn-strong">{bucketLabel(b.start, g, tz, true)}</span>
            <span className="faint">{b.minutes ? `${hm(b.minutes)} live` : "not live"}</span>
            <span className="earn-tip-row">
              <Swatch color={C.subs} />
              <span>{plural(b.subs + b.gifted, "sub")}</span>
              <span className="mono">{tl(b.money.subs)}</span>
            </span>
            <span className="earn-tip-row">
              <Swatch color={C.kicks} />
              <span>{thousands(b.kicks)} KICKs</span>
              <span className="mono">{tl(b.money.kicks)}</span>
            </span>
            <span className="earn-tip-row">
              <Swatch color={C.donations} />
              <span>{plural(b.donations, "donation")}</span>
              <span className="mono">{tl(b.money.donations)}</span>
            </span>
            {b.blerp ? (
              <span className="earn-tip-row">
                <Swatch color={C.blerp} />
                <span>{plural(b.blerp, "Blerp play")}</span>
                <span className="mono">–</span>
              </span>
            ) : null}
            <span className="earn-tip-total">
              <span>Earned</span>
              <span className="mono">≈ {tl(b.money.total)}</span>
            </span>
          </div>
        ) : null}
      </div>
      <div className="earn-axis">
        {labels.map((i) => (
          <span key={i} style={{ left: `${((i + 0.5) / buckets.length) * 100}%` }}>
            {bucketLabel(buckets[i]!.start, g, tz)}
          </span>
        ))}
      </div>
    </section>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_LONG = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const RAMP = ["#123a34", "#0c5b4f", "#04806b", "#00a888", "#52d6b9"];

function Heat({ cells }: { cells: Array<Array<number | null>> | null }) {
  const tl = useTl();
  if (!cells) return <span className="muted">…</span>;
  // Only the hours that were ever live, in streaming order (afternoon first, past midnight last).
  const hours = Array.from({ length: 24 }, (_, h) => h)
    .filter((h) => cells.some((row) => row[h] !== null))
    .sort((a, b) => ((a - 12 + 24) % 24) - ((b - 12 + 24) % 24));
  if (!hours.length) return <span className="muted">Shows once a few streams are counted.</span>;
  const values = cells.flat().filter((v): v is number => v !== null && v > 0);
  const max = Math.max(1, ...values);
  let bestV = -1;
  let best: [number, number] | null = null;
  cells.forEach((row, w) => row.forEach((v, h) => v !== null && v > bestV && ((bestV = v), (best = [w, h]))));
  const level = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.floor((v / max) * 5 - 1e-9)));
  const bw = best as [number, number] | null;
  return (
    <>
      <div className="earn-heat" style={{ gridTemplateColumns: `40px repeat(${hours.length}, minmax(0, 1fr))` }}>
        <span />
        {hours.map((h) => (
          <span key={h} className="earn-heat-h">
            {String(h).padStart(2, "0")}
          </span>
        ))}
        {DAYS.map((d, w) => (
          <Row key={d} day={d} row={cells[w]!} hours={hours} level={level} best={bw && bw[0] === w ? bw[1] : null} />
        ))}
      </div>
      <div className="earn-heat-foot">
        <span className="row" style={{ gap: 4 }}>
          less
          {RAMP.map((c) => (
            <span key={c} className="earn-heat-key" style={{ background: c }} />
          ))}
          more
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span className="earn-heat-key off" />
          not live
        </span>
        <span className="spacer" />
        {bw && bestV > 0 ? (
          <span>
            Best:{" "}
            <span className="earn-strong">
              {DAYS_LONG[bw[0]]} {String(bw[1]).padStart(2, "0")}:00
            </span>
            , {tl(bestV)} an hour
          </span>
        ) : null}
      </div>
    </>
  );
}

function Row({ day, row, hours, level, best }: { day: string; row: Array<number | null>; hours: number[]; level: (v: number) => number; best: number | null }) {
  const tl = useTl();
  return (
    <>
      <span className="earn-heat-d">{day}</span>
      {hours.map((h) => {
        const v = row[h] ?? null;
        return (
          <span
            key={h}
            className={`earn-heat-cell${v === null ? " off" : ""}${best === h ? " best" : ""}`}
            style={v !== null ? { background: v > 0 ? RAMP[level(v)] : "#16201e" } : undefined}
            title={v === null ? `${day} ${h}:00 · not live` : `${day} ${String(h).padStart(2, "0")}:00 · ${tl(v)} an hour`}
          >
            {best === h && v ? tl(v, v >= 1000) : ""}
          </span>
        );
      })}
    </>
  );
}

function Fans({ fans }: { fans: Fan[] }) {
  const tl = useTl();
  if (!fans.length) return <div className="panel-pad muted">Nobody yet.</div>;
  const max = Math.max(1, fans[0]!.total);
  return (
    <>
      {fans.slice(0, 6).map((f, i) => {
        const what = [
          f.gifted ? plural(f.gifted, "gifted sub") : "",
          f.subs ? plural(f.subs, "sub") : "",
          f.kicks ? `${thousands(f.kicks)} KICKs` : "",
          f.donated ? `${tl(f.donated)} donated` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div key={f.name} className="earn-fan">
            <span className="mono faint">{i + 1}</span>
            <span className="earn-fan-main">
              <span className="row" style={{ gap: 8, alignItems: "baseline", minWidth: 0 }}>
                <span className="earn-fan-name">{f.name}</span>
                <span className="faint small earn-ellipsis">{what}</span>
              </span>
              <span className="earn-fan-bar">
                <span style={{ width: `${(f.total / max) * 100}%` }} />
              </span>
            </span>
            <span className="mono earn-strong">≈ {tl(f.total)}</span>
          </div>
        );
      })}
    </>
  );
}

function StreamsTable({ rows, tz }: { rows: StreamRow[]; tz: string | undefined }) {
  const tl = useTl();
  if (!rows.length) return <div className="panel-pad muted">No stream counted yet.</div>;
  const max = Math.max(1, ...rows.map((s) => s.money.total));
  return (
    <div className="earn-table-wrap">
      <div className="earn-table">
        <div className="earn-tr earn-th">
          <span>Stream</span>
          <span>Live</span>
          <span>Subs</span>
          <span>KICKs</span>
          <span>Donations</span>
          <span>Blerp</span>
          <span>Earned</span>
          <span>An hour</span>
        </div>
        {rows.map((s) => (
          <div key={s.start} className="earn-tr">
            <span className="earn-sans">
              {fmt(tz, { weekday: "short", day: "numeric", month: "short" }).format(s.start)}
              {s.live ? <span className="earn-live-chip">LIVE</span> : null}
            </span>
            <span className="faint">{`${Math.floor(s.minutes / 60)}:${String(s.minutes % 60).padStart(2, "0")}`}</span>
            <span>{thousands(s.subs + s.gifted)}</span>
            <span>{thousands(s.kicks)}</span>
            <span>{tl(s.donated)}</span>
            <span className="faint">{thousands(s.blerp)}</span>
            <span className="earn-tr-earned">
              <span className="earn-split thin">
                {SERIES.map((x) => (s.money[x.key] > 0 ? <span key={x.key} style={{ width: `${(s.money[x.key] / max) * 100}%`, background: C[x.key] }} /> : null))}
              </span>
              <span className="earn-strong">{tl(s.money.total)}</span>
            </span>
            <span className="earn-text-2">{s.minutes >= 15 ? tl(s.money.total / (s.minutes / 60)) : "–"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
