import type { ReactNode } from "react";
import { Help } from "../components";
import { timeOf } from "../format";
import { PANEL_HELP } from "../help";
import { useNow } from "../store";

/** What the Sounds and Videos screens share: one line, one player (the alerts page in OBS), the same ways to pay. */

export type ClipKind = "sound" | "video";
/** What plays in the line: a clip from a library, or a link a viewer shared (media share). */
export type PlayKind = ClipKind | "link";
export type Source = "points" | "kicks" | "donation" | "sub" | "chat" | "panel";
/** waiting: a shared link waiting for the King; rejected: he turned it down. */
export type Status = "waiting" | "queued" | "playing" | "played" | "skipped" | "removed" | "failed" | "rejected";

/** A shared link's details (YouTube's). */
export interface LinkInfo {
  site: "youtube";
  videoId: string;
  channel: string;
  views: number | null;
  /** The whole video's length; the play is start to start + length. */
  full: number;
  /** What was paid ("500 KICKs", "$5", "2,000 points"). */
  paid: string;
}

export interface Clip {
  id: number;
  kind: ClipKind;
  name: string;
  url: string;
  seconds: number;
  enabled: boolean;
  plays: number;
}

export interface Play {
  id: number;
  kind: PlayKind;
  soundId: number | null;
  name: string;
  username: string;
  source: Source;
  at: number;
  status: Status;
  detail: string;
  start: number;
  length: number | null;
  link: LinkInfo | null;
}

export type Current = (Play & { started: boolean; startedAt: number | null; seconds: number }) | null;

/** A row of Played: one of CamelBot's sounds or videos, or a Blerp reward's play. */
export interface PlayedRow {
  key: string;
  at: number;
  kind: PlayKind | null;
  name: string;
  username: string;
  via: Source | "blerp";
  note: string | null;
  bad: boolean;
  detail: string;
}

export const VIA: Record<Source, string> = { points: "POINTS", kicks: "KICKS", donation: "DONATION", sub: "SUB", chat: "CHAT", panel: "YOU" };
/** What a line item is, in a word. */
export const WHAT: Record<PlayKind, string> = { sound: "sound", video: "video", link: "shared video" };
export const from = (source: Source, kind: PlayKind): string => ({ points: "channel points", kicks: "KICKs", donation: "a donation", sub: "a sub's free play", chat: kind === "link" ? "chat" : "a chat command", panel: "you" })[source];

export const len = (s: number) => `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;

/** "korna_sesi-2.mp3" → "korna sesi 2": a name viewers can type. */
export function nameFrom(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_\-.]+/g, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24)
    .trim();
}

export function base64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("The file could not be read."));
    r.readAsDataURL(file);
  });
}

/** A played row of the line's history. */
export function playedRow(h: Play): PlayedRow {
  return {
    key: `s${h.id}`,
    at: h.at,
    kind: h.kind,
    name: h.name,
    username: h.username,
    via: h.source,
    note: h.status === "played" ? null : h.status === "failed" ? "did not play" : h.status === "skipped" ? "skipped" : h.status === "rejected" ? "rejected" : "taken out",
    bad: h.status === "failed",
    detail: h.detail,
  };
}

export function Svg({ d, size = 14, fill = false }: { d: string; size?: number; fill?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? "currentColor" : "none"}
      stroke={fill ? "none" : "currentColor"}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

export const ICON = {
  speaker: "M4 9h4l5-4v14l-5-4H4zM16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11",
  film: "M3 6h13v12H3zM16 10.5l5-3v9l-5-3",
  play: "M8 5v14l11-7z",
  stop: "M7 7h10v10H7z",
  plus: "M12 5v14M5 12h14",
  find: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  close: "M6 6l12 12M18 6L6 18",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  check: "M5 12l5 5 9-10",
};

/** What plays on stream now (a sound or a video: one line), the screen's volume, Skip and Stop all. */
export function NowPlaying({
  kind,
  c,
  queued,
  playerConnected,
  vol,
  idle,
  onVolume,
  onVolumeDone,
  onSkip,
  onStop,
  onFix,
}: {
  kind: ClipKind;
  c: Current;
  queued: number;
  playerConnected: boolean | null;
  vol: number;
  idle: string;
  onVolume: (v: number) => void;
  onVolumeDone: () => void;
  onSkip: () => void;
  onStop: () => void;
  onFix: () => void;
}) {
  const now = useNow(c?.started ? 200 : 5000);
  const pct = c?.startedAt ? Math.min(100, ((now - c.startedAt) / 1000 / Math.max(0.1, c.seconds)) * 100) : 0;
  const what = kind === "video" ? "videos" : "sounds";
  return (
    <section className="panel snd-now" aria-label="Now playing">
      <span className={`snd-now-icon${c ? " on" : ""}`}>
        <Svg d={(c?.kind ?? kind) === "sound" ? ICON.speaker : ICON.film} size={22} />
      </span>
      <span className="stack grow" style={{ gap: 2, minWidth: 200 }}>
        <span className={`snd-now-label${c ? "" : " idle"}`}>{c ? "PLAYING NOW" : "NOTHING PLAYING"}</span>
        {c ? (
          <span className="snd-now-title">
            {c.name}{" "}
            <span className="muted">
              {c.kind !== kind ? `(${WHAT[c.kind]}) ` : ""}· for <span className="c-blue">{c.username}</span> · {from(c.source, c.kind)}
              {c.kind !== "sound" ? " · full screen" : ""}
            </span>
          </span>
        ) : playerConnected === false ? (
          <span className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <span className="c-warn">CamelBot's alerts page is not playing in OBS, so {what} cannot play.</span>
            <button type="button" className="btn tiny" onClick={onFix}>
              Fix it in OBS
            </button>
          </span>
        ) : (
          <span className="faint">{idle}</span>
        )}
        {c ? (
          <span className="meter snd-meter">
            <span style={{ width: `${pct}%`, background: "var(--green)" }} />
          </span>
        ) : null}
      </span>
      <label className="row snd-volume">
        <span className="muted">Volume</span>
        <input
          className="slider"
          type="range"
          min={0}
          max={100}
          value={vol}
          aria-label={kind === "video" ? "Video volume" : "Sound volume"}
          onChange={(e) => onVolume(Number(e.target.value))}
          onPointerUp={onVolumeDone}
          onKeyUp={onVolumeDone}
        />
        <span className="mono" style={{ width: 28, textAlign: "right" }}>
          {vol}
        </span>
      </label>
      <span className="row" style={{ gap: 8 }}>
        <button type="button" className="btn small" disabled={!c} onClick={onSkip}>
          Skip
        </button>
        <button type="button" className="btn small danger-outline" disabled={!c && !queued} onClick={onStop}>
          Stop all
        </button>
      </span>
    </section>
  );
}

/** A paid way, set on its own screen: shown here with its price and a link. */
export function PaidWay({ name, how, state, price, href }: { name: string; how: string; state: [string, "on" | "off" | "wait" | "bad"]; price: string; href: string }) {
  const off = state[1] === "off";
  return (
    <div className={`snd-way${off ? " off" : ""}`}>
      <span className="snd-state" title={state[0]}>
        <span className={`dot ${state[1] === "on" ? "" : state[1]}`} />
      </span>
      <span className="snd-way-name">{name}</span>
      <span className="snd-way-how">
        {how}
        {state[1] === "wait" || state[1] === "bad" ? <span className={state[1] === "bad" ? "c-red" : "c-amber"}> · {state[0]}</span> : null}
      </span>
      <span className="snd-way-side">
        {off ? <span className="faint">Off</span> : null}
        <span className="mono c-amber">{price}</span>
        <a href={href} style={{ fontSize: 12 }}>
          Change
        </a>
      </span>
    </div>
  );
}

export function NumberSetting({ label, unit, value, min, max, onChange }: { label: string; unit: string; value: number; min: number; max: number; onChange: (v: number) => void }): ReactNode {
  return (
    <label className="row" style={{ gap: 6 }}>
      <span>{label}</span>
      <input className="field mono snd-num" type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="muted">{unit}</span>
    </label>
  );
}

/** A small mark for what a line item is (a word would not fit the side panel next to the name and who). */
const MARK: Record<PlayKind, [string, string]> = { sound: ["Sound", ICON.speaker], video: ["Video", ICON.film], link: ["Shared video", ICON.link] };
function KindMark({ kind }: { kind: PlayKind }) {
  const [label, d] = MARK[kind];
  return (
    <span className={`kind ${kind}`} title={label} role="img" aria-label={label}>
      <Svg d={d} size={13} />
    </span>
  );
}

/** Up next and Played: sounds and videos in one line, each marked with what it is. */
export function LinePanel({ queue, played, tz, empty, onRemove }: { queue: Play[] | null; played: PlayedRow[]; tz: string | undefined; empty: string; onRemove: (q: Play) => void }) {
  return (
    <section className="panel" aria-label="Up next and played">
      <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
        <h2 className="section-title">
          Up next <Help entry={PANEL_HELP.soundQueue} />
        </h2>
        {queue?.length ? <span className="count-badge">{queue.length}</span> : null}
        <span className="muted">sounds and videos</span>
      </div>
      {queue?.map((q) => (
        <div key={q.id} className="snd-line">
          <KindMark kind={q.kind} />
          <span className="snd-line-name">{q.name}</span>
          <span className="c-blue snd-line-who">{q.username}</span>
          <span className={`via ${q.source}`}>{VIA[q.source]}</span>
          <span className="spacer" />
          <button
            type="button"
            className="icon-btn small"
            aria-label={`Take ${q.name} out of the line`}
            title={q.source === "points" || q.source === "kicks" || q.source === "donation" ? "Take it out (paid: points back, or Needs you on Donations)" : "Take it out"}
            onClick={() => onRemove(q)}
          >
            <Svg d={ICON.close} size={12} />
          </button>
        </div>
      ))}
      {queue && !queue.length ? <div className="panel-pad faint">Nothing waiting.</div> : null}
      <div className="panel-pad" style={{ borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)", paddingBottom: 8 }}>
        <h2 className="section-title">Played</h2>
      </div>
      {played.map((h) => (
        <div key={h.key} className={`snd-line${h.note ? " dim" : ""}`}>
          <span className="mono faint snd-line-at">{timeOf(h.at, tz)}</span>
          {h.kind ? <KindMark kind={h.kind} /> : null}
          <span className="snd-line-name">{h.name}</span>
          <span className="c-blue snd-line-who" title={h.username}>
            {h.username}
          </span>
          <span className="spacer" />
          {h.note ? (
            <span className={`snd-status ${h.bad ? "bad" : ""}`} title={h.detail || undefined}>
              {h.note}
            </span>
          ) : null}
          <span className={`via ${h.via}`}>{h.via === "blerp" ? "BLERP" : VIA[h.via]}</span>
        </div>
      ))}
      {queue && !played.length ? <div className="panel-pad faint">{empty}</div> : null}
    </section>
  );
}
