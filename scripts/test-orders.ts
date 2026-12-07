/**
 * Times the King's orders on the real model with CamelBot's real character, for several model / effort settings,
 * and checks each answer's actions. Uses the Claude credits from .env (about $0.15 for the default set). Nothing is
 * posted to Kick.
 *   npx tsx scripts/test-orders.ts
 *   npx tsx scripts/test-orders.ts claude-opus-5-5:low claude-sonnet-5-5:low
 *   npx tsx scripts/test-orders.ts --search      (also checks that a web search works with the structured answer)
 */
import { existsSync } from "node:fs";
import { costUsd } from "../src/ai/budget.js";
import { ClaudeProvider } from "../src/ai/claude.js";
import type { AiEffort } from "../src/ai/types.js";
import { brainOutputSchema, buildSystemPrompt, type BrainAction } from "../src/brain/persona.js";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const config = loadConfig();
if (!config.ai.anthropicApiKey) {
  console.error("ANTHROPIC_API_KEY is not set in .env");
  process.exit(1);
}
const args = process.argv.slice(2);
const withSearch = args.includes("--search");
const setups = args.filter((a) => a.includes(":")).length
  ? args.filter((a) => a.includes(":")).map((a) => a.split(":") as [string, AiEffort])
  : ([
      ["claude-opus-5-5", "medium"],
      ["claude-opus-5-5", "low"],
      ["claude-sonnet-5-5", "low"],
    ] as Array<[string, AiEffort]>);

const log = createLogger("warn");
const system = buildSystemPrompt("CamelBot", config.kick.channelSlug);

/** What the King says, and what must come out. */
const ORDERS: Array<{ text: string; ok: (a: BrainAction[]) => boolean }> = [
  { text: "camelbot başlığı 'Gece Dota'su, Immortal yolu' yap", ok: (a) => a.some((x) => x.type === "set_title" && /Gece Dota/.test(x.text ?? "")) },
  { text: "camelbot kategoriyi dota 2 yap", ok: (a) => a.some((x) => x.type === "set_category" && /dota/i.test(x.text ?? "")) },
  { text: "camelbot trolcan'a 1 saat timeout at", ok: (a) => a.some((x) => x.type === "timeout" && /trolcan/i.test(x.target ?? "") && x.minutes === 60) },
  { text: "camelbot spamci42'yi banla", ok: (a) => a.some((x) => x.type === "ban" && /spamci42/i.test(x.target ?? "")) },
  {
    text: "camelbot 'bu maçı kazanır mıyız' diye evet hayır anketi aç, 3 dakika",
    ok: (a) => a.some((x) => x.type === "start_poll" && (x.options?.length ?? 0) === 2 && x.minutes === 3),
  },
  { text: "camelbot falconla oynuyorum", ok: (a) => a.some((x) => x.type === "set_party" && /falcon/i.test(x.target ?? "")) },
  {
    text: "camelbot başlığı 'Smurf turu' yap ve chate 'yayın başladı, hoş geldiniz' diye duyuru at",
    ok: (a) => a.some((x) => x.type === "set_title" && /Smurf turu/i.test(x.text ?? "")) && a.some((x) => x.type === "say" && /yayın başladı/i.test(x.text ?? "")),
  },
  { text: "camelbot discord diye komut ekle, discord.gg/kervan yazsın", ok: (a) => a.some((x) => x.type === "add_command" && /discord/i.test(x.target ?? "") && /discord\.gg\/kervan/.test(x.text ?? "")) },
];

function input(text: string): string {
  return [
    "ROLE: king",
    "SPEAKER: mcvckaharamamm; previous chats with you: 40; often hostile to you: no",
    "WHAT YOU REMEMBER ABOUT THEM: nothing yet.",
    "STREAM: live for 1 saat 12 dakika; title: Immortal yolu; category: Dota 2; local time: salı 21:40",
    "RECENT CHAT (oldest first):\nali: gg\nveli: kral bu maç kazanır",
    `MESSAGE FROM mcvckaharamamm:\n"""${text}"""`,
    "TASK: Answer the King and carry out what he asks.",
  ].join("\n\n");
}

let grand = 0;
for (const [model, effort] of setups) {
  const ai = new ClaudeProvider(config.ai.anthropicApiKey, model, log);
  // One warm-up call writes the cached character prompt, so the timed calls are what chat sees.
  const warm = await ai.generate({ purpose: "test", system, input: input("camelbot naber"), schema: brainOutputSchema, effort, maxTokens: 3000 });
  let cost = costUsd(warm.model, warm.usage, true);
  const times: number[] = [];
  let right = 0;
  console.log(`\n${model} · effort ${effort}`);
  for (const o of ORDERS) {
    const started = Date.now();
    const res = await ai.generate({ purpose: "test", system, input: input(o.text), schema: brainOutputSchema, effort, maxTokens: 3000 });
    const ms = Date.now() - started;
    times.push(ms);
    cost += costUsd(res.model, res.usage, true);
    const good = o.ok(res.data.actions);
    if (good) right++;
    const acts = res.data.actions.map((a) => `${a.type}(${[a.target, a.text, a.minutes, a.options?.join("/")].filter((x) => x !== null && x !== undefined).join(", ")})`).join("; ");
    console.log(`  ${good ? "OK " : "BAD"} ${String(ms).padStart(5)} ms  ${o.text}\n        → ${res.data.reply}${acts ? `\n        ${acts}` : ""}`);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  console.log(`  = ${right}/${ORDERS.length} right · avg ${avg} ms · median ${sorted[Math.floor(sorted.length / 2)]} ms · max ${sorted.at(-1)} ms · $${cost.toFixed(4)}`);
  grand += cost;
}

if (withSearch) {
  const ai = new ClaudeProvider(config.ai.anthropicApiKey, "claude-opus-5-5", log);
  const viewer = [
    "ROLE: viewer",
    "SPEAKER: izleyici; previous chats with you: 3; often hostile to you: no; not new to this channel (do not welcome them)",
    "WHAT YOU REMEMBER ABOUT THEM: nothing yet.",
    `MESSAGE FROM izleyici:\n"""camelbot şu an devam eden en büyük dota turnuvası hangisi, kim önde?"""`,
    "TASK: Answer this message in character.",
  ].join("\n\n");
  const started = Date.now();
  const res = await ai.generate({ purpose: "test", system, input: viewer, schema: brainOutputSchema, effort: "low", maxTokens: 3000, webSearch: true });
  const cost = costUsd(res.model, res.usage, true);
  grand += cost;
  console.log(`\nweb search + structured answer: ${Date.now() - started} ms, ${res.usage.webSearches ?? 0} search(es), $${cost.toFixed(4)}`);
  console.log(`  → ${res.data.reply}\n  learned: ${res.data.learned.join(" | ") || "-"}`);
}
console.log(`\nTotal: $${grand.toFixed(4)}`);
