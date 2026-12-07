import type { FastifyInstance } from "fastify";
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

  app.get("/api/discord/links", async () => discord.links.all());

  app.delete<{ Params: { id: string } }>("/api/discord/links/:id", async (req, reply) => {
    if (!discord.unlink(req.params.id)) return reply.code(404).send({ error: "No such link." });
    return { ok: true };
  });
}
