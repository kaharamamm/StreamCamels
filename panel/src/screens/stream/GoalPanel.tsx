import { useCallback, useEffect, useState } from "react";
import { api, type GoalKind, type GoalSettings } from "../../api";
import { Help, Toggle } from "../../components";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";
import { Seg } from "../settings/parts";

interface GoalState {
  title: string;
  have: number;
  need: number;
  reached: boolean;
  since: number | null;
}

const KINDS: Array<[GoalKind, string]> = [
  ["follows", "New followers"],
  ["subs", "Subs (own and gifted)"],
  ["kicks", "KICKs"],
  ["donations", "Donations"],
  ["activeSubs", "Active subs on Kick"],
  ["manual", "A number I change"],
];

/** Stream → Overlays: the goal bar on stream, what it counts, its goal, and a preview of the page OBS shows. */
export function GoalPanel({ preview }: { preview: React.ReactNode }) {
  const { settings, notify, live } = useLive();
  const g = settings?.overlays.goal;
  const [st, setSt] = useState<GoalState | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);

  const load = useCallback(() => {
    api<GoalState>("/api/goal")
      .then(setSt)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load, g, live?.isLive]);
  useEffect(() => {
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  if (!g) return null;
  const save = async (patch: Partial<GoalSettings>) => {
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: { goal: { ...g, ...patch } } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const post = (path: string, body: unknown, done?: string) =>
    void api<{ state: GoalState }>(path, { method: "POST", body }).then(
      (r) => {
        setSt(r.state);
        if (done) notify(done);
      },
      (err: Error) => notify((err as Error).message, true),
    );
  const counted = g.kind !== "activeSubs" && g.kind !== "manual";

  return (
    <section className="panel panel-pad stack" aria-label="Goal bar">
      <h2 className="section-title">
        Goal bar <Help entry={PANEL_HELP.goalBar} />
      </h2>
      <div className="goal-layout">
        <div className="stack" style={{ gap: 8 }}>
          {preview}
          <span className="muted">
            {st ? `${st.have} of ${st.need}${st.reached ? " · reached" : ""}` : ""}
            {counted && st?.since === null ? " · starts counting when you go live" : ""}
          </span>
        </div>
        <div className="stack" style={{ gap: 12 }}>
          <div className="goal-form">
            <label className="editor-field">
              <span className="label">What counts</span>
              <select className="field" value={g.kind} onChange={(e) => void save({ kind: e.target.value as GoalKind, setAt: Date.now() })}>
                {KINDS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="editor-field">
              <span className="label">Goal{g.kind === "donations" && settings ? ` (${settings.bot.currency})` : ""}</span>
              <input
                className="field mono"
                type="number"
                min={1}
                value={target ?? String(g.target)}
                onChange={(e) => setTarget(e.target.value)}
                onBlur={() => {
                  // Whole numbers from 1 to 10 million (what the setting takes); 2.5 becomes 3.
                  const n = Math.min(10_000_000, Math.round(Number(target)));
                  if (target !== null && n >= 1 && n !== g.target) void save({ target: n });
                  setTarget(null);
                }}
              />
            </label>
            <label className="editor-field full">
              <span className="label">Title on stream</span>
              <input
                className="field"
                maxLength={60}
                placeholder={st && !g.title ? st.title : "Title"}
                value={title ?? g.title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => {
                  if (title !== null && title.trim() !== g.title) void save({ title: title.trim() });
                  setTitle(null);
                }}
              />
            </label>
            {counted ? (
              <span className="editor-field full">
                <span className="label">Counts from</span>
                <span className="row" style={{ flexWrap: "wrap" }}>
                  <Seg
                    label="Counts from"
                    value={g.from}
                    onChange={(v) => void save({ from: v, setAt: Date.now() })}
                    options={[
                      ["stream", "The start of each stream"],
                      ["set", "When I set it"],
                    ]}
                  />
                  {g.from === "set" ? (
                    <button type="button" className="btn small" onClick={() => post("/api/goal/restart", {}, "Counting again from now")}>
                      Count again from now
                    </button>
                  ) : null}
                </span>
              </span>
            ) : null}
            {g.kind === "manual" ? (
              <span className="editor-field full">
                <span className="label">The number</span>
                <span className="row">
                  <button type="button" className="btn small" aria-label="One less" onClick={() => post("/api/goal/manual", { add: -1 })}>
                    −1
                  </button>
                  <span className="mono goal-manual">{g.manual}</span>
                  <button type="button" className="btn small" aria-label="One more" onClick={() => post("/api/goal/manual", { add: 1 })}>
                    +1
                  </button>
                </span>
              </span>
            ) : null}
          </div>
          <Toggle checked={g.announce} onChange={(v) => void save({ announce: v })} label="CamelBot says it in chat when the goal is reached" />
        </div>
      </div>
    </section>
  );
}
