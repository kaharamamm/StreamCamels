import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type PaidRule, type SoundSettings } from "../api";
import { Confirm, Header, Help, LinkDialog, Toggle } from "../components";
import { cash, thousands } from "../format";
import { PANEL_HELP } from "../help";
import { useInChat } from "../lines";
import { useLive } from "../store";
import { base64, ICON, len, LinePanel, nameFrom, NowPlaying, NumberSetting, PaidWay, playedRow, Svg, type Clip, type Current, type Play, type PlayedRow } from "./clips";
import { useDraft } from "./settings/parts";

/** What CamelBot sees of Blerp: its page in OBS and the plays of the rewards marked as Blerp's. */
interface Blerp {
  obs: { connected: boolean; scene: string | null; sources: Array<{ name: string; inScene: boolean }> };
  rewards: string[];
  playsSince: number;
  sinceKind: "live" | "last" | "today";
  plays: Array<{ id: string; at: number; reward: string; username: string; status: string }>;
}

const BLERP_HOME = "https://blerp.com/dashboard";

interface Page {
  sounds: Clip[];
  current: Current;
  queue: Play[];
  history: Play[];
  player: { connected: boolean };
  settings: SoundSettings;
  paid: PaidRule;
  reward: { enabled: boolean; cost: number; onKick: boolean; error: string | null; title: string; blocked: string | null };
}

const MAX_SECONDS = 10;
const EXTENSIONS = [".mp3", ".wav", ".ogg"];
/** The clip's length, decoded in the browser (the server trusts this panel only). */
async function measure(file: File): Promise<number> {
  const ctx = new AudioContext();
  try {
    return (await ctx.decodeAudioData(await file.arrayBuffer())).duration;
  } finally {
    void ctx.close();
  }
}

/** CamelBot's own sounds: the library, what plays, the line, and how viewers play them. */
export function Sounds() {
  const { notify, changed, settings } = useLive();
  const say = useInChat();
  const tz = settings?.bot.timezone;
  const [page, setPage] = useState<Page | null>(null);
  const [find, setFind] = useState("");
  const [adding, setAdding] = useState<File | null>(null);
  const [removing, setRemoving] = useState<Clip | null>(null);
  const [dragging, setDragging] = useState(false);
  const [listening, setListening] = useState<number | null>(null);
  const [volume, setVolume] = useState<number | null>(null);
  const preview = useRef<HTMLAudioElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const rules = useDraft("sounds", ["volume", "blerpRewards"]);
  const [blerp, setBlerp] = useState<Blerp | null>(null);
  /** The Blerp link dialog: a source's name to change its link, null for a new page. */
  const [blerpLink, setBlerpLink] = useState<{ source: string | null } | null>(null);
  const [choosing, setChoosing] = useState(false);

  const load = useCallback(() => {
    api<Page>("/api/sounds")
      .then(setPage)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load, changed.sounds, changed.rewards]);
  // Whether the alerts page is open has no event of its own: look again now and then.
  useEffect(() => {
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);
  const loadBlerp = useCallback(() => {
    api<Blerp>("/api/sounds/blerp")
      .then(setBlerp)
      .catch(() => undefined);
  }, []);
  const marked = settings?.sounds.blerpRewards.join(",");
  useEffect(loadBlerp, [loadBlerp, changed.rewards, marked]);
  useEffect(() => {
    const t = setInterval(loadBlerp, 30_000);
    return () => clearInterval(t);
  }, [loadBlerp]);
  useEffect(() => setVolume(null), [page?.settings.volume]);
  useEffect(() => () => preview.current?.pause(), []);

  const post = async (path: string, done: string | null, body: Record<string, unknown> = {}) => {
    try {
      await api(path, { method: "POST", body });
      if (done) notify(done);
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!EXTENSIONS.some((e) => file.name.toLowerCase().endsWith(e))) return notify("Use an mp3, wav or ogg file.", true);
    setAdding(file);
  };

  const listen = (s: Clip) => {
    preview.current?.pause();
    if (listening === s.id) return setListening(null);
    const a = new Audio(s.url);
    a.volume = (page?.settings.volume ?? 70) / 100;
    a.onended = a.onerror = () => setListening((id) => (id === s.id ? null : id));
    preview.current = a;
    setListening(s.id);
    void a.play().catch(() => setListening(null));
  };

  const saveVolume = () => {
    if (volume === null) return;
    api("/api/settings/sounds", { method: "PATCH", body: { volume } }).catch((err: Error) => notify(err.message, true));
  };

  const list = page?.sounds ?? [];
  const shown = useMemo(() => {
    const q = find.trim().toLocaleLowerCase("tr-TR");
    return q ? list.filter((s) => s.name.toLocaleLowerCase("tr-TR").includes(q)) : list;
  }, [list, find]);
  const d = rules.draft;
  const c = page?.current ?? null;
  const played = useMemo((): PlayedRow[] => {
    const own = (page?.history ?? []).map(playedRow);
    const theirs = (blerp?.plays ?? []).map(
      (p): PlayedRow => ({ key: `b${p.id}`, at: p.at, kind: null, name: p.reward, username: p.username, via: "blerp", note: p.status === "rejected" ? "points back" : null, bad: false, detail: "" }),
    );
    return [...own, ...theirs].sort((a, b) => b.at - a.at).slice(0, 30);
  }, [page?.history, blerp?.plays]);
  const vol = volume ?? page?.settings.volume ?? 70;

  return (
    <main className="main">
      <Header title="Sounds">
        <button type="button" className="btn primary" onClick={() => fileInput.current?.click()}>
          <Svg d={ICON.plus} /> Add sound
        </button>
      </Header>
      <input
        ref={fileInput}
        type="file"
        accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
        hidden
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <NowPlaying
        kind="sound"
        c={c}
        queued={page?.queue.length ?? 0}
        playerConnected={page ? page.player.connected : null}
        idle={say("Viewers play one with !efekt and its name.")}
        vol={vol}
        onVolume={setVolume}
        onVolumeDone={saveVolume}
        onSkip={() => void post("/api/sounds/skip", "Skipped")}
        onStop={() => void post("/api/sounds/stop", "All sounds stopped")}
        onFix={() =>
          void api<{ did: string }>("/api/sounds/player/fix", { method: "POST", body: {} })
            .then((r) => {
              notify(r.did === "repaired" ? "Fixed: OBS's CamelBot alerts source had another link; it is back on CamelBot's page" : r.did === "added" ? "Done: CamelBot alerts added to this scene" : "Done: the alerts page in OBS is reloading");
              load();
            })
            .catch((err) => notify((err as Error).message, true))
        }
      />

      <div className="split">
        <div className="col-main" style={{ gap: 16 }}>
          <section className="stack" aria-label="CamelBot's sounds" style={{ gap: 10 }}>
            <div className="row" style={{ flexWrap: "wrap", gap: "8px 12px" }}>
              <h2 className="section-title">
                CamelBot's sounds <Help entry={PANEL_HELP.soundLibrary} />
              </h2>
              <span className="muted">
                viewers name one{list.length ? `; ${list.length} sound${list.length === 1 ? "" : "s"}` : ""}
              </span>
              <span className="spacer" />
              {list.length > 8 ? (
                <label className="snd-find">
                  <Svg d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" />
                  <input type="search" placeholder="Find a sound" aria-label="Find a sound" value={find} onChange={(e) => setFind(e.target.value)} />
                </label>
              ) : null}
            </div>
            <div
              className={`snd-grid${dragging ? " dragging" : ""}`}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pick(e.dataTransfer.files[0]);
              }}
            >
              {shown.map((s) => (
                <article key={s.id} className={`snd-card${s.enabled ? "" : " off"}`}>
                  <div className="row" style={{ gap: 10 }}>
                    <button type="button" className={`snd-listen${listening === s.id ? " on" : ""}`} aria-label={listening === s.id ? "Stop listening" : `Listen to ${s.name}`} onClick={() => listen(s)}>
                      {listening === s.id ? <Svg d="M7 7h10v10H7z" size={12} fill /> : <Svg d="M8 5v14l11-7z" size={13} fill />}
                    </button>
                    <span className="stack grow" style={{ gap: 0, minWidth: 0 }}>
                      <span className="snd-name" title={s.name}>
                        {s.name}
                      </span>
                      <span className="mono faint snd-meta">
                        {len(s.seconds)} · {s.plays} play{s.plays === 1 ? "" : "s"}
                      </span>
                    </span>
                    <Toggle checked={s.enabled} onChange={(on) => void post(`/api/sounds/${s.id}/enabled`, null, { on })} label="" />
                  </div>
                  <div className="row snd-actions">
                    <button type="button" className="btn tiny" disabled={!s.enabled} title="Plays it on stream now, as yours" onClick={() => void post(`/api/sounds/${s.id}/play`, `${s.name}: playing on stream`)}>
                      Play on stream
                    </button>
                    <span className="spacer" />
                    <button type="button" className="icon-btn small" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => setRemoving(s)}>
                      <Svg d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" size={13} />
                    </button>
                  </div>
                </article>
              ))}
              <button type="button" className="snd-drop" onClick={() => fileInput.current?.click()}>
                <Svg d="M12 5v14M5 12h14" size={18} />
                Drop an mp3, wav or ogg
                <span className="faint" style={{ fontSize: 11 }}>
                  up to {MAX_SECONDS} s
                </span>
              </button>
            </div>
            {page && list.length > 0 && !shown.length ? <span className="faint">No sound called “{find}”.</span> : null}
          </section>

          {page && d ? (
            <section className="panel snd-ways" aria-label="How viewers play them">
              <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "8px 12px", borderBottom: "1px solid var(--line)" }}>
                <h2 className="section-title">
                  How viewers play them <Help entry={PANEL_HELP.soundWays} />
                </h2>
                <span className="spacer" />
                {rules.dirty ? (
                  <span className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn small" onClick={rules.reset}>
                      Undo
                    </button>
                    <button type="button" className="btn small primary" onClick={() => void rules.save()}>
                      Save
                    </button>
                  </span>
                ) : null}
              </div>
              <PaidWay
                name="Channel points"
                how={`Reward “${page.reward.title}”: the viewer types the sound name`}
                state={page.reward.error ? ["Kick refused", "bad"] : !page.reward.enabled ? ["Off", "off"] : page.reward.blocked ? ["Waiting for a sound", "wait"] : ["On", "on"]}
                price={`${thousands(page.reward.cost)} pts`}
                href="#/points"
              />
              <PaidWay name="KICKs" how={say("Gift with !efekt <name> in the message")} state={page.paid.enabled ? ["On", "on"] : ["Off", "off"]} price={`${thousands(page.paid.minKicks)} KICKs`} href="#/donations" />
              <PaidWay name="Donations" how={say("Donate with !efekt <name> in the message")} state={page.paid.enabled ? ["On", "on"] : ["Off", "off"]} price={cash(page.paid.min, settings?.bot.currency)} href="#/donations" />
              <div className={`snd-way${d.subsGrant ? "" : " off"}`}>
                <Toggle checked={d.subsGrant} onChange={(v) => rules.set({ subsGrant: v })} label="" />
                <span className="snd-way-name">Subs</span>
                <span className="snd-way-how">{say("A new or gifted sub plays one free with !efekt <name>")}</span>
                <span className="snd-way-side">
                  <input className="field mono snd-num" type="number" min={1} max={60} aria-label="Minutes to use it" value={d.subGrantMinutes} onChange={(e) => rules.set({ subGrantMinutes: Number(e.target.value) })} />
                  <span className="muted">min to use</span>
                </span>
              </div>
              <div className={`snd-way${d.everyone ? "" : " off"}`}>
                <Toggle checked={d.everyone} onChange={(v) => rules.set({ everyone: v })} label="" />
                <span className="snd-way-name">Everyone</span>
                <span className="snd-way-how">{say("Free with !efekt <name>, for anyone in chat")}</span>
                <span className="snd-way-side muted">cooldowns apply</span>
              </div>
              <div className="snd-way-foot">
                <span>
                  You and mods: <b>always</b>, with {say("!efekt")}
                </span>
                <span>
                  Sounds and videos: <b>one line, one at a time</b>
                </span>
                <NumberSetting label="Same viewer again after" unit="s" value={d.viewerCooldown} min={0} max={3600} onChange={(v) => rules.set({ viewerCooldown: v })} />
                <NumberSetting label="Same sound again after" unit="s" value={d.soundCooldown} min={0} max={3600} onChange={(v) => rules.set({ soundCooldown: v })} />
                <NumberSetting label="Free plays wait while fewer than" unit="in line" value={d.queueMax} min={1} max={50} onChange={(v) => rules.set({ queueMax: v })} />
              </div>
            </section>
          ) : null}
        </div>

        <div className="col-side">
          <LinePanel queue={page?.queue ?? null} played={played} tz={tz} empty="No sounds played yet." onRemove={(q: Play) => void post(`/api/sounds/queue/${q.id}/remove`, "Taken out of the line")} />
          <BlerpBox
            b={blerp}
            onReload={(source) => {
              const inScene = blerp?.obs.sources.find((x) => x.name === source)?.inScene;
              void post("/api/sounds/blerp/obs", inScene ? `${source} reloaded in OBS` : `${source} added to this scene`, { source }).then(loadBlerp);
            }}
            onLink={(source) => setBlerpLink({ source })}
            onChoose={() => setChoosing(true)}
          />
        </div>
      </div>

      {adding ? (
        <AddDialog
          file={adding}
          volume={vol}
          onClose={() => setAdding(null)}
          onAdded={(name) => {
            setAdding(null);
            notify(say(`${name} added: viewers play it with !efekt ${name}`));
            load();
          }}
        />
      ) : null}
      {blerpLink ? (
        <BlerpLinkDialog
          source={blerpLink.source}
          onClose={() => setBlerpLink(null)}
          onDone={(did) => {
            setBlerpLink(null);
            notify(did === "changed" ? "Link changed: OBS reloaded the page" : "Added to OBS. Check it with Test Audio in Blerp's dashboard (Browser Source).");
            loadBlerp();
          }}
        />
      ) : null}
      {choosing ? <BlerpRewardsDialog chosen={settings?.sounds.blerpRewards ?? []} onClose={() => setChoosing(false)} /> : null}
      {removing ? (
        <Confirm
          title={`Delete ${removing.name}?`}
          text="The sound file is deleted from this PC. Plays of it still waiting are taken out (paid ones get their points back)."
          action="Delete"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const s = removing;
            setRemoving(null);
            void post(`/api/sounds/${s.id}/remove`, `${s.name} deleted`);
          }}
        />
      ) : null}
    </main>
  );
}

function AddDialog({ file, volume, onClose, onAdded }: { file: File; volume: number; onClose: () => void; onAdded: (name: string) => void }) {
  const say = useInChat();
  const [name, setName] = useState(() => nameFrom(file.name));
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(
    () => () => {
      audio.current?.pause();
      URL.revokeObjectURL(url);
    },
    [url],
  );
  useEffect(() => {
    measure(file).then(setSeconds, () => setError("This file could not be read as sound."));
  }, [file]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tooLong = seconds !== null && seconds > MAX_SECONDS + 0.4;
  const nameOk = /^[\p{L}\p{N} ]{2,24}$/u.test(name.trim());
  const listen = () => {
    if (playing) {
      audio.current?.pause();
      return setPlaying(false);
    }
    const a = new Audio(url);
    a.volume = volume / 100;
    a.onended = () => setPlaying(false);
    audio.current = a;
    setPlaying(true);
    void a.play().catch(() => setPlaying(false));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/sounds/upload", { method: "POST", body: { name: name.trim(), fileName: file.name, data: await base64(file), seconds } });
      onAdded(name.trim());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        aria-label="Add a sound"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>Add a sound</h2>
        <div className="snd-file">
          <button type="button" className={`snd-listen${playing ? " on" : ""}`} aria-label={playing ? "Stop" : "Listen"} disabled={seconds === null} onClick={listen}>
            {playing ? <Svg d="M7 7h10v10H7z" size={12} fill /> : <Svg d="M8 5v14l11-7z" size={13} fill />}
          </button>
          <span className="stack" style={{ gap: 0, minWidth: 0 }}>
            <span className="snd-name" title={file.name}>
              {file.name}
            </span>
            <span className={`mono ${tooLong ? "c-warn" : "faint"}`} style={{ fontSize: 12 }}>
              {seconds === null ? (error ? "" : "reading…") : `${len(seconds)}${tooLong ? ` · sounds can be up to ${MAX_SECONDS} s` : ""}`}
            </span>
          </span>
        </div>
        <label>
          <span className="label">Name viewers type</span>
          <input className="field" maxLength={24} value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <span className="faint" style={{ fontSize: 12 }}>
          {nameOk ? say(`Viewers play it with !efekt ${name.trim()}`) : "2 to 24 letters, numbers and spaces."}
        </span>
        {error ? <span className="c-warn">{error}</span> : null}
        {tooLong ? <span className="c-warn">Trim it to {MAX_SECONDS} seconds or less, then add it.</span> : null}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || seconds === null || tooLong || !nameOk}>
            {busy ? "Adding…" : "Add sound"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Blerp next to CamelBot's own board: its pages in OBS, its Kick rewards, and what only blerp.com has. */
function BlerpBox({ b, onReload, onLink, onChoose }: { b: Blerp | null; onReload: (source: string) => void; onLink: (source: string | null) => void; onChoose: () => void }) {
  if (!b) return null;
  const o = b.obs;
  const when = b.sinceKind === "live" ? "this stream" : b.sinceKind === "last" ? "last stream" : "today";
  return (
    <section className="panel" aria-label="Blerp">
      <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
        <h2 className="section-title">
          Blerp <Help entry={PANEL_HELP.soundBlerp} />
        </h2>
        <span className="spacer" />
        <a href={BLERP_HOME} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
          Open Blerp
        </a>
      </div>
      {!o.connected ? (
        <div className="blerp-row">
          <span className="dot off" />
          <span className="blerp-text">
            <span>Blerp in OBS</span>
            <span className="blerp-sub">OBS is not connected</span>
          </span>
        </div>
      ) : !o.sources.length ? (
        <div className="blerp-row">
          <span className="dot off" />
          <span className="blerp-text">
            <span>Blerp in OBS</span>
            <span className="blerp-sub">not in OBS yet</span>
          </span>
          <button type="button" className="btn tiny" onClick={() => onLink(null)}>
            Add to OBS
          </button>
        </div>
      ) : (
        o.sources.map((src) => (
          <div key={src.name} className="blerp-row">
            <span className={`dot ${src.inScene ? "" : "wait"}`} />
            <span className="blerp-text">
              <span className="blerp-name" title={src.name}>
                {src.name}
              </span>
              <span className="blerp-sub">{src.inScene ? `in ${o.scene ?? "this scene"}` : "in OBS, not in this scene"}</span>
            </span>
            <span className="row" style={{ gap: 6 }}>
              <button type="button" className="btn tiny" title="Paste a new link from Blerp" onClick={() => onLink(src.name)}>
                Change link
              </button>
              <button type="button" className="btn tiny" onClick={() => onReload(src.name)}>
                {src.inScene ? "Reload" : "Add here"}
              </button>
            </span>
          </div>
        ))
      )}
      {o.connected && o.sources.length ? (
        <div className="blerp-add">
          <button type="button" className="btn tiny" onClick={() => onLink(null)}>
            + Add another Blerp page
          </button>
        </div>
      ) : null}
      <div className="blerp-row">
        <span className={`dot ${b.rewards.length ? "" : "off"}`} />
        <span className="blerp-text">
          <span>Blerp's Kick rewards</span>
          <span className="blerp-sub">{b.rewards.length ? `${b.rewards.length} marked` : "none marked"}</span>
        </span>
        <button type="button" className="btn tiny" onClick={onChoose}>
          Choose
        </button>
      </div>
      <div className="blerp-row">
        <span className={`dot ${b.playsSince ? "" : "off"}`} />
        <span className="blerp-text">
          <span>Blerp plays {when}</span>
          <span className="blerp-sub">{b.rewards.length ? `${b.playsSince} with Kick points` : "shown once its rewards are marked"}</span>
        </span>
      </div>
      <div className="blerp-row">
        <span className="dot off" />
        <span className="blerp-text">
          <span>Beets plays, line and sound board</span>
          <span className="blerp-sub">only on blerp.com</span>
        </span>
      </div>
    </section>
  );
}

function useEscape(onClose: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

/** A Blerp page's link: changed for one already in OBS, or a new page (with its name) added to the current scene. */
function BlerpLinkDialog({ source, onClose, onDone }: { source: string | null; onClose: () => void; onDone: (did: string) => void }) {
  const [name, setName] = useState("Blerp");
  const where = (
    <>
      In{" "}
      <a href={BLERP_HOME} target="_blank" rel="noreferrer">
        Blerp's dashboard
      </a>
      , open Browser Source, choose Copy Link, and paste it here.{source ? " OBS gets the new link at once." : " It goes into the current scene."}
    </>
  );
  return (
    <LinkDialog
      title={source ? `Blerp link · ${source}` : "Add a Blerp page to OBS"}
      label="Blerp browser source link"
      hint={where}
      load={source ? () => api<{ raw: { url?: unknown } }>(`/api/obs/input?name=${encodeURIComponent(source)}`).then((d) => (typeof d.raw.url === "string" ? d.raw.url : null)) : undefined}
      extra={
        source ? null : (
          <label>
            <span className="label">Name in OBS</span>
            <input className="field" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Blerp Fullscreen" />
          </label>
        )
      }
      save={async (url) => {
        const res = await api<{ did: string }>("/api/sounds/blerp/obs", { method: "POST", body: source ? { source, url } : { url, name: name.trim() } });
        onDone(res.did);
      }}
      onClose={onClose}
    />
  );
}

interface KickReward {
  id: string | null;
  title: string;
  cost: number;
  key: string | null;
  leftover: boolean;
}

/** Kick does not say which app made a reward: the King marks Blerp's among those CamelBot did not make. */
function BlerpRewardsDialog({ chosen, onClose }: { chosen: string[]; onClose: () => void }) {
  const { notify } = useLive();
  const [list, setList] = useState<KickReward[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<string>>(() => new Set(chosen));
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  useEffect(() => {
    api<KickReward[]>("/api/rewards/kick").then(
      (all) => setList(all.filter((r) => r.id && !r.key && !r.leftover)),
      (err: Error) => setError(err.message),
    );
  }, []);
  const save = async () => {
    setBusy(true);
    try {
      // Only rewards still on Kick are kept.
      const ids = (list ?? []).flatMap((r) => (r.id && pick.has(r.id) ? [r.id] : []));
      await api("/api/settings/sounds", { method: "PATCH", body: { blerpRewards: ids } });
      notify(ids.length ? `${ids.length} reward${ids.length === 1 ? "" : "s"} marked as Blerp's` : "No reward marked as Blerp's");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        aria-label="Blerp's Kick rewards"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>Blerp's Kick rewards</h2>
        <span className="muted">Kick does not say which app made a reward. Switch on Blerp's, and their plays show under Played.</span>
        {list === null && !error ? <span className="faint">Reading the rewards on Kick…</span> : null}
        {list && !list.length ? (
          <span className="faint">Only CamelBot's rewards are on Kick. Make sound rewards in Blerp's dashboard (Channel Points), then mark them here.</span>
        ) : null}
        {list?.length ? (
          <div className="blerp-pick">
            {list.map((r) => (
              <div key={r.id} className="blerp-pick-row">
                <span className="grow">{r.title}</span>
                <span className="mono c-amber">{thousands(r.cost)} pts</span>
                <Toggle
                  checked={pick.has(r.id as string)}
                  onChange={(on) =>
                    setPick((p) => {
                      const n = new Set(p);
                      if (on) n.add(r.id as string);
                      else n.delete(r.id as string);
                      return n;
                    })
                  }
                  label=""
                />
              </div>
            ))}
          </div>
        ) : null}
        {error ? <span className="c-warn">{error}</span> : null}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !list}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
