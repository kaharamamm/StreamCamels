import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Help, Toggle } from "../components";
import { ago } from "../format";
import { PANEL_HELP } from "../help";
import { useLive, useNow } from "../store";

interface State {
  open: { prize: string; startedAt: number; endsAt: number | null; entries: number; latest: string[] } | null;
  last: { prize: string; winner: string | null; entries: number; canRedraw: boolean } | null;
  recent: Array<{ prize: string; winner: string | null; entries: number; at: number }>;
}

const left = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** The Commands screen's giveaway box: start one, watch who entered, draw the winner (or draw again). */
/** The !join command as the Commands screen has it: entering works only through it. */
interface JoinCommand {
  shown: string;
  minRole: string;
  enabled: boolean;
  removed: boolean;
  cooldownSeconds: number;
}

export function GiveawayPanel({ join }: { join: JoinCommand | undefined }) {
  const joinWord = join?.shown ?? "join";
  // Entries come only through !join: say so when it is off, removed, not for everyone, or waits between uses.
  const joinProblem = !join
    ? null
    : join.removed || !join.enabled
      ? `!${joinWord} is switched off on this screen, so nobody can enter.`
      : join.minRole !== "viewer"
        ? `Only some viewers may use !${joinWord} (its "Who" below), so the others cannot enter.`
        : join.cooldownSeconds > 0
          ? `!${joinWord} waits ${join.cooldownSeconds} s between uses, so most entries will be missed. Set its wait to 0 below.`
          : null;
  const { notify, changed, settings } = useLive();
  const now = useNow(1000);
  const [s, setS] = useState<State | null>(null);
  const [prize, setPrize] = useState("");
  const [minutes, setMinutes] = useState(0);
  const cfg = settings?.giveaway;

  const load = useCallback(() => {
    api<State>("/api/giveaway")
      .then(setS)
      .catch((err: Error) => notify(err.message, true));
  }, [notify]);
  useEffect(load, [load, changed.giveaway]);

  const post = async (path: string, body: unknown, done: string | ((r: { state?: State }) => string)) => {
    try {
      const r = await api<{ state?: State }>(path, { method: "POST", body });
      notify(typeof done === "string" ? done : done(r));
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };
  const setCfg = (patch: Partial<NonNullable<typeof cfg>>) =>
    void api("/api/settings/giveaway", { method: "PATCH", body: patch }).catch((err: Error) => notify(err.message, true));

  const o = s?.open;
  return (
    <section className="panel panel-pad stack" aria-label="Giveaway" style={{ gap: 10 }}>
      <h2 className="section-title">
        Giveaway <Help entry={PANEL_HELP.giveaway} />
      </h2>
      {o ? (
        <>
          <span style={{ fontWeight: 600 }}>{o.prize}</span>
          <span className="muted">
            {o.entries} entered · {o.endsAt ? `draws in ${left(o.endsAt - now)}` : "draws when you say"}
          </span>
          {o.latest.length ? <span className="faint giveaway-names">{o.latest.join(", ")}</span> : null}
          <span className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn small" onClick={() => void post("/api/giveaway/cancel", {}, "Giveaway cancelled")}>
              Cancel
            </button>
            <button type="button" className="btn small primary" onClick={() => void post("/api/giveaway/draw", {}, (r) => (r.state?.last?.winner ? `@${r.state.last.winner} won · posted in chat` : "Nobody could win (no entries) · posted in chat"))}>
              Draw winner
            </button>
          </span>
        </>
      ) : (
        <>
          {s?.last ? (
            <span className="row giveaway-last">
              <span>
                {s.last.winner ? (
                  <>
                    <span style={{ fontWeight: 600 }}>@{s.last.winner}</span> <span className="muted">won {s.last.prize}</span>
                  </>
                ) : (
                  <span className="muted">Nobody entered for {s.last.prize}</span>
                )}
              </span>
              {s.last.canRedraw ? (
                <button type="button" className="btn small" onClick={() => void post("/api/giveaway/redraw", {}, "New winner posted in chat")}>
                  Draw again
                </button>
              ) : null}
            </span>
          ) : null}
          <form
            className="stack"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              void post("/api/giveaway/start", { prize, minutes }, "Giveaway posted in chat").then((ok) => ok && setPrize(""));
            }}
          >
            <input className="field" placeholder="Prize" aria-label="Prize" maxLength={100} value={prize} onChange={(e) => setPrize(e.target.value)} />
            <span className="row" style={{ justifyContent: "space-between" }}>
              <label className="row" style={{ gap: 6 }}>
                <span className="muted">Draw</span>
                <select className="field compact" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                  <option value={0}>when I say</option>
                  {[1, 2, 5, 10, 15, 30].map((m) => (
                    <option key={m} value={m}>
                      in {m} min
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn primary" disabled={!prize.trim()}>
                Start giveaway
              </button>
            </span>
            <span className="faint" style={{ fontSize: 12 }}>
              Viewers type !{joinWord} to enter.
            </span>
            {joinProblem ? <span className="c-warn" style={{ fontSize: 12 }}>{joinProblem}</span> : null}
          </form>
        </>
      )}
      {cfg ? (
        <span className="row" style={{ flexWrap: "wrap", gap: "8px 16px", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
          <label className="row" style={{ gap: 6 }}>
            <span className="muted">Subs get</span>
            <select className="field compact" value={cfg.subTickets} onChange={(e) => setCfg({ subTickets: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "the same chance" : `${n}× the chance`}
                </option>
              ))}
            </select>
          </label>
          <Toggle checked={cfg.skipRecentWinners} onChange={(v) => setCfg({ skipRecentWinners: v })} label="Leave out winners of the last 12 hours" />
        </span>
      ) : null}
      {s?.recent.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="label">Recent winners</span>
          {s.recent.slice(0, 5).map((r, i) => (
            <span key={i} className="row giveaway-recent">
              <span className="giveaway-who">{r.winner ? `@${r.winner}` : "nobody"}</span>
              <span className="muted giveaway-prize">{r.prize}</span>
              <span className="faint">{ago(r.at, now)}</span>
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
