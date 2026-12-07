import { useCallback, useEffect, useState } from "react";
import { api, type InputDetails, type ObsSource } from "../../api";
import { Toggle } from "../../components";
import { Dialog, P, Path, useObsAction } from "./parts";

type Values = Record<string, unknown>;

/** Everything about one source: its own settings, position presets, media controls, filters and raw settings. */
export function SourceDrawer({ name, item, onClose }: { name: string; item: ObsSource | undefined; onClose: () => void }) {
  const act = useObsAction();
  const [d, setD] = useState<InputDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Values>({});
  const [rename, setRename] = useState(name);
  const [raw, setRaw] = useState("");
  const [showRaw, setShowRaw] = useState(false);
  const [filterKind, setFilterKind] = useState("");
  const [filterName, setFilterName] = useState("");

  const load = useCallback(async () => {
    try {
      const det = await api<InputDetails>(`/api/obs/input?name=${encodeURIComponent(name)}`);
      setD(det);
      setValues(Object.fromEntries(det.fields.map((f) => [f.key, f.value])));
      setRaw(JSON.stringify(det.raw, null, 2));
      setFilterKind((k) => k || det.filterKinds[0] || "");
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [name]);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = d ? d.fields.filter((f) => JSON.stringify(values[f.key]) !== JSON.stringify(f.value)) : [];

  const save = async () => {
    if (!d || !changed.length) return;
    const settings: Values = {};
    for (const f of changed) settings[f.key] = f.type === "number" ? Number(values[f.key]) : values[f.key];
    if (await act("input-settings", { name, settings }, "Saved in OBS")) void load();
  };

  const saveRaw = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      setError("That is not valid JSON.");
      return;
    }
    if (await act("input-settings", { name, settings: parsed as Values }, "Saved in OBS")) void load();
  };

  return (
    <Dialog title={name} onClose={onClose} wide>
      {error ? <div className="toast error" style={{ maxWidth: "none" }}>{error}</div> : null}
      {!d && !error ? <div className="faint">Reading the source from OBS…</div> : null}
      {d ? (
        <div className="drawer">
          <div className="stack">
            <span className="muted">{d.label}</span>
            <div className="row">
              <label className="grow">
                <span className="sr-only">Name</span>
                <input className="field" value={rename} maxLength={80} onChange={(e) => setRename(e.target.value)} />
              </label>
              <button type="button" className="btn" disabled={!rename.trim() || rename.trim() === name} onClick={() => void act("input-rename", { name, to: rename }, "Renamed").then((ok) => ok && onClose())}>
                Rename
              </button>
            </div>

            {item ? (
              <div className="stack" style={{ gap: 6 }}>
                <span className="label">Position on screen</span>
                <div className="row" style={{ flexWrap: "wrap" }}>
                  {(
                    [
                      ["fit", "Fit to screen"],
                      ["stretch", "Stretch to screen"],
                      ["center", "Center"],
                      ["reset", "Reset size"],
                    ] as const
                  ).map(([preset, label]) => (
                    <button key={preset} type="button" className="btn small" onClick={() => void act("source-transform", { id: item.id, preset }, label)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {d.media ? (
              <div className="row">
                <span className="label grow">Media · {d.media.state.replace("OBS_MEDIA_STATE_", "").toLowerCase()}</span>
                {(["play", "pause", "restart", "stop"] as const).map((a) => (
                  <button key={a} type="button" className="icon-btn" aria-label={a} title={a} onClick={() => void act("media", { name, action: a }).then(() => void load())}>
                    <Path d={P[a]} />
                  </button>
                ))}
              </div>
            ) : null}
            {d.browser ? (
              <button type="button" className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => void act("browser-refresh", { name }, "Page refreshed")}>
                <Path d={P.refresh} size={14} />
                Refresh page
              </button>
            ) : null}

            {d.fields.length ? (
              <div className="stack" style={{ gap: 10 }}>
                {d.fields.map((f) =>
                  f.type === "bool" ? (
                    <Toggle key={f.key} checked={Boolean(values[f.key])} onChange={(v) => setValues((x) => ({ ...x, [f.key]: v }))} label={f.label} />
                  ) : (
                  <label key={f.key}>
                    {(
                      <>
                        <span className="label">{f.label}</span>
                        {f.type === "list" ? (
                          <select className="field" value={String(values[f.key] ?? "")} onChange={(e) => setValues((x) => ({ ...x, [f.key]: e.target.value }))}>
                            {!f.options?.some((o) => o.value === String(values[f.key] ?? "")) ? <option value={String(values[f.key] ?? "")}>{String(values[f.key] ?? "") || "(none)"}</option> : null}
                            {f.options?.map((o) => (
                              <option key={o.value} value={o.value} disabled={!o.enabled}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        ) : f.type === "textarea" ? (
                          <textarea className="field" rows={3} style={{ padding: "8px 12px", resize: "vertical" }} value={String(values[f.key] ?? "")} onChange={(e) => setValues((x) => ({ ...x, [f.key]: e.target.value }))} />
                        ) : (
                          <input
                            className="field"
                            inputMode={f.type === "number" ? "numeric" : undefined}
                            value={String(values[f.key] ?? "")}
                            onChange={(e) => setValues((x) => ({ ...x, [f.key]: e.target.value }))}
                          />
                        )}
                      </>
                    )}
                  </label>
                ))}
                <div className="row end">
                  <button type="button" className="btn primary" disabled={!changed.length} onClick={() => void save()}>
                    Save in OBS
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="stack">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="section-title">Filters</span>
            </div>
            {d.filters.length ? (
              d.filters.map((f) => (
                <div key={f.name} className="row" style={{ justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--line-soft)" }}>
                  <span style={{ display: "flex", flexDirection: "column" }}>
                    <span style={{ fontWeight: 600, color: f.enabled ? undefined : "var(--muted)" }}>{f.name}</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {f.kind.replace(/_v\d+$/, "").replace(/_/g, " ")}
                    </span>
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    <Toggle checked={f.enabled} onChange={(v) => void act("filter-enabled", { source: name, filter: f.name, enabled: v }).then(() => void load())} label="" />
                    <button type="button" className="icon-btn small" aria-label={`Remove filter ${f.name}`} onClick={() => void act("filter-remove", { source: name, filter: f.name }, "Filter removed").then(() => void load())}>
                      <Path d={P.trash} size={13} />
                    </button>
                  </span>
                </div>
              ))
            ) : (
              <span className="faint">No filters.</span>
            )}
            {d.filterKinds.length ? (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <select className="field grow" aria-label="Filter kind" value={filterKind} onChange={(e) => setFilterKind(e.target.value)}>
                  {d.filterKinds.map((k) => (
                    <option key={k} value={k}>
                      {k.replace(/_v\d+$/, "").replace(/_filter$/, "").replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
                <input className="field grow" aria-label="Filter name" placeholder="Name" value={filterName} onChange={(e) => setFilterName(e.target.value)} />
                <button
                  type="button"
                  className="btn"
                  disabled={!filterKind || !filterName.trim()}
                  onClick={() =>
                    void act("filter-add", { source: name, filter: filterName.trim(), kind: filterKind }, "Filter added").then((ok) => {
                      if (ok) {
                        setFilterName("");
                        void load();
                      }
                    })
                  }
                >
                  Add filter
                </button>
              </div>
            ) : null}

            <button type="button" className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => setShowRaw((v) => !v)}>
              {showRaw ? "Hide all settings" : "All settings (advanced)"}
            </button>
            {showRaw ? (
              <>
                <textarea className="field mono" rows={10} style={{ padding: "8px 12px", fontSize: 12 }} spellCheck={false} value={raw} onChange={(e) => setRaw(e.target.value)} />
                <span className="faint" style={{ fontSize: 12 }}>
                  OBS's own settings for this source (only those changed from its defaults). Saved values are merged in.
                </span>
                <div className="row end">
                  <button type="button" className="btn" onClick={() => void saveRaw()}>
                    Save these settings
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}
