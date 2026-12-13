import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ObsSnapshot } from "../../api";
import { useLive } from "../../store";
import { Dialog, useObsAction } from "./parts";

/** Kick title and category first, then OBS starts streaming. */
export function GoLiveDialog({ obs, onClose }: { obs: ObsSnapshot; onClose: () => void }) {
  const { live, notify } = useLive();
  const [title, setTitle] = useState(live?.title ?? "");
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<Array<{ id: number; name: string }>>([]);
  const [pick, setPick] = useState<{ id: number; name: string } | null>(null);
  const [scene, setScene] = useState(obs.scene ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (q.trim().length < 3) {
      setOptions([]);
      return;
    }
    const t = setTimeout(() => {
      api<Array<{ id: number; name: string }>>(`/api/stream/categories?q=${encodeURIComponent(q.trim())}`)
        .then(setOptions)
        .catch(() => setOptions([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const go = async () => {
    setBusy(true);
    try {
      await api("/api/stream/go-live", {
        method: "POST",
        body: { title: title.trim(), ...(pick ? { categoryId: pick.id, categoryName: pick.name } : {}), scene },
      });
      notify("Going live…");
      onClose();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Go live" onClose={onClose}>
      <label>
        <span className="label">Stream title on Kick</span>
        <input className="field" value={title} maxLength={140} autoFocus onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        <span className="label">Category{live?.category ? ` · now ${live.category}` : ""}</span>
        <input className="field" placeholder="Search to change, e.g. Dota" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {options.length ? (
        <div className="options" role="listbox" aria-label="Categories">
          {options.map((o) => (
            <button key={o.id} type="button" role="option" aria-selected={pick?.id === o.id} onClick={() => setPick(o)}>
              {o.name}
            </button>
          ))}
        </div>
      ) : null}
      <label>
        <span className="label">Start on scene</span>
        <select className="field" value={scene} onChange={(e) => setScene(e.target.value)}>
          {obs.scenes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void go()}>
          Go live
        </button>
      </div>
    </Dialog>
  );
}

type QuickField = { key: string; label: string; placeholder?: string; number?: boolean; initial?: string };

/** Quick fields asked when creating a source; the rest is in the source's settings afterwards. */
function quickFields(linux: boolean): Record<string, QuickField[]> {
  const home = linux ? "/home/…/" : "C:\\Users\\…\\";
  return {
    browser_source: [
      { key: "url", label: "Address (URL)", placeholder: "https://…" },
      { key: "width", label: "Width", number: true, initial: "1920" },
      { key: "height", label: "Height", number: true, initial: "1080" },
    ],
    text_gdiplus: [{ key: "text", label: "Text" }],
    text_ft2_source: [{ key: "text", label: "Text" }],
    image_source: [{ key: "file", label: "Image file", placeholder: `${home}image.png` }],
    ffmpeg_source: [{ key: "local_file", label: "Media file", placeholder: `${home}clip.mp4` }],
  };
}
/** Kinds whose window or device is picked after creating (OBS lists them per source). */
const PICK_AFTER = [
  "game_capture",
  "window_capture",
  "monitor_capture",
  "dshow_input",
  "wasapi_input_capture",
  "wasapi_output_capture",
  "wasapi_process_output_capture",
  "xshm_input",
  "xcomposite_input",
  "v4l2_input",
  "pulse_input_capture",
  "pulse_output_capture",
];
const base = (k: string) => k.replace(/_v\d+$/, "");

export function AddSourceDialog({ obs, onClose, onCreated }: { obs: ObsSnapshot; onClose: () => void; onCreated: (name: string, pickNow: boolean) => void }) {
  const act = useObsAction();
  const { system } = useLive();
  const QUICK = useMemo(() => quickFields(system === "linux"), [system]);
  const [tab, setTab] = useState<"new" | "existing">("new");
  const [kind, setKind] = useState(obs.addable[0]?.[0] ?? "");
  const label = obs.addable.find(([k]) => k === kind)?.[1] ?? "Source";
  const [name, setName] = useState(label);
  const [values, setValues] = useState<Record<string, string>>({});
  const quick = QUICK[base(kind)] ?? [];
  const inScene = useMemo(() => new Set(obs.sources.map((s) => s.name)), [obs.sources]);
  const existing = obs.inputs.filter((i) => !inScene.has(i.name));

  // OBS sends a new snapshot several times a second (its audio meters): the name and fields are reset only when the
  // kind changes, never by a snapshot, or what is being typed would snap back.
  const inputs = useRef(obs.inputs);
  inputs.current = obs.inputs;
  useEffect(() => {
    setName(inputs.current.some((i) => i.name === label) ? `${label} 2` : label);
    setValues(Object.fromEntries((QUICK[base(kind)] ?? []).filter((f) => f.initial).map((f) => [f.key, f.initial as string])));
  }, [kind, label, QUICK]);

  const create = async () => {
    const settings: Record<string, unknown> = {};
    for (const f of quick) {
      const v = values[f.key]?.trim();
      if (v) settings[f.key] = f.number ? Number(v) : v;
    }
    if (base(kind) === "ffmpeg_source" && settings.local_file) settings.is_local_file = true;
    if (await act("source-create", { kind, name: name.trim(), settings }, `Added "${name.trim()}"`)) {
      onCreated(name.trim(), PICK_AFTER.includes(base(kind)));
      onClose();
    }
  };

  return (
    <Dialog title={`Add a source to "${obs.scene ?? "scene"}"`} onClose={onClose}>
      <div className="seg" role="group" aria-label="What to add">
        <button type="button" aria-pressed={tab === "new"} onClick={() => setTab("new")}>
          New source
        </button>
        <button type="button" aria-pressed={tab === "existing"} onClick={() => setTab("existing")}>
          Existing source
        </button>
      </div>
      {tab === "new" ? (
        <>
          <label>
            <span className="label">Kind</span>
            <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
              {obs.addable.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">Name</span>
            <input className="field" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          {quick.map((f) => (
            <label key={f.key}>
              <span className="label">{f.label}</span>
              <input
                className="field"
                inputMode={f.number ? "numeric" : undefined}
                placeholder={f.placeholder}
                value={values[f.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </label>
          ))}
          {PICK_AFTER.includes(base(kind)) ? <span className="muted">After adding, pick the window or device in its settings.</span> : null}
          {kind.startsWith("pipewire-") ? <span className="muted">After adding, your system asks which screen or window to share.</span> : null}
          <div className="row end">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => void create()}>
              Add
            </button>
          </div>
        </>
      ) : existing.length ? (
        <div className="options" role="listbox" aria-label="Existing sources">
          {existing.map((i) => (
            <button
              key={i.name}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => void act("source-add-existing", { name: i.name }, `Added "${i.name}"`).then((ok) => ok && onClose())}
            >
              {i.name} <span className="faint">· {i.label}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty">Every source is already in this scene.</div>
      )}
    </Dialog>
  );
}
