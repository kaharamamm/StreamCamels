import { useEffect, useState } from "react";
import { api, type Settings as AllSettings } from "../api";
import { Help, Toggle } from "../components";
import { PANEL_HELP } from "../help";
import { useLive } from "../store";
import { useEdited } from "../useDraft";
import type { Status } from "./Discord";
import { Seg } from "./settings/parts";

type DiscordSettings = AllSettings["discord"];
type Product = DiscordSettings["studio"]["products"][number];
/** Saves and returns what the server kept; null when it was not saved. */
type Save = (p: Partial<DiscordSettings>, done?: string) => Promise<DiscordSettings | null>;

/** A channel picker: text channels (with #) or forums. */
function Pick({ label, value, list, onChange, none = "Pick a channel" }: { label: string; value: string; list: Array<{ id: string; name: string }>; onChange: (id: string) => void; none?: string }) {
  return (
    <select className="field" aria-label={label} style={{ minWidth: 0, maxWidth: "100%" }} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{none}</option>
      {list.map((c) => (
        <option key={c.id} value={c.id}>
          #{c.name}
        </option>
      ))}
    </select>
  );
}

/** Nobody, @here, @everyone or a role. */
function Ping({ value, st, onChange }: { value: string; st: Status; onChange: (v: string) => void }) {
  const kind = value === "everyone" || value === "here" || value === "" ? value : "role";
  return (
    <span className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
      <Seg
        label="Ping"
        value={kind}
        onChange={(v) => onChange(v === "role" ? (st.roles[0]?.id ?? "") : v)}
        options={[
          ["", "Nobody"],
          ["here", "@here"],
          ["everyone", "@everyone"],
          ["role", "A role"],
        ]}
      />
      {kind === "role" ? (
        <select className="field" aria-label="Role to ping" value={value} onChange={(e) => onChange(e.target.value)}>
          {st.roles.map((r) => (
            <option key={r.id} value={r.id}>
              @{r.name}
            </option>
          ))}
        </select>
      ) : null}
    </span>
  );
}

function Row({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="setting">
      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
        <span>{label}</span>
        {note ? (
          <span className="faint" style={{ fontSize: 12 }}>
            {note}
          </span>
        ) : null}
      </span>
      {children}
    </div>
  );
}

/** A label over its control, for the narrow side column. */
function Field({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="stack" style={{ gap: 2 }}>
        <span>{label}</span>
        {note ? (
          <span className="faint" style={{ fontSize: 12 }}>
            {note}
          </span>
        ) : null}
      </span>
      {children}
    </div>
  );
}

/** Tester requests: the role, where requests and welcomes go, and the "Become a tester" button. */
export function TesterRequests({ s, st, onSave }: { s: DiscordSettings; st: Status; onSave: Save }) {
  const { notify } = useLive();
  const t = s.testers;
  const set = (p: Partial<DiscordSettings["testers"]>, done?: string) => void onSave({ testers: { ...t, ...p } }, done);
  const [where, setWhere] = useState("");
  const ready = Boolean(t.roleId && t.requestsChannelId);
  const postButton = async () => {
    try {
      await api("/api/discord/testers/button", { method: "POST", body: { channelId: where } });
      notify("Tester button posted");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  return (
    <section className="panel panel-pad stack" aria-label="Tester requests" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8 }}>
        <h2 className="section-title">
          Tester requests <Help entry={PANEL_HELP.discordTesters} />
        </h2>
        <span className="spacer" />
        <Toggle label="" checked={t.enabled} disabled={!ready && !t.enabled} onChange={(v) => set({ enabled: v }, v ? "Tester requests open" : "Tester requests closed")} />
      </div>
      <span className="faint" style={{ fontSize: 12 }}>
        People press Become a tester and fill in a short form. You or a moderator press Approve, and CamelBot gives the role.
      </span>
      <Field label="Tester role">
        <select className="field" aria-label="Tester role" value={t.roleId} onChange={(e) => set({ roleId: e.target.value })}>
          <option value="">Pick a role</option>
          {st.roles.map((r) => (
            <option key={r.id} value={r.id} disabled={r.tooHigh}>
              {r.name}
              {r.tooHigh ? " · above CamelBot" : ""}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Requests go to" note="Staff only: they hold the Approve buttons.">
        <Pick label="Channel for tester requests" value={t.requestsChannelId} list={st.textChannels} onChange={(id) => set({ requestsChannelId: id })} />
      </Field>
      <Field label="Welcome in">
        <Pick label="Channel for the tester welcome" value={t.welcomeChannelId} list={st.textChannels} onChange={(id) => set({ welcomeChannelId: id })} none="No welcome" />
      </Field>
      <Field label="The Become a tester button" note="Post it in a channel everyone can see.">
        <span className="row" style={{ gap: 8 }}>
          <span style={{ flex: 1, minWidth: 0, display: "grid" }}>
            <Pick label="Channel for the tester button" value={where} list={st.textChannels} onChange={setWhere} />
          </span>
          <button type="button" className="btn small" disabled={!where} onClick={() => void postButton()}>
            Post it
          </button>
        </span>
      </Field>
    </section>
  );
}

const EMPTY: Product = { name: "", kind: "game", text: "", link: "", repo: "" };

/** The studio's games and apps: their forum posts and tags, and new releases from GitHub. */
export function StudioProducts({ s, st, onSave }: { s: DiscordSettings; st: Status; onSave: Save }) {
  const { notify } = useLive();
  const studio = s.studio;
  // What is typed here stays while other settings change; it follows the saved list again once saved.
  const { draft: list, dirty, set: setList, saveDone } = useEdited<Product[]>(studio.products);
  const [open, setOpen] = useState<number | null>(null);
  const set = (p: Partial<DiscordSettings["studio"]>, done?: string) => onSave({ studio: { ...studio, ...p } }, done);
  const edit = (i: number, p: Partial<Product>) => setList(list.map((x, n) => (n === i ? { ...x, ...p } : x)));
  const call = async (path: string, done: (r: never) => string) => {
    try {
      notify(done(await api<never>(path, { method: "POST" })));
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  const [syncing, setSyncing] = useState(false);
  const sync = async () => {
    setSyncing(true);
    await call("/api/discord/studio/sync", (r: { done: string[] }) => (r.done.length ? r.done.join(" · ") : "Nothing to change"));
    setSyncing(false);
  };
  const save = async () => {
    // "example.com" is meant as https://example.com.
    const products = list.filter((p) => p.name.trim()).map((p) => (p.link && !/^https?:\/\//i.test(p.link) ? { ...p, link: `https://${p.link}` } : p));
    const kept = await set({ products }, "Products saved");
    // Not saved: the list stays as typed, and Discord is not touched.
    if (!kept) return;
    saveDone(list, kept.studio.products);
    if (products.length) await sync();
  };
  const tagged = new Set(studio.tagForumIds);
  return (
    <section className="panel" aria-label="Studio products">
      <div className="panel-pad stack" style={{ gap: 10, borderBottom: "1px solid var(--line)" }}>
        <div className="row" style={{ gap: 8 }}>
          <h2 className="section-title">
            Games and apps <Help entry={PANEL_HELP.discordStudio} />
          </h2>
          <span className="spacer" />
          <button type="button" className="btn small" disabled={syncing || !studio.products.length} onClick={() => void sync()}>
            {syncing ? "Syncing…" : "Sync to Discord"}
          </button>
        </div>
        <span className="faint" style={{ fontSize: 12 }}>
          Each one gets a post in its forum and a tag where testers file builds and bugs. Add a new one here and the server follows.
        </span>
      </div>

      {list.map((p, i) => (
        <div key={i} className="product-row">
          <div className="product-head">
            <input className="field" aria-label="Name" placeholder="Name" maxLength={80} value={p.name} onChange={(e) => edit(i, { name: e.target.value })} />
            <Seg label="Kind" value={p.kind} onChange={(v) => edit(i, { kind: v })} options={[["game", "Game"], ["app", "App"]]} />
            <span className="product-actions">
              <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={() => setOpen(open === i ? null : i)}>
                {open === i ? "close" : "edit"}
              </button>
              <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={() => setList(list.filter((_, n) => n !== i))}>
                remove
              </button>
            </span>
          </div>
          {open === i ? (
            <div className="stack" style={{ gap: 8 }}>
              <textarea className="field" rows={3} maxLength={1500} aria-label="Post text" placeholder="What it is, in a few lines" value={p.text} onChange={(e) => edit(i, { text: e.target.value })} />
              <div className="product-fields">
                <input className="field" aria-label="Link" placeholder="Link (store page, site)" value={p.link} onChange={(e) => edit(i, { link: e.target.value.trim() })} />
                <input className="field mono" aria-label="GitHub repo" placeholder="GitHub repo: owner/name" value={p.repo} onChange={(e) => edit(i, { repo: e.target.value.trim() })} />
              </div>
            </div>
          ) : (
            <span className="faint" style={{ fontSize: 12 }}>
              {[p.link.replace(/^https?:\/\//, ""), p.repo ? `releases from ${p.repo}` : ""].filter(Boolean).join(" · ") || "no link yet"}
            </span>
          )}
        </div>
      ))}

      <div className="panel-pad row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            setList([...list, EMPTY]);
            setOpen(list.length);
          }}
        >
          Add a game or app
        </button>
        <span className="spacer" />
        {dirty ? (
          <button type="button" className="btn small primary" onClick={() => void save()}>
            Save and sync
          </button>
        ) : null}
      </div>

      <div className="panel-pad stack" style={{ gap: 10, borderTop: "1px solid var(--line)" }}>
        <Row label="Games forum">
          <Pick label="Games forum" value={studio.gamesForumId} list={st.forums} onChange={(id) => void set({ gamesForumId: id })} none="Pick a forum" />
        </Row>
        <Row label="Apps forum">
          <Pick label="Apps forum" value={studio.appsForumId} list={st.forums} onChange={(id) => void set({ appsForumId: id })} none="Pick a forum" />
        </Row>
        <Row label="A tag in" note="Forums where every game and app gets its own tag.">
          <span className="chips" role="group" aria-label="Forums that get a tag per product">
            {st.forums.map((f) => (
              <button
                key={f.id}
                type="button"
                className="chip"
                aria-pressed={tagged.has(f.id)}
                onClick={() => void set({ tagForumIds: tagged.has(f.id) ? studio.tagForumIds.filter((x) => x !== f.id) : [...studio.tagForumIds, f.id] })}
              >
                #{f.name}
              </button>
            ))}
          </span>
        </Row>
      </div>

      <div className="panel-pad stack" style={{ gap: 10, borderTop: "1px solid var(--line)" }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="stack" style={{ gap: 2 }}>
            <span>Post new releases</span>
            <span className="faint" style={{ fontSize: 12 }}>
              From each GitHub repo above (public ones), checked every 15 minutes.
            </span>
          </span>
          <span className="spacer" />
          <Toggle label="" checked={studio.releases} onChange={(v) => void set({ releases: v }, v ? "Release posts on" : "Release posts off")} />
        </div>
        <Row label="Releases go to">
          <Pick label="Channel for releases" value={studio.releasesChannelId} list={st.textChannels} onChange={(id) => void set({ releasesChannelId: id })} />
        </Row>
        <Row label="A game's release pings">
          <Ping value={studio.gamesMention} st={st} onChange={(v) => void set({ gamesMention: v })} />
        </Row>
        <Row label="An app's release pings">
          <Ping value={studio.appsMention} st={st} onChange={(v) => void set({ appsMention: v })} />
        </Row>
        <Row label="Test builds go to" note="A GitHub pre-release is posted here for testers, tagged with its game or app.">
          <Pick label="Forum for test builds" value={studio.testBuildsForumId} list={st.forums} onChange={(id) => void set({ testBuildsForumId: id })} none="Same as releases" />
        </Row>
      </div>
    </section>
  );
}

/** Kick clips and sub thanks posted on the server, and the language CamelBot posts in. */
export function AutoPosts({ s, st, onSave }: { s: DiscordSettings; st: Status; onSave: Save }) {
  const { notify } = useLive();
  const check = async () => {
    try {
      const r = await api<{ clips: number; releases: number }>("/api/discord/feeds/check", { method: "POST" });
      notify(r.clips || r.releases ? `Posted ${r.clips} clip${r.clips === 1 ? "" : "s"} and ${r.releases} release${r.releases === 1 ? "" : "s"}` : "Nothing new. A release is posted 10 minutes after it comes out.");
    } catch (err) {
      notify((err as Error).message, true);
    }
  };
  return (
    <section className="panel panel-pad stack" aria-label="Automatic posts" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8 }}>
        <h2 className="section-title">
          Automatic posts <Help entry={PANEL_HELP.discordAuto} />
        </h2>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => void check()}>
          Check now
        </button>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <span className="stack" style={{ gap: 2 }}>
          <span>New Kick clips</span>
          <span className="faint" style={{ fontSize: 12 }}>
            Checked every 5 minutes.
          </span>
        </span>
        <span className="spacer" />
        <Toggle label="" checked={s.clips.enabled} onChange={(v) => void onSave({ clips: { ...s.clips, enabled: v } }, v ? "Clip posts on" : "Clip posts off")} />
      </div>
      <Pick label="Channel for clips" value={s.clips.channelId} list={st.textChannels} onChange={(id) => void onSave({ clips: { ...s.clips, channelId: id } })} />
      <div className="row" style={{ gap: 8 }}>
        <span className="stack" style={{ gap: 2 }}>
          <span>Thank Kick subs here too</span>
          <span className="faint" style={{ fontSize: 12 }}>
            New subs, renewals and gifted subs.
          </span>
        </span>
        <span className="spacer" />
        <Toggle label="" checked={s.thanks.enabled} onChange={(v) => void onSave({ thanks: { ...s.thanks, enabled: v } }, v ? "Sub thanks on" : "Sub thanks off")} />
      </div>
      <Pick label="Channel for sub thanks" value={s.thanks.channelId} list={st.textChannels} onChange={(id) => void onSave({ thanks: { ...s.thanks, channelId: id } })} />
      <Field label="Posts in" note="The language of what CamelBot posts here by itself.">
        <Seg
          label="Language of CamelBot's posts"
          value={s.language === "en" || s.language === "tr" ? s.language : ""}
          onChange={(v) => void onSave({ language: v })}
          options={[
            ["", "Chat's"],
            ["en", "English"],
            ["tr", "Türkçe"],
          ]}
        />
      </Field>
    </section>
  );
}
