import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { ObsBridge } from "../obs/obs.js";
import type { SettingsStore } from "../settings/settings.js";
import type { PanelHub } from "./hub.js";
import type { Playlists } from "../songs/playlists.js";
import type { SongQueue } from "../songs/songs.js";
import { english } from "../i18n/i18n.js";
import { failText } from "../plugins/songs.js";

export interface SongRoutesDeps {
  songs: SongQueue;
  playlists: Playlists;
  settings: SettingsStore;
  obs: ObsBridge;
  activity: ActivityLog;
  overlayHub: PanelHub;
  port: number;
  patron: () => { userId: number; username: string } | undefined;
}

/** The panel's Songs page and the song player page in OBS (overlay/songs.html). */
export function registerSongs(app: FastifyInstance, d: SongRoutesDeps): void {
  const playerUrl = `http://localhost:${d.port}/overlay/songs.html`;

  app.get("/api/songs", async () => {
    const s = d.settings.get().songs;
    const current = d.songs.current();
    return {
      current: current ? { ...current, position: d.songs.position() } : null,
      paused: d.songs.isPaused(),
      queue: d.songs.queue(),
      history: d.songs.history(20),
      waitSeconds: d.songs.waitSeconds(),
      player: { connected: d.songs.playerConnected(), url: playerUrl },
      settings: s,
      playlists: d.playlists.list(),
      background: d.playlists.background(),
    };
  });

  /** Plays a song from Played again, as the King's request. */
  app.post<{ Body: { id?: number } }>("/api/songs/replay", async (req, reply) => {
    const who = d.patron();
    const r = await d.songs.replay(Number(req.body?.id), { userId: who?.userId ?? null, username: who?.username ?? "you" });
    if (!r.ok) return reply.code(422).send({ error: sentence(failText(r.code, { ...d.settings.get().songs, reason: r.reason }, english)) });
    return { ok: true, song: r.song, position: r.position };
  });

  // Background music: the King's saved YouTube playlists (owner, 6 Dec 2026).
  app.get<{ Params: { id: string } }>("/api/songs/playlists/:id", async (req, reply) => {
    const p = d.playlists.get(Number(req.params.id));
    return p ? { playlist: p, songs: d.playlists.songs(p.id) } : reply.code(404).send({ error: "That playlist is not saved." });
  });
  const saving = async (reply: import("fastify").FastifyReply, work: () => Promise<unknown>) => {
    try {
      const playlist = await work();
      d.songs.onChange?.();
      return { ok: true, playlist };
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
  };
  app.post<{ Body: { link?: string } }>("/api/songs/playlists/add", async (req, reply) => saving(reply, () => d.playlists.add(String(req.body?.link ?? ""))));
  app.post<{ Body: { id?: number } }>("/api/songs/playlists/refresh", async (req, reply) => saving(reply, () => d.playlists.refresh(Number(req.body?.id))));
  app.post<{ Body: { id?: number } }>("/api/songs/playlists/remove", async (req, reply) => {
    const playing = d.playlists.background()?.playlistId === Number(req.body?.id);
    if (!d.playlists.remove(Number(req.body?.id))) return reply.code(404).send({ error: "That playlist is not saved." });
    if (playing) d.songs.backgroundChanged();
    else d.songs.onChange?.();
    return { ok: true };
  });
  app.post<{ Body: { id?: number; shuffle?: boolean } }>("/api/songs/background/start", async (req, reply) => {
    if (!d.playlists.start(Number(req.body?.id), Boolean(req.body?.shuffle))) return reply.code(404).send({ error: "That playlist has no songs." });
    d.songs.backgroundChanged();
    return { ok: true, playerOpen: d.songs.playerConnected() };
  });
  app.post("/api/songs/background/stop", async () => {
    d.playlists.stop();
    d.songs.backgroundChanged();
    return { ok: true };
  });
  app.post<{ Body: { on?: boolean } }>("/api/songs/background/shuffle", async (req, reply) => {
    if (!d.playlists.setShuffle(Boolean(req.body?.on))) return reply.code(409).send({ error: "No playlist is playing." });
    d.songs.onChange?.();
    return { ok: true };
  });

  app.get("/api/songs/state", async () => d.songs.state());

  app.post<{ Body: { event?: string; songId?: number | null; at?: number; code?: number } }>("/api/songs/player", async (req, reply) => {
    const e = req.body?.event;
    if (e !== "ready" && e !== "progress" && e !== "ended" && e !== "error") return reply.code(400).send({ error: "Unknown event" });
    d.songs.playerEvent({ event: e, songId: typeof req.body?.songId === "number" ? req.body.songId : null, ...(typeof req.body?.at === "number" ? { at: req.body.at } : {}), ...(typeof req.body?.code === "number" ? { code: req.body.code } : {}) });
    return { ok: true };
  });

  app.post<{ Body: { query?: string } }>("/api/songs/request", async (req, reply) => {
    const who = d.patron();
    const r = await d.songs.request({ query: String(req.body?.query ?? ""), userId: who?.userId ?? null, username: who?.username ?? "you", role: "patron", source: "panel" });
    if (!r.ok) return reply.code(422).send({ error: sentence(failText(r.code, { ...d.settings.get().songs, reason: r.reason }, english)) });
    return { ok: true, song: r.song, position: r.position };
  });

  app.post("/api/songs/skip", async () => ({ ok: true, skipped: d.songs.skip()?.title ?? null }));
  app.post("/api/songs/pause", async () => ({ ok: d.songs.pause() }));
  app.post("/api/songs/resume", async () => ({ ok: d.songs.resume() }));
  app.post("/api/songs/clear", async () => ({ ok: true, removed: d.songs.clear() }));
  app.post<{ Body: { volume?: number } }>("/api/songs/volume", async (req) => ({ ok: true, volume: d.songs.setVolume(Number(req.body?.volume ?? 0)) }));
  app.post<{ Body: { id?: number } }>("/api/songs/remove", async (req, reply) => (d.songs.remove(Number(req.body?.id)) ? { ok: true } : reply.code(404).send({ error: "Not in the queue" })));
  app.post<{ Body: { id?: number; to?: number } }>("/api/songs/move", async (req, reply) => (d.songs.move(Number(req.body?.id), Number(req.body?.to)) ? { ok: true } : reply.code(404).send({ error: "Not in the queue" })));
  app.post<{ Body: { id?: number } }>("/api/songs/play-now", async (req, reply) => (d.songs.playNow(Number(req.body?.id)) ? { ok: true } : reply.code(404).send({ error: "Not in the queue" })));

  app.post("/api/songs/add-to-obs", async (_req, reply) => {
    try {
      // Only the now-playing card shows (the video plays unseen), so the source is just the card's size.
      await d.obs.addBrowserOverlay("CamelBot songs", playerUrl, 480, 110, "top-right");
      d.activity.add("obs", "Song player added to OBS");
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });
}

/** A chat line fragment as a panel message: capital first letter. */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
