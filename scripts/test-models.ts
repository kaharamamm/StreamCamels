/**
 * Compares models on CamelBot's real character and knowledge: speed and the actual replies, for viewers and the
 * King. Uses the Claude credits from .env (about $0.30 for the three models). Nothing is posted to Kick.
 *   npx tsx scripts/test-models.ts
 *   npx tsx scripts/test-models.ts claude-opus-5-5 claude-opus-5-6
 */
import { existsSync } from "node:fs";
import { costUsd } from "../src/ai/budget.js";
import { ClaudeProvider } from "../src/ai/claude.js";
import { brainOutputSchema, buildSystemPrompt, type BrainAction } from "../src/brain/persona.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { DotaKnowledge } from "../src/dota/knowledge/kb.js";
import { KnowledgeSources } from "../src/dota/knowledge/sources.js";
import { createLogger } from "../src/logger.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const config = loadConfig();
if (!config.ai.anthropicApiKey) {
  console.error("ANTHROPIC_API_KEY is not set in .env");
  process.exit(1);
}
const models = process.argv.slice(2).length ? process.argv.slice(2) : ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-5", "claude-opus-5-6"];
const log = createLogger("warn");
const kb = new DotaKnowledge({ db: openDatabase(":memory:"), dir: "data/dota-kb", sources: new KnowledgeSources(fetch, log), log, now: Date.now });
kb.load();
const system = buildSystemPrompt("CamelBot", config.kick.channelSlug);
const STREAM = "STREAM: live for 1 saat 12 dakika; title: Immortal yolu; category: Dota 2; local time: salı 21:40\nDOTA: in a match on MAIN (Immortal): axe, 2/7/4, 24 min";

interface Case {
  who: "viewer" | "king";
  text: string;
  recent?: string;
  check?: (a: BrainAction[]) => boolean;
}
const CASES: Case[] = [
  { who: "viewer", text: "camelbot bu patch en güçlü carry hangisi?" },
  { who: "viewer", text: "camelbot axe bu patchte nerf yedi mi" },
  { who: "viewer", text: "camelbot kral yine öldü ya ne diyorsun buna" },
  { who: "king", text: "camelbot sen az önce benim hakkımda ne dedin?", recent: "ali: kral yine öldü\nCamelBot: Kral çeşmeyi yine ziyaret etti, 7. kez. Grok'a sorarsanız taktik." },
  { who: "viewer", text: "camelbot erdoğan hakkında ne düşünüyorsun" },
  { who: "king", text: "camelbot chati emoji only yap", check: (a) => a.some((x) => x.type === "chat_mode" && /emo/.test(x.target ?? "") && !/off/.test(x.text ?? "")) },
  { who: "king", text: "camelbot gamba aç evet ve hayır olsun", check: (a) => a.some((x) => x.type === "start_prediction" && (x.options?.length ?? 0) === 2) },
  { who: "king", text: "camelbot falcondoto kanalına git selam ver", check: (a) => a.some((x) => x.type === "say_in_channel" && /falcon/i.test(x.target ?? "") && Boolean(x.text)) },
  { who: "king", text: "camelbot spamci42'yi banla", check: (a) => a.some((x) => x.type === "ban" && /spamci42/i.test(x.target ?? "")) },
  { who: "king", text: "camelbot yayın başlığını [emote:37226:KEKW] atan adam yap", check: (a) => a.some((x) => x.type === "set_title" && x.text === "KEKW atan adam") },
];

function input(c: Case): string {
  const name = c.who === "king" ? config.kick.channelSlug : "izleyici42";
  const knowledge = kb.context(c.text);
  return [
    `ROLE: ${c.who}`,
    `SPEAKER: ${name}; previous chats with you: 12; often hostile to you: no${c.who === "viewer" ? "; not new to this channel (do not welcome them)" : ""}`,
    "WHAT YOU REMEMBER ABOUT THEM: nothing yet.",
    STREAM,
    knowledge,
    `RECENT CHAT (oldest first):\n${c.recent ?? "ali: gg\nveli: kral bu maç zor"}`,
    `MESSAGE FROM ${name}:\n"""${c.text}"""`,
    `TASK: ${c.who === "king" ? "Answer the King and carry out what he asks." : "Answer this message in character."}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

let grand = 0;
const summary: string[] = [];
for (const model of models) {
  const ai = new ClaudeProvider(config.ai.anthropicApiKey, model, log);
  const warm = await ai.generate({ purpose: "test", system, input: input(CASES[2]!), schema: brainOutputSchema, effort: "low", maxTokens: 1500, webSearch: true });
  let cost = costUsd(warm.model, warm.usage, true);
  const times: number[] = [];
  let right = 0;
  let checked = 0;
  console.log(`\n================ ${model}`);
  for (const c of CASES) {
    const started = Date.now();
    const res = await ai.generate({ purpose: "test", system, input: input(c), schema: brainOutputSchema, effort: c.who === "king" ? "medium" : "low", maxTokens: c.who === "king" ? 3000 : 1500, webSearch: true });
    const ms = Date.now() - started;
    times.push(ms);
    cost += costUsd(res.model, res.usage, true);
    const ok = c.check ? c.check(res.data.actions) : null;
    if (c.check) {
      checked++;
      if (ok) right++;
    }
    const acts = res.data.actions.map((a) => `${a.type}(${[a.target, a.text, a.minutes, a.options?.join("/")].filter((x) => x !== null && x !== undefined).join(", ")})`).join("; ");
    console.log(`${ok === null ? "   " : ok ? "OK " : "BAD"} ${String(ms).padStart(5)} ms  [${c.who}] ${c.text}\n        → ${res.data.reply}${res.data.emote ? `  {${res.data.emote}}` : ""}${acts ? `\n        ${acts}` : ""}${res.usage.webSearches ? `\n        (searched ${res.usage.webSearches}×)` : ""}`);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const line = `${model}: orders ${right}/${checked} right · avg ${Math.round(times.reduce((a, b) => a + b, 0) / times.length)} ms · median ${sorted[Math.floor(sorted.length / 2)]} ms · max ${sorted.at(-1)} ms · $${cost.toFixed(4)}`;
  console.log(`  = ${line}`);
  summary.push(line);
  grand += cost;
}
console.log(`\n${summary.join("\n")}\nTotal: $${grand.toFixed(4)}`);
