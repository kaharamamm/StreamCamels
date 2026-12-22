import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { Confirm, Help, Toggle } from "../../components";
import { GuideButton } from "../../guides";
import { PANEL_HELP } from "../../help";
import { follow, same, type Draft } from "../../draft";
import { useLive } from "../../store";
import { useUnsaved } from "../../unsaved";
import type { AlertTier } from "./AlertsEditor";
import { showDraft } from "./Scaled";

/** A design (src/overlays/designs.ts): every overlay page is drawn in the one in use. */
export interface Design {
  id: string;
  name: string;
  look?: string;
  scene?: string;
  colors: { accent: string; onAccent: string; money: string; onMoney: string; card: string; cardOpacity: number; text: string; muted: string; line: string };
  fonts: { text: string; numbers: string; labels: string };
  radius: number;
  border: number;
  alerts: { place: string; size: number; motion: string; label: boolean; icon: boolean; countUp: boolean; effects?: boolean; kinds?: Partial<Record<string, AlertTier[]>> };
  words: Record<string, string>;
}

/** StreamCamels' own design (src/overlays/designs.ts DEFAULT_DESIGN); it cannot be changed, only copied. */
export const STREAMCAMELS: Design = {
  id: "streamcamels",
  name: "StreamCamels",
  colors: { accent: "#53fc18", onAccent: "#061a02", money: "#f5b53d", onMoney: "#241703", card: "#0d0f12", cardOpacity: 0.94, text: "#e6eaf0", muted: "#97a1ae", line: "#2f3540" },
  fonts: { text: "inter", numbers: "space-grotesk", labels: "jetbrains-mono" },
  radius: 12,
  border: 1,
  alerts: { place: "top", size: 1, motion: "drop", label: true, icon: true, countUp: true },
  words: {},
};
/** This PC's private designs and the card styles and rooms it has pictures for (src/overlays/designPack.ts). Only the
 *  owner's PC has a pack; everywhere else this is StreamCamels' own design, Control Room and the plain screens. */
interface Pack {
  designs: Design[];
  looks: string[];
  rooms: string[];
}
const NO_PACK: Pack = { designs: [], looks: ["control-room"], rooms: ["plain"] };
const LOOKS: Array<[string, string]> = [
  ["control-room", "Control Room"],
  ["kaharamamm", "Kaharamamm"],
];
const ROOMS: Array<[string, string]> = [
  ["plain", "Plain"],
  ["noir", "Noir room"],
];

const FONTS: Array<[string, string]> = [
  ["inter", "Inter"],
  ["space-grotesk", "Space Grotesk"],
  ["jetbrains-mono", "JetBrains Mono"],
  ["montserrat", "Montserrat"],
  ["poppins", "Poppins"],
  ["rubik", "Rubik"],
  ["bebas-neue", "Bebas Neue"],
  ["barlow", "Barlow"],
  ["barlow-semi-condensed", "Barlow Semi Condensed"],
];
const PLACES: Array<[string, string]> = [
  ["top", "Top"],
  ["top-left", "Top left"],
  ["top-right", "Top right"],
  ["center", "Middle"],
  ["bottom", "Bottom"],
  ["bottom-left", "Bottom left"],
  ["bottom-right", "Bottom right"],
];
const MOTIONS: Array<[string, string]> = [
  ["drop", "Drop"],
  ["pop", "Pop"],
  ["slide", "Slide"],
  ["fade", "Fade"],
  ["slam", "Slam"],
  ["shutter", "Shutter"],
  ["slice", "Slice"],
  ["clank", "Drop and clank"],
  ["stamp", "Stamp"],
  ["build", "Build"],
];
const COLORS: Array<[keyof Design["colors"], string]> = [
  ["accent", "Main colour"],
  ["onAccent", "On the main colour"],
  ["money", "Numbers and money"],
  ["onMoney", "On numbers and money"],
  ["card", "Cards"],
  ["text", "Text"],
  ["muted", "Second text"],
  ["line", "Outline"],
];
/** The overlay words, grouped for the editor (by the start of their key). */
const WORD_GROUPS: Array<[string, string]> = [
  ["Alerts", "overlay.(follow|sub|gift|kicks|raid|reward|donation)"],
  ["Goal bar", "overlay.goal"],
  ["Song player", "overlay.song"],
  ["Scene screens", "overlay.scene"],
  ["Camera frame", "overlay.camera"],
];

const copyOf = (d: Design, name: string): Design => ({ ...structuredClone(d), id: `own-${Date.now().toString(36)}`, name: name.slice(0, 40) });

function Swatches({ d }: { d: Design }) {
  return (
    <span className="design-swatches" aria-hidden="true">
      {[d.colors.accent, d.colors.money, d.colors.card, d.colors.text].map((c, i) => (
        <span key={i} style={{ background: c }} />
      ))}
    </span>
  );
}

/** Stream → Overlays: pick the design the overlays are drawn in, copy one to make your own, and change everything in it. */
/** What "Test" plays while editing: one alert, or every one in turn to see the whole set in the design. */
export const TEST_ALERTS: Array<[string, string]> = [
  ["all", "All alerts"],
  ["follow", "Follow"],
  ["sub", "Sub"],
  ["gift", "Gifted subs"],
  ["kicks", "KICKs"],
  ["raid", "Raid"],
  ["reward", "Reward"],
  ["donation", "Donation"],
  ["donation_big", "Big donation"],
];

export function DesignPanel({ onTest }: { onTest: (which: string) => void }) {
  const [testing, setTesting] = useState("all");
  const { settings, notify } = useLive();
  const o = settings?.overlays;
  const own = o?.designs ?? [];
  const [pack, setPack] = useState<Pack>(NO_PACK);
  // The design being edited, and the saved one it is edited from: what changes in that one meanwhile (Alerts, further
  // down this page, saves a design's alerts on its own) is taken over, and saving here never puts it back.
  const [editing, setEditing] = useState<Draft<Design> | null>(null);
  const edit = editing?.mine ?? null;
  const setEdit = (d: Design | null) => setEditing(d && { base: d, mine: d });
  useUnsaved(editing !== null && !same(editing.base, editing.mine));
  useEffect(() => {
    setEditing((x) => {
      const now = x && o?.designs.find((d) => d.id === x.mine.id);
      return now ? follow(x, now) : x;
    });
  }, [o?.designs]);
  const [lines, setLines] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<Pack>("/api/overlay/pack")
      .then(setPack)
      .catch(() => undefined);
    api<{ lines: Record<string, string> }>("/api/overlay/alerts")
      .then((r) => setLines(r.lines ?? {}))
      .catch(() => undefined);
  }, []);
  // The previews show the design being edited; leaving the editor shows the saved one again.
  useEffect(() => {
    showDraft(edit);
  }, [edit]);
  useEffect(() => () => showDraft(null), []);

  const save = async (patch: Record<string, unknown>, done?: string) => {
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: patch });
      if (done) notify(done);
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };
  // A design as one file (src/overlays/designFile.ts): saved with its pictures and sounds, read back as a new design.
  const importFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".streamcamels")) return notify("Pick a .streamcamels design file", true);
    if (file.size > 220 * 1024 * 1024) return notify("This design file is too big", true);
    try {
      const r = await api<{ name: string; files: number }>("/api/overlay/design-file", { method: "POST", body: { text: await file.text() } });
      notify(`"${r.name}" added to your designs${r.files ? ` with ${r.files} ${r.files === 1 ? "file" : "files"}` : ""}`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const saveFile = async (d: Design) => {
    try {
      const res = await fetch(`/api/overlay/design-file?id=${encodeURIComponent(d.id)}`);
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The design could not be saved");
      const missing = Number(res.headers.get("x-missing-files") ?? 0);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${d.name.replace(/[\\/:*?"<>|]+/g, "").trim() || "design"}.streamcamels`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      notify(missing ? `Saved; ${missing} of its files were gone and are left out` : `"${d.name}" saved as a file`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  const builtins = [STREAMCAMELS, ...pack.designs];
  const all = [...builtins, ...own];
  // A design picked on a PC with a pack and gone here: StreamCamels' own is drawn instead (src/overlays/designs.ts).
  const inUse = all.some((d) => d.id === o?.design) ? (o?.design as string) : "streamcamels";
  const looks = LOOKS.filter(([v]) => pack.looks.includes(v));
  const rooms = ROOMS.filter(([v]) => pack.rooms.includes(v));
  const change = (f: (d: Design) => void) =>
    setEditing((x) => {
      if (!x) return x;
      const next = structuredClone(x.mine);
      f(next);
      return { ...x, mine: next };
    });

  return (
    <section className="panel panel-pad stack" aria-label="Design">
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <h2 className="section-title">
          Design <Help entry={PANEL_HELP.designs} />
        </h2>
        <span className="spacer" />
        <input
          ref={fileInput}
          type="file"
          className="sr-only"
          accept=".streamcamels"
          aria-label="Design file to import"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
            e.target.value = "";
          }}
        />
        <GuideButton id="share-design" label="How to share" />
        <button type="button" className="btn small" disabled={own.length >= 30} onClick={() => fileInput.current?.click()}>
          Import a design
        </button>
        <button type="button" className="btn small" disabled={own.length >= 30} onClick={() => setEdit(copyOf(all.find((d) => d.id === inUse) ?? STREAMCAMELS, "My design"))}>
          New design
        </button>
      </div>
      <div
        className={`design-list${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files[0];
          if (f) void importFile(f);
        }}
      >
        {all.map((d) => {
          const builtin = builtins.some((b) => b.id === d.id);
          return (
            <div key={d.id} className={`design-tile${d.id === inUse ? " on" : ""}`}>
              <Swatches d={d} />
              <span className="design-name">{d.name}</span>
              {d.id === inUse ? <span className="faint">In use</span> : null}
              <span className="row" style={{ gap: 6 }}>
                {d.id !== inUse ? (
                  <button type="button" className="btn small" onClick={() => void save({ design: d.id }, `"${d.name}" is on stream now`)}>
                    Use
                  </button>
                ) : null}
                {builtin ? (
                  <button type="button" className="btn small" disabled={own.length >= 30} onClick={() => setEdit(copyOf(d, `${d.name} copy`))}>
                    Copy
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn small" onClick={() => setEdit(structuredClone(d))}>
                      Edit
                    </button>
                    <button type="button" className="btn small" onClick={() => void saveFile(d)}>
                      Save as file
                    </button>
                  </>
                )}
              </span>
            </div>
          );
        })}
        <button type="button" className="design-drop" disabled={own.length >= 30} onClick={() => fileInput.current?.click()}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
          </svg>
          {dragging ? "Drop it to add the design" : "Drop a .streamcamels design here"}
        </button>
      </div>

      {edit ? (
        <form
          className="design-form"
          onSubmit={(e) => {
            e.preventDefault();
            const list = own.some((d) => d.id === edit.id) ? own.map((d) => (d.id === edit.id ? edit : d)) : [...own, edit];
            void save({ designs: list }, `"${edit.name}" saved`).then((ok) => ok && setEdit(null));
          }}
        >
          <label className="editor-field full">
            <span className="label">Name</span>
            <input className="field" maxLength={40} required value={edit.name} onChange={(e) => change((d) => void (d.name = e.target.value))} />
          </label>

          <fieldset className="design-group full">
            <legend className="label">Colours</legend>
            <div className="design-colors">
              {COLORS.map(([k, label]) => (
                <label key={k} className="design-color">
                  <input type="color" value={edit.colors[k] as string} onChange={(e) => change((d) => void ((d.colors[k] as string) = e.target.value))} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <label className="row" style={{ gap: 10 }}>
              <span className="muted">Cards see-through</span>
              <input type="range" className="slider grow" min={0} max={100} step={5} value={Math.round((1 - edit.colors.cardOpacity) * 100)} onChange={(e) => change((d) => void (d.colors.cardOpacity = 1 - Number(e.target.value) / 100))} />
              <span className="mono" style={{ width: 44, textAlign: "right" }}>
                {Math.round((1 - edit.colors.cardOpacity) * 100)}%
              </span>
            </label>
          </fieldset>

          <fieldset className="design-group">
            <legend className="label">Fonts</legend>
            {(
              [
                ["text", "Text"],
                ["numbers", "Big numbers"],
                ["labels", "Small labels"],
              ] as Array<[keyof Design["fonts"], string]>
            ).map(([k, label]) => (
              <label key={k} className="row" style={{ justifyContent: "space-between" }}>
                <span className="muted">{label}</span>
                <select className="field compact" value={edit.fonts[k]} onChange={(e) => change((d) => void (d.fonts[k] = e.target.value))}>
                  {FONTS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>

          <fieldset className="design-group">
            <legend className="label">Shape</legend>
            <label className="row" style={{ gap: 10 }}>
              <span className="muted" style={{ width: 70 }}>
                Corners
              </span>
              <input type="range" className="slider grow" min={0} max={32} value={edit.radius} onChange={(e) => change((d) => void (d.radius = Number(e.target.value)))} />
              <span className="mono" style={{ width: 44, textAlign: "right" }}>
                {edit.radius}px
              </span>
            </label>
            <label className="row" style={{ gap: 10 }}>
              <span className="muted" style={{ width: 70 }}>
                Outline
              </span>
              <input type="range" className="slider grow" min={0} max={6} value={edit.border} onChange={(e) => change((d) => void (d.border = Number(e.target.value)))} />
              <span className="mono" style={{ width: 44, textAlign: "right" }}>
                {edit.border}px
              </span>
            </label>
          </fieldset>

          {looks.length > 1 || rooms.length > 1 ? (
            <fieldset className="design-group full">
              <legend className="label">Style</legend>
              <div className="row" style={{ flexWrap: "wrap", gap: 18 }}>
                <label className="row" style={{ gap: 8 }}>
                  <span className="muted">Alerts, chat, song, goal and camera</span>
                  <select className="field compact" value={edit.look ?? "control-room"} onChange={(e) => change((d) => void (d.look = e.target.value))}>
                    {looks.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="row" style={{ gap: 8 }}>
                  <span className="muted">Scene screens</span>
                  <select className="field compact" value={edit.scene ?? "plain"} onChange={(e) => change((d) => void (d.scene = e.target.value))}>
                    {rooms.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </fieldset>
          ) : null}

          <fieldset className="design-group full">
            <legend className="label">Alerts</legend>
            <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
              <label className="row" style={{ gap: 8 }}>
                <span className="muted">Where</span>
                <select className="field compact" value={edit.alerts.place} onChange={(e) => change((d) => void (d.alerts.place = e.target.value))}>
                  {PLACES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="row" style={{ gap: 8 }}>
                <span className="muted">Size</span>
                <input type="range" className="slider" style={{ width: 120 }} min={60} max={160} step={10} value={Math.round(edit.alerts.size * 100)} onChange={(e) => change((d) => void (d.alerts.size = Number(e.target.value) / 100))} />
                <span className="mono">{Math.round(edit.alerts.size * 100)}%</span>
              </label>
              <label className="row" style={{ gap: 8 }}>
                <span className="muted">Coming in and leaving</span>
                <select className="field compact" value={edit.alerts.motion} onChange={(e) => change((d) => void (d.alerts.motion = e.target.value))}>
                  {MOTIONS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="row" style={{ flexWrap: "wrap", gap: 18 }}>
              <span className="row" style={{ gap: 8 }}>
                <Toggle checked={edit.alerts.label} onChange={(v) => change((d) => void (d.alerts.label = v))} label="" />
                <span>Label</span>
              </span>
              <span className="row" style={{ gap: 8 }}>
                <Toggle checked={edit.alerts.icon} onChange={(v) => change((d) => void (d.alerts.icon = v))} label="" />
                <span>{edit.look === "kaharamamm" ? "Picture" : "Icon"}</span>
              </span>
              {edit.look === "kaharamamm" ? (
                <span className="row" style={{ gap: 8 }}>
                  <Toggle checked={edit.alerts.effects !== false} onChange={(v) => change((d) => void (d.alerts.effects = v))} label="" />
                  <span>Gift boxes, notes and coins</span>
                </span>
              ) : null}
              <span className="row" style={{ gap: 8 }}>
                <Toggle checked={edit.alerts.countUp} onChange={(v) => change((d) => void (d.alerts.countUp = v))} label="" />
                <span>Amounts count up</span>
              </span>
              <span className="spacer" />
              <select className="field compact" value={testing} onChange={(e) => setTesting(e.target.value)} aria-label="Alert to test">
                {TEST_ALERTS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <button type="button" className="btn small" onClick={() => onTest(testing)}>
                Test
              </button>
            </div>
          </fieldset>

          <details className="design-group full">
            <summary className="label">Words on stream{Object.keys(edit.words).length ? ` · ${Object.keys(edit.words).length} changed` : ""}</summary>
            <span className="faint">Empty keeps the word in the chat language. Keep marks like {"{n}"} and {"{user}"}: they become the number or the name.</span>
            {WORD_GROUPS.map(([group, re]) => {
              const keys = Object.keys(lines).filter((k) => new RegExp(`^${re}\\.`).test(k));
              if (!keys.length) return null;
              return (
                <div key={group} className="design-words">
                  <span className="design-words-head">{group}</span>
                  {keys.map((k) => (
                    <input
                      key={k}
                      className="field"
                      maxLength={120}
                      aria-label={lines[k]}
                      placeholder={lines[k]}
                      value={edit.words[k] ?? ""}
                      onChange={(e) =>
                        change((d) => {
                          if (e.target.value) d.words[k] = e.target.value;
                          else delete d.words[k];
                        })
                      }
                    />
                  ))}
                </div>
              );
            })}
          </details>

          <div className="row full" style={{ gap: 8 }}>
            <button type="submit" className="btn primary">
              Save design
            </button>
            <button type="button" className="btn" onClick={() => setEdit(null)}>
              Cancel
            </button>
            <span className="spacer" />
            {own.some((d) => d.id === edit.id) ? (
              <button
                type="button"
                className="btn danger"
                onClick={() => setDeleting(true)}
              >
                Delete
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
      {deleting && edit ? (
        <Confirm
          title={`Delete "${edit.name}"?`}
          text={inUse === edit.id ? "It is on stream now; StreamCamels' own design takes its place. This can't be undone." : "This can't be undone."}
          action="Delete"
          onCancel={() => setDeleting(false)}
          onConfirm={() => {
            setDeleting(false);
            void save({ designs: own.filter((d) => d.id !== edit.id), ...(inUse === edit.id ? { design: "streamcamels" } : {}) }, `"${edit.name}" deleted`).then((ok) => ok && setEdit(null));
          }}
        />
      ) : null}
    </section>
  );
}
