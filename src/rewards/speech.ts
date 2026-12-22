import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Logger } from "../logger.js";
import type { SpeechMeter } from "../voice/meter.js";

/**
 * Text to speech with ElevenLabs, for the "CamelBot reads your message" channel-point reward. The audio is saved in
 * data/tts and played by the alerts page in OBS. Nothing is spoken until the owner picks CamelBot's voice.
 * Every character is counted on the meter; what CamelBot says on its own ("auto") stops at the monthly limit, what the
 * King presses himself ("king") is only counted.
 */

/** Who asked for a line: CamelBot on its own (stops at the monthly limit) or the King on the panel (counted only). */
export type SpeechBy = "auto" | "king";

export interface Voice {
  id: string;
  name: string;
  /** "premade", "cloned", "generated", "professional"… */
  category: string;
  /** ElevenLabs' own sample of the voice (hosted by them; listening makes no new audio). */
  previewUrl: string | null;
}

const API = "https://api.elevenlabs.io/v1";

/** ElevenLabs' permission names (in its 401 answer) as its API-key page shows them. */
const PERMISSION: Record<string, string> = {
  voice_generation: "Voice Generation",
  text_to_speech: "Text to Speech",
  voices_read: "Voices: Read",
  voices_write: "Voices: Write",
  user_read: "User: Read",
};

/**
 * A failed ElevenLabs answer as something the King can act on. ElevenLabs keys can be limited to some permissions;
 * a missing one is named with where to switch it on.
 */
async function failure(res: Response): Promise<Error> {
  const text = await res.text();
  const perm = /missing the permission ([a-z_]+)/.exec(text)?.[1];
  if (perm)
    return new Error(
      `The ElevenLabs key may not do this: it lacks the "${PERMISSION[perm] ?? perm}" permission. On elevenlabs.io open Developers → API Keys, give the key that permission (or make a key for CamelBot with Text to Speech, Voice Generation and Voices), then paste it in Settings → Voice → ElevenLabs API key.`,
    );
  return new Error(`ElevenLabs answered ${res.status}: ${text.slice(0, 200)}`);
}
/** Old clips are deleted after a day. */
const KEEP_MS = 24 * 3_600_000;
/** A line that takes longer than this is not coming; whoever waits behind it (a reward, Discord talk) goes on. */
const TIMEOUT_MS = 45_000;

export class Speech {
  constructor(
    private readonly d: {
      apiKey: () => string | undefined;
      fetchImpl: typeof fetch;
      dir: string;
      log: Logger;
      now: () => number;
      meter?: SpeechMeter;
    },
  ) {}

  /** Checks the monthly limit before paying for a line. */
  private before(text: string, by: SpeechBy): void {
    if (by === "auto") this.d.meter?.check(text.length);
  }

  hasKey(): boolean {
    return Boolean(this.d.apiKey());
  }

  /** The voices in the owner's ElevenLabs account. */
  async voices(): Promise<Voice[]> {
    const key = this.d.apiKey();
    if (!key) throw new Error("No ElevenLabs key");
    const res = await this.d.fetchImpl(`${API}/voices`, { headers: { "xi-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw await failure(res);
    const body = (await res.json()) as { voices?: Array<{ voice_id: string; name: string; category?: string; preview_url?: string | null }> };
    return (body.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name, category: v.category ?? "", previewUrl: v.preview_url ?? null }));
  }

  /** Speaks the text with the voice and returns the saved file's name (served at /overlay-tts/<name>). */
  async speak(text: string, voiceId: string, model: string, by: SpeechBy = "auto"): Promise<string> {
    const key = this.d.apiKey();
    if (!key) throw new Error("No ElevenLabs key");
    if (!voiceId) throw new Error("No voice picked for CamelBot yet");
    this.before(text, by);
    const res = await this.d.fetchImpl(`${API}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw await failure(res);
    this.d.meter?.add(text.length);
    const bytes = Buffer.from(await res.arrayBuffer());
    mkdirSync(this.d.dir, { recursive: true });
    const name = `tts-${this.d.now()}.mp3`;
    writeFileSync(join(this.d.dir, name), bytes);
    this.cleanup();
    return name;
  }

  /** Speaks the text as raw 24 kHz mono 16-bit PCM (Discord voice plays it without ffmpeg). */
  async pcm(text: string, voiceId: string, model: string, by: SpeechBy = "auto"): Promise<Buffer> {
    const key = this.d.apiKey();
    if (!key) throw new Error("No ElevenLabs key");
    if (!voiceId) throw new Error("No voice picked for CamelBot yet");
    this.before(text, by);
    const res = await this.d.fetchImpl(`${API}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=pcm_24000`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/pcm" },
      body: JSON.stringify({ text, model_id: model }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw await failure(res);
    this.d.meter?.add(text.length);
    return Buffer.from(await res.arrayBuffer());
  }

  /**
   * Designs a voice from a description (ElevenLabs Voice Design): three samples to listen to. Costs credits for the
   * sample text, once per call. Nothing is saved to the account until save().
   */
  async design(description: string, text?: string, seed?: number): Promise<{ text: string; previews: Array<{ generatedVoiceId: string; audio: string; seconds: number }> }> {
    const key = this.d.apiKey();
    if (!key) throw new Error("No ElevenLabs key");
    const body: Record<string, unknown> = { voice_description: description.slice(0, 1000) };
    if (seed !== undefined) body.seed = seed;
    if (text && text.trim().length >= 100) body.text = text.trim().slice(0, 1000);
    else body.auto_generate_text = true;
    const res = await this.d.fetchImpl(`${API}/text-to-voice/design`, { method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw await failure(res);
    const r = (await res.json()) as { text?: string; previews?: Array<{ generated_voice_id: string; audio_base_64: string; duration_secs?: number; media_type?: string }> };
    // The King's own press: counted (the sample text once), never stopped.
    this.d.meter?.add((r.text ?? "").length);
    return {
      text: r.text ?? "",
      previews: (r.previews ?? []).map((p) => ({ generatedVoiceId: p.generated_voice_id, audio: `data:${p.media_type ?? "audio/mpeg"};base64,${p.audio_base_64}`, seconds: p.duration_secs ?? 0 })),
    };
  }

  /** Saves a designed sample as a voice in the owner's ElevenLabs account (uses one voice slot). Returns its id. */
  async save(generatedVoiceId: string, name: string, description: string): Promise<string> {
    const key = this.d.apiKey();
    if (!key) throw new Error("No ElevenLabs key");
    const res = await this.d.fetchImpl(`${API}/text-to-voice`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ voice_name: `CamelBot · ${name}`.slice(0, 100), voice_description: description.slice(0, 1000), generated_voice_id: generatedVoiceId }),
    });
    if (!res.ok) throw await failure(res);
    const r = (await res.json()) as { voice_id?: string };
    if (!r.voice_id) throw new Error("ElevenLabs did not return the new voice");
    return r.voice_id;
  }

  private cleanup(): void {
    try {
      for (const f of readdirSync(this.d.dir)) {
        const p = join(this.d.dir, f);
        if (/^tts-\d+\.mp3$/.test(f) && this.d.now() - statSync(p).mtimeMs > KEEP_MS) unlinkSync(p);
      }
    } catch (err) {
      this.d.log.debug({ err: (err as Error).message }, "old tts clips not cleaned");
    }
  }
}
