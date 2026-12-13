import { useCallback, useEffect, useState } from "react";
import { api, type PaidRule } from "../api";
import { ChatText, Header, Help, LinkDialog, Tile, Toggle } from "../components";
import { chatPlain } from "../emotes";
import { ago, cash, currencySign, thousands, timeOf } from "../format";
import { PANEL_HELP } from "../help";
import { useInChat } from "../lines";
import { useLive, useNow } from "../store";
import { useDraft } from "./settings/parts";

type Platform = "bynogame" | "streamlabs" | "streamelements" | "kicks" | "camelbot";
type Status = "working" | "done" | "waiting" | "failed" | "handled" | "skipped" | "test";

interface Action {
  id: number;
  action: "alert" | "thanks" | "read" | "voice" | "song" | "sound" | "video" | "share";
  arg: string;
  status: Status;
  detail: string;
}

interface Row {
  id: number;
  at: number;
  platform: Platform;
  label: string;
  sender: string;
  message: string;
  amount: number;
  currency: string;
  /** Its worth in the King's currency, or null without an exchange rate (and for KICKs). */
  worth: number | null;
  test: boolean;
  actions: Action[];
}

interface FeedStatus {
  configured: boolean;
  connected: boolean;
  connectedAt: number | null;
  lastDonationAt: number | null;
  lastError: string | null;
}

interface Page {
  range: Range;
  since: number;
  sinceKind: "live" | "last" | "today" | "30d";
  streamKind: "live" | "last" | "today";
  stats: {
    total: number;
    count: number;
    kicks: number;
    kicksCount: number;
    biggest: { amount: number; sender: string; at: number } | null;
    rewardsDone: number;
    rewardsTotal: number;
    waiting: number;
    needsYou: number;
  };
  rows: Row[];
  platforms: Record<"bynogame" | "streamlabs" | "streamelements", FeedStatus>;
  ratesDate: string | null;
}

type Range = "stream" | "today" | "30d";
type RuleKey = "voice" | "read" | "song" | "sound" | "video" | "share";

/** The rules on screen. */
const RULES: Array<{ key: RuleKey; when: string; then: string; also: string }> = [
  { key: "voice", when: "Message has !sesdeğiştir <voice>", then: "Switch CamelBot's voice", also: "waits its turn while a voice is on hold" },
  { key: "read", when: "Any message, no command needed", then: "Read the message aloud", also: "never links or banned words" },
  { key: "song", when: "Message has !sr <song>", then: "Request the song", also: "queue limits do not apply" },
  { key: "sound", when: "Message has !efekt <sound>", then: "Play the sound", also: "goes in line; cooldowns do not apply" },
  { key: "video", when: "Message has !video <video>", then: "Play the video full screen", also: "same line as the sounds" },
  { key: "share", when: "Message has a YouTube link", then: "Share the video", also: "plays after you approve it (Videos)" },
];

const NAME: Record<Action["action"], string> = { alert: "Alert", thanks: "Thanked", read: "Read aloud", voice: "Voice", song: "Song", sound: "Sound", video: "Video", share: "Shared video" };

/** As given, with its worth in the King's currency when it came in another: $5 · ₺215, ₺150, 500 KICKs. */
function amountText(r: Pick<Row, "amount" | "currency" | "worth">, home: string): string {
  const cur = r.currency.toUpperCase() === "TL" ? "TRY" : r.currency.toUpperCase();
  if (cur === "KICKS") return `${r.amount.toLocaleString("en-US")} KICKs`;
  const own = cash(r.amount, cur);
  return r.worth === null || cur === home ? own : `${own} · ${cash(r.worth, home)}`;
}

/** One "CamelBot did" chip: what was done, and how it went. */
function chip(a: Action): { text: string; tone: "ok" | "wait" | "bad" | "plain" } {
  const name = a.action === "alert" && a.detail === "big" ? "Big alert" : NAME[a.action];
  const withDetail = a.detail ? (a.detail.startsWith("→") ? `${name} ${a.detail}` : `${name}: ${a.detail}`) : name;
  switch (a.status) {
    case "done":
      return { text: a.action === "alert" ? name : withDetail, tone: "ok" };
    case "handled":
      return { text: `${name}: handled by you`, tone: "ok" };
    case "waiting":
    case "working":
      return { text: a.detail ? withDetail : `${name}: working`, tone: "wait" };
    case "failed":
      return { text: withDetail, tone: "bad" };
    case "skipped":
      return { text: withDetail, tone: "plain" };
    case "test":
      return { text: a.action === "alert" ? `${name} (test)` : a.detail === "would do it" ? `Would: ${name.toLowerCase()}` : `${name}: ${a.detail.replace(/^would not: /, "would not, ")}`, tone: "plain" };
  }
}

/** Every donation and KICKs gift, what CamelBot did for each, the rules, the platforms and the alert. */
export function Donations() {
  const { notify, changed, settings, live } = useLive();
  const tz = settings?.bot.timezone;
  const cur = settings?.bot.currency ?? "USD";
  const [range, setRange] = useState<Range>("stream");
  const [page, setPage] = useState<Page | null>(null);
  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState<"streamlabs" | "streamelements" | null>(null);
  const [bynoLink, setBynoLink] = useState(false);
  const rules = useDraft("donations");

  const load = useCallback(() => {
    api<Page>(`/api/donations?range=${range}`)
      .then(setPage)
      .catch(() => undefined);
  }, [range]);
  useEffect(load, [load, changed.donations]);
  // Platform connections change without an event: look again now and then.
  useEffect(() => {
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const post = async (path: string, done: string, body: Record<string, unknown> = {}) => {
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

  const s = page?.stats;
  const when =
    !page || range !== "stream"
      ? range === "today"
        ? "today"
        : "last 30 days"
      : page.sinceKind === "live" || live?.isLive
        ? "this stream"
        : page.sinceKind === "today"
          ? "today"
          : "last stream";
  const d = rules.draft;
  // No stream recorded yet: "this stream" would only repeat Today.
  const streamLabel = live?.isLive ? "This stream" : page && page.streamKind !== "today" ? "Last stream" : null;

  return (
    <main className="main">
      <Header title="Donations">
        <button type="button" className="btn" onClick={() => setTesting(true)}>
          Test donation
        </button>
      </Header>

      <section className="tiles" aria-label="Donation numbers">
        <Tile label={when === "this stream" ? "This stream" : when === "last stream" ? "Last stream" : when === "today" ? "Today" : "30 days"} value={s ? cash(s.total, cur) : "…"} note={s ? `${s.count} donation${s.count === 1 ? "" : "s"}` : ""} tone="amber" />
        <Tile label="KICKs" value={s ? thousands(s.kicks) : "…"} note={s ? `${s.kicksCount} gift${s.kicksCount === 1 ? "" : "s"}` : ""} />
        <Tile label="Biggest" value={s?.biggest ? cash(s.biggest.amount, cur) : "–"} note={s?.biggest ? `${s.biggest.sender} · ${timeOf(s.biggest.at, tz)}` : "none yet"} />
        <Tile label="Rewards done" value={s ? `${s.rewardsDone} / ${s.rewardsTotal}` : "…"} note={s?.waiting ? `${s.waiting} waiting its turn` : "nothing waiting"} tone={s && s.rewardsTotal && s.rewardsDone === s.rewardsTotal ? "green" : undefined} />
        <Tile label="Needs you" value={s ? String(s.needsYou) : "…"} note={s?.needsYou ? "could not be done" : "nothing open"} tone={s?.needsYou ? "warn" : undefined} />
      </section>

      <div className="split">
        <div className="col-main" style={{ gap: 16 }}>
          <section className="panel don-panel" aria-label="Donations">
            <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "8px 12px", borderBottom: "1px solid var(--line)" }}>
              <h2 className="section-title">
                Donations <Help entry={PANEL_HELP.donationsFeed} />
              </h2>
              <span className="muted">every platform, KICKs included</span>
              <span className="spacer" />
              <div className="seg small" role="group" aria-label="Show">
                {(
                  [
                    ...(streamLabel ? ([["stream", streamLabel]] as const) : []),
                    ["today", "Today"],
                    ["30d", "30 days"],
                  ] as Array<[Range, string]>
                ).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={range === v || (v === "today" && range === "stream" && !streamLabel)} onClick={() => setRange(v)}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div className="don-head" aria-hidden="true">
              <span>Time</span>
              <span>From</span>
              <span>Who</span>
              <span className="num">Amount</span>
              <span>Message</span>
              <span>CamelBot did</span>
            </div>
            {page?.rows.map((r) => (
              <DonationRow key={r.id} r={r} tz={tz} home={cur} onRetry={(id) => void post(`/api/donations/actions/${id}/retry`, "Tried again")} onHandled={(id) => void post(`/api/donations/actions/${id}/handled`, "Marked as handled")} />
            ))}
            {page && !page.rows.length ? <div className="panel-pad faint">No donations {when === "this stream" || when === "last stream" ? `in the ${when}` : when}.</div> : null}
          </section>

          {d ? (
            <section className="panel don-panel" aria-label="Rewards for donations">
              <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "8px 12px", borderBottom: "1px solid var(--line)" }}>
                <h2 className="section-title">
                  Rewards for donations <Help entry={PANEL_HELP.donationRules} />
                </h2>
                <span className="muted">each one is tracked until it is done</span>
                <span className="spacer" />
                {rules.dirty ? (
                  <span className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn small" onClick={rules.reset}>
                      Undo
                    </button>
                    <button type="button" className="btn small primary" onClick={() => void rules.save()}>
                      Save
                    </button>
                  </span>
                ) : null}
              </div>
              <div className="rule-head" aria-hidden="true">
                <span />
                <span>From</span>
                <span>KICKs from</span>
                <span>When</span>
                <span>CamelBot</span>
              </div>
              {RULES.map((rule) => (
                <RuleRow key={rule.key} rule={rule} sign={currencySign(cur)} value={d[rule.key]} onChange={(p) => rules.set({ [rule.key]: { ...d[rule.key], ...p } } as Partial<typeof d>)} />
              ))}
              <div className="panel-pad faint" style={{ fontSize: 12 }}>
                Prices are in {cur} (Settings → Character). Donations in other currencies count at the European Central Bank rate{page?.ratesDate ? ` (${page.ratesDate})` : ""}. Tests never get rewards.
              </div>
            </section>
          ) : null}
        </div>

        <div className="col-side">
          <section className="panel" aria-label="Platforms">
            <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
              <h2 className="section-title">
                Platforms <Help entry={PANEL_HELP.donationPlatforms} />
              </h2>
              <span className="spacer" />
              <span className="faint" style={{ fontSize: 12 }}>
                use any, or several
              </span>
            </div>
            <PlatformRow
              name="BynoGame"
              st={page?.platforms.bynogame}
              idle="Reads the alert key from your OBS BynoGame source"
              connect={{ label: "Read from OBS", run: () => void post("/api/donations/platform/bynogame/from-obs", "BynoGame key read from OBS") }}
              link={() => setBynoLink(true)}
              onForget={() => void post("/api/donations/platform/bynogame/forget", "BynoGame disconnected")}
            />
            <div className="platform">
              <span className="dot" />
              <span className="platform-text">
                <span className="platform-name">KICKs on Kick</span>
                <span className="faint">Built in</span>
              </span>
            </div>
            <PlatformRow name="Streamlabs" st={page?.platforms.streamlabs} idle="Paste your Socket API token" connect={{ label: "Connect", run: () => setConnecting("streamlabs") }} onForget={() => void post("/api/donations/platform/streamlabs/forget", "Streamlabs disconnected")} />
            <PlatformRow
              name="StreamElements"
              st={page?.platforms.streamelements}
              idle="Paste your JWT token"
              connect={{ label: "Connect", run: () => setConnecting("streamelements") }}
              onForget={() => void post("/api/donations/platform/streamelements/forget", "StreamElements disconnected")}
            />
          </section>

          {d ? (
            <section className="panel panel-pad stack" aria-label="Donation alert" style={{ gap: 12 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <h2 className="section-title">Donation alert</h2>
                <a href="#/stream?tab=overlays" style={{ fontSize: 12, whiteSpace: "nowrap" }} title="Stream → Overlays">
                  Look and sound
                </a>
              </div>
              <div className="don-preview" aria-label="Alert preview">
                <span className="don-preview-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 6h20v12H2zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 10v4M18 10v4" />
                  </svg>
                </span>
                <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <span className="don-preview-line">
                    <b>kerem</b> <span className="muted">bağış yaptı</span> <span className="c-amber mono">{cash(d.bigFrom, cur)}</span>
                  </span>
                  <span className="muted">“Kral bu maç rampage gelir”</span>
                </span>
              </div>
              <div className="don-fields">
                <label htmlFor="don-from">Show from</label>
                <span className="row" style={{ gap: 6 }}>
                  <span className="muted">{currencySign(cur)}</span>
                  <input id="don-from" className="field mono" type="number" min={0} step="any" value={d.alertFrom} onChange={(e) => rules.set({ alertFrom: Number(e.target.value) })} />
                </span>
                <label htmlFor="don-big">Bigger alert from</label>
                <span className="row" style={{ gap: 6 }}>
                  <span className="muted">{currencySign(cur)}</span>
                  <input id="don-big" className="field mono" type="number" min={0.01} step="any" value={d.bigFrom} onChange={(e) => rules.set({ bigFrom: Number(e.target.value) })} />
                </span>
              </div>
              {rules.dirty ? (
                <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                  <button type="button" className="btn small" onClick={rules.reset}>
                    Undo
                  </button>
                  <button type="button" className="btn small primary" onClick={() => void rules.save()}>
                    Save
                  </button>
                </span>
              ) : null}
              <span className="faint" style={{ fontSize: 12 }}>
                {d.alertFrom > 0 ? `Donations under ${cash(d.alertFrom, cur)} get no alert. ` : ""}
                KICKs keep their own alert.
              </span>
              {page?.platforms.bynogame.configured ? <BynoObsAlert /> : null}
            </section>
          ) : null}
        </div>
      </div>

      {testing ? <TestDialog currency={cur} start={d?.bigFrom ?? 10} onClose={() => setTesting(false)} onSent={load} /> : null}
      {bynoLink ? (
        <LinkDialog
          title="BynoGame alert link"
          label="BynoGame alert link"
          hint={
            <>
              Copy it from{" "}
              <a href="https://donate.bynogame.com" target="_blank" rel="noreferrer">
                BynoGame
              </a>{" "}
              (the OBS alert link, donate.bynogame.com/stream/…). StreamCamels keeps its key, and your BynoGame source in OBS gets the new link.
            </>
          }
          load={() => api<{ url: string | null }>("/api/donations/platform/bynogame/link").then((d) => d.url)}
          save={async (url) => {
            const res = await api<{ inObs: string | null }>("/api/donations/platform/bynogame/link", { method: "POST", body: { url } });
            setBynoLink(false);
            notify(res.inObs ? `BynoGame link changed here and in OBS (${res.inObs})` : "BynoGame link saved");
            load();
          }}
          onClose={() => setBynoLink(false)}
        />
      ) : null}
      {connecting ? (
        <TokenDialog
          platform={connecting}
          onClose={() => setConnecting(null)}
          onSave={async (token) => {
            const ok = await post(`/api/donations/platform/${connecting}`, `${connecting === "streamlabs" ? "Streamlabs" : "StreamElements"} connected`, { token });
            if (ok) setConnecting(null);
          }}
        />
      ) : null}
    </main>
  );
}

function DonationRow({ r, tz, home, onRetry, onHandled }: { r: Row; tz: string | undefined; home: string; onRetry: (id: number) => void; onHandled: (id: number) => void }) {
  const failed = r.actions.filter((a) => a.status === "failed");
  return (
    <div className={`don-row${r.test ? " test" : ""}`}>
      <span className="mono faint don-time">{timeOf(r.at, tz)}</span>
      <span>
        <span className={`don-platform${r.platform === "kicks" ? " kicks" : ""}`}>{r.test ? "TEST" : r.label}</span>
      </span>
      <span className="don-who" title={r.sender}>
        {r.sender}
      </span>
      <span className="mono c-amber num don-amount">{amountText(r, home)}</span>
      <span className="don-msg" title={chatPlain(r.message)}>
        {r.message ? <ChatText text={r.message} /> : <span className="faint">no message</span>}
      </span>
      <span className="don-did">
        {r.actions.map((a) => {
          const c = chip(a);
          return (
            <span key={a.id} className={`don-chip ${c.tone}`} title={a.arg ? `${NAME[a.action]}: ${a.arg}` : undefined}>
              {c.text}
            </span>
          );
        })}
        {failed.map((a) => (
          <span key={`f${a.id}`} className="row" style={{ gap: 4 }}>
            {a.action !== "alert" && a.action !== "thanks" ? (
              <button type="button" className="btn tiny" onClick={() => onRetry(a.id)}>
                Retry
              </button>
            ) : null}
            <button type="button" className="btn tiny" title="You took care of it yourself" onClick={() => onHandled(a.id)}>
              Handled
            </button>
          </span>
        ))}
      </span>
    </div>
  );
}

function RuleRow({ rule, sign, value, onChange }: { rule: (typeof RULES)[number]; sign: string; value: PaidRule; onChange: (p: Partial<PaidRule>) => void }) {
  const say = useInChat();
  return (
    <div className={`rule-row${value.enabled ? "" : " off"}`}>
      <Toggle checked={value.enabled} onChange={(v) => onChange({ enabled: v })} label="" />
      <span className="row" style={{ gap: 4 }}>
        <span className="muted">{sign}</span>
        <input className="field mono" type="number" min={0.01} step="any" aria-label={`${rule.then}: from ${sign}`} value={value.min} onChange={(e) => onChange({ min: Number(e.target.value) })} />
      </span>
      <span className="row" style={{ gap: 4 }}>
        <input className="field mono" type="number" min={1} max={10000000} aria-label={`${rule.then}: from KICKs`} value={value.minKicks} onChange={(e) => onChange({ minKicks: Number(e.target.value) })} />
        <span className="muted rule-unit">KICKs</span>
      </span>
      <span className="muted rule-when">{say(rule.when)}</span>
      <span className="stack" style={{ gap: 1 }}>
        <span style={{ fontWeight: 500 }}>{rule.then}</span>
        <span className="faint" style={{ fontSize: 12 }}>
          {rule.also}
        </span>
      </span>
    </div>
  );
}

function PlatformRow({
  name,
  st,
  idle,
  connect,
  link,
  onForget,
}: {
  name: string;
  st: FeedStatus | undefined;
  idle: string;
  connect: { label: string; run: () => void };
  /** Opens the link dialog (BynoGame: its alert link, seen and changed here). */
  link?: () => void;
  onForget: () => void;
}) {
  const now = useNow(15_000);
  const tone = !st?.configured ? "off" : st.connected ? "" : "wait";
  const note = !st ? "…" : !st.configured ? idle : st.connected ? `Connected${st.lastDonationAt ? ` · last donation ${ago(st.lastDonationAt, now)}` : ""}` : st.lastError ? st.lastError : "Connecting…";
  return (
    <div className="platform">
      <span className={`dot ${tone}`} />
      <span className="platform-text">
        <span className="platform-name">{name}</span>
        <span className={st?.configured && !st.connected && st.lastError ? "c-warn" : "faint"}>{note}</span>
      </span>
      {st?.configured ? (
        <span className="row" style={{ gap: 8 }}>
          <button type="button" className="btn small" onClick={link ?? connect.run}>
            {link ? "Change link" : "Change"}
          </button>
          <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={onForget}>
            disconnect
          </button>
        </span>
      ) : (
        <span className="row" style={{ gap: 8 }}>
          {link ? (
            <button type="button" className="btn small" onClick={link}>
              Paste link
            </button>
          ) : null}
          <button type="button" className="btn small primary" onClick={connect.run}>
            {connect.label}
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * BynoGame's own alert in OBS: CamelBot already gets BynoGame's donations and shows its own alert, so with BynoGame's
 * showing too viewers see each donation twice. One click hides it in every scene (Show puts it back; nothing is deleted).
 */
function BynoObsAlert() {
  const { notify } = useLive();
  const [st, setSt] = useState<{ obs: boolean; source: string | null; shown: boolean; running: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api<{ obs: boolean; source: string | null; shown: boolean; running: boolean }>("/api/donations/platform/bynogame/obs-alert")
      .then(setSt)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  const set = async (shown: boolean) => {
    setBusy(true);
    try {
      await api("/api/donations/platform/bynogame/obs-alert", { method: "POST", body: { shown } });
      notify(shown ? "BynoGame's own alert shows in OBS again" : "BynoGame's own alert hidden and stopped in OBS: viewers see and hear CamelBot's alert only");
      load();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  if (!st || (st.obs && !st.source)) return null;
  if (!st.obs) return <span className="faint" style={{ fontSize: 12 }}>Connect OBS to hide BynoGame's own alert there, so viewers see one alert, not two.</span>;
  return st.shown || st.running ? (
    <div className="byno-obs warn">
      <span>
        {st.shown ? (
          <>
            BynoGame's own alert (<b>{st.source}</b>) also shows in OBS, so viewers see every donation twice.
          </>
        ) : (
          <>
            BynoGame's own alert (<b>{st.source}</b>) is hidden in OBS but still runs, so its sound can still play.
          </>
        )}
      </span>
      <button type="button" className="btn small primary" disabled={busy} onClick={() => void set(false)}>
        {st.shown ? "Hide it in OBS" : "Turn it off"}
      </button>
    </div>
  ) : (
    <div className="byno-obs">
      <span className="faint">
        BynoGame's own alert (<b>{st.source}</b>) is hidden in OBS.
      </span>
      <button type="button" className="link-btn" style={{ fontSize: 12 }} disabled={busy} onClick={() => void set(true)}>
        Show it again
      </button>
    </div>
  );
}

function TestDialog({ currency, start, onClose, onSent }: { currency: string; start: number; onClose: () => void; onSent: () => void }) {
  const { notify } = useLive();
  const say = useInChat();
  const [amount, setAmount] = useState(start);
  const [message, setMessage] = useState("Kral bu maç senin");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const send = async () => {
    setBusy(true);
    try {
      await api("/api/donations/test", { method: "POST", body: { amount, message } });
      notify("Test donation sent: the alert plays in OBS");
      onSent();
      onClose();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        aria-label="Test donation"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <h2>Test donation</h2>
        <label>
          <span className="label">Amount ({currencySign(currency)})</span>
          <input className="field mono" type="number" min={0.01} step="any" value={amount} autoFocus onChange={(e) => setAmount(Number(e.target.value))} />
        </label>
        <label>
          <span className="label">Message</span>
          <input className="field" maxLength={300} value={message} placeholder={say("GG !sesdeğiştir Spiker")} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <span className="faint" style={{ fontSize: 12 }}>
          {say("Plays like a real one: the alert shows, the message is read aloud, and !efekt plays its sound. Nothing is thanked or counted; a voice switch (!sesdeğiştir) or song (!sr) only shows what CamelBot would do.")}
        </span>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !(amount > 0)}>
            Send test
          </button>
        </div>
      </form>
    </div>
  );
}

const WHERE: Record<"streamlabs" | "streamelements", { name: string; what: string; where: string; url: string }> = {
  streamlabs: { name: "Streamlabs", what: "Socket API token", where: "Settings → API Settings → API Tokens → Your Socket API Token.", url: "https://streamlabs.com/dashboard#/settings/api-settings" },
  streamelements: { name: "StreamElements", what: "JWT token", where: "your profile → Channel → Show secrets → JWT Token.", url: "https://streamelements.com/dashboard/account/channels" },
};

function TokenDialog({ platform, onClose, onSave }: { platform: "streamlabs" | "streamelements"; onClose: () => void; onSave: (token: string) => Promise<void> }) {
  const [token, setToken] = useState("");
  const w = WHERE[platform];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        aria-label={`Connect ${w.name}`}
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(token.trim());
        }}
      >
        <h2>Connect {w.name}</h2>
        <label>
          <span className="label">{w.what}</span>
          <input className="field mono" type="password" autoComplete="off" spellCheck={false} value={token} autoFocus onChange={(e) => setToken(e.target.value)} />
        </label>
        <span className="faint" style={{ fontSize: 12 }}>
          <a href={w.url} target="_blank" rel="noreferrer">
            Open {w.name} ↗
          </a>
          {": "}
          {w.where} StreamCamels keeps it encrypted on this PC and only listens for donations with it.
        </span>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={token.trim().length < 20}>
            Connect
          </button>
        </div>
      </form>
    </div>
  );
}
