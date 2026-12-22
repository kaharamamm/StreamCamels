import { VoiceSettings } from "./settings/VoiceSettings";
import { SongSettings } from "./settings/SongSettings";
import { ShortcutSettings } from "./settings/ShortcutSettings";
import { StreamSettings } from "./settings/StreamSettings";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type PreviewRate } from "../api";
import { Confirm, Header, Toggle } from "../components";
import { ago, CHAT_LANGUAGES, chatCommand, CURRENCIES, currencyName, HAND_WRITTEN, languageLabel, timeOf } from "../format";
import { useChatLines } from "../lines";
import { useLive, useNow } from "../store";
import { DotaSettings } from "./settings/DotaSettings";
import { WakeWords } from "./settings/WakeWords";
import { KickSiteRow } from "./settings/KickSite";
import { FindObsButton, OpenObsButton } from "../obsOpen";
import { ChatLinesSection } from "./settings/ChatLines";
import { ChannelRows, DesktopRows, SignOut, UpdateRows } from "./settings/AppRows";
import { Field, Num, Section, SecretRow, Seg, minutesText, useDraft, type Role, type SecretName, type Source } from "./settings/parts";
import { ZonePicker } from "./settings/ZonePicker";

interface System {
  version: string;
  node: string;
  pid: number;
  startedAt: number;
  dataDir: string;
  dbMb: number | null;
  accounts: { streamer: string | null; bot: string | null; channel: string };
  ai: Array<{ name: string; available: boolean }>;
  secrets: Record<SecretName, Source>;
  webhook: { local: string; lastAt: number | null };
}
interface LogLine {
  at: number | null;
  level: "debug" | "info" | "warn" | "error" | "fatal" | "plain";
  text: string;
  extra: string | null;
}

const SECTIONS: Array<[string, string]> = [
  ["talking", "Talking"],
  ["character", "Character"],
  ["lines", "Chat lines"],
  ["ai", "AI and keys"],
  ["moderation", "Moderation"],
  ["repeats", "Repeat questions"],
  ["obs", "OBS"],
  ["shortcuts", "Shortcuts"],
  ["dota", "Dota"],
  ["stream", "Thanks and recap"],
  ["songs", "Song requests"],
  ["voice", "Voice"],
  ["start", "Start and close"],
  ["system", "System"],
];
const ROLES: Array<[Role, string]> = [
  ["viewer", "Everyone"],
  ["subscriber", "Subs and up"],
  ["og", "OGs and up"],
  ["vip", "VIPs and up"],
  ["moderator", "Mods and you"],
  ["patron", "Only you"],
];
const CLAUDE_MODELS: Array<[string, string]> = [
  ["claude-opus-5-6", "Opus 5.6 · the default, $4 / $20 per M tokens"],
  ["claude-opus-5-5", "Opus 5.5 · the one before, $4 / $20 per M"],
  ["claude-sonnet-5-6", "Sonnet 5.6 · newest, $2 / $10 per M"],
  ["claude-sonnet-5-5", "Sonnet 5.5 · fast, $2 / $10 per M"],
  ["claude-haiku-5-5", "Haiku 5.5 · fastest, $0.10 / $0.50 per M"],
];
export function Settings() {
  const { notify, online } = useLive();
  const now = useNow(5000);
  // The section list marks the section at the top of the window, and the last one once the page is scrolled to its end
  // (it can never reach the top). A clicked section stays marked while the page scrolls to it.
  const [current, setCurrent] = useState(SECTIONS[0]![0]);
  const clickedAt = useRef(0);
  useEffect(() => {
    const last = SECTIONS[SECTIONS.length - 1]![0];
    const onScroll = (e: Event) => {
      if (Date.now() - clickedAt.current < 900) return;
      let at = SECTIONS[0]![0];
      for (const [id] of SECTIONS) {
        const el = document.getElementById(`s-${id}`);
        if (el && el.getBoundingClientRect().top <= 140) at = id;
      }
      const scroller = e.target instanceof HTMLElement ? e.target : document.scrollingElement;
      const lastEl = document.getElementById(`s-${last}`);
      if (scroller && lastEl && scroller.contains(lastEl) && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) at = last;
      setCurrent(at);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, []);
  // Wake words save on their own (WakeWords), so the Talking section never sends them.
  const talk = useDraft("talk", ["wakeWords"]);
  const bot = useDraft("bot");
  const ai = useDraft("ai");
  const mod = useDraft("moderation");
  const rep = useDraft("repeat");
  // Open OBS at start is switched in Start and close (saved at once), never by the OBS section's Save.
  const obs = useDraft("obs", ["autoStart"]);
  const [sys, setSys] = useState<System | null>(null);
  const [log, setLog] = useState<LogLine[] | null>(null);
  const [logNote, setLogNote] = useState<string | null>(null);
  const [logLevel, setLogLevel] = useState<"all" | "problems">("problems");
  const [restart, setRestart] = useState(false);
  const [customModel, setCustomModel] = useState(false);
  // The owner words the chosen language uses when the fields are left empty ("boss", "Kralım").
  const draftLines = useChatLines(bot.draft?.language);

  const loadSys = useCallback(() => {
    api<System>("/api/system")
      .then(setSys)
      .catch(() => undefined);
  }, []);
  const loadLog = useCallback(() => {
    api<{ lines: LogLine[]; note: string | null }>(`/api/system/log?lines=200&level=${logLevel}`)
      .then((r) => {
        setLog(r.lines.reverse());
        setLogNote(r.note);
      })
      .catch(() => undefined);
  }, [logLevel]);
  useEffect(() => {
    loadSys();
    const t = setInterval(loadSys, 15_000);
    return () => clearInterval(t);
  }, [loadSys, online]);
  useEffect(loadLog, [loadLog]);

  const doRestart = async () => {
    setRestart(false);
    try {
      const res = await fetch("/admin/restart", { method: "POST", headers: { "x-camelbot": "restart", "content-type": "application/json" }, body: "{}" });
      if (!res.ok) throw new Error(`StreamCamels answered ${res.status}`);
      notify("Restarting… the panel reconnects by itself in a few seconds.");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const t = talk.draft;
  const b = bot.draft;
  const a = ai.draft;
  const m = mod.draft;
  const r = rep.draft;
  const o = obs.draft;
  const knownModel = a ? CLAUDE_MODELS.some(([id]) => id === a.model) : true;

  return (
    <main className="main">
      <Header title="Settings" />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Sections">
          {SECTIONS.map(([id, label]) => (
            <a
              key={id}
              href={`#/settings`}
              aria-current={current === id ? "true" : undefined}
              onClick={(e) => {
                e.preventDefault();
                clickedAt.current = Date.now();
                setCurrent(id);
                document.getElementById(`s-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="settings">
          {t ? (
            <Section id="talking" title="Talking" note="Who CamelBot answers and when. You always get an answer." dirty={talk.dirty} onSave={() => void talk.save()} onReset={talk.reset}>
              <WakeWords botName={b?.name ?? "CamelBot"} />
              <Field label="AI replies to viewers" hint="Off: CamelBot only answers you; commands and moderation keep working.">
                <Toggle checked={t.aiReplies} onChange={(v) => talk.set({ aiReplies: v })} label="" />
              </Field>
              <Field label="Viewers get AI replies" hint="Only while you are live is the usual choice.">
                <Seg label="When" value={t.viewers} onChange={(v) => talk.set({ viewers: v })} options={[["live", "While live"], ["always", "Always"], ["never", "Never"]]} />
              </Field>
              <Field label="Welcome new chatters" hint="Grouped, in character, when viewers get AI replies.">
                <Toggle checked={t.welcomes} onChange={(v) => talk.set({ welcomes: v })} label="" />
              </Field>
              <Field label="Chat commands while offline" hint="Commands like !discord when you are not live.">
                <Toggle checked={t.commandsOffline} onChange={(v) => talk.set({ commandsOffline: v })} label="" />
              </Field>
              <Field label="Moderation while offline" hint="Slurs, links and spam are still handled when you are not live.">
                <Toggle checked={t.moderationOffline} onChange={(v) => talk.set({ moderationOffline: v })} label="" />
              </Field>
              <Field label="Follow-up window" hint="After CamelBot answers someone, their next message counts as talking to it for this long.">
                <Num value={t.followupSeconds} min={0} max={600} unit="seconds" onChange={(n) => talk.set({ followupSeconds: n })} />
              </Field>
            </Section>
          ) : null}

          {b ? (
            <Section id="character" title="Character" note="The core character stays: loyal and professional to you, sharp-tongued to everyone else, and it roasts you a little behind your back (then blames Grok). Notes add to it." dirty={bot.dirty} onSave={() => void bot.save()} onReset={bot.reset}>
              <Field label="Name in chat" hint="Also its wake word (see Talking).">
                <input className="field" maxLength={40} style={{ width: 220 }} value={b.name} onChange={(e) => bot.set({ name: e.target.value })} />
              </Field>
              <Field label="Chat language" hint={HAND_WRITTEN.includes(b.language) ? "Its lines are written by hand. AI replies answer each viewer in their own language." : "The AI translates its lines once; change any under Chat lines. AI replies answer each viewer in their own language."}>
                <select className="field" style={{ width: 220 }} value={b.language} onChange={(e) => bot.set({ language: e.target.value })}>
                  {(CHAT_LANGUAGES.includes(b.language) ? CHAT_LANGUAGES : [b.language, ...CHAT_LANGUAGES]).map((code) => (
                    <option key={code} value={code}>
                      {languageLabel(code)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="CamelBot calls you">
                <div className="seg" role="group" aria-label="CamelBot calls you">
                  {(["he", "she"] as const).map((p) => (
                    <button key={p} type="button" aria-pressed={b.pronoun === p} onClick={() => bot.set({ pronoun: p })}>
                      {p === "he" ? "He" : "She"}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="How it addresses you" hint={`To your face. Empty: “${draftLines.word(b.pronoun === "she" ? "owner.addressShe" : "owner.address") || "…"}”.`}>
                <input className="field" maxLength={30} style={{ width: 220 }} placeholder={draftLines.word(b.pronoun === "she" ? "owner.addressShe" : "owner.address")} value={b.ownerAddress} onChange={(e) => bot.set({ ownerAddress: e.target.value })} />
              </Field>
              <Field label="How it calls you to others" hint={`To viewers. Empty: “${draftLines.word(b.pronoun === "she" ? "owner.titleShe" : "owner.title") || "…"}”.`}>
                <input className="field" maxLength={30} style={{ width: 220 }} placeholder={draftLines.word(b.pronoun === "she" ? "owner.titleShe" : "owner.title")} value={b.ownerTitle} onChange={(e) => bot.set({ ownerTitle: e.target.value })} />
              </Field>
              <Field label="Time zone" hint="For times, “today” and the daily numbers.">
                <ZonePicker value={b.timezone} onChange={(timezone) => bot.set({ timezone })} />
              </Field>
              <Field label="Currency" hint="Earnings, donations, prices and chat show money in it. Changing it converts your donation prices at the day's rate.">
                <select className="field" style={{ width: 220 }} value={b.currency} onChange={(e) => bot.set({ currency: e.target.value })}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c} · {currencyName(c)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Weather city" hint={`Used by ${chatCommand(b.language, "hava", "weather")} when nobody names a city.`}>
                <input className="field" maxLength={80} style={{ width: 220 }} value={b.weatherCity} onChange={(e) => bot.set({ weatherCity: e.target.value })} />
              </Field>
              <div className="setting-pair">
                <label className="stack setting-text" style={{ gap: 6 }}>
                  <span>About you and the channel</span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    What CamelBot knows about you: where you are from, what you stream, the channel's motto.
                  </span>
                  <textarea className="field" rows={3} maxLength={400} value={b.about} onChange={(e) => bot.set({ about: e.target.value })} />
                  <span className="faint mono" style={{ fontSize: 11, alignSelf: "flex-end" }}>
                    {b.about.length} / 400
                  </span>
                </label>
                <label className="stack setting-text" style={{ gap: 6 }}>
                  <span>Character notes</span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    Extra things CamelBot should know or do: running jokes, topics to avoid, how to talk about your games. Up to 2000 characters.
                  </span>
                  <textarea className="field" rows={6} maxLength={2000} value={b.characterNotes} onChange={(e) => bot.set({ characterNotes: e.target.value })} />
                  <span className="faint mono" style={{ fontSize: 11, alignSelf: "flex-end" }}>
                    {b.characterNotes.length} / 2000
                  </span>
                </label>
              </div>
            </Section>
          ) : null}

          <ChatLinesSection />

          {a ? (
            <Section id="ai" title="AI and keys" note="Claude answers; Gemini takes over only if Claude fails." dirty={ai.dirty} onSave={() => void ai.save()} onReset={ai.reset}>
              <Field label="Claude model">
                {customModel || !knownModel ? (
                  <span className="row">
                    <input className="field mono" style={{ width: 220 }} value={a.model} onChange={(e) => ai.set({ model: e.target.value })} />
                    <button type="button" className="btn small" onClick={() => { setCustomModel(false); ai.set({ model: "claude-opus-5-6" }); }}>
                      List
                    </button>
                  </span>
                ) : (
                  <span className="row">
                    <select className="field" value={a.model} onChange={(e) => (e.target.value === "other" ? setCustomModel(true) : ai.set({ model: e.target.value }))}>
                      {CLAUDE_MODELS.map(([id, l]) => (
                        <option key={id} value={id}>
                          {l}
                        </option>
                      ))}
                      <option value="other">Other model id…</option>
                    </select>
                  </span>
                )}
              </Field>
              <Field label="Thinking for chat replies" hint="More thinking: better answers, slower and pricier.">
                <Seg label="Chat effort" value={a.chatEffort as "low" | "medium" | "high"} onChange={(v) => ai.set({ chatEffort: v })} options={[["low", "Low"], ["medium", "Medium"], ["high", "High"]]} />
              </Field>
              <Field label="Thinking for your orders" hint="When you tell CamelBot to do something.">
                <Seg label="Order effort" value={a.orderEffort as "low" | "medium" | "high"} onChange={(v) => ai.set({ orderEffort: v })} options={[["low", "Low"], ["medium", "Medium"], ["high", "High"]]} />
              </Field>
              <Field label="Daily spending limit" hint="When reached, viewers stop getting AI replies until tomorrow. You still do.">
                <span className="row">
                  <Toggle checked={a.dailyLimitUsd !== null} onChange={(v) => ai.set({ dailyLimitUsd: v ? 5 : null })} label={a.dailyLimitUsd === null ? "No limit" : ""} />
                  {a.dailyLimitUsd !== null ? (
                    <span className="row" style={{ gap: 6 }}>
                      <span className="muted">$</span>
                      <input className="field mono" type="number" min={0} step={0.5} style={{ width: 90 }} value={a.dailyLimitUsd} onChange={(e) => ai.set({ dailyLimitUsd: Number(e.target.value) })} />
                      <span className="muted">a day</span>
                    </span>
                  ) : null}
                </span>
              </Field>
              <Field label="Search the web when it doesn't know" hint="For Dota and esports facts missing from its own knowledge. About $0.10 and 10 s per searched answer; what it finds is kept (Settings → Dota).">
                <Toggle checked={a.webSearch} onChange={(v) => ai.set({ webSearch: v })} label="" />
              </Field>
              <Field label="Gemini model (backup)">
                <input className="field mono" style={{ width: 220 }} value={a.geminiModel} onChange={(e) => ai.set({ geminiModel: e.target.value })} />
              </Field>
              {sys ? (
                <>
                  <SecretRow name="anthropicApiKey" source={sys.secrets.anthropicApiKey} onSaved={loadSys} />
                  <SecretRow name="geminiApiKey" source={sys.secrets.geminiApiKey} onSaved={loadSys} />
                </>
              ) : null}
            </Section>
          ) : null}

          {m ? (
            <Section id="moderation" title="Moderation" note="What CamelBot deletes and how long it times people out. Link and spam strikes count for an hour." dirty={mod.dirty} onSave={() => void mod.save()} onReset={mod.reset}>
              <Field label="Links allowed from">
                <select className="field" value={m.linksFrom} onChange={(e) => mod.set({ linksFrom: e.target.value as Role })}>
                  {ROLES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Spam" hint="The same message this many times…">
                <span className="row">
                  <Num value={m.spamRepeats} min={2} max={20} unit="times in" width={70} onChange={(n) => mod.set({ spamRepeats: n })} />
                  <Num value={m.spamSeconds} min={5} max={600} unit="s" width={80} onChange={(n) => mod.set({ spamSeconds: n })} />
                </span>
              </Field>
              <Field label="Flood" hint="Too many messages too fast.">
                <span className="row">
                  <Num value={m.floodMessages} min={3} max={50} unit="messages in" width={70} onChange={(n) => mod.set({ floodMessages: n })} />
                  <Num value={m.floodSeconds} min={3} max={120} unit="s" width={80} onChange={(n) => mod.set({ floodSeconds: n })} />
                </span>
              </Field>
              <Field label="Punishment steps" hint="For links, spam and floods: 1st strike, 2nd, 3rd… in minutes (0 = delete and warn only).">
                <span className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                  {m.ladder.map((step, i) => (
                    <span key={i} className="row" style={{ gap: 2 }}>
                      <input
                        className="field compact mono"
                        type="number"
                        min={0}
                        max={10080}
                        aria-label={`Strike ${i + 1} minutes`}
                        title={minutesText(step)}
                        style={{ width: 70 }}
                        value={step}
                        onChange={(e) => mod.set({ ladder: m.ladder.map((x, j) => (j === i ? Number(e.target.value) : x)) })}
                      />
                      {m.ladder.length > 1 && i === m.ladder.length - 1 ? (
                        <button type="button" className="link-btn" aria-label="Remove the last step" onClick={() => mod.set({ ladder: m.ladder.slice(0, -1) })}>
                          ×
                        </button>
                      ) : null}
                    </span>
                  ))}
                  {m.ladder.length < 8 ? (
                    <button type="button" className="btn small" onClick={() => mod.set({ ladder: [...m.ladder, (m.ladder[m.ladder.length - 1] ?? 10) * 2 || 10] })}>
                      + step
                    </button>
                  ) : null}
                </span>
              </Field>
              <Field label="Slurs and threats" hint="First time, then every time after.">
                <span className="row">
                  <Num value={m.slurMinutes} min={1} max={10080} unit="min, then" width={80} onChange={(n) => mod.set({ slurMinutes: n })} />
                  <Num value={m.slurRepeatMinutes} min={1} max={10080} unit="min" width={80} onChange={(n) => mod.set({ slurRepeatMinutes: n })} />
                </span>
              </Field>
              <span className="faint" style={{ fontSize: 12 }}>
                The banned-word list is on the Mod page.
              </span>
            </Section>
          ) : null}

          {r ? (
            <Section id="repeats" title="Repeat questions" note="Someone asking CamelBot the same thing on purpose. A different question is always fine." dirty={rep.dirty} onSave={() => void rep.save()} onReset={rep.reset}>
              <Field label="Counts as repeating after">
                <span className="row">
                  <Num value={r.times} min={2} max={20} unit="times in" width={70} onChange={(n) => rep.set({ times: n })} />
                  <Num value={r.windowMinutes} min={1} max={240} unit="min" width={80} onChange={(n) => rep.set({ windowMinutes: n })} />
                </span>
              </Field>
              <Field label="How alike" hint="Reworded also catches the same question asked in other words.">
                <Seg label="Similarity" value={r.similarity} onChange={(v) => rep.set({ similarity: v })} options={[["near", "Nearly the same"], ["reworded", "Reworded too"]]} />
              </Field>
              <Field label="Steps" hint="What happens the 1st, 2nd, 3rd… time. CamelBot says it in character.">
                <span className="stack" style={{ gap: 6 }}>
                  {r.steps.map((s, i) => (
                    <span key={i} className="row" style={{ gap: 6 }}>
                      <span className="mono faint" style={{ width: 18 }}>
                        {i + 1}
                      </span>
                      <select
                        className="field compact"
                       
                        value={s.action}
                        aria-label={`Step ${i + 1}`}
                        onChange={(e) => {
                          const action = e.target.value as "warn" | "timeout" | "ban";
                          rep.set({ steps: r.steps.map((x, j) => (j === i ? (action === "timeout" ? { action, minutes: x.minutes ?? 10 } : { action }) : x)) });
                        }}
                      >
                        <option value="warn">Warn</option>
                        <option value="timeout">Timeout</option>
                        <option value="ban">Ban</option>
                      </select>
                      {s.action === "timeout" ? (
                        <Num value={s.minutes ?? 10} min={1} max={10080} unit="min" width={80} onChange={(n) => rep.set({ steps: r.steps.map((x, j) => (j === i ? { ...x, minutes: n } : x)) })} />
                      ) : null}
                      {r.steps.length > 1 ? (
                        <button type="button" className="link-btn" aria-label={`Remove step ${i + 1}`} onClick={() => rep.set({ steps: r.steps.filter((_, j) => j !== i) })}>
                          ×
                        </button>
                      ) : null}
                    </span>
                  ))}
                  {r.steps.length < 6 ? (
                    <button type="button" className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => rep.set({ steps: [...r.steps, { action: "timeout", minutes: 60 }] })}>
                      + step
                    </button>
                  ) : null}
                </span>
              </Field>
              <Field label="Steps are remembered for" hint="After this, the person starts again from step 1.">
                <Num value={r.strikeHours} min={1} max={720} unit="hours" onChange={(n) => rep.set({ strikeHours: n })} />
              </Field>
            </Section>
          ) : null}

          {o ? (
            <Section id="obs" title="OBS" note="CamelBot talks to OBS through its WebSocket server. Find OBS reads the address and password from OBS itself." dirty={obs.dirty} onSave={() => void obs.save()} onReset={obs.reset}>
              <Field label="Connect to OBS">
                <span className="row" style={{ gap: 10 }}>
                  <Toggle checked={o.enabled} onChange={(v) => obs.set({ enabled: v })} label="" />
                  <FindObsButton onDone={() => {
                    obs.reset();
                    loadSys();
                  }} />
                </span>
              </Field>
              <Field label="Address" hint="127.0.0.1 when OBS runs on this PC.">
                <span className="row">
                  <input className="field mono" style={{ width: 160 }} value={o.host} onChange={(e) => obs.set({ host: e.target.value })} />
                  <span className="muted">port</span>
                  <Num value={o.port} min={1} max={65535} width={90} onChange={(n) => obs.set({ port: n })} />
                </span>
              </Field>
              <Field label="Live picture in the panel" hint="On Overview and Stream. OBS makes each picture while you stream, so slower is lighter.">
                <select className="field" style={{ width: 230 }} value={o.preview} onChange={(e) => obs.set({ preview: e.target.value as PreviewRate })}>
                  <option value="smooth">Twice a second</option>
                  <option value="normal">Once a second</option>
                  <option value="slow">Every 3 seconds</option>
                  <option value="scene">Only when the scene changes</option>
                </select>
              </Field>
              <Field label="OBS">
                <OpenObsButton />
              </Field>
              {sys ? <SecretRow name="obsPassword" source={sys.secrets.obsPassword} onSaved={loadSys} /> : null}
            </Section>
          ) : null}

          <ShortcutSettings />
          <DotaSettings steamSource={sys?.secrets.steamApiKey} onSecretSaved={loadSys} />
          <StreamSettings />
          <SongSettings />
          <VoiceSettings elevenSource={sys?.secrets.elevenLabsApiKey} onSecretSaved={loadSys} />

          <Section id="start" title="Start and close" note="What StreamCamels does on its own on this PC. Each change counts at once.">
            <DesktopRows />
          </Section>

          <Section id="system" title="System" note="What is running on this PC.">
            {sys ? (
              <>
                <div className="kv">
                  <span>StreamCamels</span>
                  <span className="mono">
                    v{sys.version} · Node {sys.node} · running {ago(sys.startedAt, now).replace(" ago", "")}
                  </span>
                  <span>Streamer account</span>
                  <span>
                    {sys.accounts.streamer ?? <span className="c-warn">not logged in</span>} ·{" "}
                    <a href="/login?account=streamer">{sys.accounts.streamer ? "log in again" : "log in"}</a>
                    {sys.accounts.streamer ? (
                      <>
                        {" · "}
                        <SignOut />
                      </>
                    ) : null}
                  </span>
                  <span>Bot account</span>
                  <span>
                    {sys.accounts.bot ?? <span className="faint">none (posts as the streamer)</span>} · <a href="/login?account=bot">{sys.accounts.bot ? "log in again" : "add one"}</a>
                  </span>
                  <span>Channel</span>
                  {sys.accounts.channel ? <span className="mono">kick.com/{sys.accounts.channel}</span> : <span className="faint">the signed-in streamer's channel</span>}
                  <span>Kick events</span>
                  <span>
                    {sys.webhook.lastAt ? `last one ${ago(sys.webhook.lastAt, now)}` : <span className="c-warn">none received yet</span>}
                  </span>
                  <span>AI</span>
                  <span>{sys.ai.map((p) => `${p.name} ${p.available ? "ready" : "no key"}`).join(" · ")}</span>
                  <KickSiteRow />
                  <span>Data</span>
                  <span className="mono" style={{ overflowWrap: "anywhere" }}>
                    {sys.dataDir}
                    {sys.dbMb !== null ? ` · ${sys.dbMb} MB` : ""}
                  </span>
                </div>
                <ChannelRows />
                <UpdateRows />
                <h3 className="section-title">Your Kick app</h3>
                <span className="faint" style={{ fontSize: 12 }}>
                  <a href="#/setup">Open setup</a> walks through the webhook address, your Kick app and signing in.
                </span>
                <SecretRow name="kickClientId" source={sys.secrets.kickClientId} onSaved={loadSys} />
                <SecretRow name="kickClientSecret" source={sys.secrets.kickClientSecret} onSaved={loadSys} />
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <a className="btn" href="#/health">
                    Health check
                  </a>
                  <button type="button" className="btn" onClick={() => setRestart(true)}>
                    Restart CamelBot
                  </button>
                  <span className="faint" style={{ fontSize: 12 }}>
                    Health check tests every part and repairs what it can. Settings on this page apply without a restart.
                  </span>
                </div>
              </>
            ) : (
              <span className="faint">…</span>
            )}
            <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
              <h3 className="section-title">Bot log</h3>
              <span className="row">
                <Seg label="Log level" value={logLevel} onChange={setLogLevel} options={[["problems", "Problems"], ["all", "Everything"]]} />
                <button type="button" className="btn small" onClick={loadLog}>
                  Refresh
                </button>
              </span>
            </div>
            <div className="log" style={{ maxHeight: 360, overflowY: "auto", gap: 2 }}>
              {logNote ? <span className="faint">{logNote}</span> : null}
              {log && !log.length && !logNote ? <span className="faint">{logLevel === "problems" ? "No warnings or errors." : "Empty."}</span> : null}
              {log?.map((l, i) => (
                <div key={i} className="sys-log" title={l.extra ?? undefined}>
                  <span className="faint">{l.at ? timeOf(l.at, undefined, true) : ""}</span>
                  <span className={`lvl-${l.level}`}>{l.level === "plain" ? "" : l.level}</span>
                  <span className="text">{l.text}</span>
                </div>
              ))}
            </div>
          </Section>
        </div>
      </div>

      {restart ? (
        <Confirm
          title="Restart CamelBot?"
          text="The bot stops for a few seconds and starts again. Chat messages sent during the restart are not answered."
          action="Restart"
          onCancel={() => setRestart(false)}
          onConfirm={() => void doRestart()}
        />
      ) : null}
    </main>
  );
}
