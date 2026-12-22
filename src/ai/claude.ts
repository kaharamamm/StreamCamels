import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { Logger } from "../logger.js";
import { AiCreditsExhaustedError, AiRefusalError, spentOf, withSpent, type AiProvider, type AiRequest, type ProviderResult } from "./types.js";

/** Models that support Anthropic's server-side fallback on refusals. Haiku 5.5 does not; there the router falls back to Gemini. */
const SERVER_FALLBACK_MODELS = new Set(["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-5", "claude-fable-5-1", "claude-fable-5-2"]);

/**
 * The model that answers when an account may not use the picked one: the 5.6 models refuse accounts that keep data for
 * less than 30 days (HTTP 400), and an older key may not know them yet. Same price.
 */
const OLDER_MODEL: Record<string, string> = { "claude-opus-5-6": "claude-opus-5-5", "claude-sonnet-5-6": "claude-sonnet-5-5" };
const NOT_FOR_THIS_ACCOUNT = new Set([400, 403, 404]);
/** How long the older model answers before the picked one is asked again. */
const OLDER_MS = 60 * 60 * 1000;

/** Searches per answer, and how often a paused search turn is sent back to continue. */
const MAX_SEARCHES = 2;
const MAX_CONTINUATIONS = 3;

/** Refusals before any output that Anthropic bills; the other categories cost nothing then (its pricing page, Dec 2026). */
const BILLED_REFUSALS = new Set(["bio", "frontier_llm", "reasoning_extraction"]);

/** How long one try may take, and how often it is tried again: chat should not wait minutes before Gemini answers. */
const TRY_MS = 60_000;
const TRY_WITH_SEARCH_MS = 120_000;
const RETRIES = 1;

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
  /** The picked model that was refused for this key, and until when its older one answers. */
  private refused: { model: string; key: string | undefined; until: number } | undefined;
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
    if (this.cached?.key !== key) this.cached = { key, client: new Anthropic({ apiKey: key, maxRetries: RETRIES, timeout: TRY_MS }).beta.messages };
    return this.cached.client;
  }

  get model(): string {
    return this.modelOf();
  }

  available(): boolean {
    return this.messages !== undefined && this.now() >= this.pausedUntil;
  }

  async generate<T>(req: AiRequest<T>): Promise<ProviderResult<T>> {
    const model = this.model;
    const older = OLDER_MODEL[model];
    if (!older) return this.ask(model, req);
    const r = this.refused;
    if (r && r.model === model && r.key === this.key() && this.now() < r.until) return this.ask(older, req);
    try {
      return await this.ask(model, req);
    } catch (err) {
      if (!(err instanceof Anthropic.APIError) || !NOT_FOR_THIS_ACCOUNT.has(err.status ?? 0) || spentOf(err)) throw err;
      const res = await this.ask(older, req);
      // Only now is it certain that the model was the problem, and not the request.
      this.refused = { model, key: this.key(), until: this.now() + OLDER_MS };
      this.log.warn({ err: err.message, model, older }, "This Anthropic account cannot use the picked Claude model; the older one answers for the next hour");
      return res;
    }
  }

  private async ask<T>(model: string, req: AiRequest<T>): Promise<ProviderResult<T>> {
    const messages = this.messages;
    if (!messages) throw new Error("Claude is not configured (no Anthropic API key)");
    const serverFallback = SERVER_FALLBACK_MODELS.has(model);
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 };
    let answeredBy = model;
    // The answer is read here, not by the SDK: it throws on a cut-off answer before the tokens it used can be counted.
    const { type, schema } = betaZodOutputFormat(req.schema);
    try {
      const tools = req.webSearch ? [{ type: "web_search_20260209" as const, name: "web_search" as const, max_uses: MAX_SEARCHES }] : undefined;
      const turns: Array<{ role: "user" | "assistant"; content: unknown }> = [{ role: "user", content: req.input }];
      // A search can make the server pause its turn; sending the turn back lets it continue (a few times at most).
      for (let round = 0; ; round++) {
        const res = await messages.parse(
          {
            model,
            max_tokens: req.maxTokens ?? 2000,
            // 1-hour cache: a quiet chat would otherwise rebuild the character prompt every 5 minutes.
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral", ttl: "1h" } }],
            messages: turns as never,
            ...(tools ? { tools } : {}),
            output_config: { effort: req.effort ?? "low", format: { type, schema } },
            ...(serverFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
          },
          { timeout: req.webSearch ? TRY_WITH_SEARCH_MS : TRY_MS },
        );
        const refused = res.stop_reason === "refusal" ? (res.stop_details?.category ?? "no category") : null;
        answeredBy = res.model;
        if (refused === null || res.usage.output_tokens > 0 || BILLED_REFUSALS.has(refused)) {
          usage.inputTokens += res.usage.input_tokens;
          usage.outputTokens += res.usage.output_tokens;
          usage.cacheReadTokens += res.usage.cache_read_input_tokens ?? 0;
          usage.cacheWriteTokens += res.usage.cache_creation_input_tokens ?? 0;
          usage.webSearches += (res.usage as { server_tool_use?: { web_search_requests?: number } | null }).server_tool_use?.web_search_requests ?? 0;
        }
        if (res.stop_reason === "pause_turn" && round < MAX_CONTINUATIONS) {
          turns.push({ role: "assistant", content: res.content });
          continue;
        }
        if (refused !== null) throw new AiRefusalError(`Claude declined (${refused})`);
        const data = readAnswer(res.content, req.schema);
        if (data === undefined) throw new Error(`Claude returned no usable answer (stop_reason ${res.stop_reason})`);
        return { data, model: res.model, usage };
      }
    } catch (err) {
      if (err instanceof Anthropic.APIError && /credit balance/i.test(`${err.message} ${JSON.stringify(err.error ?? {})}`)) {
        this.pausedUntil = this.now() + CREDITS_PAUSE_MS;
        this.log.warn("Claude credits are used up; using the free backup for the next hour");
        throw new AiCreditsExhaustedError(err.message);
      }
      const used = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + usage.webSearches;
      throw used > 0 && err instanceof Error ? withSpent(err, { model: answeredBy, usage }) : err;
    }
  }
}

/** The answer's JSON, checked against its schema: the last text block that holds one (a search answer has several), else all of them together. */
function readAnswer<T>(content: ReadonlyArray<{ type: string; text?: string }>, schema: AiRequest<T>["schema"]): T | undefined {
  const texts = content.flatMap((b) => (b.type === "text" && b.text ? [b.text] : []));
  for (const text of [...texts].reverse().concat(texts.length > 1 ? [texts.join("")] : [])) {
    try {
      const parsed = schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON (a cut-off answer, words before a search).
    }
  }
  return undefined;
}
