import { PANEL_HELP } from "../help";
import { useCallback, useEffect, useState } from "react";
import { api, type Overview as OverviewData, type Recap } from "../api";
import { ActivityLines, ChatText, Header, Tile, TitleDialog, type TileProps, Help } from "../components";
import { chatPlain } from "../emotes";
import { ago, clock, compact, modelName, money, thousands, timeOf } from "../format";
import { NowPlaying, useSongs } from "../songs";
import { usePreviewMs, useSceneImage } from "./stream/parts";
import { sentenceOf, type EventsPage, type StreamEvent } from "./Events";
import { FindObsButton, OpenObsButton } from "../obsOpen";
import { useChatRail, useLive, useNow } from "../store";

interface Summary {
  since: number;
  follows: number;
  subs: number;
  giftedSubs: number;
  kicks: number;
  chat: { all: number; bot: number };
}

/** The latest follows, subs, gifts, KICKs, donations and raids of this stream, each with Replay (owner, 7 Dec 2026). */
function RecentEvents({ timeZone }: { timeZone: string | undefined }) {
  const { changed, notify } = useLive();
  const [page, setPage] = useState<EventsPage | null>(null);
  useEffect(() => {
    api<EventsPage>("/api/stream-events?range=stream&limit=6")
      .then(setPage)
      .catch(() => undefined);
  }, [changed.events]);
  const replay = (e: StreamEvent) =>
    api(`/api/stream-events/${e.id}/replay`, { method: "POST", body: {} })
      .then(() => notify(`Playing ${e.who}'s alert again`))
      .catch((err: Error) => notify(err.message, true));
  const open = page?.summary.unthanked ?? 0;
  return (
    <section className="panel" aria-label="Recent events">
      <div className="panel-pad row" style={{ gap: 8 }}>
        <h2 className="section-title">
          Recent events <Help entry={PANEL_HELP.recentEvents} />
        </h2>
        {open ? <span className="count-chip">{open} not thanked</span> : null}
        <span className="spacer" />
        <a href="#/events" style={{ fontSize: 12 }}>
          See all
        </a>
      </div>
      {page?.events.length ? (
        page.events.map((e) => {
          const s = sentenceOf(e);
          return (
            <div key={e.id} className={`re-row${e.thanked ? "" : " open"}`}>
              <span className="stack" style={{ gap: 1, minWidth: 0 }}>
                <span className="re-line">
                  <span className="ev-who">{e.who}</span> {s.lead ? <span className={`re-lead ${e.type}`}>{s.lead}</span> : null}
                  {s.rest ? <span className={s.lead ? `re-lead ${e.type}` : undefined}>{s.lead ? s.rest : ` ${s.rest}`}</span> : null}
                </span>
                {e.message ? <span className="re-msg">
                    <ChatText text={e.message} />
                  </span> : null}
              </span>
              <span className="mono faint" style={{ fontSize: 12 }}>
                {timeOf(e.at, timeZone)}
              </span>
              <button type="button" className="icon-btn small" title="Play the alert again" aria-label={`Play ${e.who}'s alert again`} onClick={() => void replay(e)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" />
                </svg>
              </button>
            </div>
          );
        })
      ) : (
        <div className="panel-pad faint" style={{ paddingTop: 0 }}>
          {page ? "Nobody yet this stream." : "…"}
        </div>
      )}
    </section>
  );
}

/** Follows, subs, KICKs and chat since the stream started (or today when offline); offline, a tab shows the last stream. */
function TodayOnKick({ live, last, timeZone }: { live: boolean; last: Recap | undefined; timeZone: string | undefined }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<"today" | "last">("today");
  useEffect(() => {
    const load = () =>
      api<Summary>("/api/stream/summary")
        .then(setSummary)
        .catch(() => undefined);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [live]);
  const showLast = !live && last && tab === "last";
  const st = last?.stats;
  const rows: Array<[string, string]> =
    showLast && st
      ? [
          ["Length", `${Math.floor(st.minutes / 60)}h ${st.minutes % 60}m · peak ${thousands(st.peakViewers)}`],
          ["Follows", `+${thousands(st.follows)}`],
          ["Subs", `${thousands(st.subs + st.giftedSubs)} · ${thousands(st.giftedSubs)} gifted`],
          ["KICKs", thousands(st.kicks)],
          ["Chat", `${thousands(st.messages)} · ${thousands(st.chatters)} people`],
          ...(st.dota ? ([["Dota", `${st.dota.wins}W ${st.dota.losses}L`]] as Array<[string, string]>) : []),
        ]
      : [
          ["New followers", summary ? `+${summary.follows}` : "…"],
          ["New and renewed subs", summary ? `+${summary.subs}` : "…"],
          ["Gifted subs", summary ? String(summary.giftedSubs) : "…"],
          ["KICKs", summary ? thousands(summary.kicks) : "…"],
          ["Chat messages", summary ? `${thousands(summary.chat.all)} · CamelBot ${thousands(summary.chat.bot)}` : "…"],
        ];
  return (
    <section className="panel panel-pad stack" aria-label={live ? "This stream on Kick" : "Today on Kick"} style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", minHeight: 26 }}>
        <h2 className="section-title">
          {live ? "This stream on Kick" : showLast ? "Last stream" : "Today on Kick"}
          {showLast ? (
            <>
              {" "}
              <Help entry={PANEL_HELP.lastStream} />
            </>
          ) : null}
        </h2>
        {!live && last ? (
          <div className="seg small" role="group" aria-label="Which numbers">
            <button type="button" aria-pressed={tab === "today"} onClick={() => setTab("today")}>
              Today
            </button>
            <button type="button" aria-pressed={tab === "last"} onClick={() => setTab("last")}>
              Last stream
            </button>
          </div>
        ) : null}
      </div>
      {rows.map(([k, v]) => (
        <div key={k} className="row" style={{ justifyContent: "space-between" }}>
          <span className="muted">{k}</span>
          <span className="mono">{v}</span>
        </div>
      ))}
      {showLast && last ? (
        <span className="muted clamp-2" title={chatPlain(last.line)}>
          <span className="faint">{new Date(last.stats.endedAt).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · </span>
          <ChatText text={last.line} />
        </span>
      ) : null}
    </section>
  );
}

export function Overview() {
  const { live, link, obs, settings, activity, seed } = useLive();
  const chat = useChatRail();
  const songs = useSongs();
  // What OBS sends right now (the program scene), about once a second.
  const program = useSceneImage(obs?.connected ? (obs.scene ?? null) : null, { width: 960, quality: 60, everyMs: usePreviewMs() });
  const onAir = Boolean(obs?.connected && obs.stream?.active);
  const [recaps, setRecaps] = useState<Recap[]>([]);
  // The recap is made when the stream ends; reload then.
  useEffect(() => {
    api<Recap[]>("/api/stream/recaps")
      .then(setRecaps)
      .catch(() => undefined);
  }, [live?.isLive]);
  const last = recaps[0];
  const now = useNow();
  const [data, setData] = useState<OverviewData | null>(null);
  const [editing, setEditing] = useState(false);
  const tz = settings?.bot.timezone;

  const load = useCallback(async () => {
    try {
      const d = await api<OverviewData>("/api/overview");
      setData(d);
      seed(d.chat, d.activity);
    } catch {
      /* the header shows when CamelBot is unreachable */
    }
  }, [seed]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  // Stream health: Kick for viewers and time, OBS for bitrate, drops and load.
  const stream = obs?.stream;
  const dropped = stream && stream.total > 0 ? (stream.skipped / stream.total) * 100 : null;
  const obsOk = Boolean(obs?.connected);
  // Short reason for the tiles; the full sentence shows on hover.
  const obsNote = !obs
    ? "connecting…"
    : obs.configured === false
      ? "OBS link off"
      : obs.problem
        ? /refused/i.test(obs.problem)
          ? "wrong OBS password"
          : /password/i.test(obs.problem)
            ? "needs OBS password"
            : obs.serverOff
              ? "OBS server off"
              : "OBS not running"
        : "connecting…";
  const obsTitle = obs?.problem ?? obsNote;
  // OBS is simply not open: the tile offers to open it (or download it).
  const obsClosed = !obsOk && obsNote === "OBS not running";
  const health: TileProps[] = [
    { label: "Viewers", value: live?.isLive ? thousands(live.viewers) : "—", note: live?.isLive ? `peak ${thousands(live.peak)}` : "offline" },
    {
      label: "Live for",
      value: live?.isLive && live.startedAt ? clock(now - live.startedAt) : "—",
      note: live?.isLive && live.startedAt ? `since ${timeOf(live.startedAt, tz)}` : "not live",
    },
    {
      label: "Bitrate",
      value: obsOk && stream?.active ? thousands(stream.kbps) : "—",
      note: obsOk ? (stream?.active ? `kbps${obs?.output?.bitrate ? ` · target ${obs.output.bitrate.replace(" kbps", "")}` : ""}` : "OBS not streaming") : obsNote,
      title: obsOk ? undefined : obsTitle,
      ...(obsOk && stream?.active ? { tone: stream.kbps > 0 ? ("green" as const) : ("red" as const) } : {}),
    },
    {
      label: "Dropped frames",
      value: obsOk && stream?.active && dropped !== null ? `${dropped.toFixed(1)}%` : "—",
      note: obsOk && stream?.active ? `${thousands(stream.skipped)} frames` : obsOk ? "—" : "needs OBS",
      ...(obsOk && stream?.active && dropped !== null ? { tone: dropped < 1 ? ("green" as const) : dropped < 5 ? ("warn" as const) : ("red" as const) } : {}),
    },
    obsClosed
      ? { label: "OBS", value: "Closed", note: "", title: obsTitle, action: <OpenObsButton className="btn primary small" /> }
      : !obsOk && obs?.serverOff
        ? { label: "OBS", value: "Off", note: "server off", title: obsTitle, tone: "warn" as const, action: <FindObsButton className="btn primary small" /> }
        : {
          label: "OBS",
          value: obsOk && obs?.stats ? `${Math.round(obs.stats.fps)} fps` : obsOk ? "…" : "Off",
          note: obsOk && obs?.stats ? `CPU ${obs.stats.cpu}%${obs.scene ? ` · ${obs.scene}` : ""}` : obsNote,
          title: obsOk ? undefined : obsTitle,
          ...(obsOk ? {} : { tone: "warn" as const }),
        },
  ];

  const ai = data?.ai;
  const claude = ai?.providers.find((p) => p.name === "claude");
  const gemini = ai?.providers.find((p) => p.name === "gemini");
  const mod = data?.moderation;
  const modTotal = mod ? mod.warned + mod.deleted + mod.timeouts + mod.bans : 0;
  const hookAge = data?.lastWebhookAt ? now - data.lastWebhookAt : null;
  const bot: TileProps[] = [
    {
      label: "Model",
      value: ai ? modelName(ai.model) : "…",
      note: ai ? (claude && !claude.available ? "Claude unavailable" : `effort ${ai.chatEffort} / ${ai.orderEffort}`) : "",
      title: ai ? `Chat effort ${ai.chatEffort}, your orders ${ai.orderEffort}` : undefined,
      ...(claude && !claude.available ? { tone: "warn" as const } : {}),
    },
    {
      label: "Spend today",
      value: ai ? money(ai.today.usd) : "…",
      note: ai ? `${thousands(ai.replies)} calls · ${money(ai.month.usd)} month` : "",
      title: ai ? `${thousands(ai.replies)} AI calls today · ${money(ai.month.usd)} this month` : undefined,
      tone: "amber",
    },
    {
      label: "Moderation today",
      value: mod ? String(modTotal) : "…",
      note: mod ? [mod.warned && `${mod.warned} warned`, mod.deleted && `${mod.deleted} deleted`, mod.timeouts && `${mod.timeouts} timeouts`, mod.bans && `${mod.bans} bans`].filter(Boolean).join(" · ") || "all quiet" : "",
      ...(modTotal ? { tone: "warn" as const } : {}),
    },
    {
      label: "Kick link",
      value: data ? (!data.accounts.streamer ? "Log in" : link?.problem ? "No events" : "OK") : "…",
      note: data ? (data.accounts.streamer ? `event ${ago(data.lastWebhookAt, now)}` : "streamer not logged in") : "",
      title: data ? (data.accounts.streamer ? `Last Kick event ${ago(data.lastWebhookAt, now)}` : "Log the streamer account in") : undefined,
      ...(data ? { tone: data.accounts.streamer && !link?.problem ? (hookAge !== null && hookAge < 6 * 3600_000 ? ("green" as const) : undefined) : ("warn" as const) } : {}),
      ...(data ? { href: data.accounts.streamer ? "#/health" : "/accounts" } : {}),
    },
    {
      label: "Backup AI",
      value: gemini ? (gemini.available ? "On" : "Off") : "…",
      note: gemini ? (gemini.available ? "Gemini ready if Claude fails" : "no Gemini key") : "",
      ...(gemini && !gemini.available ? { tone: "warn" as const } : {}),
    },
  ];
  if (bot[3]?.tone === undefined) delete bot[3]?.tone;

  const buckets = data?.tokens.buckets ?? [];
  const peak = Math.max(1, ...buckets.map((b) => b.cache + b.input + b.output));
  const H = 64;

  return (
    <main className="main overview">
      <Header title="Overview">
        {chat.open ? null : (
          <button type="button" className="btn" onClick={() => chat.setOpen(true)}>
            Show chat
          </button>
        )}
      </Header>

      <section className="tiles" aria-label="Stream health">
        {health.map((t) => (
          <Tile key={t.label} {...t} />
        ))}
      </section>

      <div className="split overview-split">
        <div className="col-main">
          <section className="panel panel-pad stack" aria-label="Your stream" style={{ gap: 10 }}>
            <figure className="preview-box">
              <span className={`preview-label ${onAir ? "c-green" : "muted"}`}>
                {onAir ? "ON AIR" : "PROGRAM"}
                {obs?.connected && obs.scene ? ` · ${obs.scene}` : ""}
              </span>
              <span className="preview-fit">
                <span className="preview-img">
                  {program ? (
                    <img src={program} alt={`What OBS sends: ${obs?.scene ?? ""}`} />
                  ) : (
                    <span className="preview-empty faint">{obs?.connected ? "…" : "OBS is not connected"}</span>
                  )}
                </span>
              </span>
            </figure>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                <span className="np-title" title={live?.title}>
                  {live?.title || <span className="faint">No title</span>}
                </span>
                <span className="muted">{live?.category || "No category"}</span>
              </span>
              <button type="button" className="btn small" onClick={() => setEditing(true)}>
                Edit
              </button>
            </div>
          </section>
        </div>
        <div className="col-side">
          <NowPlaying s={songs} withStart />
          <TodayOnKick live={Boolean(live?.isLive)} last={last} timeZone={tz} />
          <RecentEvents timeZone={tz} />
        </div>
      </div>

      <section className="tiles" aria-label="CamelBot">
        {bot.map((t) => (
          <Tile key={t.label} {...t} />
        ))}
      </section>

      <div className="overview-bottom">
        <section className="panel panel-pad" aria-label="Tokens, last hour" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: "8px 16px" }}>
            <h2 className="section-title">
              Tokens, last hour <Help entry={PANEL_HELP.tokens} />
            </h2>
            <span className="legend">
              <span className="swatch" style={{ background: "var(--green-deep)" }} />
              cached
            </span>
            <span className="legend">
              <span className="swatch" style={{ background: "var(--green)" }} />
              new input
            </span>
            <span className="legend">
              <span className="swatch" style={{ background: "var(--amber)" }} />
              output
            </span>
            <span className="spacer" />
            <span className="mono">
              {compact(data?.tokens.total ?? 0)} · {money(data?.tokens.usd ?? 0)}
            </span>
          </div>
          <div className="bars" style={{ gridTemplateColumns: `repeat(${buckets.length || 12}, minmax(0, 1fr))`, height: H }}>
            {buckets.map((b) => {
              const scale = (n: number) => (n > 0 ? Math.max(2, Math.round((n / peak) * H)) : 0);
              return (
                <div key={b.start} className="bar-stack" style={{ height: H }} title={`${timeOf(b.start, tz)} · ${thousands(b.cache + b.input + b.output)} tokens · ${money(b.usd)}`}>
                  <span style={{ height: scale(b.output), background: "var(--amber)", borderRadius: "2px 2px 0 0" }} />
                  <span style={{ height: scale(b.input), background: "var(--green)" }} />
                  <span style={{ height: scale(b.cache), background: "var(--green-deep)", borderRadius: "0 0 2px 2px" }} />
                </div>
              );
            })}
          </div>
          <div className="axis">
            <span>{buckets[0] ? timeOf(buckets[0].start, tz) : ""}</span>
            <span>{buckets[6] ? timeOf(buckets[6].start, tz) : ""}</span>
            <span>{timeOf(now, tz)}</span>
          </div>
        </section>
        <section className="log" aria-label="Activity">
          <div className="row" style={{ justifyContent: "space-between", fontFamily: "var(--sans)" }}>
            <h2 className="section-title">Activity</h2>
            <a href="#/activity" style={{ fontSize: 12 }}>
              All
            </a>
          </div>
          <ActivityLines items={activity} timeZone={tz} limit={4} />
        </section>
      </div>

      {editing ? <TitleDialog onClose={() => setEditing(false)} /> : null}
    </main>
  );
}
