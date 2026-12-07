import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { ago } from "../../format";
import { useLive, useNow } from "../../store";

interface Knowledge {
  patch: string | null;
  previous: string | null;
  heroes: number;
  items: number;
  mechanics: string[];
  tournaments: string[];
  builtAt: number | null;
  metaAt: number | null;
  mechanicsAt: number | null;
  esportsAt: number | null;
  busy: boolean;
  stage: string | null;
  lastError: string | null;
  notes: Array<{ id: number; at: number; text: string }>;
}

/** What CamelBot knows about Dota, how fresh it is, and the facts it learned from web searches. */
export function DotaKnowledgeBox() {
  const { notify } = useLive();
  const now = useNow(10_000);
  const [k, setK] = useState<Knowledge | null>(null);
  const [showNotes, setShowNotes] = useState(false);

  const load = useCallback(() => {
    api<Knowledge>("/api/dota/knowledge")
      .then(setK)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, k?.busy ? 3000 : 15_000);
    return () => clearInterval(t);
  }, [load, k?.busy]);

  const post = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, { method: "POST", body });
      notify(done);
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  if (!k) return null;
  const when = (at: number | null) => (at ? ago(at, now) : "never");
  const last = Math.max(k.builtAt ?? 0, k.metaAt ?? 0, k.mechanicsAt ?? 0, k.esportsAt ?? 0) || null;
  return (
    <div className="know">
      <div className="row know-head">
        <span className="stack" style={{ gap: 2, minWidth: 0 }}>
          <span className="know-title">What CamelBot knows</span>
          <span className="faint" style={{ fontSize: 12 }}>
            Last update {when(last)}. Updates only when you say so: here, or “camelbot dota bilgini güncelle” in chat.
          </span>
        </span>
        <span className="spacer" />
        {k.busy ? null : (
          <button
            type="button"
            className="link-btn"
            style={{ fontSize: 12 }}
            title="Reads everything again, map mechanics included (about 12 minutes, ≈ $0.45)"
            onClick={() => void post("/api/dota/knowledge/refresh", { full: true }, "Rebuilding all Dota knowledge in the background")}
          >
            Rebuild everything
          </button>
        )}
        <button
          type="button"
          className="btn small"
          disabled={k.busy}
          title="New patch check, win rates and tournaments (a few minutes; ≈ $0.01, or ≈ $0.45 when there is a new patch)"
          onClick={() => void post("/api/dota/knowledge/refresh", { full: false }, "Updating Dota knowledge in the background")}
        >
          {k.busy ? `Updating: ${k.stage ?? "…"}` : "Update now"}
        </button>
      </div>

      <div className="tiles know-tiles">
        <div className="tile">
          <span className="tile-label">Patch</span>
          <span className="tile-value">{k.patch ?? "—"}</span>
          <span className="tile-note">{k.previous ? `and previous ${k.previous}` : "current only"}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Heroes · items</span>
          <span className="tile-value">
            {k.heroes} · {k.items}
          </span>
          <span className="tile-note">with win rates</span>
        </div>
        <div className="tile" title={k.mechanics.join(", ")}>
          <span className="tile-label">Map topics</span>
          <span className="tile-value">{k.mechanics.length}</span>
          <span className="tile-note">runes, Roshan, …</span>
        </div>
        <div className="tile" title={k.tournaments.join(", ")}>
          <span className="tile-label">Tournaments</span>
          <span className="tile-value">{k.tournaments.length}</span>
          <span className="tile-note">and top teams</span>
        </div>
        <div className="tile">
          <span className="tile-label">Learned</span>
          <span className="tile-value">{k.notes.length}</span>
          <span className="tile-note">
            {k.notes.length ? (
              <button type="button" className="link-btn" style={{ fontSize: 12, padding: 0 }} onClick={() => setShowNotes(!showNotes)}>
                {showNotes ? "hide facts" : "show facts"}
              </button>
            ) : (
              "from web searches"
            )}
          </span>
        </div>
      </div>

      {showNotes && k.notes.length ? (
        <div className="stack know-notes">
          {k.notes.map((n) => (
            <span key={n.id} className="row" style={{ justifyContent: "space-between", gap: 10 }}>
              <span style={{ color: "var(--text-2)", minWidth: 0 }}>{n.text}</span>
              <button type="button" className="link-btn" aria-label="Forget this fact" onClick={() => void post("/api/dota/knowledge/notes/remove", { id: n.id }, "Forgotten")}>
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {k.lastError ? <span className="c-warn" style={{ fontSize: 12 }}>Last update failed: {k.lastError}</span> : null}
    </div>
  );
}
