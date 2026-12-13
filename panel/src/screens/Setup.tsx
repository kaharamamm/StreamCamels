import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api } from "../api";
import { Toggle } from "../components";
import { CHAT_LANGUAGES, languageLabel } from "../format";
import { useChatLines } from "../lines";
import { FindObsButton, OBS_DOWNLOAD, OpenObsButton } from "../obsOpen";
import { useLive } from "../store";
import { GUIDE_FOR_KEY } from "../guideData";
import { GuideButton } from "../guides";
import { channelName } from "./settings/AppRows";
import { KEY_HELP, KICK_DEVELOPER, KICK_SECURITY, type SecretName, type Source } from "./settings/parts";

export interface SetupState {
  tunnel: { installed: boolean; running: boolean; host: string | null; allowed: boolean; funnel: boolean; url: string | null };
  redirectUri: string;
  webhookUrl: string | null;
  kick: { clientId: Source; clientSecret: Source };
  /** botModerator: null until CamelBot has written in chat once (its badge tells). */
  accounts: { streamer: string | null; bot: string | null; channel: string; botModerator: boolean | null };
  keys: { anthropicApiKey: Source; elevenLabsApiKey: Source };
  obs: { installed: boolean };
  done: boolean;
}

const TAILSCALE_DOWNLOAD = { windows: "https://tailscale.com/download/windows", linux: "https://tailscale.com/download/linux" };

/** Skipped once: the panel opens straight away from then on (the screen stays at #/setup). */
export const SETUP_SKIPPED = "setupSkipped";
/** Step 4 (CamelBot) skipped: step 5 is next. */
const STEP4_SKIPPED = "setupSkippedCamelBot";

/** CamelBot's own voice as the owner approved it (7 Dec 2026); three tries in the streamer's ElevenLabs account. */
const CAMELBOT_VOICE = "A man in his twenties with a cool voice-actor sound: deep, confident, relaxed, at a medium pace, with clear diction.";

interface SampleTry {
  id: string;
  asDefault: boolean;
  sets: Array<{ lang: "en" | "tr"; previews: Array<{ generatedVoiceId: string; seconds: number }> }>;
  kept?: Array<{ generatedVoiceId: string; voiceId: string }>;
}

/** One small task inside a step: a done one gets a tick, the current one is filled in. */
function Todo({ n, state, title, action, children }: { n: number; state?: "done" | "now"; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <li className={state ?? undefined}>
      <span className="setup-todo-mark" aria-hidden="true">
        {state === "done" ? (
          <svg viewBox="0 0 12 12" width="11" height="11">
            <path d="M2.5 6.3l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          n
        )}
      </span>
      <span className="setup-todo-text">
        <strong>{title}</strong>
        {children}
      </span>
      {action ? <span className="setup-todo-act">{action}</span> : null}
    </li>
  );
}

/** An address the streamer pastes into Kick, with a Copy button. */
function CopyValue({ value, missing, onCopy }: { value: string | null; missing: string; onCopy: (v: string) => void }) {
  return (
    <span className="setup-copy-row">
      <span className="mono setup-value">{value ?? missing}</span>
      <button type="button" className="btn small" disabled={!value} onClick={() => value && onCopy(value)}>
        Copy
      </button>
    </span>
  );
}

/** Kick's sign-in opens in the browser (the app sends /login there); before steps 1 and 2 it waits. */
function SignIn({ account, ready, primary, label }: { account: "streamer" | "bot"; ready: boolean; primary: boolean; label: string }) {
  const cls = `btn small${primary ? " primary" : ""}`;
  return ready ? (
    <a className={cls} href={`/login?account=${account}`}>
      {label}
    </a>
  ) : (
    <button type="button" className={cls} disabled>
      {label}
    </button>
  );
}

/** One step: done (or skipped) steps fold shut; their head opens them again. */
function Step({ n, title, note, chip, now, done, skipped, later, open, onToggle, children }: { n: number; title: string; note?: string; chip?: ReactNode; now: number; done: boolean; skipped?: boolean; later?: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  const foldable = (done || Boolean(skipped)) && n !== now;
  const shown = !foldable || open;
  return (
    <section className={`setup-step${n === now ? " current" : ""}${later ? " later" : ""}`} aria-label={title}>
      <div
        className={`setup-step-head${foldable ? " foldable" : ""}${shown ? "" : " shut"}`}
        {...(foldable ? { role: "button", tabIndex: 0, "aria-expanded": shown, onClick: onToggle, onKeyDown: (e: KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onToggle()) } : {})}
      >
        <span className={`setup-num${done ? " done" : n === now ? " now" : ""}`}>{n}</span>
        <h2>{title}</h2>
        {note ? <span className="muted">{note}</span> : null}
        <span className="spacer" />
        {chip}
      </div>
      {shown ? children : null}
    </section>
  );
}

/** A key pasted by the streamer (never typed for them): saved encrypted, then shown as saved with Replace. */
function KeyRow({ name, label, source, onSaved }: { name: SecretName; label: string; source: Source | undefined; onSaved: () => void }) {
  const { notify } = useLive();
  const [value, setValue] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = source !== undefined && source !== "none";
  const help = KEY_HELP[name];
  const guide = GUIDE_FOR_KEY[name];
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/secrets/${name}`, { method: "PUT", body: { value: value.trim() } });
      setValue("");
      setReplacing(false);
      notify(`${label} saved (encrypted)`);
      onSaved();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  if (saved && !replacing) {
    return (
      <div className="setup-key">
        <span className="setup-saved grow">
          <span className="dot" />
          {label} saved
        </span>
        <button type="button" className="btn small" onClick={() => setReplacing(true)}>
          Replace
        </button>
      </div>
    );
  }
  return (
    <form
      className="setup-key"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input className="field grow" type="password" autoComplete="off" placeholder={label} aria-label={label} value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="btn small primary" disabled={busy || !value.trim()}>
        Save
      </button>
      {saved ? (
        <button type="button" className="btn small" onClick={() => setReplacing(false)}>
          Cancel
        </button>
      ) : guide ? (
        <GuideButton id={guide} onSaved={onSaved} />
      ) : help.url ? (
        <a href={help.url} target="_blank" rel="noreferrer" title={`${help.site}: ${help.steps}`}>
          Get a key
        </a>
      ) : null}
    </form>
  );
}

/** One audio plays at a time. */
let playing: HTMLAudioElement | null = null;

/** A voice try: play it, see how far it is, keep it as CamelBot's voice. */
function TryRow({ n, id, kept, busy, onKeep }: { n: number; id: string; kept: boolean; busy: boolean; onKeep: () => void }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const [pos, setPos] = useState(0);
  useEffect(() => () => audio.current?.pause(), []);
  const toggle = () => {
    let a = audio.current;
    if (!a) {
      a = new Audio(`/api/voice/sample/${id}.mp3`);
      audio.current = a;
      a.ontimeupdate = () => setPos(a!.duration ? a!.currentTime / a!.duration : 0);
      a.onplay = () => setOn(true);
      a.onpause = () => setOn(false);
      a.onended = () => {
        setOn(false);
        setPos(0);
      };
    }
    if (a.paused) {
      if (playing && playing !== a) playing.pause();
      playing = a;
      void a.play();
    } else a.pause();
  };
  return (
    <div className="setup-try">
      <button type="button" className="setup-play" aria-label={on ? `Pause try ${n}` : `Play try ${n}`} onClick={toggle}>
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
          {on ? <path d="M3 2h2v8H3zM7 2h2v8H7z" /> : <path d="M3 1.5v9l7.5-4.5z" />}
        </svg>
      </button>
      <span className="setup-try-main">
        <strong>Try {n}</strong>
        <span className="setup-bar">
          <i style={{ width: `${Math.round(pos * 100)}%` }} />
        </span>
      </span>
      <button type="button" className={`btn small${kept ? " kept" : ""}`} disabled={busy || kept} onClick={onKeep}>
        {kept ? "Kept" : "Keep"}
      </button>
    </div>
  );
}

/** Make CamelBot's voice: three tries in the chat's language (English for languages ElevenLabs tries do not cover). */
function MakeVoice({ ready }: { ready: boolean }) {
  const { notify, settings } = useLive();
  const lang: "en" | "tr" = settings?.bot.language === "tr" ? "tr" : "en";
  const [made, setMade] = useState<SampleTry | null>(null);
  const [busy, setBusy] = useState(false);
  // An earlier try for CamelBot's own voice shows again after a refresh (it was paid for).
  useEffect(() => {
    api<{ samples: SampleTry[] }>("/api/voice")
      .then((r) => setMade(r.samples.find((t) => t.asDefault && t.sets.some((s) => s.lang === lang)) ?? null))
      .catch(() => undefined);
  }, [lang]);
  const make = async () => {
    setBusy(true);
    try {
      const r = await api<{ try: SampleTry }>("/api/voice/design", { method: "POST", body: { description: CAMELBOT_VOICE, name: "CamelBot", asDefault: true, only: lang } });
      setMade(r.try);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const keep = async (generatedVoiceId: string) => {
    if (!made) return;
    setBusy(true);
    try {
      const r = await api<{ voiceId: string }>("/api/voice/save", { method: "POST", body: { tryId: made.id, generatedVoiceId } });
      setMade({ ...made, kept: [...(made.kept ?? []).filter((k) => k.generatedVoiceId !== generatedVoiceId), { generatedVoiceId, voiceId: r.voiceId }] });
      notify("Kept as CamelBot's voice");
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const inUse = new Set([settings?.voice.defaultId, settings?.voice.defaultEnId].filter(Boolean));
  const previews = made?.sets.find((s) => s.lang === lang)?.previews ?? [];
  return (
    <>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn small primary" disabled={!ready || busy} onClick={() => void make()}>
          {busy && !previews.length ? "Making three tries…" : previews.length ? "Make three more" : "Make CamelBot's voice"}
        </button>
        <span className="muted" style={{ fontSize: 12 }}>
          Three tries in your ElevenLabs account; uses some of its credits.
        </span>
      </div>
      {previews.length ? (
        <div className="stack" style={{ gap: 6 }}>
          {previews.map((p, i) => {
            const k = made?.kept?.find((x) => x.generatedVoiceId === p.generatedVoiceId);
            return <TryRow key={p.generatedVoiceId} n={i + 1} id={p.generatedVoiceId} kept={Boolean(k && inUse.has(k.voiceId))} busy={busy} onKeep={() => void keep(p.generatedVoiceId)} />;
          })}
        </div>
      ) : null}
    </>
  );
}

/** First start for a new streamer: the public webhook address, their own Kick app, the sign-ins, CamelBot and OBS. */
export function Setup({ onClose }: { onClose: () => void }) {
  const { notify, settings, obs, system } = useLive();
  const linux = system === "linux";
  const [s, setS] = useState<SetupState | null>(null);
  const [busy, setBusy] = useState(false);
  const [allowLink, setAllowLink] = useState<string | null>(null);
  /** Linux: the command Tailscale needs once before Funnel (its operator), when it refused. */
  const [operatorCmd, setOperatorCmd] = useState<string | null>(null);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [skipped4, setSkipped4] = useState(() => localStorage.getItem(STEP4_SKIPPED) === "1");
  const [address, setAddress] = useState<string | null>(null);
  const lines = useChatLines();

  const load = useCallback(() => {
    api<SetupState>("/api/setup")
      .then(setS)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    // Sign-ins finish in the browser and Tailscale changes outside: look again every few seconds.
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  const turnOn = async () => {
    setBusy(true);
    try {
      await api("/api/setup/funnel", { method: "POST", body: {} });
      setAllowLink(null);
      setOperatorCmd(null);
      notify("Funnel is on");
    } catch (err) {
      const e = err as Error & { body?: { link?: string; command?: string } };
      if (e.body?.link) setAllowLink(e.body.link);
      if (e.body?.command) setOperatorCmd(e.body.command);
      notify(e.message, true);
    } finally {
      setBusy(false);
      load();
    }
  };

  const saveKeys = async () => {
    setBusy(true);
    try {
      if (clientId.trim()) await api("/api/secrets/kickClientId", { method: "PUT", body: { value: clientId.trim() } });
      if (secret.trim()) await api("/api/secrets/kickClientSecret", { method: "PUT", body: { value: secret.trim() } });
      setClientId("");
      setSecret("");
      notify("Kick app saved (encrypted)");
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
      load();
    }
  };

  const setGroup = async (group: "bot" | "obs", patch: Record<string, unknown>) => {
    try {
      await api(`/api/settings/${group}`, { method: "PATCH", body: patch });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => notify("Copied"));
  };

  const t = s?.tunnel;
  const b = settings?.bot;
  const step1 = Boolean(t?.funnel);
  const keysSet = s ? s.kick.clientId !== "none" && s.kick.clientSecret !== "none" : false;
  const step2 = step1 && keysSet;
  const signedIn = Boolean(s?.accounts.streamer);
  const step4 = s ? s.keys.anthropicApiKey !== "none" : false;
  const obsOk = Boolean(obs?.connected);
  const now = !step1 ? 1 : !keysSet ? 2 : !signedIn ? 3 : !step4 && !skipped4 ? 4 : !obsOk ? 5 : 0;
  const toggle = (n: number) => setOpen((o) => ({ ...o, [n]: !o[n] }));
  const addressWord = lines.word(b?.pronoun === "she" ? "owner.addressShe" : "owner.address");

  return (
    <main className="setup">
      <header className="setup-head">
        <img src="/icons/icon-192.png" alt="" width={44} height={44} />
        <h1>Set up StreamCamels</h1>
      </header>

      <Step n={1} title="Webhook address" now={now} done={step1} open={Boolean(open[1])} onToggle={() => toggle(1)} chip={step1 ? <span className="pill p-green">Tailscale Funnel on</span> : null}>
        <div className="setup-step-body">
          {!s ? (
            <span className="faint">…</span>
          ) : step1 ? (
            <div className="row" style={{ flexWrap: "wrap" }}>
              <span className="mono setup-value grow">{t?.url}</span>
              <button type="button" className="btn small" onClick={load}>
                Check again
              </button>
            </div>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              <span style={{ color: "var(--text-2)" }}>
                Kick sends your chat and events to a public web address. Tailscale gives this PC one for free and opens only CamelBot&apos;s webhook door; the rest of StreamCamels stays private on this PC.
              </span>
              <ol className="setup-todo">
                <Todo
                  n={1}
                  state={t?.installed ? "done" : "now"}
                  title="Install Tailscale"
                  action={
                    t?.installed ? null : (
                      <a className="btn small primary" href={TAILSCALE_DOWNLOAD[system]} target="_blank" rel="noreferrer">
                        Install Tailscale
                      </a>
                    )
                  }
                >
                  <span className="muted">Free for personal use.</span>
                </Todo>
                <Todo n={2} state={t?.running ? "done" : t?.installed ? "now" : undefined} title="Sign in to Tailscale">
                  {linux ? (
                    <>
                      <span className="muted">Run this in a terminal and open the link it shows to sign in with Google, Microsoft, GitHub or Apple. Tailscale then keeps running by itself.</span>
                      {t?.running ? null : <CopyValue value="sudo tailscale up" missing="" onCopy={copy} />}
                    </>
                  ) : (
                    <span className="muted">Open Tailscale from the tray at the bottom right of the taskbar and sign in with Google, Microsoft, GitHub or Apple. Leave it running while you stream.</span>
                  )}
                </Todo>
                <Todo
                  n={3}
                  state={t?.running ? "now" : undefined}
                  title="Turn on Funnel"
                  action={
                    t?.running ? (
                      <button type="button" className="btn small primary" disabled={busy} onClick={() => void turnOn()}>
                        Turn on Funnel
                      </button>
                    ) : null
                  }
                >
                  <span className="muted">
                    {t?.running && t.host ? (
                      <>
                        Gives Kick <span className="mono">https://{t.host}</span>.
                      </>
                    ) : (
                      "Gives this PC its public address."
                    )}{" "}
                    Tailscale may ask you once to allow Funnel for your account.
                  </span>
                  {allowLink ? (
                    <span className="setup-copy-row">
                      <span className="c-warn">Allow Funnel on Tailscale&apos;s page, then press Turn on Funnel again.</span>
                      <a className="btn small" href={allowLink} target="_blank" rel="noreferrer">
                        Allow Funnel
                      </a>
                    </span>
                  ) : null}
                  {operatorCmd ? (
                    <>
                      <span className="c-warn">Run this once in a terminal so StreamCamels may turn on Funnel, then press Turn on Funnel again.</span>
                      <CopyValue value={operatorCmd} missing="" onCopy={copy} />
                    </>
                  ) : null}
                </Todo>
              </ol>
              <div className="row end">
                <button type="button" className="btn small" onClick={load}>
                  Check again
                </button>
              </div>
            </div>
          )}
        </div>
      </Step>

      <Step
        n={2}
        title="Your Kick app"
        now={now}
        done={keysSet}
        open={Boolean(open[2])}
        onToggle={() => toggle(2)}
        chip={keysSet && now !== 2 && !open[2] ? <span className="pill p-green">Saved</span> : null}
      >
        <div className="setup-step-body stack" style={{ gap: 14 }}>
          <span style={{ color: "var(--text-2)" }}>
            Kick delivers each app&apos;s chat and events to one address, so StreamCamels needs a Kick app of your own that points at this PC. It takes a few minutes, once.
          </span>
          <div className="row">
            <GuideButton id="kick-app" primary={!keysSet} label="Show me how, with pictures" onSaved={load} />
          </div>
          <ol className="setup-todo">
            <Todo
              n={1}
              title="Turn on two-factor authentication"
              action={
                <a className="btn small" href={KICK_SECURITY} target="_blank" rel="noreferrer">
                  Open Kick security
                </a>
              }
            >
              <span className="muted">Kick shows its Developer tab only with it on: Enable 2FA, then confirm with the code from your authenticator app.</span>
            </Todo>
            <Todo
              n={2}
              title="Create an app"
              action={
                <a className="btn small" href={KICK_DEVELOPER} target="_blank" rel="noreferrer">
                  Open Kick developer settings
                </a>
              }
            >
              <span className="muted">Settings → Developer, then create a new app. Any name and description work, for example StreamCamels.</span>
            </Todo>
            <Todo n={3} title="Redirect URL">
              <span className="muted">Paste this into the app&apos;s Redirect URL:</span>
              <CopyValue value={s?.redirectUri ?? null} missing="…" onCopy={copy} />
            </Todo>
            <Todo n={4} title="Webhooks">
              <span className="muted">Turn Enable Webhooks on and paste this as the Webhook URL:</span>
              <CopyValue value={s?.webhookUrl ?? null} missing="after step 1" onCopy={copy} />
            </Todo>
            <Todo n={5} title="Scopes">
              <span className="muted">Tick every one. StreamCamels asks only for what it uses when you sign in.</span>
            </Todo>
            <Todo n={6} state={keysSet ? "done" : undefined} title="Client ID and Client secret">
              <span className="muted">Create the app, then copy both from it into the boxes below.</span>
            </Todo>
          </ol>
          <form
            className="stack"
            style={{ gap: 10 }}
            onSubmit={(e) => {
              e.preventDefault();
              void saveKeys();
            }}
          >
            <div className="setup-fields">
              <label className="stack" style={{ gap: 4 }}>
                <span className="muted">Client ID{s?.kick.clientId !== "none" ? " · saved" : ""}</span>
                <input className="field mono" type="text" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} />
              </label>
              <label className="stack" style={{ gap: 4 }}>
                <span className="muted">Client secret{s?.kick.clientSecret !== "none" ? " · saved" : ""}</span>
                <input className="field mono" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
              </label>
            </div>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <button type="submit" className="btn primary" disabled={busy || (!clientId.trim() && !secret.trim())}>
                Save
              </button>
              <span className="faint" style={{ fontSize: 12 }}>
                Stored encrypted on this PC. Keep the secret to yourself.
              </span>
            </div>
          </form>
        </div>
      </Step>

      <Step
        n={3}
        title="Sign in"
        now={now}
        done={signedIn}
        later={!step2}
        open={Boolean(open[3])}
        onToggle={() => toggle(3)}
        chip={signedIn ? <span className="pill p-green">{s?.accounts.bot ? `${s.accounts.streamer} · ${s.accounts.bot}` : s?.accounts.streamer}</span> : null}
      >
        <div className="setup-row">
          <span className="grow stack" style={{ gap: 0 }}>
            <strong>Your streamer account</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              {s?.accounts.streamer ? `Signed in as ${s.accounts.streamer}` : "CamelBot works in this channel."}
            </span>
          </span>
          <SignIn account="streamer" ready={step2} primary={!s?.accounts.streamer} label={s?.accounts.streamer ? "Sign in again" : "Sign in with Kick"} />
        </div>
        <div className="setup-row">
          <span className="grow stack" style={{ gap: 0 }}>
            <strong>CamelBot's own Kick account</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              {!s?.accounts.bot
                ? "Optional. Without one, CamelBot writes as you."
                : s.accounts.botModerator
                  ? `Signed in as ${s.accounts.bot} · moderator in your channel`
                  : s.accounts.botModerator === false
                    ? `Signed in as ${s.accounts.bot}. Make it a moderator in your channel.`
                    : `Signed in as ${s.accounts.bot}. It needs to be a moderator in your channel; this updates once it writes in chat.`}
            </span>
          </span>
          {s?.accounts.bot && !s.accounts.botModerator ? <GuideButton id="mod" label="Make it a mod" /> : null}
          <SignIn account="bot" ready={step2} primary={false} label={s?.accounts.bot ? "Sign in again" : "Sign in"} />
        </div>
        <OtherChannels />
      </Step>

      <Step
        n={4}
        title="CamelBot"
        note="optional"
        now={now}
        done={step4}
        skipped={skipped4}
        later={!signedIn}
        open={Boolean(open[4])}
        onToggle={() => toggle(4)}
        chip={
          now === 4 ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                localStorage.setItem(STEP4_SKIPPED, "1");
                setSkipped4(true);
              }}
            >
              Skip
            </button>
          ) : null
        }
      >
        <div className="setup-step-body stack" style={{ gap: 14 }}>
          {b ? (
            <div className="setup-form">
              <label className="setup-line">
                <span>Chat language</span>
                <select className="field" value={b.language} onChange={(e) => void setGroup("bot", { language: e.target.value })}>
                  {(CHAT_LANGUAGES.includes(b.language) ? CHAT_LANGUAGES : [b.language, ...CHAT_LANGUAGES]).map((code) => (
                    <option key={code} value={code}>
                      {languageLabel(code)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="setup-line">
                <span>CamelBot calls you</span>
                <div className="seg" role="group" aria-label="CamelBot calls you">
                  {(["he", "she"] as const).map((p) => (
                    <button key={p} type="button" aria-pressed={b.pronoun === p} onClick={() => void setGroup("bot", { pronoun: p })}>
                      {p === "he" ? "He" : "She"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="setup-line">
                <span>How it addresses you</span>
                <input
                  className="field"
                  maxLength={30}
                  placeholder={addressWord}
                  value={address ?? b.ownerAddress}
                  onChange={(e) => setAddress(e.target.value)}
                  onBlur={() => {
                    if (address !== null && address !== b.ownerAddress) void setGroup("bot", { ownerAddress: address.trim() });
                    setAddress(null);
                  }}
                />
              </label>
            </div>
          ) : null}

          <div className="setup-part">
            <div className="setup-part-head">
              <strong>Chat replies</strong>
              <span className="muted">Claude answers your chat; commands and alerts work without it.</span>
            </div>
            <KeyRow name="anthropicApiKey" label="Anthropic API key" source={s?.keys.anthropicApiKey} onSaved={load} />
          </div>

          <div className="setup-part">
            <div className="setup-part-head">
              <strong>Voice</strong>
              <span className="muted">CamelBot reads donations aloud and speaks in Discord with ElevenLabs.</span>
            </div>
            <KeyRow name="elevenLabsApiKey" label="ElevenLabs key" source={s?.keys.elevenLabsApiKey} onSaved={load} />
            <MakeVoice ready={Boolean(s && s.keys.elevenLabsApiKey !== "none")} />
          </div>
        </div>
      </Step>

      <Step
        n={5}
        title="OBS"
        note="optional"
        now={now}
        done={obsOk}
        later={!signedIn}
        open={Boolean(open[5])}
        onToggle={() => toggle(5)}
        chip={obsOk ? <span className="pill p-green">Connected</span> : s?.obs.installed ? <span className="pill p-green">OBS found</span> : null}
      >
        {!s ? null : s.obs.installed || obsOk ? (
          <>
            <div className="setup-row">
              <span className="grow">{obsOk ? `Connected${obs?.scene ? ` · ${obs.scene}` : ""}` : "Connect to OBS"}</span>
              {obsOk ? null : (
                <>
                  <OpenObsButton className="btn small" />
                  <FindObsButton className="btn small primary" label="Connect" busyLabel="Connecting…" />
                </>
              )}
            </div>
            <div className="setup-row">
              <span className="grow">
                Open OBS when StreamCamels starts <span className="muted">· minimized to the tray</span>
              </span>
              <Toggle checked={settings?.obs.autoStart ?? true} onChange={(v) => void setGroup("obs", { autoStart: v })} label="" />
            </div>
          </>
        ) : (
          <div className="setup-step-body stack" style={{ gap: 10 }}>
            <span className="row" style={{ gap: 8 }}>
              <span className="dot wait" />
              <strong>OBS is not on this PC</strong>
            </span>
            <span style={{ color: "var(--text-2)" }}>StreamCamels uses OBS for the stream, scenes and alerts.</span>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <a className="btn small primary" href={OBS_DOWNLOAD} target="_blank" rel="noreferrer">
                Download OBS
              </a>
              <button type="button" className="btn small" onClick={load}>
                Check again
              </button>
            </div>
            <span className="faint" style={{ fontSize: 12 }}>
              Opens obsproject.com in your browser.
            </span>
          </div>
        )}
      </Step>

      <div className="row end" style={{ flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            localStorage.setItem(SETUP_SKIPPED, "1");
            onClose();
          }}
        >
          {s?.done ? "Close" : "Skip for now"}
        </button>
        <button type="button" className="btn primary" disabled={!s?.done} onClick={onClose}>
          Open StreamCamels
        </button>
      </div>
    </main>
  );
}

/** The other Kick channels on this PC (desktop app): open one instead of signing in here. */
function OtherChannels() {
  const { app, notify } = useLive();
  if (!app?.inApp || app.profiles.length < 2) return null;
  const others = app.profiles.filter((c) => c.id !== app.profile);
  const open = async (id: string) => {
    try {
      await api("/api/app/channels/switch", { method: "POST", body: { id } });
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  return (
    <div className="setup-row">
      {/* The channel buttons go under the text when both do not fit (phones). */}
      <span className="grow stack" style={{ gap: 0, minWidth: 220 }}>
        <strong>Another channel on this PC</strong>
        <span className="muted" style={{ fontSize: 12 }}>
          Each has its own sign-in and settings.
        </span>
      </span>
      <span className="row" style={{ flexWrap: "wrap" }}>
        {others.map((c) => (
          <button key={c.id} type="button" className="btn" onClick={() => void open(c.id)}>
            Open {channelName(c, app.profiles)}
          </button>
        ))}
      </span>
    </div>
  );
}
