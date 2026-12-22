import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityLog } from "../../core/activity.js";
import { foldTr } from "../../core/text.js";
import type { Database } from "../../db/database.js";
import type { Logger } from "../../logger.js";
import { ESPORTS_WORDS, PATCH_WORDS, TOPICS } from "./aliases.js";
import { applyMeta, applyPatch, buildHeroes, buildItems, type Constants, type KbHero, type KbItem, type KbPatch, type OdHeroStats, type PatchLines } from "./build.js";
import type { KnowledgeSources } from "./sources.js";

export interface KbMechanic {
  page: string;
  words: string[];
  facts: string;
  at: number;
}

export interface KbEsports {
  /** Tournament list and the facts of the ongoing / just finished ones. */
  text: string;
  /** Folded team names, tags and player names, to notice esports questions. */
  names: string[];
  tournaments: string[];
  /** Condensed tournament pages by page, with a hash of the page text: unchanged pages are not condensed again. */
  digests?: Record<string, { hash: string; facts: string }>;
  at: number;
}

interface KbFile {
  version: 1;
  patch: KbPatch | null;
  heroes: KbHero[];
  items: KbItem[];
  mechanics: KbMechanic[];
  esports: KbEsports | null;
  builtAt: number;
  metaAt: number;
  mechanicsAt: number;
  esportsAt: number;
  checkedAt: number;
}

/**
 * Shrinks a long page into a short fact sheet (Claude). "mechanics" pages change once per patch and need exact
 * numbers; "tournament" pages change daily and only need results. Null when no AI is available: the raw start is kept.
 */
export type Digest = (task: string, text: string, kind: "mechanics" | "tournament") => Promise<string | null>;

export interface KnowledgeDeps {
  db: Database;
  /** Where kb.json lives (data/dota-kb). Null in tests: nothing is written. */
  dir: string | null;
  sources: KnowledgeSources;
  log: Logger;
  now: () => number;
  digest?: Digest;
  activity?: ActivityLog;
  /** The heroes were built or updated. */
  onHeroes?: () => void;
}

/** The knowledge added to one answer stays under this (≈ 2,500 tokens). */
const MAX_CONTEXT = 9000;
const MAX_NOTES = 300;

const EMPTY: KbFile = { version: 1, patch: null, heroes: [], items: [], mechanics: [], esports: null, builtAt: 0, metaAt: 0, mechanicsAt: 0, esportsAt: 0, checkedAt: 0 };

/** Text the way matching sees it: folded, only letters, digits and "&", single spaces, padded. */
export function norm(s: string): string {
  return ` ${foldTr(s).replace(/[^\p{L}\p{N}&]+/gu, " ").replace(/\s+/g, " ").trim()} `;
}

const major = (v: string) => v.replace(/[a-z]+$/i, "");

const MECHANICS_TASK = (page: string, patch: string) =>
  `Below is the Liquipedia page "${page}" for Dota 2 (current patch ${patch}). Write a compact fact sheet in English, at most 1200 characters: only what is true in the current game, with exact numbers (spawn times, intervals, durations, rewards, costs, health, cooldowns). Skip lore, history, changelogs, trivia, cosmetics and anything marked old or removed. Plain text, short lines.`;

const TOURNAMENT_TASK = (name: string) =>
  `Below is the Liquipedia page of the Dota 2 tournament "${name}". Write a compact fact sheet in English, at most 900 characters: dates, location or online, prize pool, format, participating teams, current standings or results so far, and the winner and runner-up if it is finished. Only facts from the page. Plain text.`;

/**
 * CamelBot's own Dota knowledge, kept on this PC: every hero (stats, abilities, talents, Aghanim's / Shard), every
 * item, the current and previous patches' changes (Valve), win rates (OpenDota), map mechanics and tournaments
 * (Liquipedia, condensed by Claude), and facts learned from web searches. Only the parts a question needs go into an
 * answer. It updates only when the King asks (panel button or chat order), never by itself.
 */
export class DotaKnowledge {
  private kb: KbFile = EMPTY;
  private heroIndex: Array<{ h: KbHero; names: string[] }> = [];
  private itemIndex: Array<{ i: KbItem; names: string[] }> = [];
  private busy = false;
  private stage: string | null = null;
  private lastError: string | null = null;
  private loaded = false;

  constructor(private readonly d: KnowledgeDeps) {}

  // ---- storage --------------------------------------------------------------------------------------------------

  load(): void {
    this.loaded = true;
    if (!this.d.dir) return;
    const file = join(this.d.dir, "kb.json");
    if (!existsSync(file)) return;
    try {
      this.set({ ...EMPTY, ...(JSON.parse(readFileSync(file, "utf8")) as KbFile) });
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "Dota knowledge file unreadable; rebuilding");
    }
  }

  private save(): void {
    if (!this.d.dir) return;
    mkdirSync(this.d.dir, { recursive: true });
    const file = join(this.d.dir, "kb.json");
    writeFileSync(`${file}.tmp`, JSON.stringify(this.kb));
    renameSync(`${file}.tmp`, file);
  }

  private set(kb: KbFile): void {
    this.kb = kb;
    this.heroIndex = kb.heroes.map((h) => ({ h, names: h.aliases.map(norm) }));
    this.itemIndex = kb.items.map((i) => ({ i, names: i.aliases.map(norm) }));
  }

  // ---- refreshing -----------------------------------------------------------------------------------------------

  /**
   * Updates the knowledge, only when the King says so (panel button or chat order; owner: no automatic updates).
   * A normal update checks for a new patch (rebuilds heroes, items and patch notes, and re-reads the mechanics when
   * there is one) and refreshes win rates and tournaments. `full` rebuilds everything, mechanics included.
   */
  async refresh(full = false): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.lastError = null;
    const started = this.d.now();
    try {
      let kb = { ...this.kb };
      this.stage = "checking the patch";
      const list = await this.d.sources.valve<{ patches?: Array<{ patch_number: string; patch_timestamp: number }> }>("/patchnoteslist");
      const patches = (list.patches ?? []).sort((a, b) => a.patch_timestamp - b.patch_timestamp);
      const current = patches.at(-1);
      kb.checkedAt = started;
      const newPatch = Boolean(current && kb.patch?.current !== current.patch_number);
      if (current && (full || newPatch || !kb.heroes.length)) kb = await this.buildCore(kb, patches);
      this.stage = "win rates";
      applyMeta(kb.heroes, await this.d.sources.opendota<OdHeroStats[]>("/heroStats"));
      kb.metaAt = this.d.now();
      this.set(kb);
      this.save();
      this.d.onHeroes?.();
      if (full || newPatch || !kb.mechanics.length) {
        kb.mechanics = await this.buildMechanics(kb.patch?.current ?? "?");
        kb.mechanicsAt = this.d.now();
        this.set(kb);
        this.save();
      }
      kb.esports = await this.buildEsports();
      kb.esportsAt = this.d.now();
      this.set(kb);
      this.save();
      this.d.activity?.add("dota", `Dota knowledge updated${newPatch ? ` for the new patch ${kb.patch?.current}` : ""} in ${Math.round((this.d.now() - started) / 60_000)} min`);
    } catch (err) {
      this.lastError = (err as Error).message;
      this.d.log.warn({ err: this.lastError, stage: this.stage }, "Dota knowledge update failed; keeping what it had");
      this.d.activity?.add("error", `Dota knowledge update failed (${this.stage ?? "?"}): ${this.lastError}`);
    } finally {
      this.busy = false;
      this.stage = null;
    }
  }

  private async buildCore(prev: KbFile, patches: Array<{ patch_number: string; patch_timestamp: number }>): Promise<KbFile> {
    this.stage = "heroes and items";
    const s = this.d.sources;
    const [heroes, heroAbilities, abilities, aghs, items, abilityIds] = await Promise.all([
      s.opendota<Constants["heroes"]>("/constants/heroes"),
      s.opendota<Constants["heroAbilities"]>("/constants/hero_abilities"),
      s.opendota<Constants["abilities"]>("/constants/abilities"),
      s.opendota<Constants["aghs"]>("/constants/aghs_desc"),
      s.opendota<Constants["items"]>("/constants/items"),
      s.opendota<Constants["abilityIds"]>("/constants/ability_ids"),
    ]);
    const c: Constants = { heroes, heroAbilities, abilities, aghs, items, abilityIds };
    const kbHeroes = buildHeroes(c);
    const kbItems = buildItems(c);
    // The current and the previous big patch, with their lettered updates (7.42, 7.42a … and 7.41 … 7.41f).
    const majors = [...new Set(patches.map((p) => major(p.patch_number)))];
    const keep = new Set(majors.slice(-2));
    const versions = patches.filter((p) => keep.has(major(p.patch_number))).map((p) => p.patch_number);
    const general: PatchLines[] = [];
    this.stage = "patch notes";
    for (const v of versions) {
      try {
        applyPatch(v, await s.valve(`/patchnotes?version=${encodeURIComponent(v)}`), kbHeroes, kbItems, c, general);
      } catch (err) {
        this.d.log.warn({ err: (err as Error).message, version: v }, "patch notes not read");
      }
    }
    const current = patches.at(-1)!;
    const prevMajor = majors.at(-2) ?? null;
    const previous = prevMajor ? (patches.filter((p) => major(p.patch_number) === prevMajor).at(-1)?.patch_number ?? prevMajor) : null;
    this.d.activity?.add("dota", `Dota knowledge rebuilt for patch ${current.patch_number}: ${kbHeroes.length} heroes, ${kbItems.length} items`);
    return {
      ...prev,
      heroes: kbHeroes,
      items: kbItems,
      patch: { current: current.patch_number, currentAt: current.patch_timestamp * 1000, previous, versions, general },
      builtAt: this.d.now(),
    };
  }

  private async condense(task: string, text: string, kind: "mechanics" | "tournament"): Promise<{ facts: string; condensed: boolean }> {
    const raw = text.slice(0, kind === "tournament" ? 25_000 : 40_000);
    const out = this.d.digest ? await this.d.digest(task, raw, kind).catch((err: Error) => {
      this.d.log.warn({ err: err.message }, "knowledge digest failed; keeping the raw text");
      return null;
    }) : null;
    return { facts: (out ?? raw.slice(0, 1500)).trim(), condensed: out !== null };
  }

  private async buildMechanics(patch: string): Promise<KbMechanic[]> {
    const out: KbMechanic[] = [];
    for (const t of TOPICS) {
      this.stage = `map and mechanics: ${t.page}`;
      try {
        const text = await this.d.sources.liquipediaPage(t.page);
        if (!text) continue;
        out.push({ page: t.page, words: t.words, facts: (await this.condense(MECHANICS_TASK(t.page, patch), text, "mechanics")).facts, at: this.d.now() });
      } catch (err) {
        this.d.log.warn({ err: (err as Error).message, page: t.page }, "mechanics page not read");
        const old = this.kb.mechanics.find((m) => m.page === t.page);
        if (old) out.push(old);
      }
    }
    return out;
  }

  private async buildEsports(): Promise<KbEsports> {
    this.stage = "tournaments";
    const s = this.d.sources;
    const list = (await s.liquipediaPage("Liquipedia:Tournaments")) ?? "";
    const groups: Record<string, Array<{ page: string; name: string; dates: string }>> = { Upcoming: [], Ongoing: [], Completed: [] };
    let group = "";
    for (const line of list.split("\n")) {
      if (line in groups) {
        group = line;
        continue;
      }
      const parts = line.split(" | ");
      if (!group || parts.length < 2) continue;
      const kv = Object.fromEntries(parts.slice(2).map((p) => p.split("=")).filter((x) => x.length === 2) as Array<[string, string]>);
      groups[group]!.push({ page: parts[0]!.trim(), name: parts[1]!.trim(), dates: kv.startdate ? `${kv.startdate}–${kv.enddate ?? "?"}` : "" });
    }
    const fmt = (xs: Array<{ name: string; dates: string }>) => xs.map((x) => `${x.name}${x.dates ? ` (${x.dates})` : ""}`).join(", ") || "none";
    const lines = [
      `Tournaments (Liquipedia, ${new Date(this.d.now()).toISOString().slice(0, 10)}):`,
      `Ongoing: ${fmt(groups.Ongoing!)}`,
      `Upcoming: ${fmt(groups.Upcoming!.slice(0, 8))}`,
      `Recently finished: ${fmt(groups.Completed!.slice(0, 5))}`,
    ];
    const before = this.kb.esports?.digests ?? {};
    const digests: Record<string, { hash: string; facts: string }> = {};
    for (const t of [...groups.Ongoing!.slice(0, 3), ...groups.Completed!.slice(0, 2)]) {
      this.stage = `tournament: ${t.name}`;
      try {
        const page = await s.liquipediaPage(t.page.replace(/_/g, " "));
        if (!page) continue;
        const hash = createHash("sha1").update(page).digest("hex");
        const { facts, condensed } = before[t.page]?.hash === hash ? { facts: before[t.page]!.facts, condensed: true } : await this.condense(TOURNAMENT_TASK(t.name), page, "tournament");
        // A page that could not be condensed (no key, over the day's limit) is tried again next time.
        digests[t.page] = { hash: condensed ? hash : "", facts };
        lines.push(`${t.name}: ${facts}`);
      } catch (err) {
        this.d.log.warn({ err: (err as Error).message, page: t.page }, "tournament page not read");
      }
    }
    this.stage = "teams";
    const names = new Set<string>();
    try {
      const teams = await s.opendota<Array<{ team_id: number; name: string; tag: string; rating: number; wins: number; losses: number; last_match_time: number }>>("/teams");
      const recent = teams.filter((t) => t.name && this.d.now() / 1000 - t.last_match_time < 120 * 86_400).sort((a, b) => b.rating - a.rating).slice(0, 16);
      const rows: string[] = [];
      for (const t of recent) {
        let players: string[] = [];
        try {
          const ps = await s.opendota<Array<{ name: string | null; is_current_team_member: boolean | null }>>(`/teams/${t.team_id}/players`);
          players = ps.filter((p) => p.is_current_team_member && p.name).map((p) => p.name!);
        } catch {
          // roster unknown
        }
        rows.push(`${t.name}${t.tag ? ` [${t.tag}]` : ""}: rating ${Math.round(t.rating)}, ${t.wins}W ${t.losses}L${players.length ? `; players ${players.join(", ")}` : ""}`);
        for (const n of [t.name, t.tag, ...players]) if (n && n.length >= 3) names.add(norm(n).trim());
      }
      if (rows.length) lines.push(`Top teams (OpenDota rating, recent):\n${rows.join("\n")}`);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "teams not read");
    }
    return {
      text: lines.join("\n"),
      names: [...names].filter((n) => n.length >= 3),
      tournaments: [...groups.Ongoing!, ...groups.Upcoming!.slice(0, 3)].map((t) => t.name),
      digests,
      at: this.d.now(),
    };
  }

  // ---- notes learned from web searches --------------------------------------------------------------------------

  learn(facts: string[]): void {
    const now = this.d.now();
    for (const raw of facts.map((f) => f.replace(/\s+/g, " ").trim()).filter((f) => f.length >= 8)) {
      const text = raw.slice(0, 300);
      const exists = this.d.db.prepare("SELECT 1 AS x FROM dota_notes WHERE lower(text) = lower(?)").get(text);
      if (!exists) this.d.db.prepare("INSERT INTO dota_notes (at, text) VALUES (?, ?)").run(now, text);
    }
    this.d.db.prepare(`DELETE FROM dota_notes WHERE id NOT IN (SELECT id FROM dota_notes ORDER BY id DESC LIMIT ${MAX_NOTES})`).run();
  }

  notes(): Array<{ id: number; at: number; text: string }> {
    return this.d.db.prepare("SELECT id, at, text FROM dota_notes ORDER BY id DESC").all() as Array<{ id: number; at: number; text: string }>;
  }

  removeNote(id: number): boolean {
    return Number(this.d.db.prepare("DELETE FROM dota_notes WHERE id = ?").run(id).changes) > 0;
  }

  // ---- what goes into an answer ---------------------------------------------------------------------------------

  /** The knowledge a message needs, or null when it is not about Dota. */
  context(message: string): string | null {
    const text = norm(message);
    const has = (n: string) => text.includes(n);
    const kb = this.kb;
    const pick = <T,>(index: Array<{ names: string[] } & T>, max: number) =>
      index
        .map((x) => ({ x, len: Math.max(0, ...x.names.filter(has).map((n) => n.length)) }))
        .filter((m) => m.len > 0)
        .sort((a, b) => b.len - a.len)
        .slice(0, max)
        .map((m) => m.x);
    const heroes = pick(this.heroIndex, 3).map((x) => x.h);
    const items = pick(this.itemIndex, 4).map((x) => x.i);
    const topics = kb.mechanics.filter((m) => m.words.some((w) => has(norm(w)))).slice(0, 2);
    const patchQ = PATCH_WORDS.some((w) => has(norm(w)));
    const esportsQ = Boolean(kb.esports) && (ESPORTS_WORDS.some((w) => has(norm(w))) || (kb.esports?.names ?? []).some((n) => has(` ${n} `)));
    const words = new Set(text.trim().split(" ").filter((w) => w.length >= 4));
    const notes = words.size
      ? this.notes()
          .filter((n) => [...words].some((w) => norm(n.text).includes(` ${w} `)))
          .slice(0, 5)
      : [];
    if (!heroes.length && !items.length && !topics.length && !patchQ && !esportsQ && !notes.length) return null;

    const parts: string[] = [];
    const p = kb.patch;
    if (p) parts.push(`Current patch ${p.current} (out ${new Date(p.currentAt).toISOString().slice(0, 10)})${p.previous ? `; previous big patch ${p.previous}` : ""}.`);
    for (const h of heroes) parts.push(`HERO ${h.card}${h.meta ? `\n${h.meta}` : ""}${this.patchText(h.patches)}`);
    for (const i of items) parts.push(`ITEM ${i.card}${this.patchText(i.patches)}`);
    for (const m of topics) parts.push(`${m.page.toUpperCase()} (Liquipedia): ${m.facts}`);
    if (patchQ && p) {
      const strong = kb.heroes
        .filter((h) => h.highWin !== null && h.highPicks >= 1000)
        .sort((a, b) => (b.highWin ?? 0) - (a.highWin ?? 0))
        .slice(0, 10)
        .map((h) => `${h.name} ${h.highWin!.toFixed(1)}%`);
      if (strong.length) parts.push(`Highest Divine/Immortal win rates now: ${strong.join(", ")}.`);
      const gen = p.general.filter((g) => major(g.version) === major(p.current)).flatMap((g) => g.lines.map((l) => `${g.version} ${l}`));
      if (gen.length) parts.push(`Patch ${major(p.current)} general changes (first ones):\n${gen.slice(0, 25).join("\n")}`);
    }
    if (esportsQ && kb.esports) parts.push(kb.esports.text);
    if (notes.length) parts.push(`Learned earlier from web searches:\n${notes.map((n) => `- ${n.text}`).join("\n")}`);
    let out = `DOTA KNOWLEDGE (current data; trust it over memory):\n${parts.join("\n\n")}`;
    if (out.length > MAX_CONTEXT) out = `${out.slice(0, MAX_CONTEXT - 1)}…`;
    return out;
  }

  /** This patch's changes in full, the previous patch's shortened. */
  private patchText(patches: PatchLines[]): string {
    const cur = this.kb.patch ? major(this.kb.patch.current) : null;
    const lines: string[] = [];
    for (const v of [...patches].sort((a, b) => b.version.localeCompare(a.version))) {
      const isCurrent = major(v.version) === cur;
      const shown = v.lines.slice(0, isCurrent ? 20 : 6);
      lines.push(`${v.version}${isCurrent ? "" : " (previous patch)"}: ${shown.join("; ")}${v.lines.length > shown.length ? "; …" : ""}`);
    }
    return lines.length ? `\nPatch changes:\n${lines.join("\n")}` : "\nPatch changes: none in the current or previous patch.";
  }

  // ---- panel ----------------------------------------------------------------------------------------------------

  /** False once it is certain that no hero can be found by name: the knowledge was never built (while starting, saved but not read yet counts as built). */
  heroesKnown(): boolean {
    return this.heroIndex.length > 0 || (!this.loaded && (this.d.dir === null || existsSync(join(this.d.dir, "kb.json"))));
  }

  /** The hero a viewer means ("pudge", "qop", "anti mage", a small typo), or null. Needs the knowledge built. */
  findHero(text: string): string | null {
    const q = norm(text).trim();
    if (q.length < 2 || !this.heroIndex.length) return null;
    const exact = this.heroIndex.find((x) => x.names.some((n) => n.trim() === q));
    if (exact) return exact.h.name;
    const starts = this.heroIndex.filter((x) => x.names.some((n) => n.trim().startsWith(q)));
    if (starts.length === 1) return starts[0]!.h.name;
    let best: { name: string; score: number } | null = null;
    for (const x of this.heroIndex) {
      for (const n of x.names) {
        const score = likeness(n.trim(), q);
        if (!best || score > best.score) best = { name: x.h.name, score };
      }
    }
    return best && best.score >= 0.8 ? best.name : null;
  }

  status() {
    const kb = this.kb;
    return {
      patch: kb.patch?.current ?? null,
      previous: kb.patch?.previous ?? null,
      heroes: kb.heroes.length,
      items: kb.items.length,
      mechanics: kb.mechanics.map((m) => m.page),
      tournaments: kb.esports?.tournaments ?? [],
      builtAt: kb.builtAt || null,
      metaAt: kb.metaAt || null,
      mechanicsAt: kb.mechanicsAt || null,
      esportsAt: kb.esportsAt || null,
      busy: this.busy,
      stage: this.stage,
      lastError: this.lastError,
      notes: (this.d.db.prepare("SELECT COUNT(*) AS n FROM dota_notes").get() as { n: number }).n,
    };
  }

  /** Loads what was learned before. Nothing is fetched until the King asks for an update. */
  start(): void {
    this.load();
  }

  /** Starts an update in the background. False when one is already running. */
  update(full = false): boolean {
    if (this.busy) return false;
    void this.refresh(full);
    return true;
  }
}

/** How alike two names are, 0…1 (edit distance). */
function likeness(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}
