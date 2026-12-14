import { useEffect, useRef, useState } from "react";
import { api, type Shortcut, type ShortcutAction } from "../../api";
import { Toggle } from "../../components";
import { keyFromPress, keyParts, sameKey } from "../../shortcutKeys";
import { useLive } from "../../store";
import { Section } from "./parts";

/** The scene the Be right back shortcut uses when none is picked (src/core/shortcuts.ts BRB_SCENE). */
const BRB_SCENE = "Be right back";

type Need = "scene" | "audio" | "source" | null;
const ACTIONS: Array<{ group: string; items: Array<[ShortcutAction, string, Need]> }> = [
  {
    group: "Scenes",
    items: [
      ["scene", "Switch to a scene", "scene"],
      ["back", "Back to the scene before", null],
      ["brb", "Be right back on and off", "scene"],
      ["source", "Show or hide a source", "source"],
    ],
  },
  { group: "Audio", items: [["mute", "Mute or unmute an audio source", "audio"]] },
  {
    group: "Songs and alerts",
    items: [
      ["songSkip", "Skip the song", null],
      ["songPause", "Pause or play the songs", null],
      ["alertSkip", "Skip the alert on screen", null],
      ["alertPause", "Pause or play alerts", null],
      ["alertReplay", "Replay the last alert", null],
    ],
  },
  {
    group: "Stream",
    items: [
      ["record", "Start or stop recording", null],
      ["replay", "Save the replay", null],
      ["marker", "Stream marker", null],
    ],
  },
];
const NEED = new Map(ACTIONS.flatMap((g) => g.items.map(([a, , n]) => [a, n] as const)));
const GROUP = new Map(ACTIONS.flatMap((g) => g.items.map(([a]) => [a, g.group] as const)));

/** The row's words, the target in bold (the same words as Activity, src/core/shortcuts.ts shortcutName). */
function Name({ s }: { s: Shortcut }) {
  const t = <b>{s.target || "?"}</b>;
  switch (s.action) {
    case "scene":
      return <span>Switch to {t}</span>;
    case "brb":
      return (
        <span>
          <b>{s.target || BRB_SCENE}</b> on and off
        </span>
      );
    case "mute":
      return <span>Mute or unmute {t}</span>;
    case "source":
      return <span>Show or hide {t}</span>;
    default:
      return <span>{ACTIONS.flatMap((g) => g.items).find(([a]) => a === s.action)?.[1]}</span>;
  }
}

function Keys({ k }: { k: string }) {
  return (
    <span className="key-boxes">
      {keyParts(k).map((p, i) => (
        <kbd key={i}>{p}</kbd>
      ))}
    </span>
  );
}

const newId = () => Math.random().toString(36).slice(2, 12);

/**
 * Settings → Shortcuts (owner, 14 Dec 2026, approved design page): keys that work in every program while StreamCamels
 * runs, for scenes, audio, songs, alerts and the stream. None are set at the start; a press shows in Activity.
 */
export function ShortcutSettings() {
  const { settings, obs, app, notify } = useLive();
  const s = settings?.shortcuts;
  const [adding, setAdding] = useState<{ action: ShortcutAction; target: string } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  // A phone or tablet only lists them: the keys belong to the PC running StreamCamels.
  const [touch] = useState(() => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
  const listRef = useRef<Shortcut[]>([]);
  listRef.current = s?.list ?? [];

  const save = async (patch: Partial<{ on: boolean; list: Shortcut[] }>) => {
    if (!s) return;
    try {
      await api("/api/settings/shortcuts", { method: "PATCH", body: { ...s, ...patch } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const capture = (on: boolean) => void api("/api/shortcuts/capture", { method: "POST", body: { on } }).catch(() => undefined);

  // Waiting for a key: the app lets its keys go meanwhile, so even a key already in use reaches this page.
  useEffect(() => {
    if (!waiting) return;
    capture(true);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setWaiting(null);
        setProblem(null);
        return;
      }
      const r = keyFromPress(e);
      if (!r) return;
      if ("problem" in r) {
        setProblem({ id: waiting, text: r.problem });
        return;
      }
      setProblem(null);
      setWaiting(null);
      void save({ list: listRef.current.map((x) => (x.id === waiting ? { ...x, key: r.key } : x)) });
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      capture(false);
    };
    // save reads the latest list through listRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  if (!s) return null;
  const inApp = app?.inApp === true;
  const taken = new Set(app?.inApp ? (app.shortcutsTaken ?? []) : []);
  const scenes = obs?.scenes ?? [];
  const audio = (obs?.audio ?? []).map((a) => a.name);
  const sources = (obs?.sources ?? []).map((x) => x.name);
  const choices = (need: Need) => (need === "scene" ? scenes : need === "audio" ? audio : need === "source" ? sources : []);
  const firstTarget = (a: ShortcutAction) => {
    const need = NEED.get(a) ?? null;
    if (a === "brb") return scenes.includes(BRB_SCENE) ? BRB_SCENE : (scenes[0] ?? "");
    return choices(need)[0] ?? "";
  };
  const add = () => {
    if (!adding) return;
    const id = newId();
    void save({ list: [...s.list, { id, key: "", action: adding.action, target: NEED.get(adding.action) ? adding.target : "" }] }).then(() => !touch && setWaiting(id));
    setAdding(null);
  };
  const usedBy = (x: Shortcut) => (x.key ? s.list.find((o) => o.id !== x.id && sameKey(o.key, x.key)) : undefined);
  const groups = ACTIONS.map((g) => ({ group: g.group, rows: s.list.filter((x) => GROUP.get(x.action) === g.group) })).filter((g) => g.rows.length);
  const need = adding ? (NEED.get(adding.action) ?? null) : null;

  return (
    <Section id="shortcuts" title="Shortcuts" note="Keys that work in every program while StreamCamels runs. Pick keys your game never uses: F13–F24, the numpad, or Ctrl or Alt with a key.">
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <Toggle checked={s.on} onChange={(v) => void save({ on: v })} label="" />
        <span className="muted">{s.on ? "On" : "Off"}</span>
        <span className="spacer" />
        {!touch ? (
          <button type="button" className="btn small" aria-expanded={Boolean(adding)} onClick={() => setAdding(adding ? null : { action: "scene", target: firstTarget("scene") })}>
            + Add shortcut
          </button>
        ) : null}
      </div>
      {!inApp && !touch ? <div className="faint">Shortcuts work in the StreamCamels app on this PC. Set them here; they start working there.</div> : null}
      {touch ? <div className="faint">Set and change shortcuts on the PC running StreamCamels.</div> : null}
      {adding ? (
        <div className="shortcut-add row" style={{ gap: 10, flexWrap: "wrap" }}>
          <select
            className="field"
            aria-label="What the shortcut does"
            value={adding.action}
            onChange={(e) => setAdding({ action: e.target.value as ShortcutAction, target: firstTarget(e.target.value as ShortcutAction) })}
          >
            {ACTIONS.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.items.map(([a, label]) => (
                  <option key={a} value={a}>
                    {label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {need ? (
            <select
              className="field"
              aria-label={need === "scene" ? "Scene" : need === "audio" ? "Audio source" : "Source"}
              value={adding.target}
              onChange={(e) => setAdding({ ...adding, target: e.target.value })}
            >
              {choices(need).length ? null : <option value="">{obs?.connected ? "None in OBS" : "Connect OBS to pick one"}</option>}
              {choices(need).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className="btn small primary" disabled={Boolean(need) && !adding.target} onClick={add}>
            Add and set its key
          </button>
          <button type="button" className="btn small" onClick={() => setAdding(null)}>
            Cancel
          </button>
          {need === "source" ? <span className="faint">From the scene on air now; it works on the scene on air.</span> : null}
        </div>
      ) : null}
      {s.list.length ? (
        <div className={`shortcut-list${s.on ? "" : " off"}`}>
          {groups.map((g) => (
            <div key={g.group}>
              <div className="shortcut-group">{g.group}</div>
              {g.rows.map((x) => {
                const dup = usedBy(x);
                const isWaiting = waiting === x.id;
                const note =
                  problem?.id === x.id ? (
                    problem.text
                  ) : dup ? (
                    <>
                      Already used by <Name s={dup} />
                    </>
                  ) : taken.has(x.id) ? (
                    "Another program holds this key. Pick another one."
                  ) : null;
                return (
                  <div key={x.id} className="shortcut-row">
                    <Name s={x} />
                    <span className="stack" style={{ gap: 4, minWidth: 0 }}>
                      {isWaiting ? (
                        <span className="key-wait">Press a key… (Esc to cancel)</span>
                      ) : x.key ? (
                        <button type="button" className="key-btn" disabled={touch} aria-label={`Change the key for this shortcut`} onClick={() => setWaiting(x.id)}>
                          <Keys k={x.key} />
                        </button>
                      ) : (
                        <span className="faint">Not set</span>
                      )}
                      {note ? <span className="shortcut-warn">{note}</span> : null}
                    </span>
                    <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                      {touch ? null : isWaiting ? (
                        <button type="button" className="btn small" onClick={() => setWaiting(null)}>
                          Cancel
                        </button>
                      ) : x.key ? (
                        <button type="button" className="btn small" onClick={() => void save({ list: s.list.map((o) => (o.id === x.id ? { ...o, key: "" } : o)) })}>
                          Clear
                        </button>
                      ) : (
                        <>
                          <button type="button" className="btn small" onClick={() => setWaiting(x.id)}>
                            Set
                          </button>
                          <button type="button" className="btn small" onClick={() => void save({ list: s.list.filter((o) => o.id !== x.id) })}>
                            Remove
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <div className="faint">No shortcuts yet. Add one, then press the key you want for it.</div>
      )}
    </Section>
  );
}
