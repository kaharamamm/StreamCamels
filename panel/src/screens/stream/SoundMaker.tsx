import { useState } from "react";
import { api } from "../../api";
import { useLive } from "../../store";

/** A starting description for each sound: the ones StreamCamels' own sounds were made from. */
const SUGGEST: Record<string, [string, number]> = {
  follow: ["Two quick rising notes, friendly and light, like a gentle hello. Clean warm synth tones, a soft wooden knock, no voice, no music, short tail.", 1],
  sub: ["Three rising notes ending on a bright warm chord, rewarding and happy. Clean warm synth tones, no voice, no music, short tail.", 1.4],
  gift: ["A bright fast sparkling run of rising notes ending on a shimmering chord, generous and celebratory. No voice, no music, short tail.", 1.6],
  kicks: ["A video game gold coin pickup: a bright metallic double ding with a short sparkle. Close up, no music, no voice.", 0.8],
  raid: ["A short building drum swell of soft toms rising into one bold bright chord, exciting arrival. No voice, short tail.", 2],
  reward: ["A soft tactile click and a small clear chime, like pressing a button that worked. No voice, no music.", 0.8],
  donation: ["A classic cash register cha-ching: the drawer bell ring and a coin rattle, bright and clear. Close up, no music, no voice.", 1.2],
  donation_big: ["A big loud cash register cha-ching followed by a shower of many coins pouring and jingling, a jackpot, celebratory. No music, no voice.", 2.5],
};
const LENGTHS = [0.5, 0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5];

/**
 * "Make with ElevenLabs" for one alert sound: describe it, make a take with the streamer's own ElevenLabs key, listen,
 * and use the one they like. Takes wait on the server (the last three) until one is used.
 */
export function SoundMaker({ type, label, onClose }: { type: string; label: string; onClose: () => void }) {
  const { notify } = useLive();
  const [prompt, setPrompt] = useState(SUGGEST[type]?.[0] ?? "");
  const [seconds, setSeconds] = useState(SUGGEST[type]?.[1] ?? 1.5);
  const [busy, setBusy] = useState(false);
  const [takes, setTakes] = useState<Array<{ name: string; credits: number | null }>>([]);

  const make = async () => {
    setBusy(true);
    try {
      const r = await api<{ name: string; credits: number | null }>("/api/overlay/sound/make", { method: "POST", body: { type, prompt, seconds } });
      setTakes((t) => [{ name: r.name, credits: r.credits }, ...t].slice(0, 3));
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const use = async (name: string) => {
    try {
      await api("/api/overlay/sound/use", { method: "POST", body: { type, name } });
      notify(`New sound for ${label} saved`);
      onClose();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  return (
    <div className="sound-maker">
      <label className="editor-field full">
        <span className="label">Describe the sound</span>
        <textarea className="field" rows={3} maxLength={450} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <label className="row" style={{ gap: 8 }}>
          <span className="muted">Length</span>
          <select className="field compact" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
            {LENGTHS.map((s) => (
              <option key={s} value={s}>
                {s} s
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn primary" disabled={busy || prompt.trim().length < 3} onClick={() => void make()}>
          {busy ? "Making…" : takes.length ? "Make another" : "Make with ElevenLabs"}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
        <span className="faint">Uses your ElevenLabs credits, about 20 a take.</span>
      </div>
      {takes.map((t, i) => (
        <div key={t.name} className="row sound-take">
          <span className="mono faint">{`Take ${takes.length - i}`}</span>
          <audio controls preload="auto" src={`/overlay-sounds/${t.name}`} />
          {t.credits ? <span className="faint">{t.credits} credits</span> : null}
          <span className="spacer" />
          <button type="button" className="btn small" onClick={() => void use(t.name)}>
            Use this
          </button>
        </div>
      ))}
    </div>
  );
}
