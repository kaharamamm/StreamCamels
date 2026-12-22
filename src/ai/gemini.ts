import { z } from "zod";
import { AiRefusalError, type AiProvider, type AiRequest, type ProviderResult } from "./types.js";

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number };
  modelVersion?: string;
}

/** Gemini counts its thinking in the answer's limit: this much more, so that a long thought does not cut the answer off. */
const THINKING_ROOM = 4000;

/** Free-tier Google Gemini, used when Claude is unavailable, out of budget, or declines. */
export class GeminiProvider implements AiProvider {
  readonly name = "gemini" as const;
  readonly paid = false;

  private readonly key: () => string | undefined;
  private readonly modelOf: () => string;

  /** Key and model may be getters, so changes made in the panel apply to the next call. */
  constructor(
    apiKey: string | undefined | (() => string | undefined),
    model: string | (() => string),
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.key = typeof apiKey === "function" ? apiKey : () => apiKey;
    this.modelOf = typeof model === "function" ? model : () => model;
  }

  private get apiKey(): string | undefined {
    return this.key();
  }

  private get model(): string {
    return this.modelOf();
  }

  available(): boolean {
    return Boolean(this.apiKey);
  }

  async generate<T>(req: AiRequest<T>): Promise<ProviderResult<T>> {
    if (!this.apiKey) throw new Error("Gemini is not configured (GEMINI_API_KEY missing)");
    const schema = JSON.stringify(z.toJSONSchema(req.schema));
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [
        {
          role: "user",
          parts: [{ text: `${req.input}\n\nReturn only one JSON object that matches this JSON schema exactly:\n${schema}` }],
        },
      ],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: (req.maxTokens ?? 2000) + THINKING_ROOM },
    };
    const res = await this.fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      },
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${text.slice(0, 200)}`);
    const json = JSON.parse(text) as GeminiResponse;
    if (json.promptFeedback?.blockReason) throw new AiRefusalError(`Gemini blocked the prompt (${json.promptFeedback.blockReason})`);
    const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!out) throw new AiRefusalError(`Gemini returned nothing (${json.candidates?.[0]?.finishReason ?? "no reason"})`);

    const parsed = req.schema.safeParse(JSON.parse(stripFence(out)));
    if (!parsed.success) throw new Error(`Gemini output did not match the schema: ${parsed.error.issues[0]?.message ?? ""}`);
    const u = json.usageMetadata ?? {};
    return {
      data: parsed.data,
      model: json.modelVersion ?? this.model,
      usage: {
        inputTokens: u.promptTokenCount ?? 0,
        outputTokens: u.candidatesTokenCount ?? 0,
        cacheReadTokens: u.cachedContentTokenCount ?? 0,
        cacheWriteTokens: 0,
      },
    };
  }
}

function stripFence(s: string): string {
  return s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}
