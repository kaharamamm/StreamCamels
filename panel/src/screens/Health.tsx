import { useCallback, useEffect, useState } from "react";
import { Confirm, Header } from "../components";
import { api, type HealthCheck, type HealthReport } from "../api";
import { timeOf } from "../format";
import { useLive } from "../store";

const GROUPS: Array<HealthCheck["group"]> = ["Kick", "OBS", "AI", "Connections", "StreamCamels"];

/**
 * Health check (owner, 12 Dec 2026): every part StreamCamels uses, tested on opening, with a Fix button where
 * CamelBot can repair it and a link where only the streamer can.
 */
export function Health() {
  const { settings, notify, setHealth } = useLive();
  const [report, setReport] = useState<HealthReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [restart, setRestart] = useState(false);

  const show = useCallback(
    (r: HealthReport) => {
      setReport(r);
      setHealth({ at: r.at, problems: r.checks.filter((c) => c.state === "problem").map((c) => ({ id: c.id, title: c.title, fixable: Boolean(c.fix) })) });
    },
    [setHealth],
  );
  const run = useCallback(async () => {
    setChecking(true);
    try {
      show(await api<HealthReport>("/api/health"));
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setChecking(false);
    }
  }, [notify, show]);
  useEffect(() => void run(), [run]);

  const fix = async (c: HealthCheck) => {
    setBusy(c.id);
    try {
      const r = await api<{ message: string; report: HealthReport }>(`/api/health/fix/${c.id}`, { method: "POST", body: {} });
      show(r.report);
      notify(r.message);
    } catch (err) {
      const e = err as Error & { body?: { report?: HealthReport } };
      if (e.body?.report) show(e.body.report);
      notify(e.message, true);
    } finally {
      setBusy(null);
    }
  };
  const fixAll = async () => {
    setBusy("all");
    try {
      const r = await api<{ fixed: string[]; failed: Array<{ id: string; error: string }>; report: HealthReport }>("/api/health/fix-all", { method: "POST", body: {} });
      show(r.report);
      const left = r.report.checks.filter((c) => c.state === "problem").length;
      notify(left ? `Repaired ${r.fixed.length}. ${left} still need${left === 1 ? "s" : ""} you.` : "Everything works again.", left > 0);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const doRestart = async () => {
    setRestart(false);
    try {
      const res = await fetch("/admin/restart", { method: "POST", headers: { "x-camelbot": "restart", "content-type": "application/json" }, body: "{}" });
      if (!res.ok) throw new Error(`StreamCamels answered ${res.status}`);
      notify("Restarting… the panel reconnects by itself in a few seconds.");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const checks = report?.checks ?? [];
  const problems = checks.filter((c) => c.state === "problem");
  const fixable = problems.filter((c) => c.fix).length;

  return (
    <main className="main">
      <Header title="Health check" />
      <div className="health-page">
      <div className="panel panel-pad health-top">
        <span className={`health-mark big ${!report ? "off" : problems.length ? "problem" : "ok"}`} aria-hidden="true" />
        <span className="stack" style={{ gap: 2, minWidth: 0 }}>
          <strong className="health-headline">
            {!report ? "Checking…" : problems.length ? (problems.length === 1 ? "1 thing is not working" : `${problems.length} things are not working`) : "Everything works"}
          </strong>
          <span className="faint">{report ? `Checked at ${timeOf(report.at, settings?.bot.timezone)}` : "Every part StreamCamels uses is tested."}</span>
        </span>
        <span className="spacer" />
        <button type="button" className="btn" disabled={checking || busy !== null} onClick={() => void run()}>
          {checking ? "Checking…" : "Check again"}
        </button>
        {fixable ? (
          <button type="button" className="btn primary" disabled={busy !== null} onClick={() => void fixAll()}>
            {busy === "all" ? "Fixing…" : `Fix all (${fixable})`}
          </button>
        ) : null}
      </div>

      {GROUPS.map((g) => {
        const list = checks.filter((c) => c.group === g);
        if (!list.length) return null;
        return (
          <section key={g} className="panel health-group" aria-label={g}>
            <h2 className="section-title">{g}</h2>
            {list.map((c) => (
              <div key={c.id} className={`health-row ${c.state}`}>
                <span className={`health-mark ${c.state}`} aria-label={c.state === "ok" ? "Works" : c.state === "problem" ? "Not working" : "Not in use"} />
                <span className="stack" style={{ gap: 1, minWidth: 0 }}>
                  <span className="health-title">{c.title}</span>
                  <span className="health-detail">{c.detail}</span>
                </span>
                <span className="health-act">
                  {c.fix ? (
                    <button type="button" className={`btn small${c.state === "problem" ? " primary" : ""}`} disabled={busy !== null} onClick={() => void fix(c)}>
                      {busy === c.id ? "Working…" : c.fix}
                    </button>
                  ) : null}
                  {c.open ? (
                    <a className="btn small" href={c.open.href} {...(c.open.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>
                      {c.open.label}
                    </a>
                  ) : null}
                </span>
              </div>
            ))}
          </section>
        );
      })}

      {report ? (
        <div className="row health-foot">
          <button type="button" className="btn" onClick={() => setRestart(true)}>
            Restart CamelBot
          </button>
          <span className="faint">
            Still stuck? A restart clears most of the rest. <a href="#/settings">Bot log</a> lists every problem.
          </span>
        </div>
      ) : null}

      {restart ? (
        <Confirm
          title="Restart CamelBot?"
          text="The bot stops for a few seconds and starts again. Chat messages sent during the restart are not answered."
          action="Restart"
          onCancel={() => setRestart(false)}
          onConfirm={() => void doRestart()}
        />
      ) : null}
      </div>
    </main>
  );
}
