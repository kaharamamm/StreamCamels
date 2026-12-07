import { Help } from "../../components";
import { FIELD_HELP } from "../../help";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { useLive } from "../../store";

type Who = "anyone" | "patron";
interface Word {
  word: string;
  who: Who;
  start: boolean;
}

const fold = (s: string) => s.trim().toLocaleLowerCase("tr-TR");

/**
 * The words that make CamelBot answer: its name (always) and the King's own words. Every change here saves at once,
 * on its own (not with the Talking section's Save), so nothing typed here can be lost by a refresh.
 */
export function WakeWords({ botName }: { botName: string }) {
  const { settings, notify } = useLive();
  const live = settings?.talk.wakeWords;
  const [words, setWords] = useState<Word[]>(live ?? []);
  useEffect(() => {
    if (live) setWords(live);
  }, [live]);
  const [text, setText] = useState("");
  const [who, setWho] = useState<Who>("anyone");
  const [start, setStart] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const name = fold(botName);
  const fromName = [...new Set([name, name.replace(/bot$/, " bot")])];

  const save = async (next: Word[], done: string): Promise<boolean> => {
    try {
      const r = await api<{ talk: { wakeWords: Word[] } }>("/api/settings/talk", { method: "PATCH", body: { wakeWords: next } });
      setWords(r.talk.wakeWords);
      notify(done);
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  const add = async () => {
    const w = text.trim();
    if (w.length < 2) return setProblem("At least 2 letters.");
    if (w.length > 30) return setProblem("At most 30 letters.");
    if (fromName.includes(fold(w))) return setProblem("That is already its name.");
    if (words.some((x) => fold(x.word) === fold(w))) return setProblem("Already in the list.");
    if (words.length >= 20) return setProblem("20 words at most.");
    setProblem(null);
    if (await save([...words, { word: w, who, start }], `“${w}” saved: CamelBot answers to it now`)) {
      setText("");
      setWho("anyone");
      setStart(false);
    }
  };

  const change = (i: number, patch: Partial<Word>) => void save(words.map((x, j) => (j === i ? { ...x, ...patch } : x)), "Saved");

  return (
    <div className="setting wide" style={{ alignItems: "start" }}>
      <span className="stack" style={{ gap: 2 }}>
        <span className="row" style={{ gap: 6 }}>
          Names it answers to <Help entry={FIELD_HELP["Names it answers to"]} />
        </span>
        <span className="faint" style={{ fontSize: 12 }}>
          A message with one of these, or a reply to CamelBot, gets an answer. Its own name always works (change it under Character). Words here save at once.
        </span>
      </span>
      <span className="stack" style={{ gap: 8, minWidth: 0 }}>
        <span className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {fromName.map((w) => (
            <span key={w} className="wake fixed mono" title="From its name">
              {w}
            </span>
          ))}
          <span className="faint" style={{ fontSize: 12 }}>
            anyone, anywhere
          </span>
        </span>

        {words.map((w, i) => (
          <span key={`${w.word}-${i}`} className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <span className="wake mono" style={{ width: 130, boxSizing: "border-box", overflow: "hidden", textOverflow: "ellipsis" }} title={w.word}>
              {w.word}
            </span>
            <select className="field compact" aria-label={`Who can use ${w.word}`} value={w.who} onChange={(e) => change(i, { who: e.target.value as Who })}>
              <option value="anyone">Anyone</option>
              <option value="patron">Only you</option>
            </select>
            <select className="field compact" aria-label={`Where ${w.word} counts`} value={w.start ? "start" : "any"} onChange={(e) => change(i, { start: e.target.value === "start" })}>
              <option value="any">Anywhere</option>
              <option value="start">At the start</option>
            </select>
            <button type="button" className="link-btn" aria-label={`Remove ${w.word}`} onClick={() => void save(words.filter((_, j) => j !== i), `“${w.word}” removed`)}>
              ×
            </button>
          </span>
        ))}

        <form
          className="row"
          style={{ gap: 6, flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input
            className="field compact mono"
            style={{ width: 130 }}
            maxLength={30}
            placeholder="new word"
            aria-label="New wake word"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
          />
          <select className="field compact" aria-label="Who can use the new word" value={who} onChange={(e) => setWho(e.target.value as Who)}>
            <option value="anyone">Anyone</option>
            <option value="patron">Only you</option>
          </select>
          <select className="field compact" aria-label="Where the new word counts" value={start ? "start" : "any"} onChange={(e) => setStart(e.target.value === "start")}>
            <option value="any">Anywhere</option>
            <option value="start">At the start</option>
          </select>
          <button type="submit" className="btn small primary" disabled={!text.trim()}>
            Add
          </button>
        </form>
        {problem ? (
          <span className="c-warn" style={{ fontSize: 12 }}>
            {problem}
          </span>
        ) : null}
      </span>
    </div>
  );
}
