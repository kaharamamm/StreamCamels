import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { Help } from "./components";
import { PANEL_HELP } from "./help";
import { useLive, useNow } from "./store";

/** Song requests and background music as the server sends them (src/panel/songs.ts), shared by Songs and Overview. */

export interface Song {
  id: number;
  videoId: string;
  title: string;
  author: string;
  seconds: number;
  /** The playlist's name for a background song (source "playlist"). */
  username: string;
  source: "chat" | "reward" | "panel" | "order" | "playlist" | "donation";
  requestedAt: number;
  status: "queued" | "playing" | "played" | "skipped" | "removed" | "failed";
  startedAt: number | null;
  endedAt: number | null;
}

export interface Playlist {
  id: number;
  listId: string;
  name: string;
  count: number;
  seconds: number;
  addedAt: number;
  refreshedAt: number;
}

export interface PlaylistSong {
  videoId: string;
  title: string;
  author: string;
  seconds: number;
}

export interface SongsData {
  current: (Song & { position: number }) | null;
  paused: boolean;
  queue: Song[];
  history: Song[];
  waitSeconds: number;
  player: { connected: boolean; url: string };
  settings: { enabled: boolean; volume: number; maxMinutes: number; perUser: number; queueMax: number; who: string; onlyLive: boolean };
  playlists: Playlist[];
  background: { playlistId: number; name: string; shuffle: boolean } | null;
}

/** "4:02", or "1:02:03" past an hour. */
export const length = (s: number) => {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

export const SOURCE: Record<Song["source"], string> = { chat: "", reward: " · points", panel: " · panel", order: " · order", playlist: " · playlist", donation: " · donation" };

/** The songs data, reloaded on every change and every few seconds while a song plays; post() runs an action. */
export function useSongs() {
  const { notify, changed } = useLive();
  const [d, setD] = useState<SongsData | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(() => {
    api<SongsData>("/api/songs")
      .then((x) => {
        setD(x);
        setLoadedAt(Date.now());
      })
      .catch((err: Error) => notify(err.message, true));
  }, [notify]);
  useEffect(load, [load, changed.songs]);
  // While a song plays, its position comes from the player every few seconds.
  useEffect(() => {
    if (!d?.current || d.paused) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [d?.current, d?.paused, load]);

  const post = useCallback(
    async <T = unknown,>(path: string, body: unknown = {}, done?: string): Promise<T | null> => {
      try {
        const r = await api<T>(path, { method: "POST", body });
        if (done) notify(done);
        load();
        return r;
      } catch (err) {
        notify((err as Error).message, true);
        return null;
      }
    },
    [load, notify],
  );

  return { d, load, post, loadedAt };
}

export type SongsHook = ReturnType<typeof useSongs>;

/**
 * What plays (a request or the background playlist), how far it is, Pause/Play, Skip and the volume. `withStart`
 * (Overview) adds a quick way to start a saved playlist when nothing plays, and a link to the Songs screen.
 */
export function NowPlaying({ s, withStart = false }: { s: SongsHook; withStart?: boolean }) {
  const { d, post, loadedAt } = s;
  const { notify } = useLive();
  const now = useNow(1000);
  const [volume, setVolume] = useState<number | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => setVolume(null), [d?.settings.volume]);

  const c = d?.current ?? null;
  const bg = c?.source === "playlist";
  const vol = volume ?? d?.settings.volume ?? 40;
  // Between the player's reports the bar moves on by itself.
  const at = c ? Math.min(c.seconds, c.position + (d?.paused || !d?.player.connected ? 0 : Math.max(0, now - loadedAt) / 1000)) : 0;
  const chosen = pick ?? d?.playlists[0]?.id ?? null;
  const saveVolume = () => volume !== null && void post("/api/songs/volume", { volume });

  return (
    <section className="panel panel-pad stack" aria-label="Now playing" style={{ gap: 10 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <h2 className="section-title">
          Now playing <Help entry={PANEL_HELP.nowPlaying} />
        </h2>
        <span className="row" style={{ gap: 6 }}>
          {c ? (
            <>
              <button type="button" className="btn small" onClick={() => void post(d?.paused ? "/api/songs/resume" : "/api/songs/pause")}>
                {d?.paused ? "Play" : "Pause"}
              </button>
              <button type="button" className="btn small" onClick={() => void post("/api/songs/skip", {}, "Skipped")}>
                Skip
              </button>
            </>
          ) : null}
          {d?.background ? (
            <button type="button" className="btn small" onClick={() => void post("/api/songs/background/stop", {}, "Background music stopped")}>
              Stop playlist
            </button>
          ) : null}
          {withStart ? (
            <a className="btn small" href="#/songs">
              Queue
            </a>
          ) : null}
        </span>
      </div>
      {c ? (
        <>
          <span className="stack" style={{ gap: 2, minWidth: 0 }}>
            <a className="np-title" href={`https://www.youtube.com/watch?v=${c.videoId}`} target="_blank" rel="noreferrer" title={c.title}>
              {c.title}
            </a>
            <span className="muted">
              {c.author ? `${c.author} · ` : ""}
              {bg ? (
                <>
                  playlist <b>{c.username}</b>
                  {d?.background?.shuffle ? " · shuffled" : ""}
                </>
              ) : (
                <>
                  asked by <b>{c.username}</b>
                  {SOURCE[c.source]}
                </>
              )}
              {d?.paused ? <span className="c-warn"> · paused</span> : null}
            </span>
          </span>
          <span className="row" style={{ gap: 10 }}>
            <span className="mono faint" style={{ fontSize: 12 }}>
              {length(at)}
            </span>
            <span className="meter grow">
              <span style={{ width: `${Math.min(100, (at / Math.max(1, c.seconds)) * 100)}%`, background: "var(--green)" }} />
            </span>
            <span className="mono faint" style={{ fontSize: 12 }}>
              {length(c.seconds)}
            </span>
          </span>
          {bg && d?.queue.length ? <span className="faint" style={{ fontSize: 12 }}>A request is waiting; it plays next.</span> : null}
        </>
      ) : (
        <span className="faint">
          {!d
            ? "…"
            : !d.player.connected
              ? d.queue.length || d.background
                ? "The song player is not open in OBS, so nothing can play yet."
                : "Nothing is playing, and the song player is not open in OBS."
              : d.queue.length
                ? "Starting the queue…"
                : "Nothing is playing. Viewers ask with !sr song name."}
        </span>
      )}
      {withStart && d && !c && !d.background && d.playlists.length ? (
        <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <select className="field compact grow" aria-label="Playlist" value={chosen ?? ""} onChange={(e) => setPick(Number(e.target.value))} style={{ minWidth: 0 }}>
            {d.playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.count})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn small"
            disabled={chosen === null}
            onClick={() =>
              void post<{ playerOpen: boolean }>("/api/songs/background/start", { id: chosen, shuffle: true }).then((r) => {
                if (r && !r.playerOpen) notify("Background music is on; it starts once the song player is open in OBS.");
              })
            }
          >
            Play shuffled
          </button>
        </span>
      ) : null}
      <label className="row" style={{ gap: 10 }}>
        <span className="muted" style={{ width: 56 }}>
          Volume
        </span>
        <input
          className="slider"
          type="range"
          min={0}
          max={100}
          value={vol}
          aria-label="Song volume"
          onChange={(e) => setVolume(Number(e.target.value))}
          onPointerUp={saveVolume}
          onKeyUp={saveVolume}
        />
        <span className="mono" style={{ width: 32, textAlign: "right" }}>
          {vol}
        </span>
      </label>
    </section>
  );
}
