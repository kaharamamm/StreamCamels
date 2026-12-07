import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import { bynogameKeyFrom } from "../donations/bynogame.js";
import type { Donations } from "../donations/donations.js";
import type { Rates } from "../donations/rates.js";
import type { DonationFeed } from "../donations/types.js";
import type { ObsBridge } from "../obs/obs.js";
import type { SecretName, SecretStore, SettingsStore } from "../settings/settings.js";

export interface DonationRoutesDeps {
  donations: Donations;
  rates: Rates;
  feeds: { bynogame: DonationFeed & { status(): ReturnType<DonationFeed["status"]> & { lastShape?: unknown } }; streamlabs: DonationFeed; streamelements: DonationFeed };
  settings: SettingsStore;
  secrets: SecretStore;
  obs: ObsBridge;
  activity: ActivityLog;
  now: () => number;
  /** Where "this stream" starts (the live stream, else the last one, else today). */
  since: () => { at: number; kind: "live" | "last" | "today" };
  startOfToday: () => number;
}

type Platform = keyof DonationRoutesDeps["feeds"];

const SECRET: Record<Platform, SecretName> = { bynogame: "bynogameKey", streamlabs: "streamlabsToken", streamelements: "streamelementsToken" };
const LABEL: Record<Platform, string> = { bynogame: "BynoGame", streamlabs: "Streamlabs", streamelements: "StreamElements" };

/** The Donations screen: every donation and KICKs gift, what CamelBot did for each, the platforms and a Test button. */
export function registerDonations(app: FastifyInstance, d: DonationRoutesDeps): void {
  const platform = (name: string): Platform | null => (name in SECRET ? (name as Platform) : null);

  app.get<{ Querystring: { range?: string } }>("/api/donations", async (req) => {
    const range = req.query.range === "today" || req.query.range === "30d" ? req.query.range : "stream";
    const win = d.since();
    const since = range === "today" ? d.startOfToday() : range === "30d" ? d.now() - 30 * 86_400_000 : win.at;
    const { bynogame, streamlabs, streamelements } = d.feeds;
    const bg = bynogame.status();
    return {
      range,
      since,
      sinceKind: range === "stream" ? win.kind : range,
      /** Where "this stream" starts, whatever range is shown. */
      streamKind: win.kind,
      stats: d.donations.stats(since),
      rows: d.donations.list(since, 200),
      platforms: {
        // The BynoGame event shape stays out of the panel (it is in the log for the BynoGame test check).
        bynogame: { configured: bg.configured, connected: bg.connected, connectedAt: bg.connectedAt, lastDonationAt: bg.lastDonationAt, lastError: bg.lastError },
        streamlabs: streamlabs.status(),
        streamelements: streamelements.status(),
      },
      ratesDate: d.rates.date(),
      settings: d.settings.get().donations,
    };
  });

  /** CamelBot's own test donation: the alert plays and the list shows what the rules would do. Nothing is counted. */
  app.post<{ Body: { amount?: number; message?: string } }>("/api/donations/test", async (req, reply) => {
    const amount = Number(req.body?.amount);
    const currency = d.settings.get().bot.currency;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) return reply.code(400).send({ error: `Give an amount in ${currency}.` });
    const message = String(req.body?.message ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const id = await d.donations.receive({ platform: "camelbot", externalId: `test-${d.now()}`, sender: "Test", message, amount: Math.round(amount * 100) / 100, currency, test: true });
    return { ok: true, id };
  });

  app.post<{ Params: { id: string } }>("/api/donations/actions/:id/retry", async (req, reply) => {
    try {
      await d.donations.retry(Number(req.params.id));
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  app.post<{ Params: { id: string } }>("/api/donations/actions/:id/handled", async (req, reply) => {
    try {
      d.donations.handled(Number(req.params.id));
      d.activity.add("order", "A donation reward was marked handled from the panel");
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** A pasted Streamlabs or StreamElements token: stored encrypted, never sent back. */
  app.post<{ Params: { name: string }; Body: { token?: string } }>("/api/donations/platform/:name", async (req, reply) => {
    const p = platform(req.params.name);
    if (!p || p === "bynogame") return reply.code(404).send({ error: "Unknown platform." });
    const token = String(req.body?.token ?? "").trim();
    if (token.length < 20 || /\s/.test(token)) return reply.code(400).send({ error: `That does not look like a ${LABEL[p]} token.` });
    d.secrets.set(SECRET[p], token);
    d.activity.add("system", `${LABEL[p]} donations connected (token stored encrypted)`);
    return { ok: true, status: d.feeds[p].status() };
  });

  app.post<{ Params: { name: string } }>("/api/donations/platform/:name/forget", async (req, reply) => {
    const p = platform(req.params.name);
    if (!p) return reply.code(404).send({ error: "Unknown platform." });
    d.secrets.set(SECRET[p], null);
    d.feeds[p].stop();
    d.activity.add("system", `${LABEL[p]} donations disconnected`);
    return { ok: true };
  });

  /** BynoGame's key is read from its alert in OBS (a browser source with donate.bynogame.com/stream/…). */
  app.post("/api/donations/platform/bynogame/from-obs", async (_req, reply) => {
    try {
      const url = await d.obs.findBrowserUrl(/donate\.bynogame\.com\/stream\//i);
      const key = url ? bynogameKeyFrom(url) : null;
      if (!key) return reply.code(404).send({ error: "No BynoGame alert found in OBS (a browser source with donate.bynogame.com/stream/…)." });
      d.secrets.set("bynogameKey", key);
      d.activity.add("system", "BynoGame alert key read from OBS (stored encrypted)");
      return { ok: true, status: d.feeds.bynogame.status() };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** BynoGame's alert link as OBS has it (to see or change it here), and which source holds it. */
  app.get("/api/donations/platform/bynogame/link", async () => {
    const found = d.obs.snapshot().connected ? await d.obs.findBrowser(/donate\.bynogame\.com\/stream\//i).catch(() => null) : null;
    return { source: found?.name ?? null, url: found?.url ?? null };
  });

  /**
   * A new BynoGame alert link from the panel (a mistake fixed, or a new key from BynoGame): CamelBot keeps its key
   * and, when OBS has BynoGame's source, OBS gets the new link too.
   */
  app.post<{ Body: { url?: string } }>("/api/donations/platform/bynogame/link", async (req, reply) => {
    const url = String(req.body?.url ?? "").trim();
    const key = bynogameKeyFrom(url);
    if (!key) return reply.code(400).send({ error: "That is not a BynoGame alert link (https://donate.bynogame.com/stream/…). Copy it from BynoGame's OBS settings." });
    try {
      let inObs: string | null = null;
      if (d.obs.snapshot().connected) {
        const found = await d.obs.findBrowser(/donate\.bynogame\.com\/stream\//i);
        if (found) {
          await d.obs.setInputSettings(found.name, { url });
          await d.obs.refreshBrowser(found.name);
          inObs = found.name;
        }
      }
      d.secrets.set("bynogameKey", key);
      d.activity.add("system", `BynoGame alert link changed${inObs ? ` (OBS source "${inObs}" too)` : ""}; key stored encrypted`);
      return { ok: true, inObs, status: d.feeds.bynogame.status() };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /**
   * BynoGame's own alert in OBS. CamelBot gets BynoGame's donations itself and shows its own alert, so with both
   * showing viewers see every donation twice: hidden here in every scene (never deleted; Show puts it back).
   * A hidden browser page still runs and plays its sound unless OBS shuts it down, so hiding also turns on
   * "Shutdown source when not visible"; running = hidden but still running (its sound can still be heard).
   */
  app.get("/api/donations/platform/bynogame/obs-alert", async () => {
    if (!d.obs.snapshot().connected) return { obs: false, source: null, shown: false, running: false };
    const found = await d.obs.findBrowser(/donate\.bynogame\.com\/stream\//i).catch(() => null);
    if (!found) return { obs: true, source: null, shown: false, running: false };
    const places = await d.obs.placesOf(found.name).catch(() => []);
    const shown = places.some((p) => p.shown);
    const stops = await d.obs.browserStopsWhenHidden(found.name).catch(() => true);
    return { obs: true, source: found.name, shown, running: !shown && !stops };
  });

  app.post<{ Body: { shown?: boolean } }>("/api/donations/platform/bynogame/obs-alert", async (req, reply) => {
    const shown = req.body?.shown === true;
    try {
      const found = await d.obs.findBrowser(/donate\.bynogame\.com\/stream\//i);
      if (!found) return reply.code(404).send({ error: "No BynoGame alert found in OBS (a browser source with donate.bynogame.com/stream/…)." });
      const changed = await d.obs.setShownEverywhere(found.name, shown);
      // Left on when shown again: a shown alert works the same, its page just reloads when it comes back.
      if (!shown && !(await d.obs.browserStopsWhenHidden(found.name))) await d.obs.setInputSettings(found.name, { shutdown: true });
      d.activity.add("system", `BynoGame's own alert ("${found.name}") ${shown ? "shown again" : "hidden and stopped"} in OBS${changed ? "" : " (it already was hidden)"}`);
      return { ok: true, source: found.name, shown };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });
}
