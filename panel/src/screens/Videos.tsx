import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type PaidRule, type ShareSettings, type VideoSettings } from "../api";
import { Confirm, Header, Help, Toggle } from "../components";
import { cash, compact, thousands } from "../format";
import { PANEL_HELP } from "../help";
import { useLive } from "../store";
import { base64, ICON, LinePanel, nameFrom, NowPlaying, PaidWay, playedRow, Svg, VIA, type Clip, type Current, type Play } from "./clips";
import { useDraft } from "./settings/parts";

interface RewardState {
  enabled: boolean;
  cost: number;
  onKick: boolean;
  error: string | null;
  title: string;
  blocked: string | null;
}

interface Page {
  videos: Clip[];
  current: Current;
  queue: Play[];
  history: Play[];
  player: { connected: boolean };
  settings: VideoSettings;
  /** The sounds' cooldowns and line length: one line for both. */
  line: { viewerCooldown: number; soundCooldown: number; queueMax: number };
  paid: PaidRule;
  reward: RewardState;
  /** Shared links waiting for the King's Approve, oldest first. */
  waiting: Play[];
  share: ShareSettings & { paid: PaidRule; reward: RewardState };
}

/** Blerp's pages in OBS (from the Sounds screen's Blerp box). */
interface BlerpPages {
  obs: { connected: boolean; scene: string | null; sources: Array<{ name: string; inScene: boolean }> };
}

const MAX_SECONDS = 15;
const MAX_MB = 40;
const EXTENSIONS = [".mp4", ".webm"];

/** 11.4 → "0:11". */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const ago = (s: number) => (s >= 120 && s % 60 === 0 ? `${s / 60} min` : `${s} s`);

/** The clip's length, read by the browser (the server trusts this panel only). */
function measure(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => (Number.isFinite(v.duration) ? resolve(v.duration) : reject(new Error("no length")));
    v.onerror = () => reject(new Error("not a video"));
    v.src = url;
  });
}

/** CamelBot's own videos: the library, what plays, the line (shared with the sounds), and how viewers play them. */
export function Videos() {
  const { notify, changed, settings } = useLive();
  const tz = settings?.bot.timezone;
  const [page, setPage] = useState<Page | null>(null);
  const [blerp, setBlerp] = useState<BlerpPages | null>(null);
  const [find, setFind] = useState("");
  const [adding, setAdding] = useState<File | null>(null);
  const [removing, setRemoving] = useState<Clip | null>(null);
  const [dragging, setDragging] = useState(false);
  const [watching, setWatching] = useState<number | null>(null);
  const [volume, setVolume] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const rules = useDraft("videos", ["volume"]);
  const shareRules = useDraft("share");
  const [preview, setPreview] = useState<Play | null>(null);

  const load = useCallback(() => {
    api<Page>("/api/videos")
      .then(setPage)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load, changed.sounds, changed.rewards]);
  // Whether the alerts page is open has no event of its own: look again now and then.
  useEffect(() => {
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    api<BlerpPages>("/api/sounds/blerp")
      .then(setBlerp)
      .catch(() => undefined);
  }, []);
  useEffect(() => setVolume(null), [page?.settings.volume]);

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

  /** Media share on or off: the "Video paylaş" reward and the donations rule together (each can also change on its own screen). */
  const setShareOn = async (on: boolean) => {
    if (!settings) return;
    try {
      await api("/api/settings/rewards", { method: "PATCH", body: { share: { ...settings.rewards.share, enabled: on } } });
      await api("/api/settings/donations", { method: "PATCH", body: { share: { ...settings.donations.share, enabled: on } } });
      notify(on ? "Media share is on: viewers can send YouTube links" : "Media share is off");
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const approve = async (p: Play) => {
    setPreview(null);
    try {
      const r = await api<{ position: number }>(`/api/share/${p.id}/approve`, { method: "POST", body: {} });
      notify(`Approved: ${r.position === 0 ? "playing now" : r.position === 1 ? "it plays next" : `it plays after ${r.position} more`}`);
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const reject = (p: Play) => {
    setPreview(null);
    void post(`/api/share/${p.id}/reject`, p.source === "points" ? `Rejected: ${p.username} gets the points back` : "Rejected: marked not played");
  };

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!EXTENSIONS.some((e) => file.name.toLowerCase().endsWith(e))) return notify("Use an mp4 or webm file.", true);
    if (file.size > MAX_MB * 1024 * 1024) return notify(`The file must be under ${MAX_MB} MB.`, true);
    setAdding(file);
  };

  const saveVolume = () => {
    if (volume === null) return;
    api("/api/settings/videos", { method: "PATCH", body: { volume } }).catch((err: Error) => notify(err.message, true));
  };

  const list = page?.videos ?? [];
  const shown = useMemo(() => {
    const q = find.trim().toLocaleLowerCase("tr-TR");
    return q ? list.filter((s) => s.name.toLocaleLowerCase("tr-TR").includes(q)) : list;
  }, [list, find]);
  const played = useMemo(() => (page?.history ?? []).map(playedRow), [page?.history]);
  const d = rules.draft;
  const sd = shareRules.draft;
  const vol = volume ?? page?.settings.volume ?? 60;
  const shareOn = page ? page.share.reward.enabled || page.share.paid.enabled : false;
  // Blerp's video share is its full-screen page; any Blerp page when none is named that way.
  const allBlerp = blerp?.obs.sources ?? [];
  const fullBlerp = allBlerp.filter((p) => /full|video|tam ekran/i.test(p.name));
  const blerpPages = fullBlerp.length ? fullBlerp : allBlerp;

  return (
    <main className="main">
      <Header title="Videos">
        <button type="button" className="btn primary" onClick={() => fileInput.current?.click()}>
          <Svg d={ICON.plus} /> Add video
        </button>
      </Header>
      <input
        ref={fileInput}
        type="file"
        accept=".mp4,.webm,video/mp4,video/webm"
        hidden
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <NowPlaying
        kind="video"
        c={page?.current ?? null}
        queued={page?.queue.length ?? 0}
        playerConnected={page ? page.player.connected : null}
        idle="Viewers play one with !video and its name. It fills the screen; alerts still show on top."
        vol={vol}
        onVolume={setVolume}
        onVolumeDone={saveVolume}
        onSkip={() => void post("/api/sounds/skip", "Skipped")}
        onStop={() => void post("/api/sounds/stop", "All sounds and videos stopped")}
        onFix={() =>
          void api<{ did: string }>("/api/sounds/player/fix", { method: "POST", body: {} })
            .then((r) => {
              notify(
                r.did === "repaired"
                  ? "Fixed: OBS's CamelBot alerts source had another link; it is back on CamelBot's page"
                  : r.did === "added"
                    ? "Done: CamelBot alerts added to this scene"
                    : "Done: the alerts page in OBS is reloading",
              );
              load();
            })
            .catch((err) => notify((err as Error).message, true))
        }
      />

      {/* Narrow screens: waiting links come first, not below the whole page (the side column drops under it there). */}
      {page && (shareOn || page.waiting.length > 0) ? <WaitingPanel className="wait-narrow" items={page.waiting} onApprove={(p) => void approve(p)} onPreview={setPreview} onReject={reject} /> : null}

      <div className="split">
        <div className="col-main" style={{ gap: 16 }}>
          <section className="stack" aria-label="CamelBot's videos" style={{ gap: 10 }}>
            <div className="row" style={{ flexWrap: "wrap", gap: "8px 12px" }}>
              <h2 className="section-title">
                CamelBot's videos <Help entry={PANEL_HELP.videoLibrary} />
              </h2>
              <span className="muted">
                viewers name one
                {list.length ? `; ${list.length} video${list.length === 1 ? "" : "s"}` : ""}
              </span>
              <span className="spacer" />
              {list.length > 6 ? (
                <label className="snd-find">
                  <Svg d={ICON.find} />
                  <input type="search" placeholder="Find a video" aria-label="Find a video" value={find} onChange={(e) => setFind(e.target.value)} />
                </label>
              ) : null}
            </div>
            <div
              className={`snd-grid vid-grid${dragging ? " dragging" : ""}`}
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
              {shown.map((v) => (
                <VideoCard
                  key={v.id}
                  v={v}
                  watching={watching === v.id}
                  volume={vol}
                  onWatch={(on) => setWatching(on ? v.id : null)}
                  onToggle={(on) => void post(`/api/sounds/${v.id}/enabled`, null, { on })}
                  onPlay={() => void post(`/api/sounds/${v.id}/play`, `${v.name}: playing on stream`)}
                  onDelete={() => setRemoving(v)}
                />
              ))}
              <button type="button" className="snd-drop vid-drop" onClick={() => fileInput.current?.click()}>
                <Svg d={ICON.plus} size={18} />
                Drop an mp4 or webm
                <span className="faint" style={{ fontSize: 11 }}>
                  up to {MAX_SECONDS} s · plays full screen
                </span>
              </button>
            </div>
            {page && list.length > 0 && !shown.length ? <span className="faint">No video called “{find}”.</span> : null}
          </section>

          {page && d ? (
            <section className="panel snd-ways" aria-label="How viewers play them">
              <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "8px 12px", borderBottom: "1px solid var(--line)" }}>
                <h2 className="section-title">
                  How viewers play them <Help entry={PANEL_HELP.videoWays} />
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
                how={`Reward “${page.reward.title}”: the viewer types the video name`}
                state={page.reward.error ? ["Kick refused", "bad"] : !page.reward.enabled ? ["Off", "off"] : page.reward.blocked ? ["Waiting for a video", "wait"] : ["On", "on"]}
                price={`${thousands(page.reward.cost)} pts`}
                href="#/points"
              />
              <PaidWay
                name="KICKs"
                how="Gift with !video <name> in the message"
                state={page.paid.enabled ? ["On", "on"] : ["Off", "off"]}
                price={`${thousands(page.paid.minKicks)} KICKs`}
                href="#/donations"
              />
              <PaidWay
                name="Donations"
                how="Donate with !video <name> in the message"
                state={page.paid.enabled ? ["On", "on"] : ["Off", "off"]}
                price={cash(page.paid.min, settings?.bot.currency)}
                href="#/donations"
              />
              <div className={`snd-way${d.subsGrant ? "" : " off"}`}>
                <Toggle checked={d.subsGrant} onChange={(v) => rules.set({ subsGrant: v })} label="" />
                <span className="snd-way-name">Subs</span>
                <span className="snd-way-how">A new or gifted sub plays one free with !video &lt;name&gt;</span>
                <span className="snd-way-side">
                  <input
                    className="field mono snd-num"
                    type="number"
                    min={1}
                    max={60}
                    aria-label="Minutes to use it"
                    value={d.subGrantMinutes}
                    onChange={(e) => rules.set({ subGrantMinutes: Number(e.target.value) })}
                  />
                  <span className="muted">min to use</span>
                </span>
              </div>
              <div className={`snd-way${d.everyone ? "" : " off"}`}>
                <Toggle checked={d.everyone} onChange={(v) => rules.set({ everyone: v })} label="" />
                <span className="snd-way-name">Everyone</span>
                <span className="snd-way-how">Free with !video &lt;name&gt;, for anyone in chat</span>
                <span className="snd-way-side muted">cooldowns apply</span>
              </div>
              <div className="snd-way-foot">
                <span>
                  You and mods: <b>always</b>, with !video
                </span>
                <span>
                  Sounds and videos: <b>one line, one at a time</b>
                </span>
                <span>
                  Same viewer again after <b>{ago(page.line.viewerCooldown)}</b> ·{" "}
                  <a href="#/sounds" style={{ fontSize: 12 }}>
                    change on Sounds
                  </a>
                </span>
              </div>
            </section>
          ) : null}

          {page && sd ? (
            <section className="panel" aria-label="Media share">
              <div className="panel-pad row" style={{ flexWrap: "wrap", gap: "8px 12px", borderBottom: "1px solid var(--line)" }}>
                <Toggle checked={shareOn} onChange={(v) => void setShareOn(v)} label="" />
                <h2 className="section-title">
                  Media share <Help entry={PANEL_HELP.mediaShare} />
                </h2>
                <span className="muted">viewers send a link; it plays only after you approve it</span>
                <span className="spacer" />
                {shareRules.dirty ? (
                  <span className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn small" onClick={shareRules.reset}>
                      Undo
                    </button>
                    <button type="button" className="btn small primary" onClick={() => void shareRules.save()}>
                      Save
                    </button>
                  </span>
                ) : null}
              </div>
              <div className={`ms-grid${shareOn ? "" : " off"}`}>
                <div className="ms-cell">
                  <span className="tile-label">Links from</span>
                  <span className="ms-chips">
                    <span className="ms-site">
                      <Svg d={ICON.check} size={12} />
                      YouTube
                    </span>
                    <span className="ms-site no" title="Kick's API has no clips, so CamelBot cannot play them. A viewer who sends one is asked for a YouTube link.">
                      <Svg d={ICON.close} size={12} />
                      Kick clips
                    </span>
                  </span>
                </div>
                <div className="ms-cell">
                  <span className="tile-label">Longest</span>
                  <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    <input
                      className="field mono snd-num"
                      type="number"
                      min={10}
                      max={180}
                      aria-label="Longest play, in seconds"
                      value={sd.maxSeconds}
                      onChange={(e) => shareRules.set({ maxSeconds: Number(e.target.value) })}
                    />
                    <span className="muted">s · longer ones play their first {sd.maxSeconds} s</span>
                  </span>
                </div>
                <div className="ms-cell">
                  <span className="tile-label">Price</span>
                  <span className="ms-chips">
                    <a
                      className={`via points${page.share.reward.enabled ? "" : " off"}`}
                      href="#/points"
                      title={page.share.reward.enabled ? "Channel points (change on Channel points)" : "Channel points: off"}
                    >
                      {thousands(page.share.reward.cost)} pts
                    </a>
                    <a className={`via kicks${page.share.paid.enabled ? "" : " off"}`} href="#/donations" title={page.share.paid.enabled ? "KICKs (change on Donations)" : "KICKs: off"}>
                      {thousands(page.share.paid.minKicks)} KICKs
                    </a>
                    <a className={`via donation${page.share.paid.enabled ? "" : " off"}`} href="#/donations" title={page.share.paid.enabled ? "Donations (change on Donations)" : "Donations: off"}>
                      {cash(page.share.paid.min, settings?.bot.currency)}
                    </a>
                  </span>
                </div>
                <div className="ms-cell">
                  <span className="tile-label">How</span>
                  <span style={{ color: "var(--text-2)" }}>Reward “{page.share.reward.title}” with the link, or the link in a KICKs gift or donation message</span>
                </div>
              </div>
              {page.share.reward.error ? <div className="panel-pad c-red">Kick refused the reward: {page.share.reward.error}</div> : null}
            </section>
          ) : null}
        </div>

        <div className="col-side">
          {page && (shareOn || page.waiting.length > 0) ? <WaitingPanel className="wait-wide" items={page.waiting} onApprove={(p) => void approve(p)} onPreview={setPreview} onReject={reject} /> : null}
          <LinePanel queue={page?.queue ?? null} played={played} tz={tz} empty="Nothing played yet." onRemove={(q) => void post(`/api/sounds/queue/${q.id}/remove`, "Taken out of the line")} />
          <section className="panel" aria-label="Blerp's video share">
            <div className="blerp-row">
              <span className={`dot ${blerpPages.some((p) => p.inScene) ? "" : "off"}`} />
              <span className="blerp-text">
                <span>Blerp's video share</span>
                <span className="blerp-sub">
                  {!blerp
                    ? "…"
                    : !blerp.obs.connected
                      ? "OBS is not connected"
                      : blerpPages.length
                        ? `${blerpPages.map((p) => p.name).join(", ")} · plays through Blerp's own page`
                        : "Blerp's full-screen page is not in OBS"}
                </span>
              </span>
              <a className="btn tiny" href="#/sounds">
                Sounds → Blerp
              </a>
            </div>
          </section>
        </div>
      </div>

      {adding ? (
        <AddDialog
          file={adding}
          volume={vol}
          onClose={() => setAdding(null)}
          onAdded={(name) => {
            setAdding(null);
            notify(`${name} added: viewers play it with !video ${name}`);
            load();
          }}
        />
      ) : null}
      {preview?.link ? <PreviewDialog p={preview} onClose={() => setPreview(null)} onApprove={() => void approve(preview)} onReject={() => reject(preview)} /> : null}
      {removing ? (
        <Confirm
          title={`Delete ${removing.name}?`}
          text="The video file is deleted from this PC. Plays of it still waiting are taken out (paid ones get their points back)."
          action="Delete"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const v = removing;
            setRemoving(null);
            void post(`/api/sounds/${v.id}/remove`, `${v.name} deleted`);
          }}
        />
      ) : null}
    </main>
  );
}

/** Shared links waiting for the King: what it is, who sent it and how, what will play; Approve, Preview, Reject. */
function WaitingPanel({ items, className, onApprove, onPreview, onReject }: { items: Play[]; className: string; onApprove: (p: Play) => void; onPreview: (p: Play) => void; onReject: (p: Play) => void }) {
  return (
    <section className={`panel wait-panel ${className}`} aria-label="Waiting for you">
      <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
        <h2 className="section-title">Waiting for you</h2>
        {items.length ? <span className="count-badge amber">{items.length}</span> : null}
        <span className="spacer" />
        <span className="muted" style={{ fontSize: 12 }}>
          media share
        </span>
      </div>
      {items.map((p) => {
        const l = p.link;
        if (!l) return null;
        const len = p.length ?? 0;
        const note: [string, boolean] | null =
          p.start > 0 ? [`plays ${clock(p.start)} to ${clock(p.start + len)}, as linked`, false] : l.full > len + 0.5 ? [`longer than ${len} s: plays the first ${len} s`, true] : null;
        return (
          <div key={p.id} className="wait-item">
            <div className="wait-top">
              <button type="button" className="vid-thumb wait-thumb" aria-label={`Preview ${p.name}`} onClick={() => onPreview(p)}>
                <img src={`https://i.ytimg.com/vi/${l.videoId}/mqdefault.jpg`} alt="" loading="lazy" />
                <span className="vid-play" aria-hidden="true">
                  <Svg d={ICON.play} size={14} fill />
                </span>
                <span className="vid-len mono">{clock(l.full)}</span>
              </button>
              <span className="wait-text">
                <span className="wait-title" title={p.name}>
                  {p.name}
                </span>
                <span className="wait-meta">
                  <span className="via youtube">YouTube</span>
                  <span className="trim">
                    {l.channel}
                    {l.views !== null ? ` · ${compact(l.views)} views` : ""}
                  </span>
                </span>
                <span className="wait-meta">
                  <span className="c-blue trim">{p.username}</span>
                  {/* KICKs and donations show what was paid, in their way's colour. */}
                  <span className={`via ${p.source}`} title={p.source === "kicks" ? "Paid with KICKs" : p.source === "donation" ? "Paid with a donation" : undefined}>
                    {l.paid && p.source !== "points" ? l.paid : VIA[p.source]}
                  </span>
                </span>
                {note ? <span className={`wait-note${note[1] ? " warn" : ""}`}>{note[0]}</span> : null}
              </span>
            </div>
            <div className="wait-actions">
              <button type="button" className="btn small primary" onClick={() => onApprove(p)}>
                Approve
              </button>
              <button type="button" className="btn small" onClick={() => onPreview(p)}>
                Preview
              </button>
              <button type="button" className="btn small danger-outline" onClick={() => onReject(p)}>
                Reject
              </button>
            </div>
          </div>
        );
      })}
      {!items.length ? <div className="panel-pad faint">No links waiting.</div> : null}
      <div className="wait-foot">Rejected: channel points go back. KICKs and donations can't be paid back; they stay thanked and are marked not played.</div>
    </section>
  );
}

/** A shared link, watched here before it goes on stream (YouTube's privacy-enhanced player, the part that would play). */
function PreviewDialog({ p, onClose, onApprove, onReject }: { p: Play; onClose: () => void; onApprove: () => void; onReject: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const l = p.link!;
  const end = p.start + (p.length ?? 0);
  const src = `https://www.youtube-nocookie.com/embed/${l.videoId}?autoplay=1&rel=0&start=${Math.floor(p.start)}&end=${Math.ceil(end)}`;
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" role="dialog" aria-label={`Preview ${p.name}`}>
        <h2>{p.name}</h2>
        <iframe className="share-preview" src={src} title={p.name} allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" />
        <span className="faint" style={{ fontSize: 12 }}>
          {l.channel} · from <span className="c-blue">{p.username}</span> · on stream it plays {clock(p.start)} to {clock(end)}
        </span>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn danger-outline" onClick={onReject}>
            Reject
          </button>
          <button type="button" className="btn primary" onClick={onApprove}>
            Approve
          </button>
        </div>
      </div>
    </div>
  );
}

/** One video: its first frame (click to watch it here, with sound), length, plays, on/off, Play on stream, Delete. */
function VideoCard({
  v,
  watching,
  volume,
  onWatch,
  onToggle,
  onPlay,
  onDelete,
}: {
  v: Clip;
  watching: boolean;
  volume: number;
  onWatch: (on: boolean) => void;
  onToggle: (on: boolean) => void;
  onPlay: () => void;
  onDelete: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (watching) {
      el.currentTime = 0;
      el.volume = volume / 100;
      el.muted = false;
      void el.play().catch(() => onWatch(false));
    } else {
      el.pause();
      el.muted = true;
      el.currentTime = 0.1;
    }
    // The volume is set when watching starts; moving the slider meanwhile changes the stream's volume only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching]);
  return (
    <article className={`snd-card vid-card${v.enabled ? "" : " off"}`}>
      <button type="button" className={`vid-thumb${watching ? " on" : ""}`} aria-label={watching ? `Stop watching ${v.name}` : `Watch ${v.name} here`} onClick={() => onWatch(!watching)}>
        <video ref={video} src={`${v.url}#t=0.1`} preload="metadata" muted playsInline onEnded={() => onWatch(false)} />
        {watching ? null : (
          <span className="vid-play" aria-hidden="true">
            <Svg d={ICON.play} size={16} fill />
          </span>
        )}
        <span className="vid-len mono">{clock(v.seconds)}</span>
      </button>
      <div className="row" style={{ gap: 10 }}>
        <span className="stack grow" style={{ gap: 0, minWidth: 0 }}>
          <span className="snd-name" title={v.name}>
            {v.name}
          </span>
          <span className="mono faint snd-meta">
            {v.plays} play{v.plays === 1 ? "" : "s"}
          </span>
        </span>
        <Toggle checked={v.enabled} onChange={onToggle} label="" />
      </div>
      <div className="row snd-actions">
        <button type="button" className="btn tiny" disabled={!v.enabled} title="Plays it on stream now, as yours" onClick={onPlay}>
          Play on stream
        </button>
        <span className="spacer" />
        <button type="button" className="icon-btn small" aria-label={`Delete ${v.name}`} title="Delete" onClick={onDelete}>
          <Svg d={ICON.trash} size={13} />
        </button>
      </div>
    </article>
  );
}

function AddDialog({ file, volume, onClose, onAdded }: { file: File; volume: number; onClose: () => void; onAdded: (name: string) => void }) {
  const [name, setName] = useState(() => nameFrom(file.name));
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  useEffect(() => {
    measure(url).then(setSeconds, () => setError("This file could not be read as video. Use an mp4 (H.264) or webm file."));
  }, [url]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tooLong = seconds !== null && seconds > MAX_SECONDS + 0.4;
  const nameOk = /^[\p{L}\p{N} ]{2,24}$/u.test(name.trim());
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/videos/upload", { method: "POST", body: { name: name.trim(), fileName: file.name, data: await base64(file), seconds } });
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
        aria-label="Add a video"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>Add a video</h2>
        <video
          className="vid-preview"
          src={url}
          controls
          playsInline
          onPlay={(e) => {
            e.currentTarget.volume = volume / 100;
          }}
        />
        <span className={`mono ${tooLong ? "c-warn" : "faint"}`} style={{ fontSize: 12 }}>
          {file.name} · {seconds === null ? (error ? "" : "reading…") : `${clock(seconds)}${tooLong ? ` · videos can be up to ${MAX_SECONDS} s` : ""}`}
        </span>
        <label>
          <span className="label">Name viewers type</span>
          <input className="field" maxLength={24} value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <span className="faint" style={{ fontSize: 12 }}>
          {nameOk ? `Viewers play it with !video ${name.trim()}` : "2 to 24 letters, numbers and spaces."}
        </span>
        {error ? <span className="c-warn">{error}</span> : null}
        {tooLong ? <span className="c-warn">Trim it to {MAX_SECONDS} seconds or less, then add it.</span> : null}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || seconds === null || tooLong || !nameOk}>
            {busy ? "Adding…" : "Add video"}
          </button>
        </div>
      </form>
    </div>
  );
}
