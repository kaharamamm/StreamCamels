import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Header, Tile, cols } from "../components";
import { compact, modelName, money, thousands, timeOf } from "../format";
import { useLive } from "../store";

type Range = "today" | "7d" | "14d" | "month";
interface Usage {
  range: Range;
  totals: { usd: number; calls: number; tokens: number; perCall: number; cacheHit: number };
  perDay: Array<{ day: string; usd: number }>;
  kinds: Record<"cacheRead" | "input" | "output" | "cacheWrite", { tokens: number; usd: number }>;
  purposes: Array<{ purpose: string; calls: number; usd: number }>;
  recent: Array<{ at: number; purpose: string; who: string | null; model: string; provider: string; input: number; cached: number; output: number; usd: number; ms: number | null }>;
  monthUsd: number;
  providers: Array<{ name: string; available: boolean }>;
  keys: { anthropic: string; gemini: string };
  settings: { model: string; chatEffort: string; orderEffort: string; dailyLimitUsd: number | null; geminiModel: string };
}

const MODELS: Array<[string, string]> = [
  ["claude-opus-5-6", "Opus 5.6 · newest, not tried here yet · $4 / $20 per M tokens"],
  ["claude-opus-5-5", "Opus 5.5 · best character · ~$0.004 a reply"],
  ["claude-sonnet-5-6", "Sonnet 5.6 · newest, not tried here yet · $2 / $10 per M"],
  ["claude-sonnet-5-5", "Sonnet 5.5 · good · ~$0.003 a reply"],
  ["claude-haiku-5-5", "Haiku 5.5 · cheapest · ~$0.0002 a reply"],
];
const RANGES: Array<[Range, string]> = [
  ["today", "Today"],
  ["7d", "7 days"],
  ["14d", "14 days"],
  ["month", "This month"],
];
const PURPOSE: Record<string, string> = { chat: "Viewers (replies, welcomes, warnings)", order: "You (orders and private talk)", dota: "Dota reactions", test: "Tests" };
const KIND: Array<[keyof Usage["kinds"], string, string]> = [
  ["cacheRead", "Cached instructions", "var(--green-deep)"],
  ["input", "New input", "var(--green)"],
  ["output", "Output", "var(--amber)"],
  ["cacheWrite", "Cache writes", "var(--muted)"],
];

const CALL_COLS = cols("70px 60px minmax(0,1fr) 110px 60px 80px 56px", "60px minmax(0,1fr) 70px 52px");

export function AiUsage() {
  const { settings, notify } = useLive();
  const tz = settings?.bot.timezone;
  const [range, setRange] = useState<Range>("14d");
  const [u, setU] = useState<Usage | null>(null);
  const [limit, setLimit] = useState("");

  const load = useCallback(() => {
    api<Usage>(`/api/ai/usage?range=${range}`)
      .then(setU)
      .catch((err: Error) => notify(err.message, true));
  }, [range, notify]);
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => setLimit(u?.settings.dailyLimitUsd == null ? "" : String(u.settings.dailyLimitUsd)), [u?.settings.dailyLimitUsd]);

  const save = async (patch: Record<string, unknown>, done: string) => {
    try {
      await api("/api/settings/ai", { method: "PATCH", body: patch });
      notify(done);
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const ai = u?.settings ?? settings?.ai;
  const claude = u?.providers.find((p) => p.name === "claude");
  const gemini = u?.providers.find((p) => p.name === "gemini");
  const maxDay = Math.max(0.0001, ...(u?.perDay.map((d) => d.usd) ?? [0]));
  const H = 120;

  return (
    <main className="main">
      <Header title="AI Usage" />
      <div className="split">
        <div className="col-side" style={{ order: 0 }}>
          <section className="panel panel-pad stack" aria-label="Model">
            <span className="tile-label">Model in use</span>
            <span className="mono" style={{ fontSize: 22, fontWeight: 600 }}>
              Claude {ai ? modelName(ai.model) : "…"}
            </span>
            {claude && !claude.available ? <span className="c-warn">Claude is unavailable (no key, or out of credits for an hour).</span> : null}
            <label>
              <span className="label">Model</span>
              <select className="field" value={ai?.model ?? ""} onChange={(e) => void save({ model: e.target.value }, `CamelBot now uses ${modelName(e.target.value)}`)}>
                {MODELS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="row" style={{ gap: 10 }}>
              <label className="grow">
                <span className="label">Chat effort</span>
                <select className="field" value={ai?.chatEffort ?? "low"} onChange={(e) => void save({ chatEffort: e.target.value }, "Saved")}>
                  <option value="low">Low (fast)</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>
              <label className="grow">
                <span className="label">Your orders</span>
                <select className="field" value={ai?.orderEffort ?? "medium"} onChange={(e) => void save({ orderEffort: e.target.value }, "Saved")}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High (careful)</option>
                </select>
              </label>
            </div>
          </section>

          <section className="panel panel-pad stack" aria-label="Backup and credits" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="muted">Backup AI</span>
              <span>
                Gemini ·{" "}
                {gemini?.available ? (
                  <span className="c-green">ready</span>
                ) : (
                  <a href="#/settings" title="Settings → AI and keys" onClick={() => setTimeout(() => document.getElementById("s-ai")?.scrollIntoView({ block: "start" }), 50)}>
                    add a key
                  </a>
                )}
              </span>
            </div>
            <label className="row" style={{ justifyContent: "space-between" }}>
              <span className="muted">Daily limit</span>
              <span className="row" style={{ gap: 6 }}>
                <span className="muted">$</span>
                <input
                  className="field compact mono"
                  style={{ width: 90 }}
                  inputMode="decimal"
                  placeholder="none"
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                  onBlur={() => {
                    const v = limit.trim() === "" ? null : Number(limit);
                    if (v !== null && !(v >= 0)) return notify("Write a dollar amount, or leave it empty for no limit", true);
                    if (v !== (u?.settings.dailyLimitUsd ?? null)) void save({ dailyLimitUsd: v }, v === null ? "No daily limit" : `Daily limit $${v}`);
                  }}
                />
              </span>
            </label>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="muted">Prompt cache</span>
              <span>1 hour · hit {u ? Math.round(u.totals.cacheHit * 100) : "…"}%</span>
            </div>
            <div className="stack" style={{ gap: 6, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="muted">CamelBot this month</span>
                <span className="mono c-amber">{money(u?.monthUsd ?? 0)}</span>
              </div>
              <span className="faint" style={{ fontSize: 12 }}>
                Paid from your Anthropic account. The daily limit above caps it.
              </span>
            </div>
          </section>
        </div>

        <div className="col-main">
          <div className="seg" role="group" aria-label="Range" style={{ alignSelf: "flex-start" }}>
            {RANGES.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={range === id} onClick={() => setRange(id)}>
                {label}
              </button>
            ))}
          </div>

          <section className="tiles" aria-label="Totals">
            <Tile label="Spend" value={u ? money(u.totals.usd) : "…"} note={u ? RANGES.find(([r]) => r === range)?.[1] ?? "" : ""} tone="amber" />
            <Tile label="AI calls" value={u ? thousands(u.totals.calls) : "…"} note="replies, welcomes, orders" />
            <Tile label="Per call" value={u ? money(u.totals.perCall) : "…"} note="average" />
            <Tile label="Tokens" value={u ? compact(u.totals.tokens) : "…"} note="in and out" />
            <Tile label="Cache hit" value={u ? `${Math.round(u.totals.cacheHit * 100)}%` : "…"} note="of input read from cache" tone="green" />
          </section>

          {u && u.perDay.length > 1 ? (
            <section className="panel panel-pad stack" aria-label="Spend per day">
              <h2 className="section-title">Spend per day</h2>
              <div className="bars" style={{ gridTemplateColumns: `repeat(${u.perDay.length}, minmax(0, 1fr))`, height: H }}>
                {u.perDay.map((d, i) => (
                  <span
                    key={d.day}
                    title={`${d.day} · ${money(d.usd)}`}
                    style={{
                      alignSelf: "end",
                      height: d.usd > 0 ? Math.max(3, Math.round((d.usd / maxDay) * H)) : 2,
                      borderRadius: "2px 2px 0 0",
                      background: i === u.perDay.length - 1 ? "var(--amber)" : d.usd > 0 ? "#8A6A23" : "var(--line)",
                    }}
                  />
                ))}
              </div>
              <div className="axis">
                <span>{u.perDay[0]?.day.slice(5)}</span>
                <span>{u.perDay.at(-1)?.day.slice(5)}</span>
              </div>
            </section>
          ) : null}

          <div className="split">
            <section className="panel grow" aria-label="Tokens by kind" style={{ flex: "1 1 300px" }}>
              <div className="table-head" style={cols("minmax(0,1.4fr) 1fr 1fr")}>
                <span>Tokens</span>
                <span style={{ textAlign: "right" }}>Count</span>
                <span style={{ textAlign: "right" }}>Cost</span>
              </div>
              {KIND.map(([k, label, color]) => (
                <div key={k} className="table-row" style={cols("minmax(0,1.4fr) 1fr 1fr")}>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="swatch" style={{ background: color }} />
                    {label}
                  </span>
                  <span className="mono" style={{ textAlign: "right" }}>
                    {u ? compact(u.kinds[k].tokens) : "…"}
                  </span>
                  <span className="mono" style={{ textAlign: "right" }}>
                    {u ? money(u.kinds[k].usd) : "…"}
                  </span>
                </div>
              ))}
            </section>
            <section className="panel grow" aria-label="By purpose" style={{ flex: "1 1 300px" }}>
              <div className="table-head" style={cols("minmax(0,1.6fr) 0.7fr 1fr")}>
                <span>For</span>
                <span style={{ textAlign: "right" }}>Calls</span>
                <span style={{ textAlign: "right" }}>Cost</span>
              </div>
              {u?.purposes.length ? (
                u.purposes.map((p) => (
                  <div key={p.purpose} className="table-row" style={cols("minmax(0,1.6fr) 0.7fr 1fr")}>
                    <span>{PURPOSE[p.purpose] ?? p.purpose}</span>
                    <span className="mono" style={{ textAlign: "right" }}>
                      {thousands(p.calls)}
                    </span>
                    <span className="mono" style={{ textAlign: "right" }}>
                      {money(p.usd)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="panel-pad faint">No AI calls in this range.</div>
              )}
            </section>
          </div>

          <section className="log" aria-label="Recent AI calls" style={{ padding: 0, gap: 0 }}>
            <div className="table-head" style={{ ...CALL_COLS, fontFamily: "var(--sans)" }}>
              <span>Time</span>
              <span className="wide-only">For</span>
              <span>Who</span>
              <span className="wide-only" style={{ textAlign: "right" }}>In (cached)</span>
              <span className="wide-only" style={{ textAlign: "right" }}>Out</span>
              <span style={{ textAlign: "right" }}>Cost</span>
              <span style={{ textAlign: "right" }}>Took</span>
            </div>
            {u?.recent.length ? (
              u.recent.map((r) => (
                <div key={`${r.at}-${r.who}`} className="table-row" style={{ ...CALL_COLS, borderColor: "#161A1F" }}>
                  <span className="faint">{timeOf(r.at, tz, true)}</span>
                  <span className={`wide-only ${r.purpose === "order" ? "c-green" : "muted"}`} style={{ fontWeight: 600 }}>
                    {r.purpose === "order" ? "you" : r.purpose}
                  </span>
                  <span style={{ fontFamily: "var(--sans)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {r.who ?? "—"} {r.provider !== "claude" ? <span className="faint">· {r.provider}</span> : null}
                  </span>
                  <span className="wide-only" style={{ textAlign: "right", color: "var(--text-2)" }}>
                    {thousands(r.input)} ({thousands(r.cached)})
                  </span>
                  <span className="wide-only" style={{ textAlign: "right", color: "var(--text-2)" }}>
                    {thousands(r.output)}
                  </span>
                  <span className="c-amber" style={{ textAlign: "right" }}>
                    {money(r.usd)}
                  </span>
                  <span className="muted" style={{ textAlign: "right" }}>
                    {r.ms ? `${(r.ms / 1000).toFixed(1)} s` : "—"}
                  </span>
                </div>
              ))
            ) : (
              <div className="panel-pad faint">No AI calls in this range.</div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
