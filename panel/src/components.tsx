import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { entryInChat, SCREEN_HELP, type HelpEntry } from "./help";
import { api, type ActivityEntry, type ChatEntry, type HealthReport } from "./api";
import { clock, timeOf } from "./format";
import { chatParts, chatPlain } from "./emotes";
import { useLive, useNow } from "./store";

const ICONS = {
  overview: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  stream: "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2",
  events: "M6 9a6 6 0 1 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9zM10.3 20.5a2 2 0 0 0 3.4 0",
  chat: "M4 5h16v11H9l-5 4z",
  ai: "M5 20V11M12 20V5M19 20v-6M3 20h18",
  mod: "M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.2a3.5 3.5 0 0 1 0 6.6M18 14.3c2.1.7 3.5 2.6 3.5 5.7",
  commands: "M4 5h16v14H4zM8 10l3 2-3 2M13 15h3",
  activity: "M3 12h4l3-7 4 14 3-7h4",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6",
  send: "M4 12l16-8-6 16-3-7z",
  earnings: "M4 4v16h16M8 15l4-4 3 3 5-6",
  stats: "M11 4.5a8 8 0 1 0 8.5 8.5H11zM15 3.5A7.5 7.5 0 0 1 20.5 9H15z",
  videos: "M3 6h13v12H3zM16 10.5l5-3v9l-5-3",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.3a2.5 2.5 0 0 1 4.9.7c0 1.7-2.5 2.1-2.5 3.8M12 17.2v.1",
  songs: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  voice: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6",
  points: "M12 3.5l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z",
  donations: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  sounds: "M4 9h4l5-4v14l-5-4H4zM16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11",
  discord: "M4 15v-3a8 8 0 0 1 16 0v3M4 15a2 2 0 0 0 2 2h1v-5H6a2 2 0 0 0-2 2zM20 15a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2zM17 17v1a3 3 0 0 1-3 3h-2",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export interface Screen {
  id: string;
  label: string;
  icon: IconName;
}

export function Rail({ screens, active }: { screens: Screen[]; active: string }) {
  return (
    <nav className="rail" aria-label="Panel">
      <span className="rail-mark" aria-hidden="true">
        <img src="/icons/icon-192.png" alt="" width={32} height={32} />
      </span>
      {screens.map((s) => (
        <a key={s.id} href={`#/${s.id}`} aria-current={s.id === active ? "page" : undefined}>
          <Icon name={s.icon} />
          <span>{s.label}</span>
        </a>
      ))}
    </nav>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track">
        <span className="knob" />
      </span>
      {label}
    </label>
  );
}

/** A chat line with Kick's emotes as pictures. */
export function ChatText({ text }: { text: string }) {
  return (
    <>
      {chatParts(text).map((p, i) => ("text" in p ? <Fragment key={i}>{p.text}</Fragment> : <img key={i} className="chat-emote" src={p.src} alt={p.emote} title={p.emote} />))}
    </>
  );
}

const LINK_TEXT = {
  off: ["Kick's chat and events can't reach StreamCamels", "The public address (Tailscale Funnel) is off, so CamelBot hears nothing."],
  elsewhere: ["Kick's chat and events go to another program", "The public address leads to a different port on this PC, so CamelBot hears nothing."],
  silent: ["Kick's chat and events are not coming in", "A message was posted, but Kick never sent it back to StreamCamels."],
} as const;

/**
 * Shown on every screen while something is broken: Kick's events first (without them CamelBot is deaf and nothing
 * else says so), otherwise what the health check found, with Fix all.
 */
function Notice() {
  const { link } = useLive();
  return link?.problem ? <LinkNotice /> : <HealthNotice />;
}

function HealthNotice() {
  const { health, setHealth, notify } = useLive();
  const [busy, setBusy] = useState(false);
  const problems = health?.problems ?? [];
  if (!problems.length || window.location.hash.startsWith("#/health")) return null;
  const fixable = problems.some((p) => p.fixable);
  const fixAll = async () => {
    setBusy(true);
    try {
      const r = await api<{ fixed: string[]; failed: Array<{ id: string; error: string }>; report: HealthReport }>("/api/health/fix-all", { method: "POST", body: {} });
      const left = r.report.checks.filter((c) => c.state === "problem");
      setHealth({ at: r.report.at, problems: left.map((c) => ({ id: c.id, title: c.title, fixable: Boolean(c.fix) })) });
      notify(left.length ? `${r.fixed.length ? `Repaired ${r.fixed.length}. ` : ""}${left.length} still need${left.length === 1 ? "s" : ""} you: see Health check.` : "Everything works again.", left.length > 0);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="link-notice" role="alert">
      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
        <strong>{problems.length === 1 ? "Something is not working" : `${problems.length} things are not working`}</strong>
        <span>{problems.map((p) => p.title).join(" · ")}</span>
      </span>
      <span className="row" style={{ gap: 8 }}>
        <a className="btn small" href="#/health">
          Details
        </a>
        {fixable ? (
          <button type="button" className="btn small primary" disabled={busy} onClick={() => void fixAll()}>
            {busy ? "Fixing…" : "Fix all"}
          </button>
        ) : null}
      </span>
    </div>
  );
}

function LinkNotice() {
  const { link, notify } = useLive();
  const [busy, setBusy] = useState(false);
  if (!link?.problem) return null;
  const [title, text] = LINK_TEXT[link.problem];
  const fix = async () => {
    setBusy(true);
    try {
      await api("/api/kick-link/fix", { method: "POST", body: {} });
      notify("Connected to Kick again. Write in your chat to see it here.");
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="link-notice" role="alert">
      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
        <strong>{title}</strong>
        <span>{text}</span>
      </span>
      <button type="button" className="btn small primary" disabled={busy} onClick={() => void fix()}>
        {busy ? "Connecting…" : "Connect again"}
      </button>
    </div>
  );
}

/** Who a line typed in the app is posted as. */
export type SayAs = "you" | "bot";

/** You or CamelBot, next to the chat box. It starts on You each time, so a line never goes out as CamelBot by accident. */
export function SayAsPicker({ value, onChange }: { value: SayAs; onChange: (v: SayAs) => void }) {
  const { settings } = useLive();
  return (
    <div className="seg small" role="group" aria-label="Send as">
      <button type="button" aria-pressed={value === "you"} onClick={() => onChange("you")}>
        You
      </button>
      <button type="button" aria-pressed={value === "bot"} onClick={() => onChange("bot")}>
        {settings?.bot.name ?? "CamelBot"}
      </button>
    </div>
  );
}

/** Page header: what page, the stream's state and title, the AI-replies switch, page buttons. */
export function Header({ title, children }: { title: string; children?: ReactNode }) {
  const { live, settings, notify, alertsWaiting } = useLive();
  const now = useNow();
  const aiOn = settings?.talk.aiReplies ?? true;
  const playAlerts = async () => {
    try {
      await api("/api/overlay/alerts-paused", { method: "POST", body: { paused: false } });
      notify("Alerts play again");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const toggleAi = async (on: boolean) => {
    try {
      await api("/api/settings/talk", { method: "PATCH", body: { aiReplies: on } });
      notify(on ? "AI replies are on" : "AI replies are off: CamelBot only answers you, commands and moderation keep working");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  return (
    <>
      <header className="header">
        <h1 className="page-title">{title}</h1>
        <Help entry={SCREEN_HELP[title]} />
        {live?.isLive ? (
          <span className="live-pill">LIVE {live.startedAt ? clock(now - live.startedAt) : ""}</span>
        ) : (
          <span className="live-pill off">OFFLINE</span>
        )}
        {live?.title ? <span style={{ fontWeight: 600 }}>{live.title}</span> : null}
        <span className="muted">
          {[live?.category, live?.isLive ? `${live.viewers} watching` : null].filter(Boolean).join(" · ")}
        </span>
        <span className="spacer" />
        {alertsWaiting !== null ? (
          <button type="button" className="alerts-paused" title="New alerts wait while paused. Click to play them." onClick={() => void playAlerts()}>
            Alerts paused{alertsWaiting ? ` · ${alertsWaiting} waiting` : ""} · Play
          </button>
        ) : null}
        <Toggle checked={aiOn} onChange={(v) => void toggleAi(v)} label="AI replies" />
        {children}
      </header>
      <Notice />
    </>
  );
}

/** Change the stream title and category on Kick. */
export function TitleDialog({ onClose }: { onClose: () => void }) {
  const { live, notify } = useLive();
  const [title, setTitle] = useState(live?.title ?? "");
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<Array<{ id: number; name: string }>>([]);
  const [pick, setPick] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (q.trim().length < 3) {
      setOptions([]);
      return;
    }
    const t = setTimeout(() => {
      api<Array<{ id: number; name: string }>>(`/api/stream/categories?q=${encodeURIComponent(q.trim())}`)
        .then(setOptions)
        .catch(() => setOptions([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const save = async () => {
    setBusy(true);
    try {
      if (title.trim() && title.trim() !== live?.title) await api("/api/stream/title", { method: "POST", body: { title: title.trim() } });
      if (pick) await api("/api/stream/category", { method: "POST", body: pick });
      notify("Saved on Kick");
      onClose();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Title and category">
        <h2>Title and category</h2>
        <label>
          <span className="label">Stream title</span>
          <input ref={first} className="field" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span className="label">Category {live?.category ? `· now ${live.category}` : ""}</span>
          <input className="field" placeholder="Search, e.g. Dota" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {options.length ? (
          <div className="options" role="listbox" aria-label="Categories">
            {options.map((o) => (
              <button key={o.id} type="button" role="option" aria-selected={pick?.id === o.id} onClick={() => setPick(o)}>
                {o.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
            Save on Kick
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChatLine({ c, timeZone }: { c: ChatEntry; timeZone: string | undefined }) {
  const who = c.bot ? "bot" : c.role === "patron" ? "patron" : "";
  const tag = c.bot && c.replyTo ? `→ ${c.replyTo}${c.tag ? ` · ${c.tag}` : ""}` : c.tag;
  return (
    <div className={`chat-line${c.bot ? " bot" : ""}`}>
      <span>
        <span className="time">{timeOf(c.at, timeZone)}</span> <span className={`who ${who}`}>{c.username}</span>{" "}
        <span className={c.deleted ? "deleted" : undefined}>
          <ChatText text={c.content} />
        </span>
      </span>
      {tag ? <span className={`tag${c.warn ? " warn" : ""}`}>{tag}</span> : null}
    </div>
  );
}

/** Live chat beside the page, with a box to write in it as yourself or as CamelBot. */
export function ChatRail({ onHide }: { onHide: () => void }) {
  const { chat, settings, notify } = useLive();
  const [text, setText] = useState("");
  const [as, setAs] = useState<SayAs>("you");
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.length]);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try {
      await api("/api/chat/say", { method: "POST", body: { text: t, as } });
      setText("");
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setSending(false);
    }
  };

  return (
    <aside className="chat-rail" aria-label="Live chat">
      <div className="chat-head">
        <h2 className="section-title">Live chat</h2>
        <button type="button" className="btn small" onClick={onHide}>
          Hide
        </button>
      </div>
      <div
        className="chat-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {chat.length ? chat.map((c) => <ChatLine key={c.id} c={c} timeZone={settings?.bot.timezone} />) : <div className="empty">Chat shows up here as it arrives.</div>}
      </div>
      <form
        className="say"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label htmlFor="say" className="sr-only">
          Message in Kick chat
        </label>
        <SayAsPicker value={as} onChange={setAs} />
        <input id="say" className="field" placeholder="Send a message" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn primary" disabled={sending || !text.trim()}>
          Send
        </button>
      </form>
    </aside>
  );
}

export function ActivityLines({ items, timeZone, limit }: { items: ActivityEntry[]; timeZone: string | undefined; limit?: number }) {
  const shown = limit ? items.slice(0, limit) : items;
  if (!shown.length) return <div className="faint">Nothing yet. Everything CamelBot does shows up here.</div>;
  return (
    <>
      {shown.map((l) => (
        <div key={l.id} className="log-line">
          <span className="faint">{timeOf(l.at, timeZone, true)}</span>
          <span className={`kind k-${l.kind}`}>{l.kind}</span>
          <span className="text" title={chatPlain(l.text)}>
            <ChatText text={l.text} />
          </span>
        </div>
      ))}
    </>
  );
}

export interface TileProps {
  label: string;
  value: string;
  note: string;
  /** Longer explanation on hover. */
  title?: string | undefined;
  tone?: "green" | "amber" | "warn" | "red" | undefined;
  href?: string | undefined;
  /** A button beside the value (Open OBS on the OBS tile). */
  action?: ReactNode;
}

export function Tile({ label, value, note, title, tone, href, action }: TileProps) {
  const body = (
    <>
      <span className="tile-label">{label}</span>
      <span className={`tile-value${tone ? ` c-${tone}` : ""}`}>{value}</span>
      <span className="tile-note" title={title ?? note}>
        {note}
      </span>
    </>
  );
  if (action) {
    return (
      <div className="tile has-action">
        <span className="tile-text">{body}</span>
        {action}
      </div>
    );
  }
  return href ? (
    <a className="tile" href={href}>
      {body}
    </a>
  ) : (
    <div className="tile">{body}</div>
  );
}

/** Asks before something that cannot be undone from here. */
export function Confirm({ title, text, action, onCancel, onConfirm }: { title: string; text: string; action: string; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p style={{ margin: 0, color: "var(--text-2)" }}>{text}</p>
        <div className="row end">
          <button type="button" className="btn" autoFocus onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn danger" onClick={onConfirm}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A pasted link (a Blerp page, BynoGame's alert): the one in use shows hidden, can be shown, and is changed here, so a
 * mistake is fixed in CamelBot instead of in OBS. load gives the link in use (null: none yet); save sends the new one.
 */
export function LinkDialog({
  title,
  label,
  hint,
  load,
  save,
  onClose,
  extra,
}: {
  title: string;
  label: string;
  hint: ReactNode;
  load?: () => Promise<string | null>;
  save: (url: string) => Promise<void>;
  onClose: () => void;
  /** More fields (a name for a new source). */
  extra?: ReactNode;
}) {
  const [url, setUrl] = useState("");
  const [was, setWas] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    load?.().then(
      (u) => {
        setWas(u);
        if (u) setUrl(u);
      },
      () => undefined,
    );
    // load is read once, when the dialog opens.
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await save(url.trim());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const same = was !== null && url.trim() === was;
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{title}</h2>
        <span className="muted">{hint}</span>
        {extra}
        <label>
          <span className="label">{label}</span>
          <span className="link-field">
            <input
              className="field mono grow"
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={url}
              autoFocus
              placeholder="https://…"
              onChange={(e) => setUrl(e.target.value)}
            />
            <button type="button" className="btn small" onClick={() => setShow((v) => !v)} aria-pressed={show}>
              {show ? "Hide" : "Show"}
            </button>
          </span>
        </label>
        {was ? <span className="faint" style={{ fontSize: 12 }}>The link in use is filled in. Paste the right one over it.</span> : null}
        {error ? <span className="c-warn">{error}</span> : null}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !url.trim() || same}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function Toasts() {
  const { toasts } = useLive();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.error ? " error" : ""}`}>
          <span className="dot" />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Grid columns for a table's head and rows: `wide` normally, `narrow` in narrow windows (≤ 760 px), where cells marked
 * `wide-only` are hidden and cells marked `narrow-only` appear.
 */
export function cols(wide: string, narrow?: string): CSSProperties {
  return { "--cols": wide, ...(narrow ? { "--cols-sm": narrow } : {}) } as CSSProperties;
}

/**
 * A small "?" that opens an explanation with examples (help.ts). Hidden until asked, so screens stay clean.
 * Closes on a click elsewhere or Esc, and keeps itself inside the window.
 */
export function Help({ entry: raw }: { entry: HelpEntry | undefined }) {
  const { settings, system } = useLive();
  const entry = raw ? entryInChat(raw, settings?.bot.language ?? "en", system) : undefined;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const p = pop.current;
    if (p) {
      p.style.left = "0px";
      const r = p.getBoundingClientRect();
      let shift = 0;
      if (r.right > window.innerWidth - 12) shift = window.innerWidth - 12 - r.right;
      if (r.left + shift < 12) shift = 12 - r.left;
      p.style.left = `${shift}px`;
    }
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (!entry) return null;
  return (
    <span className="help" ref={box}>
      <button type="button" className="help-btn" aria-label={`Help: ${entry.title}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        ?
      </button>
      {open ? (
        <div className="help-pop" role="dialog" aria-label={entry.title} ref={pop}>
          <strong>{entry.title}</strong>
          {entry.body.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {entry.examples?.length ? <HelpExamples items={entry.examples} /> : null}
        </div>
      ) : null}
    </span>
  );
}

/** "What you type → what happens" pairs. */
export function HelpExamples({ items }: { items: Array<[string, string]> }) {
  return (
    <dl className="help-ex">
      {items.map(([a, b], i) => (
        <Fragment key={i}>
          <dt className="mono">{a}</dt>
          <dd>{b}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * A slider whose value lives on CamelBot or OBS: it follows the drag at once and sends the value when the drag pauses
 * (one request, not one per pixel), and takes the saved value again when it changes elsewhere.
 */
export function useSentSlider(saved: number, send: (value: number) => void, delayMs = 200): [number, (value: number) => void] {
  const [value, setValue] = useState(saved);
  const dragging = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!dragging.current) setValue(saved);
  }, [saved]);
  useEffect(() => () => clearTimeout(dragging.current), []);
  const change = (v: number) => {
    setValue(v);
    clearTimeout(dragging.current);
    dragging.current = setTimeout(() => {
      dragging.current = undefined;
      sendRef.current(v);
    }, delayMs);
  };
  return [value, change];
}
