import { copyFileSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "../db/database.js";

/**
 * Voice samples made on the Bot Voice screen, kept on this PC until one is kept or the try is discarded (owner: they
 * must survive a refresh or another screen; each try costs credits). The last few tries are kept; older ones and
 * their audio files are deleted. ElevenLabs may forget an old sample, so keeping one much later can fail.
 */

export interface SamplePreview {
  generatedVoiceId: string;
  seconds: number;
}

export interface SampleTry {
  id: string;
  at: number;
  name: string;
  description: string;
  /** Made for CamelBot's own voice (true) or for the menu. */
  asDefault: boolean;
  sets: Array<{ lang: "en" | "tr"; text: string; previews: SamplePreview[] }>;
  /** Samples of this try that were kept as voices (the try stays until discarded). */
  kept?: Array<{ generatedVoiceId: string; voiceId: string }>;
}

const KEEP_TRIES = 5;
const ID_RE = /^[A-Za-z0-9_-]{4,80}$/;

export class SampleStore {
  constructor(private readonly d: { db: Database; dir: string; now: () => number }) {}

  list(): SampleTry[] {
    const raw = (this.d.db.prepare("SELECT value FROM kv WHERE key = 'voice_samples'").get() as { value: string } | undefined)?.value;
    try {
      return raw ? (JSON.parse(raw) as SampleTry[]) : [];
    } catch {
      return [];
    }
  }

  private save(tries: SampleTry[]): void {
    this.d.db
      .prepare("INSERT INTO kv (key, value, updated_at) VALUES ('voice_samples', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(JSON.stringify(tries), this.d.now());
  }

  /** Where a sample's audio is on disk, or null for an id that is not safe as a file name. */
  file(generatedVoiceId: string): string | null {
    return ID_RE.test(generatedVoiceId) ? join(this.d.dir, `${generatedVoiceId}.mp3`) : null;
  }

  /** Keeps a new try: its audio as files, its details in the database. Returns it (newest first in list()). */
  add(t: { name: string; description: string; asDefault: boolean; sets: Array<{ lang: "en" | "tr"; text: string; previews: Array<{ generatedVoiceId: string; audio: string; seconds: number }> }> }): SampleTry {
    mkdirSync(this.d.dir, { recursive: true });
    const sets = t.sets.map((s) => ({
      lang: s.lang,
      text: s.text,
      previews: s.previews
        .filter((p) => this.file(p.generatedVoiceId))
        .map((p) => {
          // The audio comes as a data: URL with base64 MP3.
          writeFileSync(this.file(p.generatedVoiceId)!, Buffer.from(p.audio.replace(/^data:[^,]*,/, ""), "base64"));
          return { generatedVoiceId: p.generatedVoiceId, seconds: p.seconds };
        }),
    }));
    const entry: SampleTry = { id: `try-${this.d.now()}-${Math.random().toString(36).slice(2, 8)}`, at: this.d.now(), name: t.name, description: t.description, asDefault: t.asDefault, sets };
    const tries = [entry, ...this.list()];
    for (const old of tries.slice(KEEP_TRIES)) this.deleteFiles(old);
    this.save(tries.slice(0, KEEP_TRIES));
    return entry;
  }

  /**
   * Notes that a sample was saved as a voice (so keeping it again reuses that voice) and keeps its audio as the
   * voice's own sample (played on the Bot Voice screen). Which samples are in use now is read from the voice settings.
   */
  markKept(tryId: string, generatedVoiceId: string, voiceId: string): void {
    const tries = this.list();
    const t = tries.find((x) => x.id === tryId);
    if (!t) return;
    t.kept = [...(t.kept ?? []).filter((k) => k.generatedVoiceId !== generatedVoiceId), { generatedVoiceId, voiceId }];
    this.save(tries);
    const from = this.file(generatedVoiceId);
    const to = this.voiceFile(voiceId);
    if (from && to && existsSync(from)) copyFileSync(from, to);
  }

  /** A saved voice's sample on disk (kept when the voice was kept), or null. */
  voiceFile(voiceId: string): string | null {
    return ID_RE.test(voiceId) ? join(this.d.dir, `voice-${voiceId}.mp3`) : null;
  }

  hasVoiceAudio(voiceId: string): boolean {
    const f = this.voiceFile(voiceId);
    return Boolean(f && existsSync(f));
  }

  /** The voice a sample was saved as earlier, in any try, or null. */
  savedVoiceFor(generatedVoiceId: string): string | null {
    for (const t of this.list()) for (const k of t.kept ?? []) if (k.generatedVoiceId === generatedVoiceId) return k.voiceId;
    return null;
  }

  get(id: string): SampleTry | null {
    return this.list().find((t) => t.id === id) ?? null;
  }

  /** Forgets a try and deletes its audio. */
  remove(id: string): boolean {
    const tries = this.list();
    const t = tries.find((x) => x.id === id);
    if (!t) return false;
    this.deleteFiles(t);
    this.save(tries.filter((x) => x.id !== id));
    return true;
  }

  private deleteFiles(t: SampleTry): void {
    for (const s of t.sets)
      for (const p of s.previews) {
        const f = this.file(p.generatedVoiceId);
        if (f && existsSync(f)) unlinkSync(f);
      }
  }
}
