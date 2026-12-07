import { FIELD_HELP } from "../../help";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { Toggle, Help } from "../../components";
import { ago } from "../../format";
import { useLive, useNow } from "../../store";
import { DotaKnowledgeBox } from "./DotaKnowledge";
import { Field, Num, Section, SecretRow, Seg, useDraft, type Source } from "./parts";

interface DotaStatus {
  running: boolean;
  lastDataAt: number | null;
  account: { id: number; name: string | null; known: boolean } | null;
  activity: string | null;
  match: { id: string; hero: string; kills: number; deaths: number; assists: number; minutes: number } | null;
  party: { ids: number[]; against: number[]; source: "live" | "you" | null; labels: string[] };
  inDota: string[];
  steam: { available: boolean; status: string | null };
  rank: string | null;
  setup: { dotaDir: string | null; installed: boolean; configFile: string | null };
}
interface Found {
  id: number;
  name: string | null;
  rank: string | null;
  public: boolean;
}
type AddKind = "account" | "friend";

const hero = (npc: string) =>
  npc
    .replace(/^npc_dota_hero_/, "")
    .split("_")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");

/** Settings → Dota: the connection to Dota, accounts, friends, party, chat reactions and the Steam key. */
export function DotaSettings({ steamSource, onSecretSaved }: { steamSource: Source | undefined; onSecretSaved: () => void }) {
  const { notify, system } = useLive();
  const now = useNow(5000);
  const dota = useDraft("dota");
  const [st, setSt] = useState<DotaStatus | null>(null);
  const [adding, setAdding] = useState<{ kind: AddKind; text: string; found: Found | null; name: string; nickname: string } | null>(null);

  const load = useCallback(() => {
    api<DotaStatus>("/api/dota")
      .then(setSt)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const post = async <T,>(path: string, body: unknown, done?: string): Promise<T | null> => {
    try {
      const r = await api<T>(path, { method: "POST", body });
      if (done) notify(done);
      load();
      return r;
    } catch (err) {
      notify((err as Error).message, true);
      return null;
    }
  };

  const lookup = async () => {
    if (!adding?.text.trim()) return;
    const found = await post<Found>("/api/dota/lookup", { text: adding.text });
    if (found) setAdding({ ...adding, found, name: adding.name || (adding.kind === "account" ? "" : (found.name ?? "").toUpperCase().slice(0, 24)) });
  };

  const d = dota.draft;
  if (!d) return null;
  const known = new Set([...d.accounts.map((a) => a.id), ...d.friends.map((f) => f.id)]);

  const addFound = () => {
    if (!adding?.found || !adding.name.trim()) return;
    const id = adding.found.id;
    if (known.has(id)) return notify("That account is already in the list.", true);
    if (adding.kind === "account") dota.set({ accounts: [...d.accounts, { id, name: adding.name.trim().toUpperCase() }] });
    else dota.set({ friends: [...d.friends, { id, name: adding.name.trim().toUpperCase(), nickname: adding.nickname.trim() }] });
    setAdding(null);
  };

  const setParty = (ids: number[]) => {
    const names = d.friends.filter((f) => ids.includes(f.id)).map((f) => f.name);
    void post("/api/dota/party", { names }, ids.length ? "Party set" : "Set to playing alone");
  };

  // What Dota is doing, in one line.
  let state: { text: string; tone: "green" | "warn" | "muted" };
  if (!st) state = { text: "…", tone: "muted" };
  else if (!st.setup.dotaDir) state = { text: "Dota 2 was not found on this PC. Set its folder below.", tone: "warn" };
  else if (!st.setup.installed) state = { text: "Not connected yet: press Connect Dota.", tone: "warn" };
  else if (!st.running) state = { text: st.lastDataAt ? `Dota is closed (last data ${ago(st.lastDataAt, now)}).` : "Waiting for Dota to start.", tone: "muted" };
  else {
    const acc = st.account ? (st.account.name ?? `account ${st.account.id}`) : "?";
    const where = st.match ? `in a match: ${hero(st.match.hero)} ${st.match.kills}/${st.match.deaths}/${st.match.assists}, ${st.match.minutes} min` : "in the menu";
    state = { text: `Dota is open on ${acc}${st.rank ? ` (${st.rank})` : ""}, ${where}.`, tone: "green" };
  }
  const partyIds = new Set(st?.party.ids ?? []);

  return (
    <Section id="dota" title="Dota" note="CamelBot reads which account you are on from Dota itself, and rank and matches from OpenDota." dirty={dota.dirty} onSave={() => void dota.save()} onReset={dota.reset}>
      <div className="dota-state">
        <span className={state.tone === "green" ? "c-green" : state.tone === "warn" ? "c-warn" : "muted"} style={{ fontWeight: 600 }}>
          {state.text}
        </span>
        {st?.running && st.account && !st.account.known ? (
          <span className="row" style={{ flexWrap: "wrap" }}>
            <span className="muted">This account is not in your list.</span>
            <button type="button" className="btn small" onClick={() => setAdding({ kind: "account", text: String(st.account?.id ?? ""), found: null, name: "", nickname: "" })}>
              Add as my account
            </button>
          </span>
        ) : null}
        {st?.setup.dotaDir && !st.setup.installed ? (
          <span className="row" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn primary small" onClick={() => void post("/api/dota/install", {}, "Dota connection installed")}>
              Connect Dota
            </button>
            <span className="faint" style={{ fontSize: 12 }}>
              Writes CamelBot's file into Dota's {system === "linux" ? "cfg/gamestate_integration" : "cfg\\gamestate_integration"} folder.
            </span>
          </span>
        ) : null}
        {st?.setup.dotaDir ? <LaunchOptionRow /> : null}
      </div>

      <DotaKnowledgeBox />

      <Field label="Dota in CamelBot" hint="Off: no Dota commands, no reactions.">
        <Toggle checked={d.enabled} onChange={(v) => dota.set({ enabled: v })} label="" />
      </Field>

      <div className="setting" style={{ alignItems: "start" }}>
        <span className="stack" style={{ gap: 2 }}>
          <span className="row" style={{ gap: 6 }}>
            Your accounts <Help entry={FIELD_HELP["Your accounts"]} />
          </span>
          <span className="faint" style={{ fontSize: 12 }}>
            The one you are logged in to is picked automatically.
          </span>
        </span>
        <span className="stack" style={{ gap: 6, minWidth: 320 }}>
          {d.accounts.map((a, i) => (
            <span key={a.id} className="row" style={{ gap: 6 }}>
              <input className="field compact" style={{ width: 110 }} maxLength={24} aria-label="Account name" value={a.name} onChange={(e) => dota.set({ accounts: d.accounts.map((x, j) => (j === i ? { ...x, name: e.target.value.toUpperCase() } : x)) })} />
              <a className="mono faint" style={{ fontSize: 12 }} href={`https://www.dotabuff.com/players/${a.id}`} target="_blank" rel="noreferrer">
                {a.id}
              </a>
              {st?.account?.id === a.id && st.running ? <span className="pill p-green">on now</span> : null}
              <span className="spacer" />
              <button type="button" className="link-btn" aria-label={`Remove ${a.name}`} onClick={() => dota.set({ accounts: d.accounts.filter((x) => x.id !== a.id) })}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => setAdding({ kind: "account", text: "", found: null, name: "", nickname: "" })}>
            + Add account
          </button>
        </span>
      </div>

      <SettingsCopyRow />

      <div className="setting" style={{ alignItems: "start" }}>
        <span className="stack" style={{ gap: 2 }}>
          <span className="row" style={{ gap: 6 }}>
            Friends <Help entry={FIELD_HELP["Friends"]} />
          </span>
          <span className="faint" style={{ fontSize: 12 }}>
            People you play with, shown as NAME (nickname). Their Dota must have Expose Public Match Data on.
          </span>
        </span>
        <span className="stack" style={{ gap: 6, minWidth: 320 }}>
          {d.friends.map((f, i) => (
            <span key={f.id} className="row" style={{ gap: 6 }}>
              <input className="field compact" style={{ width: 110 }} maxLength={24} aria-label="Friend name" value={f.name} onChange={(e) => dota.set({ friends: d.friends.map((x, j) => (j === i ? { ...x, name: e.target.value.toUpperCase() } : x)) })} />
              <input className="field compact" style={{ width: 100 }} maxLength={24} placeholder="nickname" aria-label="Nickname" value={f.nickname} onChange={(e) => dota.set({ friends: d.friends.map((x, j) => (j === i ? { ...x, nickname: e.target.value } : x)) })} />
              <a className="mono faint" style={{ fontSize: 12 }} href={`https://www.dotabuff.com/players/${f.id}`} target="_blank" rel="noreferrer">
                {f.id}
              </a>
              <span className="spacer" />
              <button type="button" className="link-btn" aria-label={`Remove ${f.name}`} onClick={() => dota.set({ friends: d.friends.filter((x) => x.id !== f.id) })}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => setAdding({ kind: "friend", text: "", found: null, name: "", nickname: "" })}>
            + Add friend
          </button>
        </span>
      </div>

      {adding ? (
        <div className="dota-add stack" style={{ gap: 8 }}>
          <span style={{ fontWeight: 600 }}>{adding.kind === "account" ? "Add one of your accounts" : "Add a friend"}</span>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void lookup();
            }}
          >
            <input className="field grow" autoFocus placeholder="Dotabuff / OpenDota / Steam link, or the account number" aria-label="Link or account number" value={adding.text} onChange={(e) => setAdding({ ...adding, text: e.target.value, found: null })} />
            <button type="submit" className="btn" disabled={!adding.text.trim()}>
              Look up
            </button>
          </form>
          {adding.found ? (
            <>
              <span className="muted">
                Account {adding.found.id}
                {adding.found.public ? ` · ${adding.found.name ?? "?"}${adding.found.rank ? ` · ${adding.found.rank}` : ""}` : " · OpenDota sees nothing: Expose Public Match Data may be off"}
              </span>
              <span className="row" style={{ flexWrap: "wrap" }}>
                <input className="field" style={{ width: 140 }} maxLength={24} placeholder={adding.kind === "account" ? "MAIN, SMURF…" : "FALCON"} aria-label="Name shown in chat" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
                {adding.kind === "friend" ? (
                  <input className="field" style={{ width: 140 }} maxLength={24} placeholder="nickname (Barış)" aria-label="Nickname" value={adding.nickname} onChange={(e) => setAdding({ ...adding, nickname: e.target.value })} />
                ) : null}
                <button type="button" className="btn primary" disabled={!adding.name.trim()} onClick={addFound}>
                  Add
                </button>
              </span>
            </>
          ) : null}
          <span className="row" style={{ justifyContent: "space-between" }}>
            <span className="faint" style={{ fontSize: 12 }}>
              Then press Save below.
            </span>
            <button type="button" className="btn small" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </span>
        </div>
      ) : null}

      <Field
        label="Playing with now"
        hint={
          st?.party.source === "live"
            ? "Seen live through Steam."
            : st?.party.source === "you"
              ? "As you said (chat order, or here)."
              : st?.inDota.length
                ? `Not known yet. In Dota now: ${st.inDota.join(", ")}.`
                : "Not known. Tell CamelBot (\"camelbot falconla oynuyorum\") or pick here."
        }
      >
        <span className="row" style={{ flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
          {d.friends.length ? (
            d.friends.map((f) => (
              <button
                key={f.id}
                type="button"
                className="chip"
                aria-pressed={partyIds.has(f.id)}
                onClick={() => setParty(partyIds.has(f.id) ? [...partyIds].filter((x) => x !== f.id) : [...partyIds, f.id])}
              >
                {f.nickname ? `${f.name} (${f.nickname})` : f.name}
              </button>
            ))
          ) : (
            <span className="faint">Add friends first</span>
          )}
          <button type="button" className="chip" aria-pressed={st?.party.source !== null && partyIds.size === 0 && st?.party.source === "you"} onClick={() => setParty([])}>
            Alone
          </button>
        </span>
      </Field>

      <Field label="Say which account in chat" hint="e.g. “SMURF: Legend 3”. Off: just the rank and record.">
        <Toggle checked={d.showAccountName} onChange={(v) => dota.set({ showAccountName: v })} label="" />
      </Field>
      <Field label="React to the game in chat" hint="Mix: Claude writes big moments (≈ $0.004 each), free lines for the rest. All Claude: ≈ $0.25–0.60 a stream.">
        <Seg
          label="Reactions"
          value={d.reactions}
          onChange={(v) => dota.set({ reactions: v })}
          options={[
            ["off", "Off"],
            ["lines", "Free lines"],
            ["mix", "Mix"],
            ["ai", "All Claude"],
          ]}
        />
      </Field>
      <Field label="Only while live">
        <Toggle checked={d.reactOnlyLive} onChange={(v) => dota.set({ reactOnlyLive: v })} label="" />
      </Field>
      <Field label="Gap between small reactions" hint="Deaths, sprees, triple kills. Big moments (rampage, Roshan, win/loss) always go.">
        <Num value={d.smallGapSeconds} min={0} max={600} unit="seconds" onChange={(n) => dota.set({ smallGapSeconds: n })} />
      </Field>
      <Field label="Dota folder" hint={st?.setup.dotaDir ? `Found: ${st.setup.dotaDir}` : `Only if CamelBot cannot find it: ${system === "linux" ? "…/dota 2 beta/game/dota" : "…\\dota 2 beta\\game\\dota"}`}>
        <input className="field mono" style={{ width: 260 }} placeholder="automatic" value={d.gamePath} onChange={(e) => dota.set({ gamePath: e.target.value })} />
      </Field>
      <SecretRow name="steamApiKey" source={steamSource ?? "none"} onSaved={onSecretSaved} />
      {st?.steam.available ? (
        <span className="faint" style={{ fontSize: 12, alignSelf: "flex-end" }}>
          Steam: {st.steam.status ?? "checks every minute while Dota is open and you have friends listed"}
        </span>
      ) : null}
    </Section>
  );
}

interface CopyView {
  steamFound: boolean;
  current: { accountId: string; name: string; hasDota: boolean } | null;
  saved: { accountId: string; name: string; at: number; files: number } | null;
  applied: boolean;
  undoAt: number | null;
  dotaRunning: boolean;
}

/** Save the Dota settings of the account Steam is on, sign in to the other one, Apply (with Undo). */
function SettingsCopyRow() {
  const { notify } = useLive();
  const now = useNow(10_000);
  const [v, setV] = useState<CopyView | null>(null);
  const [working, setWorking] = useState<"save" | "apply" | "undo" | null>(null);
  const load = useCallback(() => void api<CopyView>("/api/dota/settings-copy").then(setV, () => undefined), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);
  if (!v?.steamFound) return null;

  const run = async (action: "save" | "apply" | "undo") => {
    setWorking(action);
    try {
      const r = await api<{ message: string }>(`/api/dota/settings-copy/${action}`, { method: "POST", body: {} });
      notify(r.message);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setWorking(null);
      load();
    }
  };

  const cur = v.current;
  const saved = v.saved;
  const fromHere = Boolean(cur && saved && cur.accountId === saved.accountId);
  const canApply = Boolean(cur && saved && !fromHere && !v.applied);
  const busy = working !== null || v.dotaRunning;
  let hint: string;
  if (v.dotaRunning) hint = "Close Dota first.";
  else if (!cur) hint = "Sign in to Steam first.";
  else if (!saved) hint = `Saves ${cur.name}'s settings. Then sign in to your other account in Steam and press Apply.`;
  else if (fromHere) hint = "Now sign in to your other account in Steam, then press Apply here.";
  else if (v.applied) hint = `${cur.name} has ${saved.name}'s settings now.`;
  else if (!cur.hasDota) hint = `Open Dota once on ${cur.name} and close it, then press Apply.`;
  else hint = `${cur.name}'s own settings are kept: Undo puts them back.`;

  return (
    <div className="setting" style={{ alignItems: "start" }}>
      <span className="stack" style={{ gap: 2 }}>
        <span className="row" style={{ gap: 6 }}>
          Copy settings to another account <Help entry={FIELD_HELP["Copy settings"]} />
        </span>
        <span className="faint" style={{ fontSize: 12 }}>
          Hotkeys, options, chat wheel, hero grids and builds. Not video.
        </span>
      </span>
      <span className="stack" style={{ gap: 6, minWidth: 320 }}>
        <span className="muted" style={{ fontSize: 13 }}>
          {saved ? `Saved from ${saved.name}, ${ago(saved.at, now)}` : "Nothing saved yet"}
        </span>
        {cur ? (
          <span className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {canApply ? (
              <button type="button" className="btn primary small" disabled={busy || !cur.hasDota} onClick={() => void run("apply")}>
                {working === "apply" ? "Applying…" : `Apply to ${cur.name}`}
              </button>
            ) : null}
            <button type="button" className={saved ? "btn small" : "btn primary small"} disabled={busy} onClick={() => void run("save")}>
              {working === "save" ? "Saving…" : canApply ? `Save from ${cur.name} instead` : `Save from ${cur.name}`}
            </button>
            {v.undoAt ? (
              <button type="button" className="btn small" disabled={busy} onClick={() => void run("undo")}>
                {working === "undo" ? "Undoing…" : "Undo"}
              </button>
            ) : null}
          </span>
        ) : null}
        <span className="faint" style={{ fontSize: 12 }}>
          {hint}
        </span>
      </span>
    </div>
  );
}

interface LaunchView {
  steamFound: boolean;
  accounts: Array<{ accountId: string; name: string; mostRecent: boolean; set: boolean | null }>;
  ready: boolean;
  steamRunning: boolean;
  dotaRunning: boolean;
}

/** Dota only sends its data when Steam starts it with -gamestateintegration; CamelBot adds that for you. */
function LaunchOptionRow() {
  const { notify } = useLive();
  const [v, setV] = useState<LaunchView | null>(null);
  const [working, setWorking] = useState(false);
  const load = useCallback(() => void api<LaunchView>("/api/dota/launch-option").then(setV, () => undefined), []);
  useEffect(load, [load]);
  if (!v || !v.steamFound) return null;
  const missing = v.accounts.filter((a) => a.set === false || (a.set === null && a.mostRecent));
  const add = async () => {
    setWorking(true);
    try {
      const r = await api<{ message: string }>("/api/dota/launch-option", { method: "POST", body: {} });
      notify(r.message);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setWorking(false);
      load();
    }
  };
  if (v.ready)
    return (
      <span className="row" style={{ flexWrap: "wrap" }}>
        <span className="faint" style={{ fontSize: 12 }}>
          Steam starts Dota with <span className="mono">-gamestateintegration</span>.
        </span>
        {missing.length ? (
          <button type="button" className="btn small" disabled={working || v.dotaRunning} title={v.steamRunning ? "Steam closes and opens again" : undefined} onClick={() => void add()}>
            {working ? "Adding…" : `Also for the other ${missing.length} Steam account${missing.length === 1 ? "" : "s"}`}
          </button>
        ) : null}
      </span>
    );
  return (
    <span className="row" style={{ flexWrap: "wrap" }}>
      <button type="button" className="btn primary small" disabled={working || v.dotaRunning} onClick={() => void add()}>
        {working ? (v.steamRunning ? "Restarting Steam…" : "Adding…") : "Add the launch option"}
      </button>
      <span className="faint" style={{ fontSize: 12 }}>
        {v.dotaRunning
          ? "Close Dota first: Steam has to restart for this."
          : `Dota needs -gamestateintegration in Steam${missing.length > 1 ? ` (${missing.length} accounts here)` : ""}.${v.steamRunning ? " Steam closes and opens again." : ""}`}
      </span>
    </span>
  );
}
