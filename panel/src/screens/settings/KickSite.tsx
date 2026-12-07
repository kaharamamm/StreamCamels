import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { ago } from "../../format";
import { useLive, useNow } from "../../store";

interface SiteStatus {
  configured: boolean;
  user: string | null;
  lastOkAt: number | null;
  lastError: string | null;
  /** The browser the hidden kick.com page needs, and the login window. */
  setup?: { installed: boolean; installing: boolean; window: boolean; error: string | null };
}

/** CamelBot's kick.com login, used for chat modes, clearing chat, predictions, polls and pins (things Kick's bot API lacks). */
export function KickSiteRow() {
  const { notify } = useLive();
  const now = useNow(15_000);
  const [st, setSt] = useState<SiteStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [token, setToken] = useState("");
  const load = useCallback(() => {
    api<SiteStatus>("/api/kick-site")
      .then(setSt)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  // While the browser downloads or the login window is open, look again every few seconds.
  const waiting = Boolean(st?.setup?.installing || st?.setup?.window);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [waiting, load]);

  /** Starts the browser download or the login window (both answer at once and finish on their own). */
  const start = async (path: string, ok: string) => {
    setBusy(true);
    try {
      await api(path, { method: "POST", body: {} });
      notify(ok);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
      load();
    }
  };

  const run = async (path: string, body: unknown, ok: (r: SiteStatus) => string) => {
    setBusy(true);
    try {
      const r = await api<SiteStatus>(path, { method: "POST", body });
      setSt(r);
      notify(ok(r));
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!st) return null;
  return (
    <>
      <span>Mod tools (kick.com)</span>
      <span className="stack" style={{ gap: 6 }}>
        <span className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {st.configured ? (
            <span>
              {st.user ? `logged in as ${st.user}` : "logged in"}
              {st.lastOkAt ? ` · last used ${ago(st.lastOkAt, now)}` : ""}
              {st.lastError ? <span className="c-warn"> · {st.lastError}</span> : null}
            </span>
          ) : (
            <span className="c-warn">not logged in: chat modes, clear chat, gamba, Kick polls and pins need it</span>
          )}
          {st.configured ? (
            <button type="button" className="link-btn" style={{ fontSize: 12 }} disabled={busy} onClick={() => void run("/api/kick-site/check", {}, (r) => `kick.com login works: ${r.user ?? "?"}`)}>
              {busy ? "…" : "check"}
            </button>
          ) : null}
          <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={() => setPasting(!pasting)}>
            {pasting ? "cancel" : st.configured ? "replace" : "paste a session"}
          </button>
          {st.configured ? (
            <button type="button" className="link-btn" style={{ fontSize: 12 }} disabled={busy} onClick={() => void run("/api/kick-site/logout", {}, () => "kick.com login removed")}>
              log out
            </button>
          ) : null}
        </span>
        {pasting ? (
          <span className="stack know-notes" style={{ gap: 6, maxHeight: "none" }}>
            <span className="faint">
              1. In your normal browser, open a private window, go to kick.com and log in with <b>CamelBot's</b> Kick account (yours, if CamelBot has none). Google works there.
              <br />
              2. Press F12 → Application → Cookies → https://kick.com → click <span className="mono">session_token</span> → copy its Value.
              <br />
              3. Paste it here. It is saved encrypted on this PC; it gives full access to the CamelBot account, so don't share it.
            </span>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                void run("/api/kick-site/token", { token }, (r) => `Saved: CamelBot's kick.com login works (${r.user ?? "?"})`).then((ok) => {
                  if (ok) {
                    setToken("");
                    setPasting(false);
                  }
                });
              }}
            >
              <input className="field compact mono grow" type="password" autoComplete="off" placeholder="session_token value" aria-label="session_token value" value={token} onChange={(e) => setToken(e.target.value)} />
              <button type="submit" className="btn small primary" disabled={busy || token.trim().length < 20}>
                {busy ? "checking…" : "Save"}
              </button>
            </form>
          </span>
        ) : null}
        {st.setup && !st.setup.installed ? (
          <span className="row" style={{ flexWrap: "wrap", gap: 8, fontSize: 12 }}>
            {st.setup.installing ? (
              <span className="faint">Downloading the browser…</span>
            ) : (
              <>
                <span className={st.configured ? "c-warn" : "faint"}>Needs its own browser, a one-time download (about 150 MB).</span>
                <button type="button" className="link-btn" style={{ fontSize: 12 }} disabled={busy} onClick={() => void start("/api/kick-site/browser", "Downloading the browser")}>
                  Download the browser
                </button>
              </>
            )}
          </span>
        ) : null}
        {st.setup?.installed && !pasting ? (
          <span className="row" style={{ flexWrap: "wrap", gap: 8, fontSize: 12 }}>
            {st.setup.window ? (
              <span className="faint">Waiting for the login in the kick.com window…</span>
            ) : (
              <>
                <span className="faint">Email + password account:</span>
                <button type="button" className="link-btn" style={{ fontSize: 12 }} disabled={busy} onClick={() => void start("/api/kick-site/window", "A kick.com window opened: log in there with CamelBot's Kick account")}>
                  log in in a kick.com window
                </button>
              </>
            )}
          </span>
        ) : null}
        {st.setup?.error ? (
          <span className="c-warn" style={{ fontSize: 12 }}>
            {st.setup.error}
          </span>
        ) : null}
      </span>
    </>
  );
}
