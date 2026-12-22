import { foldTr } from "../core/text.js";
import type { Logger } from "../logger.js";

export type SttProvider = "groq" | "gemini";

export interface SttDeps {
  groqKey: () => string | undefined;
  geminiKey: () => string | undefined;
  geminiModel: () => string;
  fetchImpl: typeof fetch;
  log: Logger;
  now: () => number;
}

/** Groq's free plan allows about 20 requests a minute; CamelBot stays under it (the King's words always go). */
const PER_MINUTE = 18;
const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_MODEL = "whisper-large-v3-turbo";
/** How long Groq rests after a failure while Gemini takes over. */
const GROQ_REST_MS = 60_000;

/** Letters and numbers only, Turkish letters folded, so "Altyazı M.K." and "altyazi m k" are the same. */
const bare = (text: string): string => foldTr(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Whisper's usual sentences for silence or noise. Only these, whole: an order that starts like one is an order. */
const NOISE = new Set(
  [
    "altyazı m.k.",
    "altyazı",
    "izlediğiniz için teşekkürler",
    "izlediğiniz için teşekkür ederim",
    "izlediğiniz için teşekkür ederiz",
    "abone ol",
    "abone olun",
    "abone olmayı unutmayın",
    "kanalıma abone olmayı unutmayın",
    "beğenmeyi ve abone olmayı unutmayın",
    "abone olmayı ve beğenmeyi unutmayın",
    "thank you",
    "thank you so much",
    "thank you very much",
    "thanks for watching",
    "thank you for watching",
    "thank you so much for watching",
    "please subscribe",
    "you",
  ].map(bare),
);

/** The clip holds nothing anyone said: a sound in brackets, only dots, or nothing but those sentences. */
export function isNoise(text: string): boolean {
  const known = (part: string) => bare(part) === "" || NOISE.has(bare(part)) || /^(?:\[[^\]]*\]|\([^)]*\))$/.test(part.trim());
  return known(text) || text.split(/(?<=[.!?…])\s+/).every(known);
}

/**
 * Speech to text for Discord voice: Groq's Whisper (fast; free plan, or $0.04 an hour of sound) when a Groq key is
 * set, else Gemini (the AI key CamelBot may already have). Each clip is one short WAV.
 */
export class SpeechToText {
  private readonly recent: number[] = [];
  private groqPausedUntil = 0;
  /** Why Groq does not work now while Gemini takes over (a wrong key, for example); null when it does. */
  trouble: string | null = null;
  private day = "";
  private counts = { clips: 0, seconds: 0 };

  constructor(private readonly d: SttDeps) {}

  /** Who turns speech into text now; null = nobody (no key). */
  provider(): SttProvider | null {
    if (this.d.groqKey() && this.d.now() >= this.groqPausedUntil) return "groq";
    if (this.d.geminiKey()) return "gemini";
    return this.d.groqKey() ? "groq" : null;
  }

  /** Clips and seconds of sound turned into text today (panel); one that failed does not count. */
  today(): { clips: number; seconds: number } {
    return this.day === this.dayKey() ? { ...this.counts } : { clips: 0, seconds: 0 };
  }

  /**
   * The words in the clip ("" for none, noise, or too many clips this minute when `priority` is false). What `keep`
   * says yes to (CamelBot's name is in it) is never dropped as noise.
   */
  async transcribe(clip: Buffer, seconds: number, opts: { prompt: string; priority: boolean; keep?: (text: string) => boolean }): Promise<string> {
    const now = this.d.now();
    while (this.recent.length && now - (this.recent[0] ?? 0) > 60_000) this.recent.shift();
    if (!opts.priority && this.recent.length >= PER_MINUTE) return "";
    const provider = this.provider();
    if (!this.d.groqKey()) this.trouble = null;
    if (!provider) return "";
    this.recent.push(now);
    const text = provider === "groq" ? await this.groqOrGemini(clip, opts.prompt) : await this.gemini(clip, opts.prompt);
    if (text === null) return "";
    this.count(seconds);
    const clean = text.replace(/\s+/g, " ").trim();
    return isNoise(clean) && !opts.keep?.(clean) ? "" : clean;
  }

  /** Groq; when it fails, Gemini takes over for a minute. null = over Groq's limit and no Gemini key: the clip is skipped. */
  private async groqOrGemini(clip: Buffer, prompt: string): Promise<string | null> {
    try {
      const text = await this.groq(clip, prompt);
      this.trouble = null;
      if (text !== null) return text;
    } catch (err) {
      if (!this.d.geminiKey()) throw err;
      this.trouble = (err as Error).message;
      this.d.log.warn({ err: this.trouble }, "Groq speech-to-text failed; Gemini takes over for a minute");
    }
    this.groqPausedUntil = this.d.now() + GROQ_REST_MS;
    return this.d.geminiKey() ? this.gemini(clip, prompt) : null;
  }

  /** null = over the free plan's limit. */
  private async groq(clip: Buffer, prompt: string): Promise<string | null> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(clip)], { type: "audio/wav" }), "clip.wav");
    form.append("model", GROQ_MODEL);
    form.append("response_format", "json");
    form.append("temperature", "0");
    if (prompt) form.append("prompt", prompt.slice(0, 200));
    const res = await this.d.fetchImpl(GROQ_URL, { method: "POST", headers: { authorization: `Bearer ${this.d.groqKey() ?? ""}` }, body: form });
    if (res.status === 429) {
      this.d.log.warn("Groq speech-to-text limit reached; pausing it for a minute");
      return null;
    }
    if (!res.ok) throw new Error(`Groq speech to text answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    return ((await res.json()) as { text?: string }).text ?? "";
  }

  private async gemini(clip: Buffer, prompt: string): Promise<string> {
    const model = this.d.geminiModel();
    const res = await this.d.fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": this.d.geminiKey() ?? "" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inline_data: { mime_type: "audio/wav", data: clip.toString("base64") } },
              {
                text: `Write down exactly what is said in this voice-chat clip, in the language it is spoken in. Output only the words, nothing else; output nothing if no one speaks.${prompt ? ` Names that may come up: ${prompt}` : ""}`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 400 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini speech to text answered ${res.status}`);
    const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    return json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  }

  private dayKey(): string {
    return new Date(this.d.now()).toISOString().slice(0, 10);
  }

  private count(seconds: number): void {
    const day = this.dayKey();
    if (day !== this.day) {
      this.day = day;
      this.counts = { clips: 0, seconds: 0 };
    }
    this.counts.clips++;
    this.counts.seconds += seconds;
  }
}
