import { PANEL_HELP } from "../help";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ChatEntry } from "../api";
import { ChatText, Confirm, Header, Help, type SayAs, SayAsPicker, Toggle } from "../components";
import { chatPlain } from "../emotes";
import { thousands, timeOf } from "../format";
import { useLive } from "../store";

type Filter = "all" | "to-bot" | "bot" | "moderation" | "patron";
const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["to-bot", "To CamelBot"],
  ["bot", "CamelBot"],
  ["moderation", "Moderation"],
  ["patron", "You"],
];

const ICON = {
  reply: "M10 8L5 12l5 4M5 12h9a5 5 0 0 1 5 5v2",
  delete: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5",
};

function Svg({ d, size = 14 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

interface TalkLine {
  id: number;
  from: "you" | "bot" | "note";
  text: string;
}

/** Private conversation with CamelBot from the panel. Orders run for real. */
function TalkPanel() {
  const { notify, settings } = useLive();
  const botName = settings?.bot.name ?? "CamelBot";
  const [lines, setLines] = useState<TalkLine[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem("talk") ?? "[]") as TalkLine[];
    } catch {
      return [];
    }
  });
  const [text, setText] = useState("");
  const [post, setPost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const seq = useRef(Date.now());

  useEffect(() => {
    sessionStorage.setItem("talk", JSON.stringify(lines.slice(-60)));
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [lines]);

  const add = (from: TalkLine["from"], t: string) => setLines((l) => [...l, { id: ++seq.current, from, text: t }]);

  const ask = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    add("you", t);
    setBusy(true);
    try {
      const res = await api<{ reply: string; lines: string[]; confirm: string | null }>("/api/talk", { method: "POST", body: { text: t, post } });
      if (res.reply) add("bot", res.reply);
      for (const l of res.lines) add("note", l);
      setConfirm(res.confirm);
    } catch (err) {
      add("note", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const answer = async (yes: boolean) => {
    setConfirm(null);
    try {
      const res = await api<{ lines: string[] }>("/api/talk/confirm", { method: "POST", body: { yes } });
      for (const l of res.lines) add("note", l);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  return (
    <aside className="chat-rail" aria-label={`Talk to ${botName}`}>
      <div className="stack" style={{ gap: 4, padding: "18px 18px 12px", borderBottom: "1px solid var(--line)" }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 className="section-title">
            Talk to {botName} <Help entry={PANEL_HELP.talk} />
          </h2>
          {lines.length ? (
            <button type="button" className="btn small" onClick={() => setLines([])}>
              Clear
            </button>
          ) : null}
        </div>
        <span className="muted">Private. Only you see this. Orders run for real.</span>
      </div>
      <div className="chat-list" ref={list} style={{ padding: "14px 16px", gap: 10 }}>
        {lines.length ? (
          lines.map((l) => (
            <div key={l.id} className={`talk ${l.from}`}>
              {l.from !== "note" ? <span className="talk-who">{l.from === "you" ? "You" : botName}</span> : null}
              <span>
                <ChatText text={l.text} />
              </span>
            </div>
          ))
        ) : (
          <div className="faint">Ask anything or give an order in Turkish or English, like "chat bugün nasıl?" or "başlığı Immortal yolunda yap".</div>
        )}
        {busy ? <div className="talk note">{botName} is thinking…</div> : null}
        {confirm ? (
          <div className="confirm-card" role="alertdialog" aria-label="Needs your OK">
            <span style={{ fontWeight: 600 }}>Needs your OK</span>
            <span style={{ color: "var(--text-2)" }}>{confirm}</span>
            <div className="row end">
              <button type="button" className="btn small" onClick={() => void answer(false)}>
                Cancel
              </button>
              <button type="button" className="btn small danger" onClick={() => void answer(true)}>
                Do it
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <form
        className="stack"
        style={{ gap: 8, padding: 14, borderTop: "1px solid var(--line)" }}
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <label htmlFor="talk-in" className="sr-only">
          Message to {botName}
        </label>
        <textarea
          id="talk-in"
          className="field"
          rows={2}
          style={{ resize: "none", padding: "10px 12px" }}
          placeholder="Ask or order"
          value={text}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask();
            }
          }}
        />
        <div className="row">
          <Toggle checked={post} onChange={setPost} label="Also post the answer in Kick chat" />
          <span className="spacer" />
          <button type="submit" className="btn" disabled={busy || !text.trim()}>
            Ask
          </button>
        </div>
      </form>
    </aside>
  );
}

export function Chat() {
  const { chat, settings, seed, notify } = useLive();
  const tz = settings?.bot.timezone;
  const botName = (settings?.bot.name ?? "CamelBot").toLowerCase();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [text, setText] = useState("");
  const [as, setAs] = useState<SayAs>("you");
  const [replyTo, setReplyTo] = useState<ChatEntry | null>(null);
  const [banning, setBanning] = useState<ChatEntry | null>(null);
  const [today, setToday] = useState<{ all: number; bot: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<ChatEntry[]>("/api/chat?limit=300")
      .then((c) => seed(c, []))
      .catch(() => undefined);
    const load = () =>
      api<{ chatToday: { all: number; bot: number } }>("/api/overview")
        .then((o) => setToday(o.chatToday))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [seed]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return chat.filter((c) => {
      if (filter === "bot" && !c.bot) return false;
      if (filter === "moderation" && !(c.warn || c.deleted)) return false;
      if (filter === "patron" && c.role !== "patron") return false;
      if (filter === "to-bot" && !(c.bot || c.tag || c.content.toLowerCase().includes(botName))) return false;
      if (needle && !c.username.toLowerCase().includes(needle) && !c.content.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [chat, filter, q, botName]);

  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  const act = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, { method: "POST", body });
      notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      await api("/api/chat/say", { method: "POST", body: { text: t, as, ...(replyTo?.messageId ? { replyTo: replyTo.messageId } : {}) } });
      setText("");
      setReplyTo(null);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  return (
    <>
      <main className="main chat-main">
        <Header title="Chat" />
        <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
          <div className="seg" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          <label className="search">
            <Svg d={ICON.search} size={15} />
            <span className="sr-only">Search chat</span>
            <input type="search" placeholder="Search name or words" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <span className="spacer" />
          {today ? (
            <span className="muted">
              Today · {thousands(today.all)} messages · CamelBot {thousands(today.bot)}
            </span>
          ) : null}
        </div>

        <section className="panel chat-panel" aria-label="Chat">
          <div
            className="chat-list"
            ref={list}
            style={{ padding: 8 }}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {shown.length ? (
              shown.map((c) => {
                const canAct = !c.bot && c.role !== "patron" && c.userId !== null;
                const tag = c.bot && c.replyTo ? `→ ${c.replyTo}${c.tag ? ` · ${c.tag}` : ""}` : c.tag;
                return (
                  <div key={c.id} className={`chat-row${c.bot ? " bot" : ""}`}>
                    <span className="time">{timeOf(c.at, tz)}</span>
                    <span className="body">
                      <span>
                        {c.role && c.role !== "viewer" && !c.bot ? <span className={`role r-${c.role}`}>{c.role === "patron" ? "YOU" : c.role === "moderator" ? "MOD" : c.role === "subscriber" ? "SUB" : c.role.toUpperCase()}</span> : null}
                        <span className={`who${c.bot ? " bot" : c.role === "patron" ? " patron" : ""}`}>{c.username}</span>{" "}
                        <span className={c.deleted ? "deleted" : undefined}>
                          <ChatText text={c.content} />
                        </span>
                      </span>
                      {tag ? <span className={`tag${c.warn ? " warn" : ""}`}>{tag}</span> : null}
                    </span>
                    {canAct ? (
                      <span className="actions">
                        <button
                          type="button"
                          className="icon-btn small"
                          aria-label={`Reply to ${c.username}`}
                          title="Reply"
                          onClick={() => {
                            setReplyTo(c);
                            input.current?.focus();
                          }}
                        >
                          <Svg d={ICON.reply} />
                        </button>
                        {!c.deleted && c.messageId ? (
                          <button
                            type="button"
                            className="icon-btn small"
                            aria-label={`Delete this message from ${c.username}`}
                            title="Delete message"
                            onClick={() => void act("/api/chat/delete", { messageId: c.messageId }, "Message deleted")}
                          >
                            <Svg d={ICON.delete} />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn small"
                          title="10-minute timeout"
                          onClick={() => void act("/api/mod/timeout", { userId: c.userId, username: c.username, minutes: 10, messageId: c.messageId }, `${c.username}: 10 minute timeout`)}
                        >
                          10 min
                        </button>
                        <button type="button" className="icon-btn small danger" aria-label={`Ban ${c.username}`} title="Ban" onClick={() => setBanning(c)}>
                          <Svg d={ICON.ban} />
                        </button>
                      </span>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <div className="empty" style={{ margin: 8 }}>
                {chat.length ? "Nothing matches." : "Chat shows up here as it arrives."}
              </div>
            )}
          </div>
          <form
            className="say"
            style={{ borderTop: "1px solid var(--line)", flexWrap: "wrap" }}
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            {replyTo ? (
              <span className="reply-chip">
                Replying to <b>{replyTo.username}</b>: {chatPlain(replyTo.content).slice(0, 60)}
                <button type="button" className="link-btn" aria-label="Stop replying" onClick={() => setReplyTo(null)}>
                  ×
                </button>
              </span>
            ) : null}
            <label htmlFor="say-chat" className="sr-only">
              Message in Kick chat
            </label>
            <SayAsPicker value={as} onChange={setAs} />
            <input
              ref={input}
              id="say-chat"
              className="field"
              placeholder="Send a message in Kick chat"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="btn primary" disabled={!text.trim()}>
              Send
            </button>
          </form>
        </section>
      </main>
      <TalkPanel />
      {banning ? (
        <Confirm
          title={`Ban ${banning.username}?`}
          text="They can't chat until you unban them."
          action="Ban"
          onCancel={() => setBanning(null)}
          onConfirm={() => {
            const c = banning;
            setBanning(null);
            void act("/api/mod/timeout", { userId: c.userId, username: c.username, minutes: null, messageId: c.messageId }, `${c.username} banned`);
          }}
        />
      ) : null}
    </>
  );
}
