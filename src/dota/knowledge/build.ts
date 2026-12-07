import { foldTr } from "../../core/text.js";
import { HERO_EXTRA, ITEM_ALIASES, STOP } from "./aliases.js";
import { plain } from "./sources.js";

export interface PatchLines {
  version: string;
  lines: string[];
}

export interface KbHero {
  id: number;
  npc: string;
  name: string;
  aliases: string[];
  /** Stats, abilities, talents, Aghanim's / Shard. */
  card: string;
  patches: PatchLines[];
  /** Win rates this patch (filled from OpenDota's hero stats). */
  meta: string | null;
  /** Divine + Immortal pub win rate, for "strongest heroes" answers. */
  highWin: number | null;
  highPicks: number;
}

export interface KbItem {
  id: number;
  key: string;
  name: string;
  aliases: string[];
  card: string;
  patches: PatchLines[];
}

export interface KbPatch {
  current: string;
  /** When the current patch came out (ms). */
  currentAt: number;
  previous: string | null;
  versions: string[];
  general: PatchLines[];
}

// ---- OpenDota constants (only the fields used) ----------------------------------------------------------------

export interface OdHero {
  id: number;
  name: string;
  localized_name: string;
  primary_attr: string;
  attack_type: string;
  roles: string[];
  aliases?: string[];
  base_health: number;
  base_health_regen: number;
  base_mana: number;
  base_armor: number;
  base_mr: number;
  base_attack_min: number;
  base_attack_max: number;
  base_str: number;
  base_agi: number;
  base_int: number;
  str_gain: number;
  agi_gain: number;
  int_gain: number;
  attack_range: number;
  attack_rate: number;
  move_speed: number;
}
export interface OdAbility {
  dname?: string;
  desc?: string;
  behavior?: string | string[];
  attrib?: Array<{ key: string; header?: string; value: string | string[]; generated?: boolean }>;
  cd?: string | string[];
  mc?: string | string[];
  dmg_type?: string | string[];
  bkbpierce?: string | string[];
}
export interface OdHeroAbilities {
  abilities: string[];
  talents: Array<{ name: string; level: number }>;
  facets?: Array<{ name: string; title?: string; description?: string; deprecated?: string | boolean }>;
}
export interface OdAghs {
  hero_id: number;
  has_scepter?: boolean;
  scepter_desc?: string;
  scepter_skill_name?: string;
  has_shard?: boolean;
  shard_desc?: string;
  shard_skill_name?: string;
}
export interface OdItem {
  id: number;
  dname?: string;
  cost?: number | null;
  components?: string[] | null;
  attrib?: Array<{ key: string; display?: string; value: string | string[] }>;
  abilities?: Array<{ type: string; title: string; description: string }>;
  cd?: number | false;
  mc?: number | false;
  notes?: string;
  tier?: number;
  qual?: string;
}
export interface OdHeroStats {
  id: number;
  [k: string]: unknown;
}
export interface Constants {
  heroes: Record<string, OdHero>;
  heroAbilities: Record<string, OdHeroAbilities>;
  abilities: Record<string, OdAbility>;
  aghs: OdAghs[];
  items: Record<string, OdItem>;
  abilityIds: Record<string, string>;
}

const ATTR: Record<string, string> = { str: "Strength", agi: "Agility", int: "Intelligence", all: "Universal" };
const vals = (v: string | string[] | number | false | null | undefined): string => (v === undefined || v === null || v === false ? "" : Array.isArray(v) ? [...new Set(v)].join("/") : String(v));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** Folded names to match against chat (whole words). */
export function aliasesOf(names: Array<string | undefined>): string[] {
  const out = new Set<string>();
  for (const n of names) {
    if (!n) continue;
    const f = foldTr(n).replace(/[_'’]/g, (c) => (c === "_" ? " " : "")).replace(/\s+/g, " ").trim();
    if (f.length >= 2 && !STOP.has(f)) out.add(f);
  }
  return [...out];
}

export function buildHeroes(c: Constants): KbHero[] {
  const aghs = new Map(c.aghs.map((a) => [a.hero_id, a]));
  return Object.values(c.heroes).map((h) => {
    const short = h.name.replace(/^npc_dota_hero_/, "");
    const ha = c.heroAbilities[h.name];
    const lines = [
      `${h.localized_name}: ${ATTR[h.primary_attr] ?? h.primary_attr}, ${h.attack_type}; roles ${h.roles.join(", ")}.`,
      `Base STR ${h.base_str} +${h.str_gain}, AGI ${h.base_agi} +${h.agi_gain}, INT ${h.base_int} +${h.int_gain}; armor ${h.base_armor}, magic resist ${h.base_mr}%, move speed ${h.move_speed}, damage ${h.base_attack_min}-${h.base_attack_max}, attack range ${h.attack_range}, BAT ${h.attack_rate}.`,
    ];
    for (const key of ha?.abilities ?? []) {
      const a = c.abilities[key];
      if (!a?.dname || key.startsWith("generic_hidden")) continue;
      const behavior = Array.isArray(a.behavior) ? a.behavior.join(", ") : (a.behavior ?? "");
      if (/Hidden/.test(behavior) && !a.desc) continue;
      const attrs = (a.attrib ?? [])
        .filter((x) => x.header && !x.generated)
        .slice(0, 6)
        .map((x) => `${one(x.header!.replace(/:$/, "")).toLowerCase()} ${vals(x.value)}`);
      const parts = [
        clip(one(String(a.desc ?? "")), 240),
        a.cd ? `CD ${vals(a.cd)}` : "",
        a.mc && vals(a.mc) !== "0" ? `mana ${vals(a.mc)}` : "",
        a.dmg_type ? `${vals(a.dmg_type as string | string[]).toLowerCase()} dmg` : "",
        vals(a.bkbpierce as string | string[]).startsWith("Yes") ? "pierces BKB" : "",
        attrs.join(", "),
      ].filter(Boolean);
      lines.push(`- ${a.dname}${/Passive/.test(behavior) ? " (passive)" : ""}: ${parts.join(" | ")}`);
    }
    const byLevel = new Map<number, string[]>();
    for (const t of ha?.talents ?? []) {
      const name = c.abilities[t.name]?.dname;
      if (name) byLevel.set(t.level, [...(byLevel.get(t.level) ?? []), one(name)]);
    }
    if (byLevel.size) lines.push(`Talents: ${[...byLevel.entries()].sort((x, y) => x[0] - y[0]).map(([lvl, names]) => `${[10, 15, 20, 25][lvl - 1] ?? lvl}: ${names.join(" / ")}`).join("; ")}`);
    for (const f of ha?.facets ?? []) {
      if (f.deprecated === true || f.deprecated === "true" || !f.title) continue;
      lines.push(`Facet ${f.title}: ${clip(one(f.description ?? ""), 200)}`);
    }
    const ag = aghs.get(h.id);
    if (ag?.has_scepter && ag.scepter_desc) lines.push(`Aghanim's Scepter (${ag.scepter_skill_name ?? "?"}): ${clip(one(ag.scepter_desc), 260)}`);
    if (ag?.has_shard && ag.shard_desc) lines.push(`Aghanim's Shard (${ag.shard_skill_name ?? "?"}): ${clip(one(ag.shard_desc), 260)}`);
    return {
      id: h.id,
      npc: h.name,
      name: h.localized_name,
      aliases: aliasesOf([h.localized_name, short, ...(h.aliases ?? []), ...(HERO_EXTRA[short] ?? [])]),
      card: lines.join("\n"),
      patches: [],
      meta: null,
      highWin: null,
      highPicks: 0,
    };
  });
}

export function buildItems(c: Constants): KbItem[] {
  const out: KbItem[] = [];
  for (const [key, it] of Object.entries(c.items)) {
    if (!it.dname || key.startsWith("recipe_") || /^river_painter|^ward_dispenser|^cheese_|^mutation/.test(key)) continue;
    const stats = (it.attrib ?? []).filter((a) => a.display).map((a) => a.display!.replace("{value}", vals(a.value)).replace(/\s+/g, " ").trim());
    const comps = (it.components ?? []).map((k) => c.items[k]?.dname ?? k);
    const lines = [
      `${it.dname}${it.tier ? ` (neutral item, tier ${it.tier})` : it.cost ? ` (${it.cost} gold${comps.length ? `: ${comps.join(" + ")}` : ""})` : ""}${stats.length ? `: ${stats.join(", ")}` : ""}.`,
    ];
    for (const ab of it.abilities ?? []) lines.push(`${ab.type === "active" ? "Active" : ab.type === "passive" ? "Passive" : ab.type} ${ab.title}: ${clip(one(ab.description), 300)}`);
    if (it.cd) lines.push(`Cooldown ${it.cd}s${it.mc ? `, mana ${it.mc}` : ""}.`);
    if (it.notes) lines.push(`Notes: ${clip(one(it.notes), 200)}`);
    out.push({ id: it.id, key, name: it.dname, aliases: aliasesOf([it.dname, ...(ITEM_ALIASES[key] ?? [])]), card: lines.join("\n"), patches: [] });
  }
  return out;
}

// ---- Valve patch notes ------------------------------------------------------------------------------------------

interface Note {
  note?: string;
  indent_level?: number;
}
interface PatchNotes {
  patch_number?: string;
  general_notes?: Array<{ title?: string; generic?: Note[] }>;
  items?: Array<{ ability_id: number; title?: string; ability_notes?: Note[] }>;
  neutral_items?: Array<{ ability_id: number; title?: string; ability_notes?: Note[] }>;
  heroes?: Array<{ hero_id: number; [k: string]: unknown }>;
  neutral_creeps?: Array<{ localized_name?: string; neutral_creep_notes?: Note[] }>;
}

const notes = (list: Note[] | undefined): string[] => (list ?? []).map((n) => plain(n.note ?? "")).filter(Boolean);

/** Sorts one version's notes onto heroes, items and the general list. */
export function applyPatch(version: string, p: PatchNotes, heroes: KbHero[], items: KbItem[], c: Constants, general: PatchLines[]): void {
  const heroById = new Map(heroes.map((h) => [h.id, h]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const gen: string[] = [];
  for (const g of p.general_notes ?? []) for (const n of notes(g.generic)) gen.push(`${plain(g.title ?? "General")}: ${n}`);
  for (const nc of p.neutral_creeps ?? []) for (const n of notes(nc.neutral_creep_notes)) gen.push(`Neutral creeps (${plain(nc.localized_name ?? "")}): ${n}`);
  for (const list of [p.items, p.neutral_items]) {
    for (const e of list ?? []) {
      const lines = notes(e.ability_notes);
      const item = e.ability_id > 0 ? itemById.get(e.ability_id) : undefined;
      if (item) item.patches.push({ version, lines });
      else if (lines.length) gen.push(...lines.map((l) => `Items${e.title ? ` (${plain(e.title)})` : ""}: ${l}`));
    }
  }
  for (const e of p.heroes ?? []) {
    const hero = heroById.get(e.hero_id);
    if (!hero) continue;
    const lines: string[] = [];
    for (const [k, v] of Object.entries(e)) {
      if (k === "abilities" && Array.isArray(v)) {
        for (const ab of v as Array<{ ability_id: number; ability_notes?: Note[] }>) {
          const name = c.abilities[c.abilityIds[String(ab.ability_id)] ?? ""]?.dname ?? "Ability";
          for (const n of notes(ab.ability_notes)) lines.push(`${name}: ${n}`);
        }
      } else if (k.endsWith("_notes") && Array.isArray(v)) {
        for (const n of notes(v as Note[])) lines.push(k === "talent_notes" ? `Talent: ${n}` : n);
      } else if (Array.isArray(v)) {
        // Facets and any newer sections: keep their notes, named when possible.
        for (const sub of v as Array<Record<string, unknown>>) {
          const label = typeof sub.title === "string" ? plain(sub.title) : typeof sub.facet === "string" ? sub.facet : "";
          for (const [sk, sv] of Object.entries(sub)) if (sk.endsWith("_notes") && Array.isArray(sv)) for (const n of notes(sv as Note[])) lines.push(label ? `${label}: ${n}` : n);
        }
      }
    }
    if (lines.length) hero.patches.push({ version, lines });
  }
  if (gen.length) general.push({ version, lines: gen });
}

/** Win rates this patch from OpenDota's hero stats. */
export function applyMeta(heroes: KbHero[], stats: OdHeroStats[]): void {
  const byId = new Map(stats.map((s) => [s.id, s]));
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  for (const h of heroes) {
    const s = byId.get(h.id);
    if (!s) continue;
    let picks = 0;
    let wins = 0;
    for (let b = 1; b <= 8; b++) {
      picks += n(s[`${b}_pick`]);
      wins += n(s[`${b}_win`]);
    }
    const hiPicks = n(s["7_pick"]) + n(s["8_pick"]);
    const hiWins = n(s["7_win"]) + n(s["8_win"]);
    h.highWin = hiPicks >= 200 ? (hiWins / hiPicks) * 100 : null;
    h.highPicks = hiPicks;
    const pct = (w: number, p: number) => (p ? `${((w / p) * 100).toFixed(1)}%` : "?");
    h.meta = `Win rate (recent pubs): all ${pct(wins, picks)} of ${picks.toLocaleString("en-US")} games, Divine/Immortal ${pct(hiWins, hiPicks)}; pro: ${n(s.pro_pick)} picks, ${pct(n(s.pro_win), n(s.pro_pick))} won, ${n(s.pro_ban)} bans.`;
  }
}
