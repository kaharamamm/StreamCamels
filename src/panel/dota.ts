import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { DotaService } from "../dota/dota.js";
import type { DotaKnowledge } from "../dota/knowledge/kb.js";
import { findDotaDir, gsiConfigPath, gsiInstalled, writeGsiConfig } from "../dota/gsi.js";
import type { LaunchOption } from "../dota/launchOption.js";
import type { DotaSettingsCopy } from "../dota/dotaSettings.js";
import { parseAccountId, rankText, vanityName } from "../dota/ids.js";
import type { OpenDota } from "../dota/opendota.js";
import type { SteamWeb } from "../dota/steam.js";
import type { SettingsStore } from "../settings/settings.js";

export interface DotaRoutesDeps {
  port: number;
  dota: DotaService;
  opendota: OpenDota;
  steam: SteamWeb;
  settings: SettingsStore;
  activity: ActivityLog;
  knowledge: DotaKnowledge;
  launchOption: LaunchOption;
  dotaSettings: DotaSettingsCopy;
}

/** Dota's own game data (from Dota on this PC) and the panel's Dota controls. */
export function registerDota(app: FastifyInstance, d: DotaRoutesDeps): void {
  const url = () => `http://127.0.0.1:${d.port}/dota/gsi`;

  // Dota posts JSON without a dependable content type; this route reads any body as JSON. The private server only
  // listens on 127.0.0.1 and the token in the body proves it is CamelBot's Dota config.
  void app.register(async (sub) => {
    sub.removeAllContentTypeParsers();
    sub.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => {
      try {
        done(null, JSON.parse(String(body || "{}")));
      } catch {
        done(null, {});
      }
    });
    sub.post("/dota/gsi", async (req, reply) => (d.dota.onGsi(req.body) ? reply.code(200).send() : reply.code(403).send()));
  });

  // Steam's launch option for Dota (-gamestateintegration), checked and added from the panel.
  app.get("/api/dota/launch-option", async () => d.launchOption.view());
  app.post("/api/dota/launch-option", async (_req, reply) => {
    try {
      return { message: await d.launchOption.apply() };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  // One account's Dota settings (hotkeys, options, chat wheel, hero grids and builds) saved and applied to another.
  app.get("/api/dota/settings-copy", async () => d.dotaSettings.view());
  for (const action of ["save", "apply", "undo"] as const) {
    app.post(`/api/dota/settings-copy/${action}`, async (_req, reply) => {
      try {
        return { message: await d.dotaSettings[action]() };
      } catch (err) {
        return reply.code(409).send({ error: (err as Error).message });
      }
    });
  }

  app.get("/api/dota", async () => {
    const dir = await findDotaDir(d.settings.get().dota.gamePath);
    return {
      ...d.dota.status(),
      setup: { dotaDir: dir, installed: dir ? gsiInstalled(dir, url(), d.dota.token()) : false, configFile: dir ? gsiConfigPath(dir) : null },
    };
  });

  app.post("/api/dota/install", async (_req, reply) => {
    const dir = await findDotaDir(d.settings.get().dota.gamePath);
    if (!dir) return reply.code(404).send({ error: "Dota 2 was not found. Set its folder (…\\dota 2 beta\\game\\dota) in Settings → Dota." });
    try {
      const file = writeGsiConfig(dir, url(), d.dota.token());
      d.activity.add("dota", "Dota connection installed", { File: file });
      return { ok: true, file };
    } catch (err) {
      return reply.code(500).send({ error: `Could not write the Dota config: ${(err as Error).message}` });
    }
  });

  app.get("/api/dota/knowledge", async () => ({ ...d.knowledge.status(), notes: d.knowledge.notes() }));

  app.post<{ Body: { full?: boolean } }>("/api/dota/knowledge/refresh", async (req) => {
    const full = req.body?.full === true;
    if (!d.knowledge.update(full)) return { ok: true, already: true };
    d.activity.add("dota", `Dota knowledge ${full ? "full rebuild" : "update"} started from the panel`);
    return { ok: true };
  });

  app.post<{ Body: { id?: number } }>("/api/dota/knowledge/notes/remove", async (req, reply) =>
    d.knowledge.removeNote(Number(req.body?.id)) ? { ok: true } : reply.code(404).send({ error: "No such note." }),
  );

  app.post<{ Body: { names?: string[] } }>("/api/dota/party", async (req) => {
    const problem = d.dota.setParty((req.body?.names ?? []).map(String));
    return { ok: !problem, problem: problem ?? null, party: d.dota.status().party };
  });

  /** What a pasted ID or link points to: the account id, its Steam name and rank, to check before adding it. */
  app.post<{ Body: { text?: string } }>("/api/dota/lookup", async (req, reply) => {
    const text = String(req.body?.text ?? "");
    let id = parseAccountId(text);
    const vanity = id ? null : vanityName(text);
    if (vanity) {
      if (!d.steam.available()) return reply.code(400).send({ error: "That link has a custom name. Paste the Dotabuff or OpenDota link, or add a Steam key first." });
      const steam64 = await d.steam.resolveVanity(vanity).catch(() => null);
      id = steam64 ? parseAccountId(steam64) : null;
    }
    if (!id) return reply.code(400).send({ error: "Paste a Dotabuff, OpenDota or Steam profile link, or the account number." });
    const p = await d.opendota.player(id).catch(() => null);
    return { id, name: p?.name ?? null, rank: p ? rankText(p.rankTier, p.leaderboard) : null, public: Boolean(p?.name) };
  });
}
