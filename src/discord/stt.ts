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
/** Whisper's usual words for silence or noise; a clip that says only this is dropped. */
const NOISE = /^(?:altyaz[ıi].*|thanks? (?:you|for watching).*|thank you\.?|abone ol.*|izledi[gğ]iniz i[cç]in te[sş]ekk[uü]rler.*|\[.*\]|\(.*\)|you|\.+)$/i;

/**
 * Speech to text for Discord voice: Groq's Whisper (fast; free plan, or $0.04 an hour of sound) when a Groq key is
 * set, else Gemini (the AI key CamelBot may already have). Each clip is one short WAV.
 */
export class SpeechToText {
  private readonly recent: number[] = [];
  private groqPausedUntil = 0;
  private day = "";
  private counts = { clips: 0, seconds: 0 };

  constructor(private readonly d: SttDeps) {}

  /** Who turns speech into text now; null = nobody (no key). */
  provider(): SttProvider | null {
    if (this.d.groqKey() && this.d.now() >= this.groqPausedUntil) return "groq";
    if (this.d.geminiKey()) return "gemini";
    return this.d.groqKey() ? "groq" : null;
  }

  /** Clips and seconds of sound turned into text today (panel). */
  today(): { clips: number; seconds: number } {
    return this.day === this.dayKey() ? { ...this.counts } : { clips: 0, seconds: 0 };
  }

  /** The words in the clip ("" for none, noise, or too many clips this minute when `priority` is false). */
  async transcribe(clip: Buffer, seconds: number, opts: { prompt: string; priority: boolean }): Promise<string> {
    const now = this.d.now();
    while (this.recent.length && now - (this.recent[0] ?? 0) > 60_000) this.recent.shift();
    if (!opts.priority && this.recent.length >= PER_MINUTE) return "";
    const provider = this.provider();
    if (!provider) return "";
    this.recent.push(now);
    this.count(seconds);
    const text = provider === "groq" ? await this.groq(clip, opts.prompt) : await this.gemini(clip, opts.prompt);
    const clean = text.replace(/\s+/g, " ").trim();
    return NOISE.test(clean) ? "" : clean;
  }

  private async groq(clip: Buffer, prompt: string): Promise<string> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(clip)], { type: "audio/wav" }), "clip.wav");
    form.append("model", GROQ_MODEL);
    form.append("response_format", "json");
    form.append("temperature", "0");
    if (prompt) form.append("prompt", prompt.slice(0, 200));
    const res = await this.d.fetchImpl(GROQ_URL, { method: "POST", headers: { authorization: `Bearer ${this.d.groqKey() ?? ""}` }, body: form });
    if (res.status === 429) {
      // Over the free plan's limit: Gemini takes over for a minute (or the clip is skipped).
      this.groqPausedUntil = this.d.now() + 60_000;
      this.d.log.warn("Groq speech-to-text limit reached; pausing it for a minute");
      return this.d.geminiKey() ? this.gemini(clip, prompt) : "";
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
