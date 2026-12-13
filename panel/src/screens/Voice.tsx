import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Header, Help } from "../components";
import { timeOf } from "../format";
import { PANEL_HELP } from "../help";
import { useLive, useNow } from "../store";

interface VoiceData {
  current: { name: string; voiceId: string; isDefault: boolean; by: string | null; source: string | null; at: number | null } | null;
  heldForMs: number;
  waiting: Array<{ name: string; by: string; source: string }>;
  spoken: Array<{ at: number; who: string; text: string; voice: string; lang?: "tr" | "en" }>;
  hasKey: boolean;
  /** Every voice has a Turkish side (voiceId) and an English side (enVoiceId, "" = none); see the voice settings. */
  settings: { defaultId: string; defaultEnId: string; defaultName: string; menu: Array<{ name: string; voiceId: string; enVoiceId: string; description: string }> };
  samples: SampleTry[];
  voiceAudio: Record<string, boolean>;
}
/** A try's samples, kept on this PC until one is kept or the try is discarded. */
interface SampleTry {
  id: string;
  at: number;
  name: string;
  description: string;
  asDefault: boolean;
  sets: Array<{ lang: "en" | "tr"; text: string; previews: Array<{ generatedVoiceId: string; seconds: number }> }>;
  kept?: Array<{ generatedVoiceId: string; voiceId: string }>;
}

type Lang = "tr" | "en";
const LANG_WORD: Record<Lang, string> = { tr: "Turkish", en: "English" };
const sameName = (a: string, b: string) => a.toLocaleLowerCase("tr-TR") === b.toLocaleLowerCase("tr-TR");

/** A voice's two sides: its own Turkish one ("" while only an English one is kept) and its English one. */
function sidesOf(v: { voiceId: string; enVoiceId: string }): Record<Lang, string> {
  return { tr: v.voiceId && v.voiceId !== v.enVoiceId ? v.voiceId : "", en: v.enVoiceId };
}

/** Starting one sample stops the others, so they never play on top of each other. */
const playAlone = (e: React.SyntheticEvent<HTMLAudioElement>) => {
  for (const a of document.querySelectorAll("audio")) if (a !== e.currentTarget) a.pause();
};

/**
 * Starting points for the voice designer (ours to edit; no imitation of real people or of the Dota voice actors). Each
 * has its own sample lines in its character: ElevenLabs shapes the voice to the line too, so one line for every voice
 * made them all sound alike (owner, 3 Dec 2026).
 */
const IDEAS: Array<{ name: string; description: string; asDefault?: boolean; lines: { en: string; tr: string } }> = [
  {
    name: "CamelBot",
    asDefault: true,
    description:
      "A young Turkish man in his twenties with a deep, smooth voice-actor voice: cool, confident and relaxed, with a quiet smile in every line, never shouting. Medium pace, crisp diction, clear Istanbul Turkish. Clean, close-mic studio recording.",
    lines: {
      en: "Welcome to the caravan. I'm CamelBot. Sit back, grab your water, the King is on stage tonight. Every move, every mistake and every great moment, I'll be the one telling you about it. Ready? Let's begin.",
      tr: "Kervana hoş geldin. Ben CamelBot. Arkana yaslan, suyunu al, bu gece sahne Kral'ın. Her hamleyi, her hatayı ve her güzel anı sana ben anlatacağım. Hazırsan başlıyoruz.",
    },
  },
  {
    name: "Afet",
    description: "A warm, sultry, playful Turkish female voice in her late twenties, slow and smooth with a teasing smile. Elegant and charming, never explicit.",
    lines: {
      en: "Hello, darling, I'm Afet. You picked my voice tonight, so let me take my time. While the King plays, I'll be right here; if I see a good move I'll tell you, and if I see a bad one, I'll just smile.",
      tr: "Merhaba tatlım, ben Afet. Bu akşam sesimi sen seçtin, o yüzden acele etmeyeceğim. Kral oynarken ben de buradayım; güzel bir hamle görürsem söylerim, kötüsünü görürsem sadece gülümserim.",
    },
  },
  {
    name: "Spiker",
    description: "A hyped Turkish male esports caster in his thirties, fast and loud, voice rising with excitement on big plays, like a stadium commentator.",
    lines: {
      en: "And here is Spiker! Folks, what a moment, the King dives in, one, two, three, the team fight is on! What speed, what nerve! Caravan, on your feet, you do not see a play like this every day!",
      tr: "Ve karşınızda Spiker! Arkadaşlar inanılmaz bir an, Kral içeri dalıyor, bir, iki, üç, takım savaşı başladı! Bu ne hız, bu ne cesaret! Kervan ayağa kalksın, böyle bir oyun her gün görülmez!",
    },
  },
  {
    name: "Büyücü",
    description: "An arrogant, eloquent male sorcerer who thinks he is the smartest being alive. Refined, theatrical, condescending, crisp articulation, slightly echoing grandeur.",
    lines: {
      en: "I am Büyücü. I speak with knowledge, I wait with patience, and I am never wrong. You are watching this game; I already know every move before it is made. Do act impressed, because you are.",
      tr: "Ben Büyücü. Bilgiyle konuşur, sabırla beklerim ve asla yanılmam. Siz bu oyunu izliyorsunuz; ben ise her hamleyi daha yapılmadan biliyorum. Lütfen etkilenmiş gibi yapın, çünkü etkilendiniz.",
    },
  },
  {
    name: "Hırsız Büyücü",
    description: "A sly, mischievous male trickster mage, light and quick, purring and amused, as if he is always stealing your best idea.",
    lines: {
      en: "Psst, it's Hırsız Büyücü. I just took your best idea, hope you don't mind. Don't worry, I'll give it back... maybe. By the way, I loved the King's last move too; I think I'll take that one as well.",
      tr: "Psst, ben Hırsız Büyücü. Az önce en güzel fikrini aldım, umarım kızmazsın. Merak etme, geri veririm... belki. Bu arada Kral'ın son hamlesi de çok hoşuma gitti; sanırım onu da alacağım.",
    },
  },
  {
    name: "Kazıcı",
    description: "A gruff, scrappy little male digger, raspy and fast, grumpy but funny, like a tiny miner who talks back to everyone.",
    lines: {
      en: "Kazıcı here! Out of my way, I've got tunnels to dig! What are you staring at, never seen a shovel? Let the King play, I'll find the gold. And if I find it, I'm not sharing, just so you know!",
      tr: "Kazıcı burada! Çekil yolumdan, kazacak tünelim var! Ne bakıyorsun öyle, hiç kürek görmedin mi? Kral oynasın, ben de altını bulayım. Bulursam da paylaşmam, baştan söyleyeyim!",
    },
  },
];

/** ElevenLabs Voice Design takes a sample line of 100 to 1000 characters. */
const LINE_MIN = 100;
const LINE_MAX = 1000;
const lineLength = (t: string) => t.replace(/\s+/g, " ").trim().length;
const lineOk = (t: string) => lineLength(t) >= LINE_MIN && lineLength(t) <= LINE_MAX;

const SOURCE: Record<string, string> = { points: "channel points", kicks: "KICKs", donation: "donation", sub: "sub", king: "you", mod: "a mod", panel: "you", reset: "stream end" };

/** CamelBot's voice: what it sounds like now, the menu viewers switch it to, designing voices, skipping speech. */
export function Voice() {
  const { notify, changed, settings } = useLive();
  const now = useNow(1000);
  const tz = settings?.bot.timezone;
  const [d, setD] = useState<VoiceData | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [asDefault, setAsDefault] = useState(false);
  const [lines, setLines] = useState({ en: "", tr: "" });
  const [designing, setDesigning] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(() => {
    api<VoiceData>("/api/voice")
      .then((x) => {
        setD(x);
        setLoadedAt(Date.now());
      })
      .catch((err: Error) => notify(err.message, true));
  }, [notify]);
  useEffect(load, [load, changed.voice]);

  const post = async (path: string, body: unknown, done?: string) => {
    try {
      await api(path, { method: "POST", body });
      if (done) notify(done);
      load();
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  const design = async () => {
    setDesigning(true);
    try {
      await api("/api/voice/design", { method: "POST", body: { description, name, asDefault, lines } });
      load();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setDesigning(false);
    }
  };
  const keep = async (t: SampleTry, generatedVoiceId: string, lang: Lang) => {
    setSaving(generatedVoiceId);
    await post("/api/voice/save", { tryId: t.id, generatedVoiceId }, `${t.name} reads ${LANG_WORD[lang]} with this sample's voice now`);
    setSaving(null);
  };
  /** The sides of the voice a try fills: CamelBot's own (same name) or the menu voice with its name; null if none yet. */
  const targetOf = (t: SampleTry): Record<Lang, string> | null => {
    if (!d) return null;
    const v = d.settings;
    if (t.asDefault) return sameName(v.defaultName, t.name) ? sidesOf({ voiceId: v.defaultId, enVoiceId: v.defaultEnId }) : null;
    const m = v.menu.find((x) => sameName(x.name, t.name));
    return m ? sidesOf(m) : null;
  };
  /** Both sides of the voice this try was for are samples of this try: nothing left to choose here. */
  const keptBoth = (t: SampleTry): boolean => {
    const target = targetOf(t);
    return Boolean(
      target &&
        t.sets.every((set) => {
          const id = target[set.lang];
          return id && t.kept?.some((k) => k.voiceId === id && set.previews.some((p) => p.generatedVoiceId === k.generatedVoiceId));
        }),
    );
  };

  const cur = d?.current ?? null;
  const held = d ? Math.max(0, d.heldForMs - (now - loadedAt)) : 0;
  const menu = d?.settings.menu ?? [];
  return (
    <main className="main">
      <Header title="Bot Voice" />
      <div className="split">
        <div className="col-main">
          <section className="panel panel-pad stack" aria-label="Voice now" style={{ gap: 10 }}>
            <h2 className="section-title">
              Voice now <Help entry={PANEL_HELP.voiceNow} />
            </h2>
            {cur ? (
              <>
                <span className="stack" style={{ gap: 2 }}>
                  <span style={{ fontSize: 18, fontWeight: 600 }}>{cur.name}</span>
                  <span className="muted">
                    {cur.isDefault ? "CamelBot's own voice" : `switched by ${cur.by ?? "?"} (${SOURCE[cur.source ?? ""] ?? cur.source})`}
                    {cur.at && !cur.isDefault ? ` · ${timeOf(cur.at, tz)}` : ""}
                    {held > 0 && !cur.isDefault ? <span className="c-warn"> · held for {Math.ceil(held / 1000 / 60)} more min</span> : null}
                  </span>
                </span>
                <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  {menu.length ? (
                    <>
                      <select className="field" value={pick} aria-label="Switch to" onChange={(e) => setPick(e.target.value)}>
                        <option value="">Switch to…</option>
                        {menu.map((m) => (
                          <option key={m.name} value={m.name}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="btn" disabled={!pick} onClick={() => void post("/api/voice/switch", { name: pick }, `Switching to ${pick}`).then(() => setPick(""))}>
                        Switch
                      </button>
                    </>
                  ) : (
                    <span className="faint">No menu voices to switch to yet. Design one below as “A menu voice”.</span>
                  )}
                  {!cur.isDefault ? (
                    <button type="button" className="btn" onClick={() => void post("/api/voice/reset", {}, "Back to CamelBot's own voice")}>
                      Back to its own
                    </button>
                  ) : null}
                </span>
                {d?.waiting.length ? (
                  <span className="faint" style={{ fontSize: 12 }}>
                    Waiting: {d.waiting.map((w) => `${w.name} (${w.by}, ${SOURCE[w.source] ?? w.source})`).join(" → ")}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="c-warn">CamelBot has no voice yet. Design its own voice below.</span>
            )}
          </section>

          <section className="panel" aria-label="Read aloud">
            <div className="panel-pad row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <h2 className="section-title">
                Read aloud <Help entry={PANEL_HELP.readAloud} />
              </h2>
              <button type="button" className="btn small" onClick={() => void post("/api/voice/skip", {}, "Skipped")}>
                Skip what it is saying
              </button>
            </div>
            {d?.spoken.length ? (
              d.spoken.map((s, i) => (
                <div key={`${s.at}-${i}`} className="table-row" style={{ ["--cols" as string]: "56px minmax(0,1fr)", ["--cols-sm" as string]: "48px minmax(0,1fr)" }}>
                  <span className="mono faint" style={{ fontSize: 12 }}>
                    {timeOf(s.at, tz)}
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                    <span style={{ overflowWrap: "anywhere" }}>{s.text}</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {s.who} · {s.voice}
                      {s.lang ? ` (${LANG_WORD[s.lang]})` : ""}
                    </span>
                  </span>
                </div>
              ))
            ) : (
              <div className="panel-pad faint">Nothing read aloud yet.</div>
            )}
          </section>

          <section className="panel panel-pad stack" aria-label="Design a voice" style={{ gap: 10 }}>
            <h2 className="section-title">
              Design a voice <Help entry={PANEL_HELP.voiceDesigner} />
            </h2>
            {!d?.hasKey ? <span className="c-warn">Add the ElevenLabs key first (Settings → Voice).</span> : null}
            <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              {IDEAS.map((idea) => (
                <button
                  key={idea.name}
                  type="button"
                  className="chip"
                  onClick={() => {
                    setName(idea.name);
                    setDescription(idea.description);
                    setAsDefault(Boolean(idea.asDefault));
                    setLines(idea.lines);
                  }}
                >
                  {idea.name}
                </button>
              ))}
            </span>
            <label className="stack" style={{ gap: 4 }}>
              <span className="label">Name viewers type</span>
              <input className="field" maxLength={24} placeholder="Kazıcı" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="label">How it sounds (English works best)</span>
              <textarea className="field" rows={3} maxLength={1000} placeholder="A gruff, scrappy little male digger…" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <LineBox label="What the English samples say" placeholder="A line in this voice's own style, as it would talk on stream…" value={lines.en} onChange={(en) => setLines((l) => ({ ...l, en }))} />
            <LineBox label="What the Turkish samples say" placeholder="Bu sesin kendi tarzında, yayında konuşacağı gibi bir metin…" value={lines.tr} onChange={(tr) => setLines((l) => ({ ...l, tr }))} />
            <span className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <span className="row" role="radiogroup" aria-label="What the voice is for" style={{ gap: 14, flexWrap: "wrap" }}>
                <label className="row" style={{ gap: 6 }}>
                  <input type="radio" name="voice-for" checked={asDefault} onChange={() => setAsDefault(true)} />
                  <span>CamelBot's own voice</span>
                </label>
                <label className="row" style={{ gap: 6 }}>
                  <input type="radio" name="voice-for" checked={!asDefault} onChange={() => setAsDefault(false)} />
                  <span>A menu voice viewers switch to</span>
                </label>
              </span>
              <button type="button" className="btn primary" disabled={designing || !d?.hasKey || description.trim().length < 20 || name.trim().length < 2 || !lineOk(lines.en) || !lineOk(lines.tr)} onClick={() => void design()}>
                {designing ? "Making samples…" : "Make samples"}
              </button>
            </span>
            <span className="faint" style={{ fontSize: 12 }}>
              Each try makes 3 English and 3 Turkish samples, each set saying its line, and uses ElevenLabs credits for both lines (longer lines cost more). Keep the best English one and the best Turkish one: they become one voice, and CamelBot picks the side by the language of what it says. Samples stay here (the last 5 tries) until you remove them; removing them never touches the voices you kept.
            </span>
            {d?.samples.map((t) => (
              <div key={t.id} className="stack sample-try" style={{ gap: 10 }}>
                <span className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <span className="stack" style={{ gap: 0, minWidth: 0, flex: "1 1 0" }}>
                    <span>
                      <b>{t.name}</b> <span className="faint">· {t.asDefault ? "for CamelBot's own voice" : "for the menu"} · {timeOf(t.at, tz)}</span>
                    </span>
                    <span className="faint" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={t.description}>
                      {t.description}
                    </span>
                  </span>
                  {keptBoth(t) ? (
                    <button type="button" className="btn small primary" title="Both sides are kept as a voice; this removes only the samples" onClick={() => void post("/api/voice/samples/discard", { tryId: t.id }, "Samples removed; the voice stays")}>
                      Done, remove samples
                    </button>
                  ) : (
                    <button type="button" className="btn small" title={t.kept?.length ? "Removes the samples; voices you kept stay" : "Throws these samples away"} onClick={() => void post("/api/voice/samples/discard", { tryId: t.id }, t.kept?.length ? "Samples removed; kept voices stay" : "Samples thrown away")}>
                      Discard
                    </button>
                  )}
                </span>
                {t.sets.map((set) => {
                  const inUse = targetOf(t)?.[set.lang] ?? "";
                  return (
                  <div key={set.lang} className="stack" style={{ gap: 6 }}>
                    <span className="help-group">{set.lang === "tr" ? "Türkçe" : "English"}</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      “{set.text}”
                    </span>
                    {set.previews.map((p, i) => (
                      <div key={p.generatedVoiceId} className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                        <span className="mono faint">{i + 1}</span>
                        <audio controls preload="none" src={`/api/voice/sample/${p.generatedVoiceId}.mp3`} onPlay={playAlone} style={{ height: 32, flex: "1 1 220px", minWidth: 0 }} aria-label={`${t.name}, ${set.lang === "tr" ? "Turkish" : "English"} sample ${i + 1}`} />
                        {inUse && t.kept?.some((k) => k.generatedVoiceId === p.generatedVoiceId && k.voiceId === inUse) ? (
                          <span className="pill p-green">✓ {LANG_WORD[set.lang]} voice</span>
                        ) : (
                          <button type="button" className={inUse ? "btn small" : "btn small primary"} disabled={saving !== null} onClick={() => void keep(t, p.generatedVoiceId, set.lang)}>
                            {saving === p.generatedVoiceId ? "Keeping…" : inUse ? "Use this one instead" : `Keep as ${LANG_WORD[set.lang]} voice`}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  );
                })}
              </div>
            ))}
          </section>
        </div>

        <div className="col-side">
          <section className="panel panel-pad stack" aria-label="Voices" style={{ gap: 8 }}>
            <h2 className="section-title">
              Voices <Help entry={PANEL_HELP.voiceMenu} />
            </h2>
            {d?.settings.defaultId ? (
              <VoiceRow name={d.settings.defaultName} note="its own" voiceId={d.settings.defaultId} sides={sidesOf({ voiceId: d.settings.defaultId, enVoiceId: d.settings.defaultEnId })} audio={d.voiceAudio} />
            ) : (
              <span className="row" style={{ justifyContent: "space-between" }}>
                <span>
                  <b>{d?.settings.defaultName ?? "CamelBot"}</b> <span className="faint">· its own</span>
                </span>
                <span className="pill p-warn">not designed</span>
              </span>
            )}
            {menu.map((m) => (
              <VoiceRow
                key={m.name}
                name={m.name}
                note={m.description}
                voiceId={m.voiceId}
                sides={sidesOf(m)}
                audio={d?.voiceAudio ?? {}}
                onRemove={() => void post("/api/voice/menu/remove", { name: m.name }, `${m.name} taken off the menu`)}
              />
            ))}
            {!menu.length ? <span className="faint">No menu voices yet.</span> : null}
            <a href="#/settings" onClick={() => setTimeout(() => document.getElementById("s-voice")?.scrollIntoView({ block: "start" }), 50)}>
              Prices and rules in Settings
            </a>
          </section>
        </div>
      </div>
    </main>
  );
}

/**
 * One saved voice: its Turkish and English sides with the samples they were kept from, and a line of your own to hear
 * it say with the side CamelBot would use for it (panel only, costs credits).
 */
function VoiceRow({ name, note, voiceId, sides, audio, onRemove }: { name: string; note: string; voiceId: string; sides: Record<Lang, string>; audio: Record<string, boolean>; onRemove?: () => void }) {
  const { notify } = useLive();
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [heard, setHeard] = useState<{ url: string; lang: Lang } | null>(null);
  const tryLine = async () => {
    setBusy(true);
    try {
      setHeard(await api<{ url: string; lang: Lang }>("/api/voice/try", { method: "POST", body: { voiceId, text: line } }));
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const missing = (["tr", "en"] as const).find((l) => !sides[l]);
  return (
    <div className="stack voice-row" style={{ gap: 6 }}>
      <span className="row" style={{ justifyContent: "space-between", gap: 6 }}>
        <span className="stack" style={{ gap: 0, minWidth: 0 }}>
          <span style={{ fontWeight: 600 }}>{name}</span>
          {note ? (
            <span className="faint" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={note}>
              {note}
            </span>
          ) : null}
        </span>
        <span className="row" style={{ gap: 6 }}>
          {missing ? (
            <span className="pill p-warn" title={`Reads ${LANG_WORD[missing]} with its ${LANG_WORD[missing === "tr" ? "en" : "tr"]} side until you keep a ${LANG_WORD[missing]} sample`}>
              no {LANG_WORD[missing]} side
            </span>
          ) : (
            <span className="pill p-green">Turkish + English</span>
          )}
          {onRemove ? (
            <button type="button" className="link-btn" aria-label={`Take ${name} off the menu`} onClick={onRemove}>
              ×
            </button>
          ) : null}
        </span>
      </span>
      {(["tr", "en"] as const).map((l) =>
        sides[l] && audio[sides[l]] ? (
          <span key={l} className="row" style={{ gap: 8 }}>
            <span className="faint" style={{ fontSize: 12, width: 52, flex: "none" }}>
              {LANG_WORD[l]}
            </span>
            <audio controls preload="none" src={`/api/voice/sample/voice-${sides[l]}.mp3`} onPlay={playAlone} style={{ height: 32, flex: "1 1 0", minWidth: 0 }} aria-label={`${name}'s ${LANG_WORD[l]} sample`} />
          </span>
        ) : null,
      )}
      <form
        className="row"
        style={{ gap: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          void tryLine();
        }}
      >
        <input className="field compact grow" placeholder="Try a line: Selam kervan! / Hello!" aria-label={`A line for ${name} to say`} maxLength={300} value={line} onChange={(e) => setLine(e.target.value)} />
        <button type="submit" className="btn small" disabled={busy || line.trim().length < 2}>
          {busy ? "…" : "Hear"}
        </button>
      </form>
      {heard ? (
        <span className="stack" style={{ gap: 2 }}>
          <audio key={heard.url} controls autoPlay src={heard.url} onPlay={playAlone} style={{ height: 32, width: "100%" }} aria-label={`${name} saying your line`} />
          <span className="faint" style={{ fontSize: 12 }}>
            Read with its {LANG_WORD[heard.lang]} side
          </span>
        </span>
      ) : null}
    </div>
  );
}

/** One sample line to write, with how many characters it has against what ElevenLabs takes (100 to 1000). */
function LineBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  const n = lineLength(value);
  const count = !n ? `${LINE_MIN}–${LINE_MAX} characters` : n < LINE_MIN ? `${LINE_MIN - n} more needed` : n > LINE_MAX ? `${n - LINE_MAX} too many` : `${n} characters`;
  return (
    <label className="stack" style={{ gap: 4 }}>
      <span className="row" style={{ justifyContent: "space-between", gap: 8 }}>
        <span className="label">{label}</span>
        <span className={n && !lineOk(value) ? "c-warn" : "faint"} style={{ fontSize: 12 }}>
          {count}
        </span>
      </span>
      <textarea className="field" rows={3} maxLength={LINE_MAX + 200} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
