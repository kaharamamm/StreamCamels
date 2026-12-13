import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { ObsBridge } from "../obs/obs.js";
import type { Rewards } from "../rewards/rewards.js";
import type { SettingsStore } from "../settings/settings.js";
import type { MediaShare } from "../sounds/share.js";
import { CLIP_TYPES, MAX_VIDEO_BYTES, SOUND_FILE, type ClipKind, type Sounds } from "../sounds/sounds.js";
import { ownerWords } from "../i18n/i18n.js";

export interface SoundRoutesDeps {
  sounds: Sounds;
  share: MediaShare;
  rewards: Rewards;
  settings: SettingsStore;
  activity: ActivityLog;
  obs: ObsBridge;
  port: number;
  /** The King, for his own plays from the panel. */
  patron: () => { username: string } | undefined;
  /** Start of this stream (or the last one, or today), for the Blerp count. */
  since: () => { at: number; kind: "live" | "last" | "today" };
}

/** Blerp's browser source link: https on blerp.com (or one of its subdomains). */
export const BLERP_URL = /^https:\/\/([a-z0-9-]+\.)*blerp\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i;

/** The Sounds and Videos screens (library, line, plays) and the alerts page's reports while it plays them. */
export function registerSounds(app: FastifyInstance, d: SoundRoutesDeps): void {
  const s = d.sounds;
  /** Adding, removing or switching sounds or videos can turn the "Ses çal" or "Video oynat" reward on or off on Kick. */
  const libraryChanged = () => d.rewards.scheduleSync();

  const rewardOf = (kind: ClipKind | "share") => ({ ...d.rewards.status()[kind], title: d.rewards.look(kind).title, blocked: d.rewards.blocked(kind) });

  app.get("/api/sounds", async () => {
    const st = d.settings.get();
    return {
      sounds: s.list("sound"),
      current: s.current(),
      queue: s.queue(),
      history: s.history(30),
      player: { connected: s.playerConnected() },
      settings: st.sounds,
      paid: st.donations.sound,
      reward: rewardOf("sound"),
    };
  });

  /** The Videos screen: the same line as the sounds; the cooldowns and line length are the sounds' settings. */
  app.get("/api/videos", async () => {
    const st = d.settings.get();
    return {
      videos: s.list("video"),
      current: s.current(),
      queue: s.queue(),
      history: s.history(30),
      player: { connected: s.playerConnected() },
      settings: st.videos,
      line: { viewerCooldown: st.sounds.viewerCooldown, soundCooldown: st.sounds.soundCooldown, queueMax: st.sounds.queueMax },
      paid: st.donations.video,
      reward: rewardOf("video"),
      waiting: d.share.waiting(),
      share: { ...st.share, paid: st.donations.share, reward: rewardOf("share") },
    };
  });

  /** The King's Approve on a shared video: it goes in line. */
  app.post<{ Params: { id: string } }>("/api/share/:id/approve", async (req, reply) => {
    try {
      return { ok: true, position: d.share.approve(Number(req.params.id)) };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** The King's Reject: points back; KICKs and donations stay thanked and are marked not played. */
  app.post<{ Params: { id: string } }>("/api/share/:id/reject", async (req, reply) => {
    try {
      d.share.reject(Number(req.params.id));
      return { ok: true };
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });

  /** A clip from the panel: base64 in JSON, its length measured by the panel (the browser decodes it). */
  app.post<{ Body: { name?: string; fileName?: string; data?: string; seconds?: number } }>("/api/sounds/upload", { bodyLimit: 6 * 1024 * 1024 }, async (req, reply) => {
    try {
      const sound = s.add({
        name: String(req.body?.name ?? ""),
        ext: extname(String(req.body?.fileName ?? "")),
        bytes: Buffer.from(String(req.body?.data ?? ""), "base64"),
        seconds: Number(req.body?.seconds),
      });
      libraryChanged();
      return { ok: true, sound };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  /** A video from the panel, the same way; up to 40 MB (base64 makes it a third bigger on the way). */
  app.post<{ Body: { name?: string; fileName?: string; data?: string; seconds?: number } }>(
    "/api/videos/upload",
    { bodyLimit: Math.ceil((MAX_VIDEO_BYTES * 4) / 3) + 64 * 1024 },
    async (req, reply) => {
      try {
        const video = s.add({
          kind: "video",
          name: String(req.body?.name ?? ""),
          ext: extname(String(req.body?.fileName ?? "")),
          bytes: Buffer.from(String(req.body?.data ?? ""), "base64"),
          seconds: Number(req.body?.seconds),
        });
        libraryChanged();
        return { ok: true, video };
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message });
      }
    },
  );

  app.post<{ Params: { id: string }; Body: { on?: boolean } }>("/api/sounds/:id/enabled", async (req, reply) => {
    try {
      s.setEnabled(Number(req.params.id), Boolean(req.body?.on));
      libraryChanged();
      return { ok: true };
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });

  app.post<{ Params: { id: string } }>("/api/sounds/:id/remove", async (req, reply) => {
    try {
      s.remove(Number(req.params.id));
      libraryChanged();
      return { ok: true };
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });

  /** The King plays a sound or video on stream from the panel: no cooldowns, straight into the line. */
  app.post<{ Params: { id: string } }>("/api/sounds/:id/play", async (req, reply) => {
    const sound = s.get(Number(req.params.id));
    if (!sound) return reply.code(404).send({ error: "It is no longer there." });
    const res = s.request({ text: sound.name, username: d.patron()?.username ?? ownerWords(d.settings.get().bot).title, source: "panel", limits: "none", kind: sound.kind });
    if (!res.ok)
      return reply
        .code(409)
        .send({
          error:
            res.code === "noPlayer" ? "The alerts page is not open in OBS (Stream → Overlays → Add to OBS)." : res.code === "disabled" ? `Switch the ${sound.kind} on first.` : "It could not play.",
        });
    return { ok: true, position: res.position };
  });

  /**
   * Sounds play through CamelBot's alerts page in OBS. One click: a page that is in OBS but not answering (still the
   * old version after a CamelBot update, say) is reloaded; a missing one is added to the current scene.
   */
  app.post("/api/sounds/player/fix", async (_req, reply) => {
    try {
      return { ok: true, did: await fixAlertsPage(d.obs, d.port, d.activity) };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /**
   * What CamelBot can see of Blerp without an API: its pages in OBS (Blerp has one for sounds and one full-screen page
   * for videos; their links stay in OBS and are read only when the King opens one to change it), and the plays of the
   * Kick rewards the King marked as Blerp's. Beets plays and Blerp's own queue are only on blerp.com.
   */
  app.get("/api/sounds/blerp", async () => {
    const snap = d.obs.snapshot();
    let obs: { connected: boolean; scene: string | null; sources: Array<{ name: string; inScene: boolean }> } = { connected: false, scene: null, sources: [] };
    if (snap.connected) {
      const found = await d.obs.findBrowsers(BLERP_URL).catch(() => []);
      obs = { connected: true, scene: snap.scene, sources: found.map((f) => ({ name: f.name, inScene: snap.sources.some((x) => x.name === f.name) })) };
    }
    const rewards = d.settings.get().sounds.blerpRewards;
    const since = d.since();
    const plays = d.rewards.redemptionsOf(rewards, since.at, 30);
    return { obs, rewards, playsSince: plays.since, sinceKind: since.kind, plays: plays.items };
  });

  /**
   * A Blerp page in OBS: source names one already there (a new link changes it; no link reloads it, or adds it to
   * this scene when it is only in another one); without source, a new page is made from the link copied in Blerp's
   * dashboard, under the name given.
   */
  app.post<{ Body: { source?: string; url?: string; name?: string } }>("/api/sounds/blerp/obs", async (req, reply) => {
    try {
      const snap = d.obs.snapshot();
      if (!snap.connected) return reply.code(409).send({ error: "OBS is not connected (Stream screen)." });
      const url = String(req.body?.url ?? "").trim();
      if (url && !BLERP_URL.test(url)) return reply.code(400).send({ error: "That is not a Blerp link. In Blerp's dashboard, open Browser Source and copy its link." });
      const source = String(req.body?.source ?? "").trim();
      if (source) {
        if (!snap.inputs.some((i) => i.name === source)) return reply.code(404).send({ error: `OBS has no source called "${source}" any more.` });
        if (url) {
          await d.obs.setInputSettings(source, { url });
          await d.obs.refreshBrowser(source);
          d.activity.add("system", `Blerp link of "${source}" changed in OBS (Sounds screen)`);
          return { ok: true, did: "changed" };
        }
        if (snap.sources.some((x) => x.name === source)) {
          await d.obs.refreshBrowser(source);
          return { ok: true, did: "reloaded" };
        }
        await d.obs.addBrowserOverlay(source, "", 1920, 1080, "fill");
        return { ok: true, did: "added" };
      }
      if (!url) return reply.code(400).send({ error: "Paste the browser source link from Blerp first." });
      const name =
        String(req.body?.name ?? "")
          .trim()
          .slice(0, 60) || "Blerp";
      if (snap.inputs.some((i) => i.name === name)) return reply.code(409).send({ error: `OBS already has a source called "${name}". Pick another name.` });
      // A full-screen page needs the canvas size; Blerp's pages scale to it.
      const v = snap.video;
      await d.obs.addBrowserOverlay(name, url, v?.baseWidth ?? 1920, v?.baseHeight ?? 1080, "fill");
      d.activity.add("system", `Blerp page "${name}" added to OBS (Sounds screen)`);
      return { ok: true, did: "added" };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  app.post("/api/sounds/skip", async () => ({ ok: s.skip() }));
  app.post("/api/sounds/stop", async () => ({ ok: true, stopped: s.stopAll() }));
  app.post<{ Params: { playId: string } }>("/api/sounds/queue/:playId/remove", async (req, reply) =>
    s.removeQueued(Number(req.params.playId)) ? { ok: true } : reply.code(404).send({ error: "It is no longer in line." }),
  );

  app.post<{ Body: { event?: string; playId?: number | null } }>("/api/sounds/player", async (req, reply) => {
    const e = req.body?.event;
    if (e !== "ready" && e !== "started" && e !== "ended" && e !== "error") return reply.code(400).send({ error: "Unknown event" });
    s.playerEvent({ event: e, playId: typeof req.body?.playId === "number" ? req.body.playId : null });
    return { ok: true };
  });

  /** The library's files. Videos are asked for in parts (Range) when the panel previews or skips through them. */
  app.get<{ Params: { file: string } }>("/sound-files/:file", async (req, reply) => {
    const file = req.params.file;
    const type = CLIP_TYPES[extname(file).toLowerCase()];
    const path = join(s.dir, file);
    if (!SOUND_FILE.test(file) || !type || !existsSync(path)) return reply.code(404).send();
    const size = statSync(path).size;
    reply.type(type).header("cache-control", "public, max-age=31536000, immutable").header("accept-ranges", "bytes");
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (!range || (!range[1] && !range[2])) return reply.header("content-length", size).send(createReadStream(path));
    // "bytes=-500" is the last 500 bytes.
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return reply.code(416).header("content-range", `bytes */${size}`).send();
    return reply
      .code(206)
      .header("content-range", `bytes ${start}-${end}/${size}`)
      .header("content-length", end - start + 1)
      .send(createReadStream(path, { start, end }));
  });
}

/**
 * Sounds, alerts and read-aloud play through CamelBot's alerts page in OBS. A page that is in OBS but not answering
 * (still the old version after a CamelBot update, say) is reloaded; a missing one is added to the current scene.
 * Also the health check's repair.
 */
export async function fixAlertsPage(obs: ObsBridge, port: number, activity: ActivityLog): Promise<"repaired" | "reloaded" | "added"> {
  const name = "CamelBot alerts";
  const snap = obs.snapshot();
  if (!snap.connected) throw new Error("OBS is not connected (Stream screen).");
  const url = `http://localhost:${port}/overlay/alerts.html`;
  if (snap.inputs.some((i) => i.name === name)) {
    // Another page's link pasted into it by mistake (Blerp's, say) is put back first.
    const now = (await obs.inputDetails(name)).raw.url;
    const repaired = now !== url;
    if (repaired) await obs.setInputSettings(name, { url });
    await obs.refreshBrowser(name);
    activity.add("system", repaired ? "CamelBot alerts in OBS pointed at another page: put back and reloaded" : "CamelBot alerts page reloaded in OBS");
    return repaired ? "repaired" : "reloaded";
  }
  await obs.addBrowserOverlay(name, url, 1920, 1080, "fill");
  return "added";
}
