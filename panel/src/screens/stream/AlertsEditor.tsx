import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { Confirm, Help, Toggle } from "../../components";
import { GuideButton } from "../../guides";
import { PANEL_HELP } from "../../help";
import { useLive } from "../../store";
import type { AlertTier } from "../../overlay/tiers";
import { STREAMCAMELS, type Design } from "./DesignPanel";
import type { AlertSpot } from "./AlertPlace";
import { Scaled } from "./Scaled";
import { SoundMaker } from "./SoundMaker";

type Kind = "follow" | "sub" | "gift" | "kicks" | "raid" | "reward" | "donation";

export type { AlertTier };

/** The kinds, what their number counts (what a tier's "from" is), and the cards' own icons (overlay/common.ts ICONS). */
const KINDS: Array<{ kind: Kind; label: string; unit: string; icon: string }> = [
  { kind: "follow", label: "Follow", unit: "", icon: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" },
  { kind: "sub", label: "Sub", unit: "months", icon: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" },
  { kind: "gift", label: "Gifted subs", unit: "gifts", icon: "M4 10h16v10H4zM2 7h20v3H2zM12 7v13M12 7c-2 0-4-1-4-3s3-1 4 3c1-4 4-5 4-3s-2 3-4 3" },
  { kind: "kicks", label: "KICKs", unit: "KICKs", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8v8M10 12l4-4M10 12l4 4" },
  { kind: "raid", label: "Raid", unit: "viewers", icon: "M3 12h12M11 8l4 4-4 4M15 4h4v16h-4" },
  { kind: "reward", label: "Channel reward", unit: "points", icon: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18" },
  { kind: "donation", label: "Donation", unit: "", icon: "M2 6h20v12H2zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 10v4M18 10v4" },
];
const MOTIONS: Array<[string, string]> = [
  ["drop", "Drop"],
  ["pop", "Pop"],
  ["slide", "Slide"],
  ["fade", "Fade"],
  ["slam", "Slam"],
  ["shutter", "Shutter"],
  ["slice", "Slice"],
  ["clank", "Clank"],
  ["stamp", "Stamp"],
  ["build", "Build"],
];
const PLACES: Array<[string, string]> = [
  ["top", "Top centre"],
  ["top-left", "Top left"],
  ["top-right", "Top right"],
  ["center", "Centre"],
  ["bottom", "Bottom centre"],
  ["bottom-left", "Bottom left"],
  ["bottom-right", "Bottom right"],
];
const BUILTIN_SOUNDS: Array<[string, string]> = [
  ["follow", "Follow"],
  ["sub", "Sub"],
  ["gift", "Gifted subs"],
  ["kicks", "KICKs"],
  ["raid", "Raid"],
  ["reward", "Reward"],
  ["donation", "Donation"],
  ["donation_big", "Big donation"],
];
const SECONDS = [2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 30];
const SIZES = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6];
const VOLUMES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const MAX_TIERS = 6;
const MAX_MEDIA = 30 * 1024 * 1024;

const blank = (from = 0, big = false): AlertTier => ({
  from,
  big,
  label: null,
  title: null,
  line: null,
  motion: null,
  place: null,
  size: null,
  seconds: null,
  color: null,
  customColor: "#ffffff",
  media: null,
  sound: null,
  volume: null,
});
const label = (list: Array<[string, string]>, v: string | null | undefined) => list.find(([k]) => k === v)?.[1] ?? v ?? "";
const readFile = (file: File) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(new Error("The file could not be read"));
    r.readAsDataURL(file);
  });

/**
 * Each alert's own looks, in the design in use (owner, 14 Dec 2026: "make them as customizable as possible"): a kind's
 * first tier is how it always plays; higher tiers play from an amount and change only what they set. The preview
 * plays each change in this editor's own copy of the alerts page; Test sends it to OBS.
 */
export function AlertsEditor() {
  const { settings, notify } = useLive();
  // The streamer's own place and size (Where alerts show) come before the design's.
  const spot = (settings?.overlays as { alertSpot?: AlertSpot } | undefined)?.alertSpot;
  const o = settings?.overlays;
  const [pack, setPack] = useState<Design[]>([]);
  const [lines, setLines] = useState<Record<string, string>>({});
  const [library, setLibrary] = useState<string[]>([]);
  const [kind, setKind] = useState<Kind>("follow");
  const [tab, setTab] = useState(0);
  const [making, setMaking] = useState(false);
  const [resetting, setResetting] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const soundInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ designs: Design[] }>("/api/overlay/pack")
      .then((r) => setPack(r.designs))
      .catch(() => undefined);
    api<{ lines: Record<string, string> }>("/api/overlay/alerts")
      .then((r) => setLines(r.lines))
      .catch(() => undefined);
  }, []);
  const loadLibrary = () =>
    api<{ files: string[] }>("/api/overlay/sounds")
      .then((r) => setLibrary(r.files))
      .catch(() => undefined);
  useEffect(() => void loadLibrary(), []);

  const own = o?.designs ?? [];
  const active: Design = own.find((d) => d.id === o?.design) ?? pack.find((d) => d.id === o?.design) ?? STREAMCAMELS;
  const mine = own.some((d) => d.id === active.id);
  const bigFrom = settings?.donations.bigFrom ?? 0;
  const currency = settings?.bot.currency ?? "";
  const info = KINDS.find((k) => k.kind === kind)!;
  const unit = kind === "donation" ? currency : info.unit;

  // The tabs: the first tier, then the higher ones by amount; a donation's big one sits at Donations' big amount.
  const stored = active.alerts.kinds?.[kind] ?? [];
  const arrange = (list: AlertTier[], big = bigFrom) => {
    const at = (t: AlertTier) => (t.big ? big : t.from);
    return [list[0]!, ...list.slice(1).sort((a, b) => at(a) - at(b) || Number(a.big) - Number(b.big))];
  };
  const view = useMemo(() => {
    const rest = stored.slice(1);
    if (kind === "donation" && !rest.some((t) => t.big)) rest.push(blank(0, true));
    return arrange([stored[0] ?? blank(), ...rest]);
  }, [stored, kind, bigFrom]);
  const at = Math.min(tab, view.length - 1);
  const tier = view[at]!;
  const first = at === 0;
  const unitText = (n: number) => (kind === "donation" ? `${n.toLocaleString()} ${currency}` : `${n.toLocaleString()} ${unit}`);

  // Plays the tier in this editor's preview, in the design as it is now.
  const play = async (d: Design, k: Kind, t: AlertTier) => {
    try {
      const q = new URLSearchParams({ type: k });
      if (t.big) q.set("big", "1");
      else if (t.from > 0) q.set("amount", String(t.from));
      const sample = await api<unknown>(`/api/overlay/sample?${q.toString()}`);
      const w = frame.current?.querySelector("iframe")?.contentWindow;
      w?.postMessage({ scDesign: d }, location.origin);
      w?.postMessage({ scClear: true, scAlert: sample }, location.origin);
    } catch {
      /* the preview is a nicety */
    }
  };
  const playKey = JSON.stringify([kind, at, tier, active.id, active.look]);
  useEffect(() => {
    const t = setTimeout(() => void play(active, kind, tier), 250);
    return () => clearTimeout(t);
  }, [playKey]);

  const saveKind = async (tiers: AlertTier[] | null, done?: string) => {
    if (!mine) return;
    const kinds = { ...(active.alerts.kinds ?? {}) };
    if (tiers) kinds[kind] = tiers;
    else delete kinds[kind];
    const next: Design = { ...active, alerts: { ...active.alerts, kinds } };
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: { designs: own.map((d) => (d.id === next.id ? next : d)) } });
      if (done) notify(done);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  /** Saves a kind's tiers in order; a big tier with nothing set is left out (the big donation then looks like the others). */
  const store = (list: AlertTier[], done?: string) => {
    const empty = JSON.stringify(blank(0, true));
    const [base, ...rest] = arrange(list);
    void saveKind([base!, ...rest.map((t) => (t.big ? { ...t, from: 0 } : t)).filter((t) => !(t.big && JSON.stringify(t) === empty))], done);
  };
  /** Changes the tier on this tab; a new amount can move it among the others, and its tab follows it. */
  const update = (patch: Partial<AlertTier>) => {
    const list = view.map((t, i) => (i === at ? { ...t, ...patch } : t));
    const edited = list[at]!;
    if ("from" in patch) setTab(arrange(list).indexOf(edited));
    store(list);
  };
  const addTier = () => {
    const last = view.filter((t) => !t.big).at(-1)?.from ?? 0;
    const from = last ? last * 5 : kind === "donation" ? Math.max(1, Math.round(bigFrom / 2)) : 10;
    const added = blank(from);
    const list = [...view, added];
    setTab(arrange(list).indexOf(added));
    store(list, `Tier from ${unitText(from)} added`);
  };
  const removeTier = () => {
    if (first) return;
    store(
      view.map((t, i) => (i === at && t.big ? blank(0, true) : t)).filter((t, i) => i !== at || t.big),
      tier.big ? "The big donation looks like the others again" : "Tier removed",
    );
    setTab(0);
  };
  const setBigFrom = async (n: number) => {
    try {
      await api("/api/settings/donations", { method: "PATCH", body: { bigFrom: n } });
      setTab(arrange(view, n).indexOf(tier));
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const copyDesign = async () => {
    const copy: Design = { ...structuredClone(active), id: `own-${Date.now().toString(36)}`, name: `${active.name} copy`.slice(0, 40) };
    try {
      await api("/api/settings/overlays", { method: "PATCH", body: { designs: [...own, copy], design: copy.id } });
      notify(`"${copy.name}" made and in use: change its alerts here`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const uploadMedia = async (file: File) => {
    if (file.size > MAX_MEDIA) return notify("The file must be under 30 MB", true);
    try {
      const r = await api<{ name: string }>("/api/overlay/media", { method: "POST", body: { fileName: file.name, data: await readFile(file) } });
      update({ media: { file: r.name, place: tier.media?.place ?? "card" } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const uploadSound = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) return notify("The file must be under 5 MB", true);
    try {
      const r = await api<{ name: string }>("/api/overlay/library-sound", { method: "POST", body: { fileName: file.name, data: await readFile(file) } });
      await loadLibrary();
      update({ sound: r.name });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const listen = (sound: string | null) => {
    const src = !sound
      ? o?.sounds[tier.big ? "donation_big" : kind]
        ? `/overlay-sounds/${encodeURIComponent(o.sounds[tier.big ? "donation_big" : kind]!)}`
        : `/alert-sounds/${tier.big ? "donation_big" : kind}.mp3`
      : sound.startsWith("builtin:")
        ? `/alert-sounds/${sound.slice(8)}.mp3`
        : `/overlay-sounds/${encodeURIComponent(sound)}`;
    if (sound === "none") return;
    const a = new Audio(src);
    a.volume = tier.volume ?? o?.volume ?? 0.7;
    void a.play().catch(() => notify("That sound could not play", true));
  };

  // "Same as …": a higher tier's empty choice is the first tier's; the first tier's is the design's or the page's.
  const inherit = first ? "Design's" : "Same as first";
  const wordKey = tier.big ? "overlay.donation.big" : `overlay.${kind}.label`;
  const defaultLabel = active.words[wordKey] ?? lines[wordKey] ?? "";
  const on = o?.types[kind] ?? true;

  return (
    <section className="panel panel-pad stack" aria-label="Alerts">
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <h2 className="section-title">
          Alerts <Help entry={PANEL_HELP.alertEditor} />
        </h2>
        <span className="muted">in {active.name}</span>
        <span className="spacer" />
        <GuideButton id="alerts" />
      </div>
      {!mine ? (
        <div className="row alert-notice" style={{ gap: 10, flexWrap: "wrap" }}>
          <span className="muted">{active.name} is a built-in design and can't be changed. Copy it to make the alerts your own.</span>
          <button type="button" className="btn small" disabled={own.length >= 30} onClick={() => void copyDesign()}>
            Copy and change
          </button>
        </div>
      ) : null}
      <div className="alert-editor">
        <nav className="alert-kinds wide-only" aria-label="Alert">
          {KINDS.map((k) => {
            const n = active.alerts.kinds?.[k.kind]?.length ?? 0;
            return (
              <button
                key={k.kind}
                type="button"
                aria-pressed={kind === k.kind}
                onClick={() => {
                  setKind(k.kind);
                  setTab(0);
                  setMaking(false);
                }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path d={k.icon} />
                </svg>
                <span>{k.label}</span>
                {o && !o.types[k.kind] ? <small>off</small> : n > 1 ? <small>{n} tiers</small> : null}
              </button>
            );
          })}
        </nav>
        <div className="stack" style={{ gap: 12, minWidth: 0 }}>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <select
              className="field compact narrow-only"
              aria-label="Alert"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Kind);
                setTab(0);
              }}
            >
              {KINDS.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
            <h3 className="section-title wide-only">{info.label}</h3>
            <Toggle
              checked={on}
              onChange={(v) => void api("/api/settings/overlays", { method: "PATCH", body: { types: { ...(o?.types ?? {}), [kind]: v } } }).catch((err: Error) => notify(err.message, true))}
              label={on ? "On" : "Off"}
            />
            <span className="spacer" />
            <button
              type="button"
              className="btn small"
              disabled={!on}
              onClick={() =>
                void api("/api/overlay/test", { method: "POST", body: { type: kind, big: Boolean(tier.big), ...(tier.from > 0 && !tier.big ? { amount: tier.from } : {}) } })
                  .then(() => notify("Test sent to OBS"))
                  .catch((err: Error) => notify(err.message, true))
              }
            >
              Test in OBS
            </button>
            <button type="button" className="btn small" disabled={!mine || !stored.length} onClick={() => setResetting(true)}>
              Reset
            </button>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <div className="seg" role="group" aria-label="Tiers">
              {view.map((t, i) => (
                <button key={i} type="button" aria-pressed={i === at} onClick={() => setTab(i)}>
                  {i === 0 ? (kind === "follow" ? "Every follow" : "Any") : t.big ? `Big one · ${unitText(bigFrom)}` : `${unitText(t.from)}+`}
                </button>
              ))}
            </div>
            {kind !== "follow" ? (
              <button type="button" className="btn small" disabled={!mine || view.length >= MAX_TIERS} onClick={addTier}>
                + Add tier
              </button>
            ) : null}
            {kind !== "follow" ? <GuideButton id="tiers" label="How tiers work" /> : null}
          </div>

          <div className="alert-editor-body">
            <div ref={frame} className="alert-editor-preview">
              <Scaled src="/overlay/alerts.html?preview=1" width={1920} height={1080} title="Alert editor preview" />
            </div>

            <fieldset className="alert-fields editor-grid" disabled={!mine}>
              {!first ? (
                <label className="editor-field">
                  <span className="label">{tier.big ? "Big from (also under Donations)" : "Plays from"}</span>
                  <span className="row" style={{ gap: 6 }}>
                    <NumberField key={`${kind}-${at}-from`} value={tier.big ? bigFrom : tier.from} onSave={(n) => (tier.big ? void setBigFrom(n) : update({ from: n }))} />
                    <span className="muted">{unit}</span>
                  </span>
                </label>
              ) : null}
              <TextField key={`${kind}-${at}-label`} label="Small label" value={tier.label} placeholder={defaultLabel} max={60} onSave={(v) => update({ label: v })} />
              <TextField key={`${kind}-${at}-title`} className="wide" label="Main line" value={tier.title} placeholder="StreamCamels' own line" max={120} onSave={(v) => update({ title: v })} tokens />
              <TextField
                key={`${kind}-${at}-line`}
                className="wide"
                label="Second line"
                value={tier.line}
                placeholder="Their message, or StreamCamels' own line"
                max={200}
                onSave={(v) => update({ line: v })}
                tokens
              />

              <Choice
                label="Comes in with"
                value={tier.motion}
                inherit={`${inherit}${first ? ` (${label(MOTIONS, active.alerts.motion)})` : ""}`}
                options={MOTIONS}
                onChange={(v) => update({ motion: v })}
              />
              <Choice label="Place" value={tier.place} inherit={`${inherit}${first ? ` (${spot?.place === "free" ? "where you dragged it" : label(PLACES, spot?.place ?? active.alerts.place)})` : ""}`} options={PLACES} onChange={(v) => update({ place: v })} />
              <Choice
                label="On screen"
                value={tier.seconds === null ? null : String(tier.seconds)}
                inherit={first ? `The alert time (${o?.alertSeconds ?? 3} s${kind === "donation" && tier.big ? " + 3" : ""})` : "Same as first"}
                options={SECONDS.map((s) => [String(s), `${s} s`])}
                onChange={(v) => update({ seconds: v === null ? null : Number(v) })}
              />
              <Choice
                label="Size"
                value={tier.size === null ? null : String(tier.size)}
                inherit={`${inherit}${first ? ` (${Math.round((spot?.size ?? active.alerts.size) * 100)}%)` : ""}`}
                options={SIZES.map((s) => [String(s), `${Math.round(s * 100)}%`])}
                onChange={(v) => update({ size: v === null ? null : Number(v) })}
              />

              <div className="editor-field">
                <span className="label">Colour</span>
                <span className="row" style={{ gap: 6 }}>
                  <select className="field compact grow" aria-label="Colour" value={tier.color ?? ""} onChange={(e) => update({ color: (e.target.value || null) as AlertTier["color"] })}>
                    <option value="">{inherit}</option>
                    <option value="accent">Main colour</option>
                    <option value="money">Money colour</option>
                    <option value="custom">My colour</option>
                  </select>
                  {tier.color === "custom" ? <ColorField key={`${kind}-${at}-color`} value={tier.customColor} onSave={(c) => update({ customColor: c })} /> : null}
                </span>
              </div>

              <div className="editor-field wide">
                <span className="label">Picture or video</span>
                <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <input
                    ref={mediaInput}
                    type="file"
                    className="sr-only"
                    accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm"
                    aria-label="Picture or video for this alert"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadMedia(f);
                      e.target.value = "";
                    }}
                  />
                  <button type="button" className="btn small" onClick={() => mediaInput.current?.click()}>
                    {tier.media ? "Change" : "Upload"}
                  </button>
                  {tier.media ? (
                    <>
                      <select className="field compact" aria-label="Where it shows" value={tier.media.place} onChange={(e) => update({ media: { ...tier.media!, place: e.target.value as "card" } })}>
                        <option value="card">At the top of the card</option>
                        <option value="tile">In the tile</option>
                        <option value="screen">Over the whole screen</option>
                      </select>
                      <button type="button" className="link-btn" onClick={() => update({ media: null })}>
                        Remove
                      </button>
                    </>
                  ) : (
                    <span className="faint">{first ? "None" : "Same as first"} · png, jpg, gif, webp, mp4 or webm, under 30 MB</span>
                  )}
                </span>
              </div>

              <div className="editor-field wide">
                <span className="label">Sound</span>
                <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <select className="field compact grow" aria-label="Sound" value={tier.sound ?? ""} onChange={(e) => update({ sound: e.target.value || null })}>
                    <option value="">{first ? (o?.sounds[tier.big ? "donation_big" : kind] ? "This alert's own sound" : "StreamCamels' sound") : "Same as first"}</option>
                    <option value="none">No sound</option>
                    <optgroup label="StreamCamels' sounds">
                      {BUILTIN_SOUNDS.map(([k, l]) => (
                        <option key={k} value={`builtin:${k}`}>
                          {l}
                        </option>
                      ))}
                    </optgroup>
                    {library.length ? (
                      <optgroup label="My sounds">
                        {library.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                  <button type="button" className="btn small" onClick={() => listen(tier.sound)} disabled={tier.sound === "none"}>
                    Listen
                  </button>
                  <input
                    ref={soundInput}
                    type="file"
                    className="sr-only"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
                    aria-label="Sound for this alert"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadSound(f);
                      e.target.value = "";
                    }}
                  />
                  <button type="button" className="btn small" onClick={() => soundInput.current?.click()}>
                    Upload
                  </button>
                  <button type="button" className="btn small" aria-expanded={making} onClick={() => setMaking((m) => !m)}>
                    Make
                  </button>
                  <select
                    className="field compact"
                    aria-label="Volume"
                    value={tier.volume === null ? "" : String(tier.volume)}
                    onChange={(e) => update({ volume: e.target.value === "" ? null : Number(e.target.value) })}
                  >
                    <option value="">{first ? `Volume ${Math.round((o?.volume ?? 0.7) * 100)}%` : "Same volume"}</option>
                    {VOLUMES.map((v) => (
                      <option key={v} value={v}>
                        {Math.round(v * 100)}%
                      </option>
                    ))}
                  </select>
                </span>
              </div>
              {making ? (
                <div className="full">
                  <SoundMaker
                    type={tier.big ? "donation_big" : kind}
                    label={info.label}
                    onClose={() => setMaking(false)}
                    onUse={(name) => {
                      void loadLibrary();
                      update({ sound: name });
                    }}
                  />
                </div>
              ) : null}
              {!first ? (
                <div className="full row">
                  <span className="spacer" />
                  <button type="button" className="btn small danger" onClick={removeTier}>
                    {tier.big ? "Back to the first tier's look" : "Remove this tier"}
                  </button>
                </div>
              ) : null}
            </fieldset>
          </div>
        </div>
      </div>
      {resetting ? (
        <Confirm
          title={`Reset ${info.label}?`}
          text={`Its tiers, words, picture and sound in ${active.name} go back to the design's own. Your uploaded files stay.`}
          action="Reset"
          onCancel={() => setResetting(false)}
          onConfirm={() => {
            setResetting(false);
            setTab(0);
            void saveKind(null, `${info.label} reset`);
          }}
        />
      ) : null}
    </section>
  );
}

/** A choice where the empty option means "as before" (the first tier's, or the design's). */
function Choice({ label, value, inherit, options, onChange }: { label: string; value: string | null; inherit: string; options: Array<[string, string]>; onChange: (v: string | null) => void }) {
  return (
    <label className="editor-field">
      <span className="label">{label}</span>
      <select className="field compact" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{inherit}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Words saved when the field is left (empty: StreamCamels' own); the chips put a filled-in word where the cursor is. */
function TextField({
  label,
  value,
  placeholder,
  max,
  onSave,
  tokens,
  className = "",
}: {
  label: string;
  value: string | null;
  placeholder: string;
  max: number;
  onSave: (v: string | null) => void;
  tokens?: boolean;
  className?: string;
}) {
  const [text, setText] = useState(value ?? "");
  const input = useRef<HTMLInputElement>(null);
  const save = (v: string) => {
    const t = v.trim();
    if (t !== (value ?? "")) onSave(t || null);
  };
  const put = (tok: string) => {
    const el = input.current;
    const at = el?.selectionStart ?? text.length;
    const next = (text.slice(0, at) + tok + text.slice(el?.selectionEnd ?? at)).slice(0, max);
    setText(next);
    save(next);
  };
  return (
    <div className={`editor-field ${className}`}>
      <span className="label">{label}</span>
      <input
        ref={input}
        className="field compact"
        maxLength={max}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => save(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save(text)}
      />
      {tokens ? (
        <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>
          {["{name}", "{amount}", "{count}", "{message}"].map((t) => (
            <button key={t} type="button" className="chip mono" onMouseDown={(e) => e.preventDefault()} onClick={() => put(t)}>
              {t}
            </button>
          ))}
        </span>
      ) : null}
    </div>
  );
}

function NumberField({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const save = () => {
    const n = Number(text.replace(",", "."));
    if (Number.isFinite(n) && n >= 0 && n !== value) onSave(Math.round(n * 100) / 100);
    else setText(String(value));
  };
  return (
    <input className="field compact" inputMode="decimal" style={{ width: 110 }} value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} />
  );
}

/** A colour saved once picking stops (the picker sends every colour it passes through). */
function ColorField({ value, onSave }: { value: string; onSave: (c: string) => void }) {
  const [c, setC] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  return (
    <input
      type="color"
      aria-label="My colour"
      value={c}
      onChange={(e) => {
        const v = e.target.value;
        setC(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => onSave(v), 400);
      }}
    />
  );
}
