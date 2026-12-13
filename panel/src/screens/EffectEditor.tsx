import { useEffect, useState } from "react";
import { api, type EffectKind, type RewardEffect } from "../api";
import { useLive } from "../store";

export const NO_EFFECT: RewardEffect = { kind: "shake", target: "", filter: "", seconds: 5 };

const KINDS: Array<[EffectKind, string]> = [
  ["shake", "Shake a source"],
  ["zoom", "Zoom in on a source"],
  ["filter", "Turn on a filter"],
  ["source", "Show a source"],
  ["scene", "Switch to a scene"],
];

/** What a reward's effect does, in words (the reward card). */
export function effectText(e: RewardEffect): string {
  const what = e.kind === "scene" ? `Scene "${e.target}"` : e.kind === "filter" ? `Filter "${e.filter}" on "${e.target}"` : e.kind === "source" ? `Shows "${e.target}"` : e.kind === "shake" ? `Shakes "${e.target}"` : `Zooms in on "${e.target}"`;
  return `${what} for ${e.seconds} s`;
}

/** Channel points editor: the OBS effect a reward plays (from OBS's own scenes, sources and filters), and Try it. */
export function EffectEditor({ effect, onChange }: { effect: RewardEffect; onChange: (e: RewardEffect) => void }) {
  const { obs, notify } = useLive();
  const [filters, setFilters] = useState<string[]>([]);
  const set = (p: Partial<RewardEffect>) => onChange({ ...effect, ...p });
  const connected = Boolean(obs?.connected);
  const options = effect.kind === "scene" ? (obs?.scenes ?? []) : (obs?.inputs.map((i) => i.name) ?? []);

  useEffect(() => {
    if (effect.kind !== "filter" || !effect.target || !connected) return setFilters([]);
    api<{ filters: Array<{ name: string }> }>(`/api/obs/input?name=${encodeURIComponent(effect.target)}`)
      .then((r) => setFilters(r.filters.map((f) => f.name)))
      .catch(() => setFilters([]));
  }, [effect.kind, effect.target, connected]);

  const tryIt = () =>
    void api<{ what: string }>("/api/effects/try", { method: "POST", body: effect }).then(
      (r) => notify(`${r.what} on stream now`),
      (err: Error) => notify(err.message, true),
    );
  // A saved name OBS no longer has still shows, so it is not silently swapped.
  const withSaved = (list: string[], saved: string) => (saved && !list.includes(saved) ? [saved, ...list] : list);

  return (
    <>
      <label className="editor-field">
        <span className="label">Effect</span>
        <select className="field" value={effect.kind} onChange={(e) => set({ kind: e.target.value as EffectKind, target: "", filter: "" })}>
          {KINDS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="editor-field">
        <span className="label">{effect.kind === "scene" ? "Scene" : "Source"}</span>
        <select className="field" value={effect.target} disabled={!connected && !effect.target} onChange={(e) => set({ target: e.target.value, filter: "" })}>
          <option value="">{connected ? "Choose…" : "Open OBS to choose"}</option>
          {withSaved(options, effect.target).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {effect.kind === "filter" ? (
        <label className="editor-field">
          <span className="label">Filter</span>
          <select className="field" value={effect.filter} disabled={!effect.target} onChange={(e) => set({ filter: e.target.value })}>
            <option value="">{filters.length || !effect.target ? "Choose…" : "This source has no filters"}</option>
            {withSaved(filters, effect.filter).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="editor-field">
        <span className="label">For</span>
        <select className="field" value={effect.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>
          {[2, 3, 5, 8, 10, 15, 20, 30, 60].map((s) => (
            <option key={s} value={s}>
              {s} s
            </option>
          ))}
        </select>
      </label>
      <span className="row full" style={{ gap: 10, flexWrap: "wrap" }}>
        <button type="button" className="btn small" disabled={!connected || !effect.target || (effect.kind === "filter" && !effect.filter)} onClick={tryIt}>
          Try it on stream
        </button>
        <span className="faint" style={{ fontSize: 12 }}>
          {effect.kind === "filter" ? "Make the filter in OBS first and leave it off; CamelBot turns it on, then off again." : "It undoes itself afterwards. If OBS is closed, the viewer gets the points back."}
        </span>
      </span>
    </>
  );
}
