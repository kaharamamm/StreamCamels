import { Toggle } from "../../components";
import { Field, Num, Section, Seg, useDraft, type Role } from "./parts";

const WHO: Array<[Role, string]> = [
  ["viewer", "Everyone"],
  ["subscriber", "Subs and up"],
  ["og", "OGs and up"],
  ["vip", "VIPs and up"],
  ["moderator", "Mods and you"],
];

/** Settings → Song requests: who may ask, the limits and the checks. Playing and the queue are on the Songs screen. */
export function SongSettings() {
  const songs = useDraft("songs");
  const s = songs.draft;
  if (!s) return null;
  return (
    <Section id="songs" title="Song requests" note="Viewers ask with !sr; the player in OBS plays the queue. Control it on the Songs screen." dirty={songs.dirty} onSave={() => void songs.save()} onReset={songs.reset}>
      <Field label="Song requests">
        <Toggle checked={s.enabled} onChange={(v) => songs.set({ enabled: v })} label="" />
      </Field>
      <Field label="Who can request">
        <select className="field" value={s.who} onChange={(e) => songs.set({ who: e.target.value as Role })}>
          {WHO.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Requests only while live">
        <Toggle checked={s.onlyLive} onChange={(v) => songs.set({ onlyLive: v })} label="" />
      </Field>
      <Field label="Longest song">
        <Num value={s.maxMinutes} min={1} max={30} unit="minutes" onChange={(n) => songs.set({ maxMinutes: n })} />
      </Field>
      <Field label="Songs per person" hint="Waiting at once. Mods and you are not limited.">
        <Num value={s.perUser} min={1} max={10} onChange={(n) => songs.set({ perUser: n })} />
      </Field>
      <Field label="Queue size">
        <Num value={s.queueMax} min={1} max={200} unit="songs" onChange={(n) => songs.set({ queueMax: n })} />
      </Field>
      <Field label="Safety check" hint="Claude: also asks Claude about each song (≈ $0.002 each).">
        <Seg
          label="Safety"
          value={s.safety}
          onChange={(v) => songs.set({ safety: v })}
          options={[
            ["basic", "Basic"],
            ["ai", "Claude too"],
          ]}
        />
      </Field>
      <Field label="Show the card on stream" hint="Off: only the sound reaches the stream.">
        <Toggle checked={s.showCard} onChange={(v) => songs.set({ showCard: v })} label="" />
      </Field>
    </Section>
  );
}
