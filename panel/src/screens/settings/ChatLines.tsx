import { useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { useChatLines, type LineView } from "../../lines";
import { useLive } from "../../store";
import { Section, Seg } from "./parts";

/** The editor's areas, by the first part of a line's key. */
const AREAS: Array<[string, string, string[]]> = [
  ["general", "General", ["owner", "list", "brain", "status", "time", "core"]],
  ["commands", "Commands", ["info", "fun", "weather", "custom", "timers", "polls"]],
  ["songs", "Songs", ["songs"]],
  ["sounds", "Sounds and videos", ["sounds", "share"]],
  ["voice", "Voice", ["voice"]],
  ["dota", "Dota", ["dota"]],
  ["rewards", "Rewards", ["rewards", "reward"]],
  ["thanks", "Thanks and recap", ["thanks", "recap", "donations", "alerts"]],
  ["orders", "Your orders", ["king"]],
  ["moderation", "Moderation", ["mod", "repeat"]],
  ["overlays", "Overlays", ["overlay"]],
];
const areaOf = (key: string): string => AREAS.find(([, , parts]) => parts.includes(key.split(".")[0] ?? ""))?.[0] ?? "general";
/** Key parts the area's name already says. */
const SAID_BY_AREA = new Set(["songs", "sounds", "voice", "dota", "rewards", "reward", "thanks", "recap", "mod", "overlay", "king"]);
/** A line's name in words: "songs.fail.perUser" → "Songs · fail · per user". */
const labelOf = (key: string): string => {
  const parts = key.split(".");
  const words = (SAID_BY_AREA.has(parts[0] ?? "") ? parts.slice(1) : parts).map((p) => p.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
  return [AREAS.find(([id]) => id === areaOf(key))?.[1] ?? "General", ...words].join(" · ");
};

type Show = "all" | "yours" | "english";
const PAGE = 30;

const asText = (line: string | string[]) => (Array.isArray(line) ? line.join("\n") : line);
const marksOf = (line: string | string[]) => [...new Set(asText(line).match(/\{\w+\}/g) ?? [])];

/**
 * Every line CamelBot says in chat, in the chat language, each one changeable on its own. Turkish and English are
 * written by hand; any other language is translated from English by the AI once, then edited here.
 */
export function ChatLinesSection() {
  const { notify } = useLive();
  const { data, setData } = useChatLines();
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("all");
  const [show, setShow] = useState<Show>("all");
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [query, area, show]);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLocaleLowerCase();
    return data.lines.filter(
      (l) =>
        (area === "all" || areaOf(l.key) === area) &&
        (show === "all" || (show === "yours" ? l.origin === "you" : l.origin === "english")) &&
        (!q || [l.key, labelOf(l.key), asText(l.english), asText(l.text)].some((s) => s.toLocaleLowerCase().includes(q))),
    );
  }, [data, query, area, show]);

  if (!data) return null;
  const total = data.lines.length;
  const yours = data.lines.filter((l) => l.origin === "you").length;

  const translate = async () => {
    try {
      const r = await api<{ started: boolean; missing: number }>("/api/lines/translate", { method: "POST", body: { lang: data.lang } });
      if (r.started) {
        notify(`Translating ${r.missing} lines into ${data.name}. They fill in as they are done.`);
        setData({ ...data, translating: true });
      }
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const replace = (line: LineView) => setData({ ...data, lines: data.lines.map((l) => (l.key === line.key ? line : l)), missing: data.missing + (line.origin === "english" ? 1 : 0) - (data.lines.find((l) => l.key === line.key)?.origin === "english" ? 1 : 0) });

  const status = data.builtin
    ? "written by hand"
    : data.missing === total
      ? "not translated yet: CamelBot writes English until it is"
      : data.missing
        ? `translated by the AI, ${data.missing} lines still in English`
        : "translated by the AI";

  return (
    <Section id="lines" title="Chat lines" note="Everything CamelBot says in chat apart from its AI replies. Change any line; it saves on its own and CamelBot uses it at once.">
      <div className="lines-status row">
        <span>
          <b>{data.name}</b> <span className="muted">· {status}</span>
          {yours ? <span className="muted"> · {yours} changed by you</span> : null}
        </span>
        {data.translating ? (
          <span className="pill p-green">Translating…</span>
        ) : !data.builtin && data.missing ? (
          <button type="button" className="btn small primary" onClick={() => void translate()}>
            Translate {data.missing === total ? "all" : data.missing} with the AI
          </button>
        ) : null}
      </div>

      <div className="lines-filters">
        <input className="field" type="search" placeholder="Find a line or a word" aria-label="Find a line" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="field" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="all">All areas</option>
          {AREAS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <Seg
          label="Which lines"
          value={show}
          onChange={setShow}
          options={data.builtin ? [["all", "All"], ["yours", "Changed by you"]] : [["all", "All"], ["yours", "Changed by you"], ["english", "Still English"]]}
        />
      </div>

      {shown.length ? (
        <div className="lines-list">
          {shown.slice(0, limit).map((l) => (
            <LineRow key={`${data.lang}:${l.key}`} line={l} lang={data.lang} builtin={data.builtin} untranslated={data.missing === total} onSaved={replace} />
          ))}
        </div>
      ) : (
        <span className="muted">No line matches.</span>
      )}
      {shown.length > limit ? (
        <div className="row">
          <button type="button" className="btn small" onClick={() => setLimit((n) => n + PAGE)}>
            Show more ({shown.length - limit} left)
          </button>
        </div>
      ) : null}
    </Section>
  );
}

function LineRow({ line, lang, builtin, untranslated, onSaved }: { line: LineView; lang: string; builtin: boolean; untranslated: boolean; onSaved: (l: LineView) => void }) {
  const { notify } = useLive();
  const saved = asText(line.text);
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setText(saved), [saved]);
  const many = Array.isArray(line.english);
  const dirty = text.trim() !== saved.trim();
  const marks = marksOf(line.english);

  const send = async (method: "PUT" | "DELETE") => {
    setBusy(true);
    try {
      const value = many ? text.split("\n").map((s) => s.trim()).filter(Boolean) : text.replace(/\s*\n\s*/g, " ").trim();
      const next =
        method === "PUT"
          ? await api<LineView>(`/api/lines/${encodeURIComponent(line.key)}`, { method, body: { lang, text: value } })
          : await api<LineView>(`/api/lines/${encodeURIComponent(line.key)}?lang=${encodeURIComponent(lang)}`, { method });
      setProblem(null);
      onSaved(next);
      notify(method === "PUT" ? "Line saved" : builtin ? "Back to the written line" : "Back to English until it is translated again");
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const badge = line.origin === "you" ? <span className="pill p-green">yours</span> : line.origin === "ai" ? <span className="pill p-muted">AI</span> : line.origin === "english" && !untranslated ? <span className="pill p-warn">English</span> : null;

  return (
    <div className="line-row">
      <div className="line-head">
        <span className="faint line-key">{labelOf(line.key)}</span>
        {badge}
        {marks.length ? (
          <span className="mono faint line-marks" title="Filled in by CamelBot">
            {marks.join(" ")}
          </span>
        ) : null}
      </div>
      {lang !== "en" && line.origin !== "english" ? <div className="line-en">{asText(line.english)}</div> : null}
      <textarea
        className="field line-text"
        rows={many ? Math.min(6, Math.max(2, text.split("\n").length)) : text.length > 90 ? 2 : 1}
        aria-label={`Line ${line.key}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setProblem(null);
        }}
      />
      {many ? <span className="faint" style={{ fontSize: 11 }}>One way to say it per line; CamelBot picks one at random.</span> : null}
      {problem || dirty || line.origin === "you" || line.origin === "ai" ? (
        <div className="row end" style={{ gap: 6 }}>
          {problem ? (
            <span className="c-warn" style={{ fontSize: 12, marginRight: "auto" }}>
              {problem}
            </span>
          ) : null}
          {dirty ? (
            <button type="button" className="btn small" disabled={busy} onClick={() => { setText(saved); setProblem(null); }}>
              Undo
            </button>
          ) : null}
          {!dirty && (line.origin === "you" || line.origin === "ai") ? (
            <button type="button" className="btn small" disabled={busy} title={builtin ? "Back to the line written for this language" : "Back to English until the AI translates it again"} onClick={() => void send("DELETE")}>
              Reset
            </button>
          ) : null}
          {dirty ? (
            <button type="button" className="btn small primary" disabled={busy || !text.trim()} onClick={() => void send("PUT")}>
              Save
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
