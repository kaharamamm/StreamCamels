import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CustomReward, type RewardConfig, type RewardEffect } from "../api";
import { EffectEditor, NO_EFFECT, effectText } from "./EffectEditor";
import { ChatText, Confirm, Header, Help, Tile, Toggle } from "../components";
import { changes, same } from "../draft";
import { thousands, timeOf } from "../format";
import { PANEL_HELP } from "../help";
import { useLive } from "../store";
import { useUnsaved } from "../unsaved";
import { Seg } from "./settings/parts";

type Kind = "ask" | "hero" | "song" | "tts" | "voice" | "sound" | "video" | "share";
const KINDS: Kind[] = ["ask", "hero", "song", "tts", "voice", "sound", "video", "share"];
const isKind = (k: string | null): k is Kind => KINDS.includes(k as Kind);

/** A reward on the channel (from Kick), or one of CamelBot's that is not on Kick (id null). */
interface ChannelReward {
  id: string | null;
  title: string;
  description: string;
  cost: number;
  color: string | null;
  enabled: boolean;
  paused: boolean;
  input: boolean;
  /** CamelBot's: a built-in kind or the id of one of the King's own; null for other apps and kick.com. */
  key: string | null;
  action: string | null;
  count: number;
  error: string | null;
  blocked: string | null;
  /** CamelBot made it but no longer uses it (left over after a delete Kick refused, say). */
  leftover: boolean;
}

interface Redemption {
  id: string;
  at: number;
  rewardId: string;
  reward: string;
  cost: number | null;
  username: string;
  input: string;
  status: string;
  mine: boolean;
  queued: boolean;
}

interface Redemptions {
  since: number;
  sinceKind: "live" | "last" | "today";
  stats: { redeemed: number; spent: number; givenBack: number; waiting: number };
  items: Redemption[];
}

interface RewardInfo {
  defs: Record<Kind, { title: string; description: string; color: string }>;
  heroVotes: Array<{ hero: string; votes: number }>;
}

/** What each built-in reward does, and what the viewer has to type. */
const WHAT: Record<Kind, [string, string]> = {
  ask: ["CamelBot answers the question in chat", "the question"],
  hero: ["Hero vote for your next match", "a hero name"],
  song: ["Song request: points spent when it plays", "a song name or link"],
  tts: ["Reads the message aloud in CamelBot's voice", "the message to read"],
  voice: ["Switches CamelBot's voice to a menu voice", "a voice name"],
  sound: ["Plays a sound from your library on stream", "a sound name"],
  video: ["Plays a video from your library full screen on stream", "a video name"],
  share: ["Plays a viewer's YouTube link after you approve it", "a YouTube link"],
};
/** Where a built-in reward that waits for something gets it. */
const NEEDS: Partial<Record<Kind, [string, string, string]>> = { sound: ["Waiting for a sound", "#/sounds", "Sounds screen"], video: ["Waiting for a video", "#/videos", "Videos screen"] };
const needs = (k: string | null): [string, string, string] => (isKind(k) ? NEEDS[k] : undefined) ?? ["Waiting for a voice", "#/voice", "Bot Voice screen"];

const SWATCHES: Array<[string, string]> = [
  ["Green", "#53fc18"],
  ["Amber", "#f5b53d"],
  ["Blue", "#8fb4ff"],
  ["Red", "#ff6b6b"],
  ["Grey", "#97a1ae"],
];

interface Draft {
  key: string;
  isNew: boolean;
  title: string;
  description: string;
  color: string;
  cost: number;
  input: boolean;
  action: "manual" | "say" | "effect";
  text: string;
  effect: RewardEffect;
  enabled: boolean;
  paused: boolean;
  maxChars: number;
}

const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Channel points: every reward on the channel, CamelBot's own made and changed here, who redeemed what. */
export function Points() {
  const { notify, changed, settings, live } = useLive();
  const tz = settings?.bot.timezone;
  const cfg = settings?.rewards;
  const [rewards, setRewards] = useState<ChannelReward[] | null>(null);
  const [kickError, setKickError] = useState<string | null>(null);
  const [red, setRed] = useState<Redemptions | null>(null);
  const [info, setInfo] = useState<RewardInfo | null>(null);
  const [filter, setFilter] = useState<"all" | "camelbot" | "other">("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The reward as the form opened: only what changed from it is saved. */
  const [start, setStart] = useState<Draft | null>(null);
  useUnsaved(draft !== null && !same(start, draft));
  const openForm = (d: Draft) => {
    setStart(d);
    setDraft(d);
  };
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<ChannelReward | null>(null);

  const load = useCallback(() => {
    api<ChannelReward[]>("/api/rewards/kick")
      .then((r) => {
        setRewards(r);
        setKickError(null);
      })
      .catch((err: Error) => setKickError(err.message));
    api<Redemptions>("/api/redemptions")
      .then(setRed)
      .catch(() => undefined);
    api<RewardInfo>("/api/rewards")
      .then(setInfo)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load, changed.rewards]);
  // Rewards made or changed on kick.com send CamelBot nothing: look again now and then.
  useEffect(() => {
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const mine = rewards?.filter((r) => r.key || r.leftover) ?? [];
  const others = rewards?.filter((r) => !r.key && !r.leftover) ?? [];
  const shown = (filter === "camelbot" ? mine : filter === "other" ? others : (rewards ?? [])).filter((r) => r.key !== draft?.key || !draft);
  const sinceNote =
    !red || red.sinceKind === "live" || live?.isLive
      ? "this stream"
      : red.sinceKind === "today"
        ? "today"
        : `since the last stream (${new Date(red.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: tz ?? "Europe/Istanbul" })})`;
  const countNote = !red || red.sinceKind === "live" || live?.isLive ? "this stream" : red.sinceKind === "today" ? "today" : "last stream";

  /** The King wants it on Kick (his setting), whatever Kick shows now. */
  const wanted = (r: ChannelReward): boolean => (isKind(r.key) ? Boolean(cfg?.[r.key].enabled) : Boolean(cfg?.custom.find((c) => c.id === r.key)?.enabled));

  /** Saves one of CamelBot's rewards and has Kick match it right away. */
  const save = async (key: string, patch: Partial<RewardConfig & CustomReward & { maxChars: number }>, done: string, isNew = false) => {
    if (!cfg) return;
    let body: Record<string, unknown>;
    if (isKind(key)) {
      body = { [key]: { ...cfg[key], ...patch } };
    } else {
      const list = cfg.custom;
      const next = isNew ? [...list, patch as CustomReward] : list.map((c) => (c.id === key ? { ...c, ...patch } : c));
      body = { custom: next };
    }
    setSaving(true);
    try {
      await api("/api/settings/rewards", { method: "PATCH", body });
      await api("/api/rewards/sync", { method: "POST", body: {} });
      const list = await api<ChannelReward[]>("/api/rewards/kick");
      setRewards(list);
      const r = list.find((x) => x.key === key);
      if (r?.error) notify(`Kick refused it: ${r.error}`, true);
      else notify(done);
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const edit = (r: ChannelReward) => {
    if (!r.key || !cfg) return;
    if (isKind(r.key)) {
      const c = cfg[r.key];
      const def = info?.defs[r.key];
      openForm({
        key: r.key,
        isNew: false,
        title: c.title || def?.title || r.title,
        description: c.description || def?.description || r.description,
        color: (c.color || def?.color || r.color || "#53fc18").toLowerCase(),
        cost: c.cost,
        input: true,
        action: "manual",
        text: "",
        effect: NO_EFFECT,
        enabled: c.enabled,
        paused: c.paused === true,
        maxChars: cfg.tts.maxChars,
      });
    } else {
      const c = cfg.custom.find((x) => x.id === r.key);
      if (!c) return;
      openForm({ ...c, effect: c.effect ?? NO_EFFECT, key: c.id, isNew: false, color: c.color.toLowerCase(), maxChars: 0 });
    }
  };

  const startNew = () => {
    setFilter("all");
    openForm({
      key: `c${Date.now().toString(36)}`,
      isNew: true,
      title: "",
      description: "",
      color: "#53fc18",
      cost: 500,
      input: false,
      action: "manual",
      text: "",
      effect: NO_EFFECT,
      enabled: true,
      paused: false,
      maxChars: 0,
    });
  };

  const saveDraft = async () => {
    if (!draft || !start) return;
    const title = draft.title.trim();
    if (!title) return notify("Give it a title", true);
    if (!(draft.cost >= 1)) return notify("The cost is at least 1 point", true);
    if (!draft.isNew && draft.action === "say" && !isKind(draft.key) && !draft.text.trim()) return notify("Write what CamelBot says", true);
    let ok: boolean | undefined;
    const changed = changes(start, { ...draft, title, description: draft.description.trim(), text: draft.text.trim() });
    if (isKind(draft.key)) {
      const def = info?.defs[draft.key];
      const { title: _title, description: _description, color, cost, enabled, paused, maxChars } = changed;
      ok = await save(
        draft.key,
        {
          // CamelBot's own wording is kept as "not changed", so a later update of it reaches this reward too.
          ...("title" in changed ? { title: title === def?.title ? "" : title } : {}),
          ...("description" in changed ? { description: changed.description === def?.description ? "" : changed.description } : {}),
          ...defined({ color, cost, enabled, paused, ...(draft.key === "tts" ? { maxChars } : {}) }),
        },
        "Saved on Kick",
      );
    } else {
      if (draft.action === "say" && !draft.text.trim()) return notify("Write what CamelBot says", true);
      if (draft.action === "effect" && (!draft.effect.target || (draft.effect.kind === "filter" && !draft.effect.filter))) return notify("Choose what the effect acts on", true);
      const c: CustomReward = {
        id: draft.key,
        title,
        description: draft.description.trim(),
        color: draft.color,
        cost: draft.cost,
        input: draft.input,
        action: draft.action,
        text: draft.text.trim(),
        effect: draft.effect,
        enabled: draft.enabled,
        paused: draft.paused,
      };
      const { key: _key, isNew: _isNew, maxChars: _maxChars, ...patch } = changed;
      ok = await save(draft.key, draft.isNew ? c : patch, draft.isNew ? "Reward made on Kick" : "Saved on Kick", draft.isNew);
    }
    if (ok) setDraft(null);
  };

  const flip = (r: ChannelReward) => {
    if (!r.key) return;
    const on = wanted(r);
    const paused = isKind(r.key) ? cfg?.[r.key].paused === true : cfg?.custom.find((c) => c.id === r.key)?.paused === true;
    if (!on) void save(r.key, { enabled: true, paused: false }, "Turned on");
    else if (paused) void save(r.key, { paused: false }, "Viewers can redeem it again");
    else void save(r.key, { paused: true }, "Paused: viewers see it but cannot redeem it");
  };

  const remove = async (r: ChannelReward) => {
    setDeleting(null);
    try {
      await api("/api/rewards/delete", { method: "POST", body: r.key ? { key: r.key } : { kickId: r.id } });
      notify("Deleted from Kick");
      setDraft(null);
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const settle = async (x: Redemption, accept: boolean) => {
    try {
      await api(`/api/redemptions/${encodeURIComponent(x.id)}/${accept ? "done" : "refund"}`, { method: "POST", body: {} });
      notify(accept ? `Done: ${x.username}'s points stay spent` : `${x.username} got the points back`);
      load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const stats = red?.stats;
  const heroOn = Boolean(cfg?.hero.enabled) || Boolean(info?.heroVotes.length);
  const totalVotes = info?.heroVotes.reduce((a, v) => a + v.votes, 0) ?? 0;
  const editing = draft ? (rewards?.find((r) => r.key === draft.key) ?? null) : null;

  return (
    <main className="main">
      <Header title="Channel points">
        <button type="button" className="btn primary" onClick={startNew} disabled={!cfg || cfg.custom.length >= 30}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          New reward
        </button>
      </Header>

      <section className="tiles" aria-label="Channel points numbers">
        <Tile label="Rewards" value={rewards ? String(rewards.filter((r) => r.id).length) : "…"} note={rewards ? `${mine.filter((r) => r.id).length} CamelBot · ${others.length} other` : ""} />
        <Tile label="Redeemed" value={stats ? thousands(stats.redeemed) : "…"} note={sinceNote} />
        <Tile label="Points spent" value={stats ? thousands(stats.spent) : "…"} note={sinceNote} tone="amber" />
        <Tile label="Given back" value={stats ? thousands(stats.givenBack) : "…"} note="could not be done" />
        <Tile label="Waiting" value={stats ? String(stats.waiting) : "…"} note={stats?.waiting ? "need you" : "nothing open"} tone={stats?.waiting ? "amber" : undefined} />
      </section>

      <div className="split">
        <div className="col-main" style={{ gap: 12 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: "8px 12px" }}>
            <h2 className="section-title">
              Rewards on your Kick channel <Help entry={PANEL_HELP.pointsRewards} />
            </h2>
            <span className="muted">Kick lets only the app that made a reward change it.</span>
            <span className="spacer" />
            <div className="seg small" role="group" aria-label="Show">
              {(
                [
                  ["all", `All ${rewards?.length ?? ""}`],
                  ["camelbot", `CamelBot ${mine.length}`],
                  ["other", `Other ${others.length}`],
                ] as const
              ).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          {kickError && !rewards ? <div className="panel panel-pad c-warn">Kick did not answer: {kickError}</div> : null}

          <div className="reward-grid">
            {draft ? (
              <RewardEditor
                draft={draft}
                set={(p) => setDraft((d) => (d ? { ...d, ...p } : d))}
                count={editing ? `${editing.count} ${countNote}` : null}
                saving={saving}
                onSave={() => void saveDraft()}
                onCancel={() => setDraft(null)}
                onDelete={editing?.id || (!draft.isNew && !isKind(draft.key)) ? () => editing && setDeleting(editing) : null}
              />
            ) : null}
            {shown.map((r) => (
              <RewardCard
                key={r.id ?? r.key}
                r={r}
                wanted={wanted(r)}
                customAction={cfg?.custom.find((c) => c.id === r.key)}
                countNote={countNote}
                busy={saving}
                onFlip={() => flip(r)}
                onEdit={() => edit(r)}
                onDelete={() => setDeleting(r)}
              />
            ))}
            {rewards && !shown.length && !draft ? <div className="panel panel-pad faint">{filter === "other" ? "No rewards from kick.com or other apps." : "No rewards yet."}</div> : null}
          </div>
        </div>

        <div className="col-side">
          <section className="panel" aria-label="Redemptions">
            <div className="panel-pad row" style={{ gap: 8, borderBottom: "1px solid var(--line)" }}>
              <h2 className="section-title">Redemptions</h2>
              {stats?.waiting ? <span className="count-badge">{stats.waiting} waiting</span> : null}
              <span className="spacer" />
              <span className="faint" style={{ fontSize: 12 }}>
                all rewards, other apps too
              </span>
            </div>
            {red?.items.map((x) => (
              <RedemptionRow key={x.id} x={x} tz={tz} onSettle={(accept) => void settle(x, accept)} />
            ))}
            {red && !red.items.length ? <div className="panel-pad faint">Nobody redeemed anything yet.</div> : null}
          </section>

          {heroOn ? (
            <section className="panel panel-pad stack" aria-label="Hero vote" style={{ gap: 10 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <h2 className="section-title">Hero vote</h2>
                <span className="muted" style={{ fontSize: 12 }}>
                  for your next match · {totalVotes} {totalVotes === 1 ? "vote" : "votes"}
                </span>
              </div>
              {info?.heroVotes.slice(0, 5).map((v, i) => (
                <div key={v.hero} className="stack" style={{ gap: 4 }}>
                  <span className="row" style={{ justifyContent: "space-between" }}>
                    <span>{v.hero}</span>
                    <span className="mono">{v.votes}</span>
                  </span>
                  <span className="vote-track">
                    <span style={{ width: `${Math.round((v.votes / Math.max(1, totalVotes)) * 100)}%`, background: i === 0 ? "var(--amber)" : "var(--muted)" }} />
                  </span>
                </div>
              ))}
              {!info?.heroVotes.length ? <span className="faint">No votes yet.</span> : null}
              {info?.heroVotes.length ? (
                <button
                  type="button"
                  className="btn small"
                  style={{ alignSelf: "flex-start" }}
                  onClick={() =>
                    void api("/api/rewards/hero-votes/reset", { method: "POST", body: {} })
                      .then(() => {
                        notify("New hero vote started");
                        load();
                      })
                      .catch((err: Error) => notify(err.message, true))
                  }
                >
                  Start a new vote
                </button>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>

      {deleting ? (
        <Confirm
          title="Delete from Kick?"
          text={
            deleting.leftover
              ? `“${deleting.title}” is deleted from your Kick channel. CamelBot made it but no longer uses it.`
              : isKind(deleting.key)
              ? `“${deleting.title}” is deleted from your Kick channel. Who redeemed it stays listed here, and turning it on again makes it anew.`
              : `“${deleting.title}” is deleted from your Kick channel and from CamelBot. Who redeemed it stays listed here.`
          }
          action="Delete from Kick"
          onCancel={() => setDeleting(null)}
          onConfirm={() => void remove(deleting)}
        />
      ) : null}
    </main>
  );
}

function RewardCard({
  r,
  wanted,
  customAction,
  countNote,
  busy,
  onFlip,
  onEdit,
  onDelete,
}: {
  r: ChannelReward;
  wanted: boolean;
  customAction: CustomReward | undefined;
  countNote: string;
  busy: boolean;
  onFlip: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const ours = Boolean(r.key);
  const what = isKind(r.key)
    ? WHAT[r.key][0]
    : customAction
      ? customAction.action === "say"
        ? `CamelBot says: ${customAction.text}`
        : customAction.action === "effect"
          ? `On stream: ${effectText(customAction.effect)}`
          : "Waits for you: mark it done or give the points back"
      : r.description;
  let state: [string, string];
  if (r.leftover) state = ["Not used", "c-amber"];
  else if (r.error) state = ["Kick refused", "c-red"];
  else if (ours && wanted && r.blocked) state = [needs(r.key)[0], "c-amber"];
  else if (ours && wanted && !r.id) state = ["Not on Kick yet", "c-amber"];
  else if (!r.enabled || (ours && !wanted)) state = ["Off", "faint"];
  else if (r.paused) state = ["Paused", "c-amber"];
  else state = ["On", "c-green"];
  return (
    <article className="reward-card">
      <div className="reward-bar" style={{ background: r.color ?? "var(--muted)" }} />
      <div className="reward-body">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <span className="stack" style={{ gap: 2, minWidth: 0, flex: 1 }}>
            <span className="reward-title">{r.title}</span>
            <span className="muted clamp-2" style={{ fontSize: 12 }} title={what}>
              {what}
            </span>
          </span>
          <span className="mono c-amber" style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
            {thousands(r.cost)}
          </span>
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: "6px 10px", marginTop: "auto" }}>
          <span className={`owner-chip${ours || r.leftover ? " ours" : ""}`}>{ours || r.leftover ? "CAMELBOT" : "OTHER"}</span>
          <span className={state[1]} style={{ fontSize: 12, fontWeight: 600 }} title={r.error ?? r.blocked ?? undefined}>
            {state[0]}
          </span>
          <span className="spacer" />
          <span className="faint" style={{ fontSize: 12 }}>
            {r.id ? `${r.count} ${countNote}` : ""}
          </span>
        </div>
        {ours ? (
          <div className="reward-actions">
            {wanted && r.blocked ? (
              <a className="btn small" href={needs(r.key)[1]}>
                {needs(r.key)[2]}
              </a>
            ) : (
              <button type="button" className="btn small" disabled={busy} onClick={onFlip}>
                {!wanted ? "Turn on" : r.paused ? "Resume" : "Pause"}
              </button>
            )}
            <button type="button" className="btn small" onClick={onEdit}>
              Edit
            </button>
          </div>
        ) : r.leftover ? (
          <div className="reward-actions" style={{ alignItems: "center" }}>
            <span className="faint" style={{ fontSize: 12, flex: 1 }}>
              CamelBot made it but no longer uses it.
            </span>
            <button type="button" className="btn small danger-outline" onClick={onDelete}>
              Delete from Kick
            </button>
          </div>
        ) : (
          <span className="reward-actions faint" style={{ fontSize: 12 }}>
            Made on kick.com or by another app (Blerp, for one): change it there. Who redeemed it shows here.
          </span>
        )}
      </div>
    </article>
  );
}

function RewardEditor({
  draft,
  set,
  count,
  saving,
  onSave,
  onCancel,
  onDelete,
}: {
  draft: Draft;
  set: (p: Partial<Draft>) => void;
  count: string | null;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  onDelete: (() => void) | null;
}) {
  const kind = isKind(draft.key) ? draft.key : null;
  const box = useRef<HTMLElement>(null);
  // Edit on a card further down opens the form at the top of the list: bring it into view.
  useEffect(() => box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), [draft.key]);
  const swatches = SWATCHES.some(([, c]) => c === draft.color) ? SWATCHES : [...SWATCHES, ["This colour", draft.color] as [string, string]];
  return (
    <section ref={box} className="reward-editor" aria-label={draft.isNew ? "New reward" : `Editing: ${draft.title}`}>
      <div className="reward-bar" style={{ background: draft.color }} />
      <div className="reward-body" style={{ gap: 12, padding: "14px 16px" }}>
        <div className="row" style={{ flexWrap: "wrap", gap: "8px 12px" }}>
          <span className="owner-chip ours">CAMELBOT</span>
          <span style={{ fontWeight: 600 }}>{draft.isNew ? "New reward" : kind ? WHAT[kind][0] : draft.title}</span>
          <span className="spacer" />
          {count ? <span className="muted">{count}</span> : null}
          <Toggle checked={draft.enabled} onChange={(v) => set({ enabled: v })} label="On Kick" />
        </div>
        <div className="editor-grid">
          <label className="editor-field wide">
            <span className="label">Title on Kick</span>
            <input className="field" value={draft.title} maxLength={50} autoFocus={draft.isNew} placeholder="e.g. Selam ver" onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label className="editor-field">
            <span className="label">Cost (points)</span>
            <input className="field mono" type="number" min={1} max={10_000_000} value={Number.isFinite(draft.cost) ? draft.cost : ""} onChange={(e) => set({ cost: Number(e.target.value) })} />
          </label>
          <label className="editor-field full">
            <span className="label">Description viewers see</span>
            <input className="field" value={draft.description} maxLength={200} onChange={(e) => set({ description: e.target.value })} />
          </label>
          <span className="editor-field">
            <span className="label">Colour</span>
            <span className="row" style={{ gap: 6 }}>
              {swatches.map(([name, c]) => (
                <button key={c} type="button" className="colour-swatch" aria-label={name} aria-pressed={draft.color === c} title={name} style={{ background: c }} onClick={() => set({ color: c })} />
              ))}
            </span>
          </span>
          <span className="editor-field">
            <span className="label">Viewer types text</span>
            {kind ? (
              <span className="muted" style={{ minHeight: 34, display: "flex", alignItems: "center" }}>
                needed: {WHAT[kind][1]}
              </span>
            ) : (
              <span style={{ minHeight: 34, display: "flex", alignItems: "center" }}>
                <Toggle checked={draft.input} onChange={(v) => set({ input: v })} label={draft.input ? "asked for" : "not asked"} />
              </span>
            )}
          </span>
          {kind === "tts" ? (
            <label className="editor-field">
              <span className="label">Longest message (characters)</span>
              <input className="field mono" type="number" min={20} max={500} value={draft.maxChars} onChange={(e) => set({ maxChars: Number(e.target.value) })} />
            </label>
          ) : null}
          {!kind ? (
            <span className="editor-field full">
              <span className="label">When someone redeems it</span>
              <Seg
                label="When someone redeems it"
                value={draft.action}
                onChange={(v) => set({ action: v })}
                options={[
                  ["manual", "It waits for me"],
                  ["say", "CamelBot says a line"],
                  ["effect", "An effect on stream"],
                ]}
              />
            </span>
          ) : null}
          {!kind && draft.action === "say" ? (
            <label className="editor-field full">
              <span className="label">
                What CamelBot says ({"{user}"} is the viewer
                {draft.input ? ", {input} what they typed" : ""})
              </span>
              <input className="field" value={draft.text} maxLength={300} placeholder="{user} selamını aldım, Kral'a iletiyorum!" onChange={(e) => set({ text: e.target.value })} />
            </label>
          ) : null}
          {!kind && draft.action === "effect" ? <EffectEditor effect={draft.effect} onChange={(effect) => set({ effect })} /> : null}
          {!kind && draft.action === "manual" ? (
            <span className="faint full" style={{ fontSize: 12 }}>
              It shows under Redemptions with Done and Give points back.
            </span>
          ) : null}
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {onDelete ? (
            <button type="button" className="btn danger-outline" onClick={onDelete}>
              Delete from Kick
            </button>
          ) : null}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={saving} onClick={onSave}>
            {saving ? "Saving…" : draft.isNew ? "Make it on Kick" : "Save to Kick"}
          </button>
        </div>
      </div>
    </section>
  );
}

function RedemptionRow({ x, tz, onSettle }: { x: Redemption; tz: string | undefined; onSettle: (accept: boolean) => void }) {
  const waiting = x.status === "pending" && x.mine && !x.queued;
  const [label, cls, title] =
    x.status === "accepted"
      ? ["DONE", "c-green", "Done: the points stay spent."]
      : x.status === "rejected"
        ? ["POINTS BACK", "muted", "Kick gave the points back."]
        : x.queued
          ? ["IN QUEUE", "c-blue", "Waiting its turn; settles itself when it plays or is dropped."]
          : waiting
            ? ["WAITING", "c-amber", "Mark it done, or give the points back."]
            : ["OPEN ON KICK", "faint", "Made on kick.com or by another app: mark it there."];
  return (
    <div className="redemption">
      <div className="row" style={{ alignItems: "baseline" }}>
        <span className="mono faint" style={{ fontSize: 11 }}>
          {timeOf(x.at, tz)}
        </span>
        <span className="redemption-who">{x.username}</span>
        <span className="muted redemption-reward" title={x.reward}>
          {x.reward}
        </span>
        <span className={cls} style={{ fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" }} title={title}>
          {label}
        </span>
      </div>
      {x.input ? <span className="redemption-input">“<ChatText text={x.input} />”</span> : null}
      {waiting ? (
        <span className="row redemption-input" style={{ gap: 6 }}>
          <button type="button" className="btn small primary" onClick={() => onSettle(true)}>
            Done
          </button>
          <button type="button" className="btn small" onClick={() => onSettle(false)}>
            Give points back
          </button>
        </span>
      ) : null}
    </div>
  );
}
