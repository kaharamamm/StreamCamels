import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actionSchema } from "../brain/persona.js";
import type { DiscordBot } from "../discord/discord.js";

/** The Discord screen: the connection, the server, voice, the live message, the sub role and linked accounts. */
export function registerDiscord(app: FastifyInstance, discord: DiscordBot): void {
  const run = async <T>(reply: { code: (n: number) => { send: (b: unknown) => unknown } }, fn: () => Promise<T>) => {
    try {
      return (await fn()) ?? { ok: true };
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
  };

  app.get("/api/discord", async () => discord.status());

  /** Connects again (after the token or the portal switches changed). */
  app.post("/api/discord/connect", async (_req, reply) => run(reply, () => discord.start()));

  /** Makes another server CamelBot is on the active one. */
  app.post<{ Body: { id?: string } }>("/api/discord/server", async (req, reply) =>
    run(reply, async () => {
      discord.pickServer(String(req.body?.id ?? ""));
    }),
  );

  app.post<{ Body: { channelId?: string | null } }>("/api/discord/voice/join", async (req, reply) => run(reply, () => discord.joinById(req.body?.channelId ?? null)));

  app.post("/api/discord/voice/leave", async () => {
    discord.leave();
    return { ok: true };
  });

  app.post("/api/discord/live/test", async (_req, reply) => run(reply, () => discord.wentLive(true)));

  app.post("/api/discord/sub-role", async (_req, reply) => run(reply, () => discord.createSubRole()));

  /** The server as CamelBot sees it (channels, private ones, roles and their rights, settings). */
  app.get("/api/discord/layout", async () => discord.layout());

  /** A list of Discord orders run without the AI: `apply: false` checks it, `apply: true` runs it. */
  const plan = z.object({ actions: z.array(actionSchema).min(1).max(400), apply: z.boolean() });
  app.post("/api/discord/plan", async (req, reply) => {
    const body = plan.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    return run(reply, () => discord.runPlan(body.data.actions, body.data.apply));
  });

  /** Posts the "Become a tester" button in a channel. */
  app.post<{ Body: { channelId?: string } }>("/api/discord/testers/button", async (req, reply) => run(reply, () => discord.testers.postButton(String(req.body?.channelId ?? ""))));

  /** Makes the products' forum posts and tags now (also after every save of the list). */
  app.post("/api/discord/studio/sync", async (_req, reply) => run(reply, async () => ({ done: await discord.feeds.syncProducts() })));

  /** Checks for new releases and clips now (they are also checked every 15 and 5 minutes). */
  app.post("/api/discord/feeds/check", async (_req, reply) =>
    run(reply, async () => ({ releases: await discord.feeds.checkReleases(), clips: await discord.feeds.checkClips() })),
  );

  app.get("/api/discord/links", async () => discord.links.all());

  app.delete<{ Params: { id: string } }>("/api/discord/links/:id", async (req, reply) => {
    if (!discord.unlink(req.params.id)) return reply.code(404).send({ error: "No such link." });
    return { ok: true };
  });
}
