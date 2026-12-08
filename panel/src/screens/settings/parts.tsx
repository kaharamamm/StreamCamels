import { FIELD_HELP, SECTION_HELP } from "../../help";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Settings as AllSettings } from "../../api";
import { Help } from "../../components";
import { useLive } from "../../store";
import { GUIDE_FOR_KEY } from "../../guideData";
import { GuideButton } from "../../guides";

export type Group = "talk" | "bot" | "ai" | "moderation" | "repeat" | "obs" | "dota" | "stream" | "songs" | "rewards" | "voice" | "donations" | "sounds" | "videos" | "share" | "earnings";
export type Role = "viewer" | "subscriber" | "og" | "vip" | "moderator" | "patron";
export type SecretName = "anthropicApiKey" | "geminiApiKey" | "obsPassword" | "steamApiKey" | "elevenLabsApiKey" | "discordBotToken" | "groqApiKey" | "kickClientId" | "kickClientSecret";
export type Source = "panel" | "env" | "none";

export interface Groups {
  talk: AllSettings["talk"];
  bot: AllSettings["bot"];
  ai: AllSettings["ai"];
  obs: AllSettings["obs"];
  moderation: {
    linksFrom: Role;
    spamRepeats: number;
    spamSeconds: number;
    floodMessages: number;
    floodSeconds: number;
    ladder: number[];
    slurMinutes: number;
    slurRepeatMinutes: number;
  };
  dota: AllSettings["dota"];
  stream: AllSettings["stream"];
  songs: AllSettings["songs"];
  rewards: AllSettings["rewards"];
  voice: AllSettings["voice"];
  donations: AllSettings["donations"];
  sounds: AllSettings["sounds"];
  videos: AllSettings["videos"];
  share: AllSettings["share"];
  earnings: AllSettings["earnings"];
  repeat: { times: number; windowMinutes: number; similarity: "near" | "reworded"; steps: Array<{ action: "warn" | "timeout" | "ban"; minutes?: number }>; strikeHours: number };
}
export const SECRET_LABEL: Record<SecretName, string> = {
  anthropicApiKey: "Claude API key",
  geminiApiKey: "Gemini API key",
  obsPassword: "OBS WebSocket password",
  steamApiKey: "Steam Web API key",
  elevenLabsApiKey: "ElevenLabs API key",
  discordBotToken: "Bot token",
  groqApiKey: "Groq API key",
  kickClientId: "Kick Client ID",
  kickClientSecret: "Kick Client secret",
};
const SOURCE_LABEL: Record<Source, string> = { panel: "set here", env: "from .env", none: "not set" };
/** Kick's developer settings, where a streamer makes their own Kick app. */
export const KICK_DEVELOPER = "https://kick.com/settings/developer";
/** Kick shows the Developer tab only with two-factor authentication on (docs.kick.com, App Setup). */
export const KICK_SECURITY = "https://kick.com/settings/security";

/** Where each key comes from: the page that makes one, and the clicks there. */
export const KEY_HELP: Record<SecretName, { site: string; url: string | null; steps: string }> = {
  anthropicApiKey: { site: "Claude Console", url: "https://platform.claude.com/settings/keys", steps: "Sign in, choose Create key and Somewhere else, name it StreamCamels, set Expires to Never, copy it (it shows once)." },
  geminiApiKey: { site: "Google AI Studio", url: "https://aistudio.google.com/app/apikey", steps: "Sign in with Google, choose Create API key, copy it. The free tier is enough for a backup." },
  elevenLabsApiKey: { site: "ElevenLabs", url: "https://elevenlabs.io/app/developers/api-keys", steps: "Sign in, choose Create Key, allow Text to Speech, Voices (Write) and Voice Generation, copy it." },
  steamApiKey: { site: "Steam", url: "https://steamcommunity.com/dev/apikey", steps: "Sign in, type localhost as the domain, agree and Register, copy the key." },
  obsPassword: { site: "OBS", url: null, steps: "In OBS: Tools → WebSocket Server Settings → Show Connect Info → copy the password. Stream → Setup can read it for you." },
  discordBotToken: {
    site: "the Discord Developer Portal",
    url: "https://discord.com/developers/applications",
    steps: "New Application, name it CamelBot, Create. Open Bot, press Reset Token, copy it (it shows once). CamelBot turns on the switches it needs itself.",
  },
  groqApiKey: { site: "GroqCloud", url: "https://console.groq.com/keys", steps: "Sign in, Create API Key, name it StreamCamels, copy it. The free plan is enough for voice chat." },
  kickClientId: { site: "Kick", url: KICK_DEVELOPER, steps: "Your Kick app (Settings → Developer): copy its Client ID. No app yet? The first-start screen walks you through one." },
  kickClientSecret: { site: "Kick", url: KICK_DEVELOPER, steps: "Your Kick app (Settings → Developer): copy its Client Secret, or make a new one there." },
};

/**
 * One settings group being edited: a copy that saves with one button. `omit` lists fields another control saves on
 * its own (they are never sent from here, so an older copy cannot overwrite them).
 */
export function useDraft<G extends Group>(group: G, omit: string[] = []) {
  const { settings, notify } = useLive();
  const saved = settings ? (settings[group] as unknown as Groups[G]) : null;
  const [draft, setDraft] = useState<Groups[G] | null>(saved);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setDraft(saved);
  }, [saved, dirty]);
  // A refresh or close with unsaved changes asks first instead of silently dropping them.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const set = (patch: Partial<Groups[G]>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };
  const save = async () => {
    try {
      const body = Object.fromEntries(Object.entries(draft ?? {}).filter(([k]) => !omit.includes(k)));
      const res = await api<Record<string, Groups[G]>>(`/api/settings/${group}`, { method: "PATCH", body });
      // Show what the server kept right away (the live update follows).
      if (res[group]) setDraft(res[group]);
      setDirty(false);
      notify("Saved. CamelBot uses it right away.");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const reset = () => {
    setDraft(saved);
    setDirty(false);
  };
  return { draft, set, save, reset, dirty };
}

export function Section({ id, title, note, children, dirty, onSave, onReset }: { id: string; title: string; note?: string; children: ReactNode; dirty?: boolean; onSave?: () => void; onReset?: () => void }) {
  return (
    <section id={`s-${id}`} className="panel panel-pad stack settings-section" aria-label={title}>
      <div className="stack" style={{ gap: 2 }}>
        <h2 className="section-title row" style={{ fontSize: 15, gap: 8 }}>
          {title}
          <Help entry={SECTION_HELP[id]} />
        </h2>
        {note ? <span className="faint">{note}</span> : null}
      </div>
      {children}
      {onSave ? (
        <div className="row end">
          {dirty ? <span className="muted" style={{ marginRight: "auto" }}>Not saved yet</span> : null}
          <button type="button" className="btn" disabled={!dirty} onClick={onReset}>
            Undo
          </button>
          <button type="button" className="btn primary" disabled={!dirty} onClick={onSave}>
            Save
          </button>
        </div>
      ) : null}
    </section>
  );
}

/** One setting: its name and hint, then its control. `wide`: a control too big to share a row with another setting. */
export function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "setting wide" : "setting"}>
      <span className="stack" style={{ gap: 2 }}>
        <span className="row" style={{ gap: 6 }}>
          {label}
          <Help entry={FIELD_HELP[label]} />
        </span>
        {hint ? <span className="faint" style={{ fontSize: 12 }}>{hint}</span> : null}
      </span>
      <span className="setting-control">{children}</span>
    </div>
  );
}

export function Num({ value, onChange, min, max, unit, width = 90 }: { value: number; onChange: (n: number) => void; min: number; max: number; unit?: string; width?: number }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <input className="field mono" type="number" min={min} max={max} style={{ width }} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(Number(e.target.value))} />
      {unit ? <span className="muted">{unit}</span> : null}
    </span>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function minutesText(m: number): string {
  if (m === 0) return "warn";
  if (m % 1440 === 0) return `${m / 1440} d`;
  if (m % 60 === 0) return `${m / 60} h`;
  return `${m} min`;
}

export function SecretRow({ name, source, onSaved }: { name: SecretName; source: Source; onSaved: () => void }) {
  const { notify } = useLive();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const save = async (v: string | null) => {
    try {
      await api(`/api/secrets/${name}`, { method: "PUT", body: { value: v } });
      notify(v ? `${SECRET_LABEL[name]} saved (encrypted)` : `${SECRET_LABEL[name]} removed from the panel`);
      setEditing(false);
      setValue("");
      onSaved();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const help = KEY_HELP[name];
  // A key with a step-by-step guide gets "Show me how"; the others keep the link to their site.
  const guide = GUIDE_FOR_KEY[name];
  const getOne = guide ? (
    <GuideButton id={guide} onSaved={onSaved} />
  ) : help.url ? (
    <a className="key-link" href={help.url} target="_blank" rel="noreferrer">
      Get one at {help.site} ↗
    </a>
  ) : null;
  return (
    <Field label={SECRET_LABEL[name]} hint={source === "env" ? "Read from .env. Saving one here takes over." : source === "panel" ? "Stored encrypted on this PC." : undefined}>
      {editing ? (
        <form
          className="stack"
          style={{ gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) void save(value.trim());
          }}
        >
          <span className="row">
            <input className="field mono" type="password" autoComplete="off" autoFocus placeholder="Paste it here" style={{ width: 220 }} value={value} onChange={(e) => setValue(e.target.value)} />
            <button type="submit" className="btn primary" disabled={!value.trim()}>
              Save
            </button>
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            {guide ? <GuideButton id={guide} onSaved={onSaved} /> : null}
          </span>
          {guide ? null : <span className="key-steps">
            {help.url ? (
              <>
                <a href={help.url} target="_blank" rel="noreferrer">
                  Open {help.site} ↗
                </a>
                {": "}
              </>
            ) : null}
            {help.steps}
          </span>}
        </form>
      ) : (
        <span className="row" style={{ flexWrap: "wrap" }}>
          <span className={`pill ${source === "none" ? "p-warn" : "p-green"}`}>{SOURCE_LABEL[source]}</span>
          {source === "none" ? getOne : null}
          <button type="button" className={`btn small${source === "none" ? " primary" : ""}`} onClick={() => setEditing(true)}>
            {source === "none" ? "Add" : "Replace"}
          </button>
          {source === "panel" ? (
            <button type="button" className="btn small" onClick={() => void save(null)}>
              Remove
            </button>
          ) : null}
        </span>
      )}
    </Field>
  );
}

