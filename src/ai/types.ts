import type { z } from "zod";

export type AiPurpose = "chat" | "order" | "memory" | "dota" | "stream" | "songs" | "lines" | "test";
export type AiEffort = "low" | "medium" | "high";

export interface AiRequest<T> {
  purpose: AiPurpose;
  /** Fixed instructions (the character). Kept identical between calls so the provider can cache it. */
  system: string;
  /** Per-call input: context + the message. */
  input: string;
  schema: z.ZodType<T>;
  effort?: AiEffort;
  maxTokens?: number;
  /** Who the call is for (a username), for the usage log. */
  who?: string;
  /** Let the model search the web when it needs to (Claude only; each search costs $0.01 plus the pages read). */
  webSearch?: boolean;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Web searches the model ran for this answer. */
  webSearches?: number;
}

export interface ProviderResult<T> {
  data: T;
  model: string;
  usage: AiUsage;
}

export interface AiProvider {
  readonly name: "claude" | "gemini";
  /** Has a key and is not paused (e.g. after running out of credits). */
  available(): boolean;
  /** Costs money per call (Claude) vs free tier (Gemini). */
  readonly paid: boolean;
  generate<T>(req: AiRequest<T>): Promise<ProviderResult<T>>;
}

export interface AiResult<T> extends ProviderResult<T> {
  provider: AiProvider["name"];
  usd: number;
}

/** What a failed answer used anyway: a refused, cut-off or unreadable answer is still billed. */
export interface Spent {
  model: string;
  usage: AiUsage;
}

const spentBy = new WeakMap<Error, Spent>();

/** Notes on an error what its call cost, so the router can count it. */
export function withSpent(err: Error, spent: Spent): Error {
  spentBy.set(err, spent);
  return err;
}

export function spentOf(err: unknown): Spent | undefined {
  return err instanceof Error ? spentBy.get(err) : undefined;
}

/** The model declined (safety classifier). The router tries the next provider. */
export class AiRefusalError extends Error {}

/** The account has no credits left; the provider pauses itself. */
export class AiCreditsExhaustedError extends Error {}

export class NoAiAvailableError extends Error {
  constructor(readonly attempts: string[]) {
    super(`No AI provider could answer (${attempts.join("; ") || "none configured"})`);
  }
}
