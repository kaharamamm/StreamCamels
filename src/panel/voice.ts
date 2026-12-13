import { createReadStream, existsSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { ActivityLog } from "../core/activity.js";
import type { ObsBridge } from "../obs/obs.js";
import type { Speech } from "../rewards/speech.js";
import type { SecretStore, SettingsStore } from "../settings/settings.js";
import { foldTr } from "../core/text.js";
import { sideFor, type VoiceBox, withSide } from "../voice/voices.js";
import type { SampleStore } from "../voice/samples.js";

export interface VoiceRoutesDeps {
  voices: VoiceBox;
  speech: Speech;
  settings: SettingsStore;
  secrets: SecretStore;
  obs: ObsBridge;
  activity: ActivityLog;
  spoken: () => Array<{ at: number; who: string; text: string; voice: string; lang: "tr" | "en" }>;
  skipSpeech: () => void;
  samples: SampleStore;
}

/** The Bot Voice screen: CamelBot's voice, the menu, designing voices, skipping speech. */
export function registerVoice(app: FastifyInstance, d: VoiceRoutesDeps): void {
  app.get("/api/voice", async () => ({
    current: d.voices.current(),
    heldForMs: d.voices.heldFor(),
    waiting: d.voices.waiting(),
    spoken: d.spoken(),
    hasKey: d.speech.hasKey(),
    settings: d.settings.get().voice,
    samples: d.samples.list(),
    /** Which saved voices (either side) have a sample to play (kept with them). */
    voiceAudio: Object.fromEntries(
      [d.settings.get().voice.defaultId, d.settings.get().voice.defaultEnId, ...d.settings.get().voice.menu.flatMap((m) => [m.voiceId, m.enVoiceId])]
        .filter(Boolean)
        .map((id) => [id, d.samples.hasVoiceAudio(id)]),
    ),
  }));

  /** A kept sample's audio (the Bot Voice screen's players). */
  app.get<{ Params: { id: string } }>("/api/voice/sample/:id", async (req, reply) => {
    const id = req.params.id.replace(/\.mp3$/, "");
    const file = id.startsWith("voice-") ? d.samples.voiceFile(id.slice(6)) : d.samples.file(id);
    if (!file || !existsSync(file)) return reply.code(404).send();
    return reply.type("audio/mpeg").send(createReadStream(file));
  });

  app.post<{ Body: { name?: string } }>("/api/voice/switch", async (req, reply) => {
    const res = await d.voices.request(String(req.body?.name ?? ""), "you", "panel");
    if (!res.ok) return reply.code(422).send({ error: res.code === "unknown" ? "That voice is not in the menu." : res.code === "noVoice" ? "CamelBot has no voice yet." : "Could not switch." });
    return { ok: true, voice: res.voice.name };
  });

  app.post("/api/voice/reset", async () => {
    await d.voices.reset("you");
    return { ok: true };
  });

  app.post("/api/voice/skip", async () => {
    d.skipSpeech();
    return { ok: true };
  });

  /**
   * Samples for a description, always in two sets: three in English and three in Turkish (owner, 3 Dec 2026). Both
   * use the same random seed so they come out as alike as ElevenLabs allows; they can still be different voices.
   * The King writes what each set says (owner, 3 Dec 2026: one fixed line for every voice was bad); without lines the
   * old default line is used. Costs credits for both sample texts.
   */
  // `only` makes one language's three samples (first start: the chat's language), else both (3 English, 3 Turkish).
  app.post<{ Body: { description?: string; name?: string; asDefault?: boolean; lines?: { en?: string; tr?: string }; only?: string } }>("/api/voice/design", { bodyLimit: 64 * 1024 }, async (req, reply) => {
    const description = String(req.body?.description ?? "").trim();
    const name = String(req.body?.name ?? "").trim() || "CamelBot";
    if (description.length < 20) return reply.code(400).send({ error: "Describe the voice in at least 20 characters." });
    const line = (lang: "en" | "tr") => String(req.body?.lines?.[lang] ?? "").replace(/\s+/g, " ").trim() || sampleText(lang, name);
    const lines = { en: line("en"), tr: line("tr") };
    const only = req.body?.only;
    const langs: Array<"en" | "tr"> = only === "en" || only === "tr" ? [only] : ["en", "tr"];
    for (const lang of langs) {
      const n = lines[lang].length;
      const which = lang === "tr" ? "Turkish" : "English";
      if (n < SAMPLE_LINE.min) return reply.code(400).send({ error: `The ${which} line needs at least ${SAMPLE_LINE.min} characters (it has ${n}).` });
      if (n > SAMPLE_LINE.max) return reply.code(400).send({ error: `The ${which} line can be at most ${SAMPLE_LINE.max} characters (it has ${n}).` });
    }
    const seed = Math.floor(Math.random() * 2_000_000_000);
    try {
      const made = await Promise.all(langs.map((lang) => d.speech.design(description, lines[lang], seed)));
      const sets = langs.map((lang, i) => ({ lang, ...made[i]! }));
      d.activity.add("system", `Voice samples made (${langs.map((l) => `3 ${l === "tr" ? "Turkish" : "English"}`).join(", ")}) for: "${description.slice(0, 100)}"`);
      // Kept on this PC so a refresh or another screen does not lose what was paid for.
      const t = d.samples.add({ name: name.slice(0, 24), description, asDefault: Boolean(req.body?.asDefault), sets });
      return { try: t };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /**
   * Keeps one sample of a try as one side of a voice: an English sample as its English side, a Turkish one as its
   * Turkish side (owner, 3 Dec 2026: one voice per name, never "CamelBot-TR" and "CamelBot-EN"). The voice is
   * CamelBot's own or a menu voice with the try's name, as the try was made for. A sample already saved in
   * ElevenLabs is reused, not saved again (no second voice slot).
   */
  app.post<{ Body: { tryId?: string; generatedVoiceId?: string } }>("/api/voice/save", async (req, reply) => {
    const t = d.samples.get(String(req.body?.tryId ?? ""));
    const generated = String(req.body?.generatedVoiceId ?? "");
    const lang = t?.sets.find((s) => s.previews.some((p) => p.generatedVoiceId === generated))?.lang;
    if (!t || !lang) return reply.code(404).send({ error: "That sample is gone; make new samples." });
    const v = d.settings.get().voice;
    const old = v.menu.find((m) => foldTr(m.name) === foldTr(t.name));
    if (!t.asDefault && !old && v.menu.length >= 12) return reply.code(409).send({ error: "The menu is full (12 voices)." });
    try {
      const voiceId = d.samples.savedVoiceFor(generated) ?? (await alreadyInAccount(generated)) ?? (await d.speech.save(generated, `${t.name} · ${lang.toUpperCase()}`, t.description));
      if (t.asDefault) {
        // The same name gets this side; a new name starts a new voice for CamelBot.
        const same = foldTr(v.defaultName) === foldTr(t.name);
        const next = withSide(same ? { voiceId: v.defaultId, enVoiceId: v.defaultEnId } : { voiceId: "", enVoiceId: "" }, lang, voiceId);
        d.settings.update("voice", { defaultId: next.voiceId, defaultEnId: next.enVoiceId, defaultName: t.name });
      } else {
        const next = withSide(old ?? { voiceId: "", enVoiceId: "" }, lang, voiceId);
        const entry = { name: old?.name ?? t.name, ...next, description: t.description.slice(0, 400) };
        d.settings.update("voice", { menu: old ? v.menu.map((m) => (m === old ? entry : m)) : [...v.menu, entry] });
      }
      // The try stays (the other samples too) until discarded; the kept one is playable with the voice.
      d.samples.markKept(t.id, generated, voiceId);
      const side = lang === "tr" ? "Turkish" : "English";
      d.activity.add("system", `Voice saved: ${t.name}'s ${side} side${t.asDefault ? " (CamelBot's own voice)" : " (menu)"}`);
      return { ok: true, voiceId, lang };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** A sample saved earlier (ElevenLabs keeps the sample's id as the voice's id), so keeping it again adds no voice. */
  async function alreadyInAccount(generated: string): Promise<string | null> {
    try {
      return (await d.speech.voices()).some((x) => x.id === generated) ? generated : null;
    } catch {
      return null;
    }
  }

  /**
   * The King hears a saved voice say a line of his own (on the panel only, not on stream), with the side CamelBot
   * would use for that line (English or Turkish). Costs credits per letter.
   */
  app.post<{ Body: { voiceId?: string; text?: string } }>("/api/voice/try", async (req, reply) => {
    const v = d.settings.get().voice;
    const id = String(req.body?.voiceId ?? "");
    const text = String(req.body?.text ?? "").replace(/\s+/g, " ").trim();
    const voices = [{ voiceId: v.defaultId, enVoiceId: v.defaultEnId }, ...v.menu].filter((x) => x.voiceId);
    const voice = id ? voices.find((x) => x.voiceId === id || x.enVoiceId === id) : undefined;
    if (!voice) return reply.code(404).send({ error: "That voice is not CamelBot's or in the menu." });
    if (text.length < 2) return reply.code(400).send({ error: "Write a line to hear." });
    const side = sideFor(voice, text);
    try {
      const file = await d.speech.speak(text.slice(0, 300), side.voiceId, d.settings.get().rewards.tts.model);
      return { url: `/overlay-tts/${file}`, lang: side.lang };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  /** Throws a try's samples away. */
  app.post<{ Body: { tryId?: string } }>("/api/voice/samples/discard", async (req, reply) => (d.samples.remove(String(req.body?.tryId ?? "")) ? { ok: true } : reply.code(404).send({ error: "Not found" })));

  /** Takes a voice off the menu (it stays in the ElevenLabs account). */
  app.post<{ Body: { name?: string } }>("/api/voice/menu/remove", async (req) => {
    const v = d.settings.get().voice;
    d.settings.update("voice", { menu: v.menu.filter((m) => m.name !== String(req.body?.name ?? "")) });
    return { ok: true };
  });
}

/** How long a sample line may be: ElevenLabs Voice Design takes 100 to 1000 characters. */
export const SAMPLE_LINE = { min: 100, max: 1000 } as const;

/** What the samples say when the King wrote no lines (100+ characters), in CamelBot's world, with the voice's name. */
export function sampleText(lang: "en" | "tr", name: string): string {
  return lang === "tr"
    ? `Selamlar kervan! Ben ${name}. Suyunu yanına al, yerine yerleş ve Kral'ın oyununu izle. İyi oyun da olsa kötü oyun da olsa, hepsini sana tek tek anlatacağım, hem de yüksek sesle!`
    : `Greetings, caravan! I am ${name}. Grab your water, settle in, and watch the King play. Good plays or bad plays, I will tell you every single one of them, loud and clear!`;
}
