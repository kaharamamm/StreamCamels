import { useEffect, useState } from "react";
import { api } from "../../api";
import { Toggle } from "../../components";
import { useInChat } from "../../lines";
import { useLive } from "../../store";
import { Field, Num, Section, Seg, SecretRow, useDraft, type Source } from "./parts";

type Model = "eleven_multilingual_v2" | "eleven_flash_v2_5";

/**
 * Settings → Voice: how CamelBot speaks (ElevenLabs model and key) and how viewers switch its voice. The voices are
 * on the Bot Voice screen; the channel-point rewards on the Channel points screen.
 */
export function VoiceSettings({ elevenSource, onSecretSaved }: { elevenSource: Source | undefined; onSecretSaved: () => void }) {
  const { settings, notify } = useLive();
  const say = useInChat();
  const voice = useDraft("voice", ["defaultId", "defaultName", "menu"]);
  const v = voice.draft;
  // The speech model is kept with the read-aloud reward's settings; only it is saved from here.
  const savedModel: Model = settings?.rewards.tts.model === "eleven_flash_v2_5" ? "eleven_flash_v2_5" : "eleven_multilingual_v2";
  const [model, setModel] = useState<Model>(savedModel);
  useEffect(() => setModel(savedModel), [savedModel]);
  if (!v) return null;
  const modelDirty = model !== savedModel;
  const save = async () => {
    if (voice.dirty) await voice.save();
    if (modelDirty && settings) {
      try {
        await api("/api/settings/rewards", { method: "PATCH", body: { tts: { ...settings.rewards.tts, model } } });
        if (!voice.dirty) notify("Saved. CamelBot uses it right away.");
      } catch (err) {
        notify((err as Error).message, true);
      }
    }
  };
  return (
    <Section
      id="voice"
      title="Voice"
      note="How CamelBot speaks, and how viewers switch its voice to one from the menu (Bot Voice screen) with channel points, KICKs, a donation or a sub."
      dirty={voice.dirty || modelDirty}
      onSave={() => void save()}
      onReset={() => {
        voice.reset();
        setModel(savedModel);
      }}
    >
      <Field label="Speech model" hint="Multilingual: best Turkish. Flash: faster and cheaper.">
        <Seg
          label="Model"
          value={model}
          onChange={setModel}
          options={[
            ["eleven_multilingual_v2", "Multilingual"],
            ["eleven_flash_v2_5", "Flash"],
          ]}
        />
      </Field>
      <SecretRow name="elevenLabsApiKey" source={elevenSource ?? "none"} onSaved={onSecretSaved} />
      <Field label="A switched voice holds for" hint="Nobody switches it again meanwhile; paid switches wait their turn. You and mods always can.">
        <Num value={v.holdMinutes} min={0} max={120} unit="minutes" onChange={(n) => voice.set({ holdMinutes: n })} />
      </Field>
      <Field label="Back to its own voice when the stream ends">
        <Toggle checked={v.resetAtStreamEnd} onChange={(b) => voice.set({ resetAtStreamEnd: b })} label="" />
      </Field>
      <Field label="Say each change aloud" hint="The new voice says its name and who switched it (≈ 50 credits).">
        <Toggle checked={v.announce} onChange={(b) => voice.set({ announce: b })} label="" />
      </Field>
      <Field label="KICKs and donations" hint={say("A message with !sesdeğiştir and the voice switches it. Prices are on the Donations screen.")}>
        <a className="btn small" href="#/donations">
          Donation rules
        </a>
      </Field>
      <Field label="A sub gives one switch" hint={say("New subs and sub gifters can use !sesdeğiştir <name> once.")}>
        <span className="row" style={{ gap: 10 }}>
          {v.subsGrant ? <Num value={v.subGrantMinutes} min={1} max={60} unit="minutes to use it" width={70} onChange={(n) => voice.set({ subGrantMinutes: n })} /> : null}
          <Toggle checked={v.subsGrant} onChange={(b) => voice.set({ subsGrant: b })} label="" />
        </span>
      </Field>
    </Section>
  );
}
