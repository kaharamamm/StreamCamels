/**
 * Sound for Discord voice, without ffmpeg: Discord plays and sends 48 kHz stereo 16-bit PCM (Opus inside);
 * ElevenLabs speaks 24 kHz mono PCM; speech to text wants 16 kHz mono WAV.
 */

/** 24 kHz mono (ElevenLabs pcm_24000) → 48 kHz stereo for Discord, by straight-line steps between samples. */
export function monoToDiscord(pcm: Buffer, rate = 24_000): Buffer {
  const inCount = Math.floor(pcm.length / 2);
  if (!inCount) return Buffer.alloc(0);
  const outCount = Math.floor((inCount * 48_000) / rate);
  const out = Buffer.alloc(outCount * 4);
  const step = rate / 48_000;
  for (let i = 0; i < outCount; i++) {
    const at = i * step;
    const a = Math.floor(at);
    const b = Math.min(a + 1, inCount - 1);
    const frac = at - a;
    const v = Math.round(pcm.readInt16LE(a * 2) * (1 - frac) + pcm.readInt16LE(b * 2) * frac);
    out.writeInt16LE(v, i * 4);
    out.writeInt16LE(v, i * 4 + 2);
  }
  return out;
}

/** Discord's 48 kHz stereo → 16 kHz mono (both sides mixed, three samples averaged into one). */
export function discordToSpeech(pcm: Buffer): Buffer {
  const frames = Math.floor(pcm.length / 4);
  const outCount = Math.floor(frames / 3);
  const out = Buffer.alloc(outCount * 2);
  for (let i = 0; i < outCount; i++) {
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const f = (i * 3 + k) * 4;
      sum += pcm.readInt16LE(f) + pcm.readInt16LE(f + 2);
    }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / 6))), i * 2);
  }
  return out;
}

/** Seconds of Discord sound (48 kHz stereo 16-bit) in these bytes. */
export const discordSeconds = (bytes: number): number => bytes / (48_000 * 4);

/** How loud the sound is overall (root mean square of 16-bit samples, 0-32767). */
export function loudness(pcm: Buffer): number {
  const n = Math.floor(pcm.length / 2);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = pcm.readInt16LE(i * 2);
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

/** 16 kHz mono 16-bit PCM in a WAV file. */
export function wav(pcm: Buffer, rate = 16_000): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVE", 8, "ascii");
  head.write("fmt ", 12, "ascii");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "ascii");
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/** Mono 16-bit PCM from one sample rate to another, by straight-line steps between samples (Piper's 22,050 Hz → 24 kHz). */
export function resampleMono(pcm: Buffer, from: number, to: number): Buffer {
  const inCount = Math.floor(pcm.length / 2);
  if (!inCount || from === to) return pcm.subarray(0, inCount * 2);
  const outCount = Math.floor((inCount * to) / from);
  const out = Buffer.alloc(outCount * 2);
  const step = from / to;
  for (let i = 0; i < outCount; i++) {
    const at = i * step;
    const a = Math.floor(at);
    const b = Math.min(a + 1, inCount - 1);
    const frac = at - a;
    out.writeInt16LE(Math.round(pcm.readInt16LE(a * 2) * (1 - frac) + pcm.readInt16LE(b * 2) * frac), i * 2);
  }
  return out;
}
