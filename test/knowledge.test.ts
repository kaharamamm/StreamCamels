import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiProvider, AiRequest } from "../src/ai/types.js";
import { CamelBot } from "../src/app.js";
import type { BrainOutput } from "../src/brain/persona.js";
import { openDatabase } from "../src/db/database.js";
import { DotaKnowledge } from "../src/dota/knowledge/kb.js";
import { htmlToText, KnowledgeSources } from "../src/dota/knowledge/sources.js";
import { silentLogger } from "../src/logger.js";
import { API, chatMessage, FakeFetch, json, rsaKeys, testConfig } from "./helpers.js";

const OD = "https://api.opendota.com/api";
const VALVE = "https://www.dota2.com/datafeed";
const LQ = "https://liquipedia.net/dota2/api.php";
const NOW = Date.UTC(2026, 11, 2, 18, 0);

function sources() {
  const html = (s: string) => json({ parse: { text: s } });
  const fake = new FakeFetch()
    .on("GET", `${VALVE}/patchnoteslist`, () =>
      json({ patches: [{ patch_number: "7.41", patch_timestamp: 1774310400 }, { patch_number: "7.41a", patch_timestamp: 1775000000 }, { patch_number: "7.42", patch_timestamp: 1794988800 }] }),
    )
    .on("GET", `${VALVE}/patchnotes?`, (c) => {
      const v = c.url.searchParams.get("version");
      if (v === "7.42")
        return json({
          general_notes: [{ title: "Global Mechanics", generic: [{ note: "Base hero Health increased from 120 to 200" }] }],
          heroes: [{ hero_id: 2, hero_notes: [{ note: "Agility gain decreased from 1.7 to 1.5" }], abilities: [{ ability_id: 5007, ability_notes: [{ note: "Cooldown increased from 17 to 18" }] }] }],
          items: [{ ability_id: 116, ability_notes: [{ note: "Cooldown increased from 90 to 95" }] }],
        });
      if (v === "7.41a") return json({ heroes: [{ hero_id: 2, hero_notes: [{ note: "Base armor increased by 1" }] }] });
      return json({});
    })
    .on("GET", `${OD}/constants/heroes`, () =>
      json({
        "1": { id: 1, name: "npc_dota_hero_antimage", localized_name: "Anti-Mage", primary_attr: "agi", attack_type: "Melee", roles: ["Carry"], aliases: ["am", "wei"], base_str: 21, str_gain: 1.6, base_agi: 24, agi_gain: 2.8, base_int: 12, int_gain: 1.8, base_armor: 1, base_mr: 25, move_speed: 310, base_attack_min: 29, base_attack_max: 33, attack_range: 150, attack_rate: 1.4 },
        "2": { id: 2, name: "npc_dota_hero_axe", localized_name: "Axe", primary_attr: "str", attack_type: "Melee", roles: ["Initiator", "Durable"], aliases: [], base_str: 25, str_gain: 2.7, base_agi: 18, agi_gain: 1.5, base_int: 18, int_gain: 1.6, base_armor: 0, base_mr: 25, move_speed: 315, base_attack_min: 31, base_attack_max: 35, attack_range: 150, attack_rate: 1.7 },
      }),
    )
    .on("GET", `${OD}/constants/hero_abilities`, () =>
      json({ npc_dota_hero_axe: { abilities: ["axe_berserkers_call", "generic_hidden"], talents: [{ name: "special_bonus_strength_15", level: 3 }], facets: [] }, npc_dota_hero_antimage: { abilities: [], talents: [] } }),
    )
    .on("GET", `${OD}/constants/abilities`, () =>
      json({
        axe_berserkers_call: { dname: "Berserker's Call", behavior: "No Target", desc: "Axe taunts nearby enemy units.", cd: ["18", "16", "14", "12"], mc: ["90", "100", "110", "120"], bkbpierce: "Yes", attrib: [{ key: "radius", header: "RADIUS:", value: "315" }] },
        special_bonus_strength_15: { dname: "+15 Strength" },
      }),
    )
    .on("GET", `${OD}/constants/aghs_desc`, () => json([{ hero_id: 2, has_scepter: true, scepter_desc: "Counter Helix stacks a debuff.", scepter_skill_name: "Counter Helix", has_shard: false }]))
    .on("GET", `${OD}/constants/items`, () =>
      json({
        black_king_bar: { id: 116, dname: "Black King Bar", cost: 4050, components: ["ogre_axe"], attrib: [{ key: "bonus_strength", display: "+ {value} Strength", value: "10" }], abilities: [{ type: "active", title: "Avatar", description: "Grants spell immunity." }], cd: 95 },
        ogre_axe: { id: 2, dname: "Ogre Axe", cost: 1000 },
      }),
    )
    .on("GET", `${OD}/constants/ability_ids`, () => json({ "5007": "axe_berserkers_call" }))
    .on("GET", `${OD}/heroStats`, () => json([{ id: 2, "1_pick": 1000, "1_win": 500, "7_pick": 1500, "7_win": 810, "8_pick": 500, "8_win": 270, pro_pick: 3, pro_win: 2, pro_ban: 1 }]))
    .on("GET", `${OD}/teams`, () => json([{ team_id: 15, name: "Team Spirit", tag: "TSpirit", rating: 1500, wins: 10, losses: 2, last_match_time: NOW / 1000 - 3600 }]))
    .on("GET", `${OD}/teams/15/players`, () => json([{ name: "Yatoro", is_current_team_member: true }, { name: "Old", is_current_team_member: false }]))
    .on("GET", LQ, (c) => {
      const page = c.url.searchParams.get("page");
      expect(c.headers.get("user-agent")).toBe("StreamCamels (+https://github.com/kaharamamm/StreamCamels)");
      if (page === "Roshan") return html("<p>Roshan respawns 8 to 11 minutes after death.</p><table><tr><td>Health</td><td>6000</td></tr></table>");
      if (page === "Liquipedia:Tournaments")
        return html(
          "<div>Upcoming</div><div>DreamLeague/31 | DreamLeague S31 | icon= | startdate=Jan 20 | enddate=Jan 31</div><div>Ongoing</div><div>DreamLeague/30 | DreamLeague S30 | icon= | startdate=Dec 02 | enddate=Dec 13</div><div>Completed</div><div>BLAST/SLAM/9 | BLAST SLAM IX | startdate=Nov 10 | enddate=Nov 23</div>",
        );
      if (page === "DreamLeague/30" || page === "BLAST/SLAM/9") return html(`<p>${page} page with teams and results.</p>`);
      return json({ error: { code: "missingtitle" } });
    });
  return fake;
}

function kb(fetchImpl: typeof fetch) {
  const db = openDatabase(":memory:");
  const digests: string[] = [];
  const k = new DotaKnowledge({
    db,
    dir: null,
    sources: new KnowledgeSources(fetchImpl, silentLogger(), async () => {}, () => NOW),
    log: silentLogger(),
    now: () => NOW,
    digest: async (task, text, kind) => {
      digests.push(`${kind}: ${task}`);
      return `FACTS: ${text.split("\n")[0]}`;
    },
  });
  return { k, db, digests };
}

describe("Dota knowledge base", () => {
  it("builds heroes, items, patches, mechanics and tournaments, and gives each question only what it needs", async () => {
    const src = sources();
    const { k, digests } = kb(src.fetch);
    await k.refresh(true);
    const st = k.status();
    expect(st).toMatchObject({ patch: "7.42", previous: "7.41a", heroes: 2, items: 2, mechanics: ["Roshan"], tournaments: ["DreamLeague S30", "DreamLeague S31"], lastError: null });
    expect(digests.filter((d) => d.startsWith("mechanics:")).map((d) => /page "([^"]+)"/.exec(d)?.[1])).toEqual(["Roshan"]);
    expect(digests.filter((d) => d.startsWith("tournament:"))).toHaveLength(2);
    // Twice a day the tournaments are read again; unchanged pages are not condensed again.
    digests.length = 0;
    await k.refresh(true);
    expect(digests.filter((d) => d.startsWith("tournament:"))).toEqual([]);

    const axe = k.context("camelbot axe nasıl oynanır")!;
    expect(axe).toContain("Current patch 7.42");
    expect(axe).toContain("HERO Axe: Strength, Melee; roles Initiator, Durable.");
    expect(axe).toContain("- Berserker's Call: Axe taunts nearby enemy units. | CD 18/16/14/12 | mana 90/100/110/120 | pierces BKB | radius 315");
    expect(axe).toContain("Talents: 20: +15 Strength");
    expect(axe).toContain("Aghanim's Scepter (Counter Helix): Counter Helix stacks a debuff.");
    expect(axe).toContain("Divine/Immortal 54.0%");
    expect(axe).toContain("7.42: Agility gain decreased from 1.7 to 1.5; Berserker's Call: Cooldown increased from 17 to 18");
    expect(axe).toContain("7.41a (previous patch): Base armor increased by 1");
    expect(axe).not.toContain("Black King Bar");

    expect(k.context("bkb ne zaman alınır")).toContain("ITEM Black King Bar (4050 gold: Ogre Axe): + 10 Strength.");
    expect(k.context("rosh ne zaman doğar")).toContain("ROSHAN (Liquipedia): FACTS: Roshan respawns 8 to 11 minutes after death.");
    expect(k.context("bu patch meta ne")).toContain("Highest Divine/Immortal win rates now: Axe 54.0%");
    const pro = k.context("tspirit bu turnuvada nasıl")!;
    expect(pro).toContain("Ongoing: DreamLeague S30 (Dec 02–Dec 13)");
    expect(pro).toContain("Team Spirit [TSpirit]: rating 1500, 10W 2L; players Yatoro");
    expect(pro).toContain("DreamLeague S30: FACTS:");

    // Plain chat, and Turkish words that look like hero nicknames, pull in nothing.
    expect(k.context("selam nasılsın")).toBeNull();
    expect(k.context("am bu ne ya")).toBeNull();
    expect(k.context("anti-mage farm")).toContain("HERO Anti-Mage");
  });

  it("never updates by itself; a normal update only rebuilds what changed", async () => {
    const idle = new FakeFetch();
    const quiet = kb(idle.fetch);
    quiet.k.start();
    await new Promise((r) => setTimeout(r, 10));
    expect(idle.calls).toEqual([]);

    const src = sources();
    const { k, digests } = kb(src.fetch);
    await k.refresh(true);
    const count = (prefix: string) => src.calls.filter((c) => c.url.toString().startsWith(prefix)).length;
    const before = { constants: count(`${OD}/constants/heroes`), stats: count(`${OD}/heroStats`), roshan: digests.filter((d) => d.includes('page "Roshan"')).length };
    await k.refresh();
    expect(count(`${OD}/constants/heroes`)).toBe(before.constants);
    expect(count(`${OD}/heroStats`)).toBe(before.stats + 1);
    expect(digests.filter((d) => d.includes('page "Roshan"')).length).toBe(before.roshan);
    expect(k.update()).toBe(true);
    expect(k.update()).toBe(false);
  });

  it("keeps facts learned from web searches and offers them to matching questions", () => {
    const { k } = kb(new FakeFetch().fetch);
    k.learn(["Team Falcons won BLAST SLAM IX", "  ", "team falcons won blast slam ix"]);
    expect(k.notes().map((n) => n.text)).toEqual(["Team Falcons won BLAST SLAM IX"]);
    expect(k.context("falcons kazandı mı?")).toContain("- Team Falcons won BLAST SLAM IX");
    const id = k.notes()[0]!.id;
    expect(k.removeNote(id)).toBe(true);
    expect(k.context("falcons kazandı mı?")).toBeNull();
  });

  it("keeps what it had when a source fails", async () => {
    const good = kb(sources().fetch);
    await good.k.refresh(true);
    const broken = new FakeFetch().on("GET", `${VALVE}/patchnoteslist`, () => new Response("down", { status: 503 }));
    const { k } = kb(broken.fetch);
    await k.refresh(true);
    expect(k.status().lastError).toMatch(/503/);
    expect(k.context("axe")).toBeNull();
  });

  it("turns Liquipedia's HTML into readable lines", () => {
    expect(htmlToText("<h2>Spawn<span class=\"mw-editsection\"><span>[edit]</span></span></h2><table><tr><td>Time</td><td>8:00&#160;min</td></tr></table><p>a &amp; b</p>")).toBe("Spawn\nTime | 8:00 min\na & b");
  });
});

describe("Dota knowledge in answers", () => {
  const keys = rsaKeys();
  let bots: CamelBot[] = [];
  afterEach(async () => {
    for (const b of bots) await b.stop();
    bots = [];
  });

  class EchoAi implements AiProvider {
    readonly name = "claude" as const;
    readonly paid = true;
    readonly reqs: Array<AiRequest<unknown>> = [];
    constructor(public out: Partial<BrainOutput>) {}
    available() {
      return true;
    }
    async generate<T>(req: AiRequest<T>) {
      this.reqs.push(req as AiRequest<unknown>);
      const full: BrainOutput = { reply: "tamam", actions: [], remember: [], nickname: null, hostile: false, learned: [], emote: null, ...this.out };
      return { data: req.schema.parse(full), model: "claude-opus-5-5", usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 1 } };
    }
  }

  it("adds the knowledge to the AI's input, lets it search, saves what it learned and charges the search", async () => {
    const ai = new EchoAi({ reply: "Falcons aldı.", learned: ["Team Falcons won BLAST SLAM IX (Nov 2026)"] });
    const fake = new FakeFetch()
      .on("GET", `${API}/public-key`, () => new Response(keys.publicPem))
      .on("POST", `${API}/chat`, () => json({ data: { is_sent: true, message_id: "s1" } }))
      .on("GET", `${API}/users`, () => json({ data: [] }));
    const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: fake.fetch, dbFile: ":memory:", aiProviders: [ai], chatGapMs: 0, obs: false });
    bots.push(bot);
    bot.tokens.save({ account: "streamer", userId: 1001, username: "mcvckaharamamm", accessToken: "AT", refreshToken: "RT", expiresAt: 9e15, scope: "" });
    bot.live.isLive = true;
    bot.knowledge.learn(["Team Falcons are the BLAST SLAM IX favourites"]);
    await bot.handleChat(chatMessage({ content: "camelbot blast slam kim kazandı, falcons mı?", message_id: "k1", senderId: 2002, senderName: "ali" }));
    const req = ai.reqs[0]!;
    expect(req.webSearch).toBe(true);
    expect(req.input).toContain("DOTA KNOWLEDGE");
    expect(req.input).toContain("- Team Falcons are the BLAST SLAM IX favourites");
    expect(bot.knowledge.notes().map((n) => n.text)).toContain("Team Falcons won BLAST SLAM IX (Nov 2026)");
    expect((bot.db.prepare("SELECT usd FROM ai_usage").get() as { usd: number }).usd).toBeCloseTo(0.01 + (100 * 4 + 20 * 20) / 1e6, 6);

    const update = vi.spyOn(bot.knowledge, "update").mockReturnValue(true);
    ai.out = { reply: "Güncelliyorum Kralım.", actions: [{ type: "update_dota", target: null, text: null, minutes: null, options: null }] };
    await bot.handleChat(chatMessage({ content: "camelbot dota bilgini güncelle", message_id: "k0", senderId: 1001, senderName: "mcvckaharamamm", badges: ["broadcaster"] }));
    expect(update).toHaveBeenCalledWith(false);
    update.mockRestore();
    ai.out = {};

    bot.settings.update("ai", { webSearch: false });
    await bot.handleChat(chatMessage({ content: "camelbot selam", message_id: "k2", senderId: 3003, senderName: "veli" }));
    expect(ai.reqs.at(-1)?.webSearch).toBe(false);
    expect(ai.reqs.at(-1)?.input).not.toContain("DOTA KNOWLEDGE");
  });
});
