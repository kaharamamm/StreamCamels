import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { Logger } from "../logger.js";
import { AiCreditsExhaustedError, AiRefusalError, type AiProvider, type AiRequest, type ProviderResult } from "./types.js";

/** Models that support Anthropic's server-side fallback on refusals. Haiku 5.5 does not; there the router falls back to Gemini. */
const SERVER_FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-5", "claude-fable-5-1", "claude-fable-5-2"]);

/** Searches per answer, and how often a paused search turn is sent back to continue. */
const MAX_SEARCHES = 2;
const MAX_CONTINUATIONS = 3;

/** How long to stop calling Claude after the account reports no credits left. */
const CREDITS_PAUSE_MS = 60 * 60 * 1000;

type MessagesClient = Pick<Anthropic["beta"]["messages"], "parse">;

/**
 * Claude via the Anthropic SDK, paid from the streamer's own Anthropic account (their API key). The character prompt
 * is cached between calls.
 */
export class ClaudeProvider implements AiProvider {
  readonly name = "claude" as const;
  readonly paid = true;
  private pausedUntil = 0;
  private cached: { key: string; client: MessagesClient } | undefined;
  private readonly key: () => string | undefined;
  private readonly modelOf: () => string;

  /** Key and model may be getters, so changes made in the panel apply to the next call. */
  constructor(
    apiKey: string | undefined | (() => string | undefined),
    model: string | (() => string),
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
    private readonly fixedClient?: MessagesClient,
  ) {
    this.key = typeof apiKey === "function" ? apiKey : () => apiKey;
    this.modelOf = typeof model === "function" ? model : () => model;
  }

  private get messages(): MessagesClient | undefined {
    if (this.fixedClient) return this.fixedClient;
    const key = this.key();
    if (!key) return undefined;
    if (this.cached?.key !== key) this.cached = { key, client: new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 }).beta.messages };
    return this.cached.client;
  }

  get model(): string {
    return this.modelOf();
  }

  available(): boolean {
    return this.messages !== undefined && this.now() >= this.pausedUntil;
  }

  async generate<T>(req: AiRequest<T>): Promise<ProviderResult<T>> {
    const messages = this.messages;
    if (!messages) throw new Error("Claude is not configured (no Anthropic API key)");
    const model = this.model;
    const serverFallback = SERVER_FALLBACK_MODELS.has(model);
    try {
      const tools = req.webSearch ? [{ type: "web_search_20260209" as const, name: "web_search" as const, max_uses: MAX_SEARCHES }] : undefined;
      const turns: Array<{ role: "user" | "assistant"; content: unknown }> = [{ role: "user", content: req.input }];
      const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 };
      // A search can make the server pause its turn; sending the turn back lets it continue (a few times at most).
      for (let round = 0; ; round++) {
        const res = await messages.parse({
          model,
          max_tokens: req.maxTokens ?? 2000,
          // 1-hour cache: a quiet chat would otherwise rebuild the character prompt every 5 minutes.
          system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral", ttl: "1h" } }],
          messages: turns as never,
          ...(tools ? { tools } : {}),
          output_config: { effort: req.effort ?? "low", format: betaZodOutputFormat(req.schema) },
          ...(serverFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        });
        usage.inputTokens += res.usage.input_tokens;
        usage.outputTokens += res.usage.output_tokens;
        usage.cacheReadTokens += res.usage.cache_read_input_tokens ?? 0;
        usage.cacheWriteTokens += res.usage.cache_creation_input_tokens ?? 0;
        usage.webSearches += (res.usage as { server_tool_use?: { web_search_requests?: number } | null }).server_tool_use?.web_search_requests ?? 0;
        if (res.stop_reason === "pause_turn" && round < MAX_CONTINUATIONS) {
          turns.push({ role: "assistant", content: res.content });
          continue;
        }
        if (res.stop_reason === "refusal") {
          throw new AiRefusalError(`Claude declined (${res.stop_details?.category ?? "no category"})`);
        }
        if (res.parsed_output === null || res.parsed_output === undefined) {
          throw new Error(`Claude returned no structured output (stop_reason ${res.stop_reason})`);
        }
        return { data: res.parsed_output as T, model: res.model, usage };
      }
    } catch (err) {
      if (err instanceof Anthropic.APIError && /credit balance/i.test(`${err.message} ${JSON.stringify(err.error ?? {})}`)) {
        this.pausedUntil = this.now() + CREDITS_PAUSE_MS;
        this.log.warn("Claude credits are used up; using the free backup for the next hour");
        throw new AiCreditsExhaustedError(err.message);
      }
      throw err;
    }
  }
}
