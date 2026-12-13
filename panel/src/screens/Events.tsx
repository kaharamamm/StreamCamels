import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ChatText, Header, Help, Tile, Toggle } from "../components";
import { chatPlain } from "../emotes";
import { cash, thousands, timeOf } from "../format";
import { PANEL_HELP } from "../help";
import { useLive } from "../store";

export type EventType = "follow" | "sub" | "gift" | "kicks" | "donation" | "raid";

export interface StreamEvent {
  id: number;
  at: number;
  type: EventType;
  who: string;
  amount: number | null;
  message: string | null;
  /** The donation as given ($5); "renewal" for a renewed sub. */
  title: string | null;
  source: string | null;
  big: boolean;
  thanked: boolean;
}

interface Summary {
  follows: number;
  subs: number;
  gifts: number;
  giftedSubs: number;
  kicks: number;
  kicksGifts: number;
  donations: number;
  donationWorth: number;
  unthanked: number;
  total: number;
}

export interface EventsPage {
  range: Range;
  since: number;
  sinceKind: "live" | "last" | "today" | "30d";
  currency: string;
  summary: Summary;
  events: StreamEvent[];
  more: boolean;
  top: Array<{ who: string; donated: number; kicks: number; giftedSubs: number; worth: number | null }>;
}

type Range = "stream" | "today" | "30d";
type Filter = "all" | "follow" | "subs" | "kicks" | "donation" | "raid";

const FILTERS: Array<[Filter, string, string]> = [
  ["all", "All", ""],
  ["follow", "Follows", "follow"],
  ["subs", "Subs", "sub,gift"],
  ["kicks", "KICKs", "kicks"],
  ["donation", "Donations", "donation"],
  ["raid", "Raids", "raid"],
];

const WHAT: Record<EventType, string> = { follow: "Follow", sub: "Sub", gift: "Gifted subs", kicks: "KICKs", donation: "Donation", raid: "Raid" };

export function whatOf(e: StreamEvent): string {
  return e.type === "sub" && e.title === "renewal" ? "Resub" : WHAT[e.type];
}

/** The amount column: 3 months, new, 5 subs, 500, ₺150, 42 viewers. */
export function amountOf(e: StreamEvent): string {
  const n = e.amount ?? 0;
  switch (e.type) {
    case "follow":
      return "";
    case "sub":
      return n > 1 ? `${n} months` : e.title === "renewal" ? "" : "new";
    case "gift":
      return `${n} sub${n === 1 ? "" : "s"}`;
    case "kicks":
      return thousands(n);
    case "donation":
      return e.title ?? "";
    case "raid":
      return e.amount ? `${n} viewers` : "";
  }
}

/** One line for the Overview card: "kerem donated ₺150", "zengin gifted 5 subs". */
export function sentenceOf(e: StreamEvent): { lead: string; rest: string } {
  const n = e.amount ?? 0;
  switch (e.type) {
    case "follow":
      return { lead: "", rest: "followed" };
    case "sub":
      return { lead: e.title === "renewal" ? "resubscribed" : "subscribed", rest: n > 1 ? ` · ${n} months` : "" };
    case "gift":
      return { lead: `gifted ${n} sub${n === 1 ? "" : "s"}`, rest: "" };
    case "kicks":
      return { lead: `sent ${thousands(n)} KICKs`, rest: "" };
    case "donation":
      return { lead: `donated ${e.title ?? ""}`.trim(), rest: "" };
    case "raid":
      return { lead: "", rest: e.amount ? `raided with ${n}` : "raided" };
  }
}

/** Every follow, sub, gift, KICKs gift, donation and raid: who, what they wrote, thanked yet, and Replay. */
export function Events() {
  const { notify, changed, settings, live } = useLive();
  const tz = settings?.bot.timezone;
  const [range, setRange] = useState<Range>("stream");
  const [filter, setFilter] = useState<Filter>("all");
  const [unthanked, setUnthanked] = useState(false);
  const [q, setQ] = useState("");
  const [page, setPage] = useState<EventsPage | null>(null);
  const [older, setOlder] = useState<StreamEvent[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);

  const query = useCallback(
    (before?: number) => {
      const types = FILTERS.find(([f]) => f === filter)?.[2] ?? "";
      const p = new URLSearchParams({ range, ...(types ? { types } : {}), ...(unthanked ? { unthanked: "1" } : {}), ...(q.trim() ? { q: q.trim() } : {}), ...(before ? { before: String(before) } : {}) });
      return api<EventsPage>(`/api/stream-events?${p.toString()}`);
    },
    [range, filter, unthanked, q],
  );
  // New filters start over; a new event or a Thank only refreshes the first page and keeps the older rows already shown.
  const shownQuery = useRef(query);
  const load = useCallback(() => {
    const fresh = shownQuery.current !== query;
    shownQuery.current = query;
    query()
      .then((p) => {
        setPage(p);
        if (fresh) {
          setOlder([]);
          setOlderMore(null);
        } else {
          const first = new Set(p.events.map((x) => x.id));
          setOlder((o) => o.filter((x) => !first.has(x.id)));
        }
      })
      .catch(() => undefined);
  }, [query]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q, changed.events]);

  const showOlder = () => {
    const last = older.at(-1) ?? page?.events.at(-1);
    if (!last) return;
    query(last.id)
      .then((p) => {
        setOlder((o) => [...o, ...p.events]);
        setOlderMore(p.more);
      })
      .catch((err: Error) => notify(err.message, true));
  };

  const post = async (path: string, body: Record<string, unknown>, done?: string) => {
    try {
      await api(path, { method: "POST", body });
      if (done) notify(done);
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };
  const thank = async (e: StreamEvent) => {
    if (await post(`/api/stream-events/${e.id}/thank`, { thanked: !e.thanked })) {
      const flip = (x: StreamEvent) => (x.id === e.id ? { ...x, thanked: !e.thanked } : x);
      setOlder((o) => o.map(flip));
      load();
    }
  };

  const s = page?.summary;
  const cur = page?.currency ?? settings?.bot.currency ?? "USD";
  const span = range === "today" ? "today" : range === "30d" ? "30 days" : page?.sinceKind === "live" || live?.isLive ? "this stream" : page?.sinceKind === "today" ? "today" : "last stream";
  const streamLabel = live?.isLive ? "This stream" : page && page.sinceKind !== "today" ? "Last stream" : "This stream";
  const rows = [...(page?.events ?? []), ...older];
  const more = olderMore ?? page?.more ?? false;

  return (
    <main className="main">
      <Header title="Events">
        <button type="button" className="btn" onClick={() => void post("/api/overlay/skip", {}, "Skipped the alert on stream")}>
          Skip current alert
        </button>
      </Header>

      <section className="tiles" aria-label="Event numbers">
        <Tile label="Follows" value={s ? `+${thousands(s.follows)}` : "…"} note={span} />
        <Tile label="Subs" value={s ? thousands(s.subs + s.giftedSubs) : "…"} note={s ? `${thousands(s.giftedSubs)} gifted` : ""} tone="green" />
        <Tile label="KICKs" value={s ? thousands(s.kicks) : "…"} note={s ? `${s.kicksGifts} gift${s.kicksGifts === 1 ? "" : "s"}` : ""} tone="green" />
        <Tile label="Donations" value={s ? cash(s.donationWorth, cur) : "…"} note={s ? `${s.donations} donation${s.donations === 1 ? "" : "s"}` : ""} tone="amber" />
        <Tile label="Not thanked" value={s ? thousands(s.unthanked) : "…"} note={s ? `of ${thousands(s.total)} event${s.total === 1 ? "" : "s"}` : ""} />
      </section>

      <div className="split">
        <div className="col-main" style={{ gap: 16 }}>
          <section className="panel ev-panel" aria-label="Events">
            <div className="panel-pad row ev-tools">
              <div className="seg small" role="group" aria-label="Kind">
                {FILTERS.map(([f, l]) => (
                  <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {l}
                  </button>
                ))}
              </div>
              <div className="seg small" role="group" aria-label="When">
                {(
                  [
                    ["stream", streamLabel],
                    ["today", "Today"],
                    ["30d", "30 days"],
                  ] as Array<[Range, string]>
                ).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={range === v} onClick={() => setRange(v)}>
                    {l}
                  </button>
                ))}
              </div>
              <span className="spacer" />
              <Toggle checked={unthanked} onChange={setUnthanked} label="Not thanked only" />
              <label className="search" style={{ width: 180 }}>
                <span className="sr-only">Find a name</span>
                <input type="search" placeholder="Find a name" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
              <Help entry={PANEL_HELP.events} />
            </div>
            <div className="ev-head" aria-hidden="true">
              <span>Time</span>
              <span>What</span>
              <span>Who</span>
              <span className="num">Amount</span>
              <span>Message</span>
              <span />
            </div>
            {rows.map((e) => (
              <EventRow key={e.id} e={e} tz={tz} onThank={() => void thank(e)} onReplay={() => void post(`/api/stream-events/${e.id}/replay`, {}, `Playing ${e.who}'s alert again`)} />
            ))}
            {page && !rows.length ? (
              <div className="panel-pad faint">{unthanked || q.trim() || filter !== "all" ? "Nothing matches." : `No events ${span === "this stream" || span === "last stream" ? `in the ${span}` : span === "30 days" ? "in the last 30 days" : "today"}.`}</div>
            ) : null}
            {more ? (
              <div className="panel-pad row" style={{ justifyContent: "center" }}>
                <button type="button" className="btn small" onClick={showOlder}>
                  Show older
                </button>
              </div>
            ) : null}
          </section>
        </div>

        <div className="col-side">
          <section className="panel" aria-label="Top supporters">
            <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
              <h2 className="section-title">Top {span === "30 days" ? "in 30 days" : span}</h2>
              <span className="spacer" />
              <span className="faint" style={{ fontSize: 12 }}>
                donations, KICKs, gifts
              </span>
            </div>
            {page?.top.length ? (
              page.top.map((p, i) => (
                <div key={p.who} className="ev-top">
                  <span className="mono faint">{i + 1}</span>
                  <span className="stack" style={{ gap: 1, minWidth: 0 }}>
                    <span className="ev-who">{p.who}</span>
                    <span className="faint ev-top-what">
                      {[p.donated ? cash(p.donated, cur) : null, p.kicks ? `${thousands(p.kicks)} KICKs` : null, p.giftedSubs ? `${p.giftedSubs} gifted sub${p.giftedSubs === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="mono c-amber ev-top-worth">{p.worth !== null ? cash(p.worth, cur) : cash(p.donated, cur)}</span>
                </div>
              ))
            ) : (
              <div className="panel-pad faint">No gifts {span === "30 days" ? "in 30 days" : span} yet.</div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

function EventRow({ e, tz, onThank, onReplay }: { e: StreamEvent; tz: string | undefined; onThank: () => void; onReplay: () => void }) {
  return (
    <div className={`ev-row${e.thanked ? "" : " open"}`}>
      <span className="mono faint ev-time">{timeOf(e.at, tz)}</span>
      <span>
        <span className={`ev-chip ${e.type}`}>{whatOf(e)}</span>
      </span>
      <span className="ev-who" title={e.who}>
        {e.who}
      </span>
      <span className={`mono num ev-amount ${e.type}`}>{amountOf(e)}</span>
      <span className="ev-msg" title={e.message ? chatPlain(e.message) : undefined}>
        {e.source ? <span className="faint">{e.source} · </span> : null}
        {e.message ? <ChatText text={e.message} /> : null}
      </span>
      <span className="ev-act">
        <button type="button" className={`btn tiny ev-thank${e.thanked ? " done" : ""}`} aria-pressed={e.thanked} title={e.thanked ? "Mark as not thanked" : "Mark as thanked"} onClick={onThank}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          {e.thanked ? "Thanked" : "Thank"}
        </button>
        <button type="button" className="btn tiny" onClick={onReplay}>
          Replay
        </button>
      </span>
    </div>
  );
}
