import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { Toggle } from "../../components";
import { useInChat } from "../../lines";
import { useLive } from "../../store";
import { Field, Num, Section, Seg, SecretRow, useDraft, type Source } from "./parts";

type Model = "eleven_multilingual_v2" | "eleven_flash_v2_5";

/** The free voice on this PC (GET /api/voice/free). */
interface FreeState {
  free: {
    supported: boolean;
    installed: boolean;
    voices: Array<{ id: string; lang: "tr" | "en"; label: string; note: string; licence: string; ready: boolean }>;
    busy: { what: string; done: number; total: number } | null;
    error: string | null;
    sizes: { program: number; voice: number };
  };
  meter: { month: string; used: number; limit: number };
}

const num = (n: number) => n.toLocaleString("en-US");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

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
  const savedModel: Model = settings?.rewards.tts.model === "eleven_multilingual_v2" ? "eleven_multilingual_v2" : "eleven_flash_v2_5";
  const [model, setModel] = useState<Model>(savedModel);
  useEffect(() => setModel(savedModel), [savedModel]);
  const [free, setFree] = useState<FreeState | null>(null);
  const loadFree = useCallback(() => {
    api<FreeState>("/api/voice/free").then(setFree, () => undefined);
  }, []);
  useEffect(loadFree, [loadFree]);
  // While it downloads, the progress is read every second.
  useEffect(() => {
    if (!free?.free.busy) return;
    const t = setTimeout(loadFree, 1000);
    return () => clearTimeout(t);
  }, [free, loadFree]);
  if (!v) return null;
  const download = async (voices?: string[]) => {
    try {
      setFree(await api<FreeState>("/api/voice/free/install", { method: "POST", body: voices ? { voices } : {} }).then((r) => ({ ...r, meter: free?.meter ?? r.meter })));
      loadFree();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const hear = (id: string) => {
    const a = new Audio(`/api/voice/free/sample/${id}.wav?t=${Date.now()}`);
    a.play().catch(() => notify("That voice could not speak; download it again.", true));
  };
  const meter = free?.meter;
  const month = meter ? MONTHS[Number(meter.month.slice(5)) - 1] : "";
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
      <Field label="Speech model" hint="Flash: half the credits and quick. Multilingual: a little better Turkish, full price.">
        <Seg
          label="Model"
          value={model}
          onChange={setModel}
          options={[
            ["eleven_flash_v2_5", "Flash"],
            ["eleven_multilingual_v2", "Multilingual"],
          ]}
        />
      </Field>
      <SecretRow name="elevenLabsApiKey" source={elevenSource ?? "none"} onSaved={onSecretSaved} />
      <Field
        label="ElevenLabs a month"
        hint={meter ? `${num(meter.used)} used in ${month}. Past it, read-aloud and voice-change lines stop until next month; points and donations go back.` : "Read-aloud and voice-change lines stop past it; points and donations go back."}
      >
        <Num value={v.monthlyChars} min={0} max={10_000_000} unit="characters" width={110} onChange={(n) => voice.set({ monthlyChars: n })} />
      </Field>
      <Field label="Discord talk" hint="How CamelBot answers in a Discord voice channel.">
        <Seg
          label="Discord talk"
          value={v.discordVoice}
          onChange={(d) => voice.set({ discordVoice: d })}
          options={[
            ["free", "Free voice"],
            ["elevenlabs", "ElevenLabs"],
          ]}
        />
      </Field>
      <FreeVoiceRows state={free?.free ?? null} picks={v.free} onPick={(p) => voice.set({ free: { ...v.free, ...p } })} onDownload={(ids) => void download(ids)} onHear={hear} />
      <Field label="A switched voice holds for" hint="Nobody switches it again meanwhile; paid switches wait their turn. You and mods always can.">
        <Num value={v.holdMinutes} min={0} max={120} unit="minutes" onChange={(n) => voice.set({ holdMinutes: n })} />
      </Field>
      <Field label="Back to its own voice when the stream ends">
        <Toggle checked={v.resetAtStreamEnd} onChange={(b) => voice.set({ resetAtStreamEnd: b })} label="" />
      </Field>
      <Field label="Say each change aloud" hint="The new voice says its name and who switched it (about 50 characters).">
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

/** The free voice: download it, pick the Turkish and the English one, hear them. */
function FreeVoiceRows({
  state,
  picks,
  onPick,
  onDownload,
  onHear,
}: {
  state: FreeState["free"] | null;
  picks: { tr: string; en: string };
  onPick: (p: Partial<{ tr: string; en: string }>) => void;
  onDownload: (ids?: string[]) => void;
  onHear: (id: string) => void;
}) {
  if (!state) return null;
  if (!state.supported)
    return (
      <Field label="Free voice">
        <span className="muted">Not available on this computer (Windows and Linux only).</span>
      </Field>
    );
  const busy = state.busy ? (
    <span className="muted">
      Downloading {state.busy.what}… {state.busy.total ? `${Math.round(state.busy.done / 1e6)} of ${Math.round(state.busy.total / 1e6)} MB` : `${Math.round(state.busy.done / 1e6)} MB`}
    </span>
  ) : null;
  const error = state.error && !state.busy ? <span className="c-warn">{state.error}</span> : null;
  if (!state.installed)
    return (
      <Field label="Free voice" hint="Piper, free and open source; it runs on this PC and costs nothing.">
        <span className="row" style={{ gap: 10 }}>
          {error}
          {busy ?? (
            <button className="btn small" type="button" onClick={() => onDownload()}>
              Download (about {state.sizes.program + 2 * state.sizes.voice} MB)
            </button>
          )}
        </span>
      </Field>
    );
  const row = (lang: "tr" | "en", label: string) => {
    const voices = state.voices.filter((x) => x.lang === lang);
    const picked = voices.find((x) => x.id === picks[lang]) ?? voices[0]!;
    return (
      <Field label={label} hint={`${picked.note}, free for any use`}>
        <span className="row" style={{ gap: 10 }}>
          <Seg label={label} value={picked.id} onChange={(id) => onPick({ [lang]: id })} options={voices.map((x) => [x.id, x.label])} />
          {picked.ready ? (
            <button className="btn small" type="button" onClick={() => onHear(picked.id)}>
              Hear it
            </button>
          ) : state.busy ? null : (
            <button className="btn small" type="button" onClick={() => onDownload([picked.id])}>
              Download ({state.sizes.voice} MB)
            </button>
          )}
        </span>
      </Field>
    );
  };
  return (
    <>
      {row("tr", "Free voice, Turkish")}
      {row("en", "Free voice, English")}
      {busy || error ? <Field label="">{busy ?? error}</Field> : null}
    </>
  );
}
