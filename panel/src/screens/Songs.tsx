import { useEffect, useState } from "react";
import { api } from "../api";
import { Confirm, Header, Help, Toggle, cols } from "../components";
import { ago, timeOf } from "../format";
import { PANEL_HELP } from "../help";
import { NowPlaying, SOURCE, length, useSongs, type Playlist, type PlaylistSong, type Song, type SongsHook } from "../songs";
import { useLive, useNow } from "../store";

const STATUS: Record<Song["status"], [string, string]> = {
  queued: ["waiting", ""],
  playing: ["playing", "p-green"],
  played: ["played", ""],
  skipped: ["skipped", "p-warn"],
  removed: ["removed", ""],
  failed: ["could not play", "p-red"],
};
const QUEUE_COLS = cols("36px minmax(0,1fr) 64px minmax(0,0.5fr) 150px", "28px minmax(0,1fr) 96px");
const HISTORY_COLS = cols("56px minmax(0,1fr) minmax(0,0.45fr) 110px 96px", "48px minmax(0,1fr) 92px");
const PLAYLIST_COLS = cols("minmax(0,1fr) auto", "minmax(0,1fr) auto");

/** Song requests: what plays, the queue, the player in OBS. */
export function Songs() {
  const { notify, settings } = useLive();
  const now = useNow(1000);
  const tz = settings?.bot.timezone;
  const songs = useSongs();
  const { d, load, post } = songs;
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState(false);

  return (
    <main className="main">
      <Header title="Songs">
        {d ? (
          <Toggle
            checked={d.settings.enabled}
            onChange={(v) =>
              void api("/api/settings/songs", { method: "PATCH", body: { enabled: v } })
                .then(() => {
                  notify(v ? "Song requests are on" : "Song requests are off");
                  load();
                })
                .catch((err: Error) => notify(err.message, true))
            }
            label="Requests"
          />
        ) : null}
      </Header>

      <div className="split">
        <div className="col-main">
          <NowPlaying s={songs} />

          <section className="panel" aria-label="Queue">
            <div className="panel-pad row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <span className="stack" style={{ gap: 2 }}>
                <h2 className="section-title">
                  Queue <Help entry={PANEL_HELP.songQueue} />
                </h2>
                <span className="faint" style={{ fontSize: 12 }}>
                  {d ? (d.queue.length ? `${d.queue.length} of ${d.settings.queueMax} · ${length(d.queue.reduce((a, s) => a + s.seconds, 0))} of music` : "Empty") : "…"}
                </span>
              </span>
              {d?.queue.length ? (
                <button type="button" className="btn small" onClick={() => setClearing(true)}>
                  Clear queue
                </button>
              ) : null}
            </div>
            <div className="table-head" style={QUEUE_COLS}>
              <span>#</span>
              <span>Song</span>
              <span className="wide-only">Length</span>
              <span className="wide-only">Asked by</span>
              <span />
            </div>
            {d?.queue.map((s, i) => (
              <div key={s.id} className="table-row" style={QUEUE_COLS}>
                <span className="mono faint">{i + 1}</span>
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.title}>
                    {s.title}
                  </span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    <span className="narrow-only">
                      {length(s.seconds)} · {s.username} ·{" "}
                    </span>
                    {ago(s.requestedAt, now)}
                    {SOURCE[s.source]}
                  </span>
                </span>
                <span className="mono wide-only">{length(s.seconds)}</span>
                <span className="muted wide-only" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {s.username}
                </span>
                <span className="row" style={{ gap: 2, justifyContent: "flex-end" }}>
                  {i > 0 ? (
                    <button type="button" className="link-btn" aria-label={`Move ${s.title} up`} title="Move up" onClick={() => void post("/api/songs/move", { id: s.id, to: i - 1 })}>
                      ↑
                    </button>
                  ) : null}
                  <button type="button" className="btn small wide-only" onClick={() => void post("/api/songs/play-now", { id: s.id }, "Playing it now")}>
                    Play now
                  </button>
                  <button type="button" className="link-btn" aria-label={`Remove ${s.title}`} title="Remove" onClick={() => void post("/api/songs/remove", { id: s.id }, "Removed")}>
                    ×
                  </button>
                </span>
              </div>
            ))}
            {d && !d.queue.length ? <div className="panel-pad faint">No requests waiting.</div> : null}
          </section>

          <Playlists songs={songs} />

          <section className="panel" aria-label="Played">
            <div className="panel-pad">
              <h2 className="section-title">Played</h2>
            </div>
            <div className="table-head" style={HISTORY_COLS}>
              <span>Time</span>
              <span>Song</span>
              <span className="wide-only">Asked by</span>
              <span className="wide-only" />
              <span />
            </div>
            {d?.history.map((s) => (
              <div key={s.id} className="table-row" style={HISTORY_COLS}>
                <span className="mono faint" style={{ fontSize: 12 }}>
                  {timeOf(s.endedAt ?? s.requestedAt, tz)}
                </span>
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.title}>
                    {s.title}
                  </span>
                  <span className="faint narrow-only" style={{ fontSize: 12 }}>
                    {s.username} · {STATUS[s.status][0]}
                  </span>
                </span>
                <span className="muted wide-only" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {s.username}
                </span>
                <span className="wide-only">
                  <span className={`pill ${STATUS[s.status][1]}`}>{STATUS[s.status][0]}</span>
                </span>
                <span className="row" style={{ justifyContent: "flex-end" }}>
                  <button type="button" className="btn small" title="Add it to the end of the queue again" onClick={() => void post("/api/songs/replay", { id: s.id }, "Queued again")}>
                    Play again
                  </button>
                </span>
              </div>
            ))}
            {d && !d.history.length ? <div className="panel-pad faint">Nothing played yet.</div> : null}
          </section>
        </div>

        <div className="col-side">
          <section className="panel panel-pad stack" aria-label="Player in OBS" style={{ gap: 8 }}>
            <h2 className="section-title">
              Player in OBS <Help entry={PANEL_HELP.songPlayer} />
            </h2>
            {!d ? null : d.player.connected ? (
              <span className="c-green" style={{ fontWeight: 600 }}>
                Open in OBS
              </span>
            ) : (
              <>
                <span className="c-warn">Not open: songs wait until it is. If it is already in OBS, make sure its scene is showing or the source is not hidden.</span>
                <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className="btn small primary" onClick={() => void post("/api/songs/add-to-obs", {}, "Song player added to the current OBS scene")}>
                    Add to OBS
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(d.player.url)
                        .then(() => notify("Player address copied"))
                        .catch(() => notify(d.player.url))
                    }
                  >
                    Copy address
                  </button>
                </span>
                <span className="faint mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                  {d.player.url}
                </span>
              </>
            )}
          </section>

          <section className="panel panel-pad stack" aria-label="Add a song" style={{ gap: 8 }}>
            <h2 className="section-title">Add a song</h2>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                setAdding(true);
                void post("/api/songs/request", { query }, "Added to the queue").then((ok) => {
                  setAdding(false);
                  if (ok) setQuery("");
                });
              }}
            >
              <input className="field grow" placeholder="Song name or YouTube link" aria-label="Song name or YouTube link" value={query} onChange={(e) => setQuery(e.target.value)} />
              <button type="submit" className="btn primary" disabled={adding || query.trim().length < 2}>
                {adding ? "…" : "Add"}
              </button>
            </form>
            <span className="faint" style={{ fontSize: 12 }}>
              Yours skip the length and per-person limits.
            </span>
          </section>

          {d ? (
            <section className="panel panel-pad stack" aria-label="Rules" style={{ gap: 6 }}>
              <h2 className="section-title">Rules for viewers</h2>
              <span className="kv">
                <span>Who</span>
                <span>{({ viewer: "everyone", subscriber: "subs and up", og: "OGs and up", vip: "VIPs and up", moderator: "mods" } as Record<string, string>)[d.settings.who] ?? d.settings.who}{d.settings.onlyLive ? ", while live" : ""}</span>
                <span>Longest</span>
                <span>{d.settings.maxMinutes} min</span>
                <span>Each person</span>
                <span>{d.settings.perUser} waiting at once</span>
              </span>
              <a href="#/settings" onClick={() => setTimeout(() => document.getElementById("s-songs")?.scrollIntoView({ block: "start" }), 50)}>
                Change in Settings
              </a>
            </section>
          ) : null}
        </div>
      </div>

      {clearing ? (
        <Confirm
          title="Clear the queue?"
          text={`All ${d?.queue.length ?? 0} waiting songs are removed (channel points are given back for requests paid with points). The playing song keeps playing.`}
          action="Clear"
          onCancel={() => setClearing(false)}
          onConfirm={() => {
            setClearing(false);
            void post("/api/songs/clear", {}, "Queue cleared");
          }}
        />
      ) : null}
    </main>
  );
}

/** Background music: saved YouTube playlists; the one playing fills the silence when nobody requested a song. */
function Playlists({ songs }: { songs: SongsHook }) {
  const { notify } = useLive();
  const { d, post } = songs;
  const [link, setLink] = useState("");
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState<number | null>(null);
  const [shuffle, setShuffle] = useState<boolean | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [list, setList] = useState<PlaylistSong[] | null>(null);
  const [removing, setRemoving] = useState<Playlist | null>(null);
  const bg = d?.background ?? null;
  const shuffled = shuffle ?? bg?.shuffle ?? true;
  const openedAt = d?.playlists.find((p) => p.id === open)?.refreshedAt;

  useEffect(() => {
    setList(null);
    if (open === null) return;
    api<{ songs: PlaylistSong[] }>(`/api/songs/playlists/${open}`)
      .then((r) => setList(r.songs))
      .catch((err: Error) => notify(err.message, true));
  }, [open, openedAt, notify]);

  const start = (p: Playlist) =>
    void post<{ playerOpen: boolean }>("/api/songs/background/start", { id: p.id, shuffle: shuffled }).then((r) => {
      if (r) notify(r.playerOpen ? `Playing ${p.name}${shuffled ? ", shuffled" : ""}` : `${p.name} starts once the song player is open in OBS`);
    });

  return (
    <section className="panel" aria-label="Background music">
      <div className="panel-pad stack" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <span className="stack" style={{ gap: 2 }}>
            <h2 className="section-title">
              Background music <Help entry={PANEL_HELP.songPlaylists} />
            </h2>
            <span className="faint" style={{ fontSize: 12 }}>
              {bg ? (
                <>
                  Playing <b className="c-green">{bg.name}</b> when nobody asked for a song
                </>
              ) : (
                "Off. Play a saved playlist to fill the gaps between requests."
              )}
            </span>
          </span>
          <Toggle
            checked={shuffled}
            label="Shuffle"
            onChange={(v) => {
              setShuffle(v);
              if (bg) void post("/api/songs/background/shuffle", { on: v }, v ? "Shuffled" : "In playlist order");
            }}
          />
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            setSaving(true);
            void post<{ playlist: Playlist }>("/api/songs/playlists/add", { link }).then((r) => {
              setSaving(false);
              if (!r) return;
              setLink("");
              notify(`Saved ${r.playlist.name} (${r.playlist.count} songs)`);
            });
          }}
        >
          <input className="field grow" placeholder="YouTube playlist link" aria-label="YouTube playlist link" value={link} onChange={(e) => setLink(e.target.value)} />
          <button type="submit" className="btn" disabled={saving || link.trim().length < 10}>
            {saving ? "Reading…" : "Save"}
          </button>
        </form>
      </div>
      {d?.playlists.map((p) => {
        const playing = bg?.playlistId === p.id;
        return (
          <div key={p.id}>
            <div className="table-row" style={PLAYLIST_COLS}>
              <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <a
                  href={`https://www.youtube.com/playlist?list=${p.listId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="plain-link"
                  style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  title={p.name}
                >
                  {p.name}
                </a>
                <span className="faint" style={{ fontSize: 12 }}>
                  {p.count} songs · {length(p.seconds)}
                  {playing ? <span className="c-green"> · playing</span> : null}
                </span>
              </span>
              <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                {playing ? (
                  <button type="button" className="btn small" onClick={() => void post("/api/songs/background/stop", {}, "Background music stopped")}>
                    Stop
                  </button>
                ) : (
                  <button type="button" className="btn small primary" onClick={() => start(p)}>
                    Play
                  </button>
                )}
                <button type="button" className="btn small" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                  {open === p.id ? "Hide" : "Songs"}
                </button>
                <button
                  type="button"
                  className="btn small wide-only"
                  disabled={reading === p.id}
                  title="Read the list again from YouTube"
                  onClick={() => {
                    setReading(p.id);
                    void post<{ playlist: Playlist }>("/api/songs/playlists/refresh", { id: p.id }).then((r) => {
                      setReading(null);
                      if (r) notify(`${r.playlist.name}: ${r.playlist.count} songs`);
                    });
                  }}
                >
                  {reading === p.id ? "Reading…" : "Update"}
                </button>
                <button type="button" className="link-btn" aria-label={`Remove ${p.name}`} title="Remove" onClick={() => setRemoving(p)}>
                  ×
                </button>
              </span>
            </div>
            {open === p.id ? (
              <ol className="playlist-songs" aria-label={`Songs in ${p.name}`}>
                {list === null ? <li className="faint">…</li> : null}
                {list?.map((x, i) => {
                  const now = playing && d?.current?.source === "playlist" && d.current.videoId === x.videoId;
                  return (
                    <li key={`${i}-${x.videoId}`} className={now ? "c-green" : undefined}>
                      <span className="mono faint">{i + 1}</span>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={x.title}>
                        {x.title}
                        {x.author ? <span className="faint"> · {x.author}</span> : null}
                      </span>
                      <span className="mono faint">{length(x.seconds)}</span>
                    </li>
                  );
                })}
              </ol>
            ) : null}
          </div>
        );
      })}
      {d && !d.playlists.length ? <div className="panel-pad faint" style={{ paddingTop: 0 }}>No playlists saved yet. Paste a public or unlisted YouTube playlist link.</div> : null}

      {removing ? (
        <Confirm
          title={`Remove ${removing.name}?`}
          text={`It leaves CamelBot's list${bg?.playlistId === removing.id ? " and the background music stops" : ""}. The playlist on YouTube stays, and you can save it again any time.`}
          action="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const p = removing;
            setRemoving(null);
            if (open === p.id) setOpen(null);
            void post("/api/songs/playlists/remove", { id: p.id }, `Removed ${p.name}`);
          }}
        />
      ) : null}
    </section>
  );
}
