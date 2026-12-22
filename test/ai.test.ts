import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { BudgetGuard, costUsd } from "../src/ai/budget.js";
import { ClaudeProvider } from "../src/ai/claude.js";
import { GeminiProvider } from "../src/ai/gemini.js";
import { AiRouter } from "../src/ai/router.js";
import { AiRefusalError, NoAiAvailableError, type AiProvider, type AiRequest } from "../src/ai/types.js";
import { buildSystemPrompt } from "../src/brain/persona.js";
import { migrate, openDatabase } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { FakeFetch, json } from "./helpers.js";

const log = silentLogger();
const schema = z.object({ reply: z.string() });
const req: AiRequest<{ reply: string }> = { purpose: "chat", system: "sys", input: "hi", schema };

class FakeProvider implements AiProvider {
  calls = 0;
  constructor(
    readonly name: "claude" | "gemini",
    readonly paid: boolean,
    private readonly behave: () => unknown,
    private readonly up = true,
  ) {}
  available() {
    return this.up;
  }
  async generate<T>(r: AiRequest<T>) {
    this.calls++;
    const out = this.behave();
    if (out instanceof Error) throw out;
    return { data: r.schema.parse(out), model: this.paid ? "claude-haiku-5-5" : "gemini-test", usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 3000, cacheWriteTokens: 0 } };
  }
}

describe("costs and budget", () => {
  it("prices Haiku 5.5 and treats Gemini as free", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(costUsd("claude-haiku-5-5", usage, true)).toBeCloseTo(0.6);
    expect(costUsd("claude-opus-5-5", usage, true)).toBeCloseTo(24);
    expect(costUsd("gemini-test", usage, false)).toBe(0);
    expect(costUsd("unknown-model", usage, true)).toBeGreaterThan(24);
  });

  it("stops paid calls once today's spend reaches the limit", () => {
    const db = openDatabase(":memory:");
    const budget = new BudgetGuard(db, 0.01, "Europe/Istanbul", () => Date.parse("2026-12-02T20:00:00Z"));
    expect(budget.allowsPaid()).toBe(true);
    budget.record({ provider: "claude", model: "m", purpose: "chat", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, usd: 0.02 });
    expect(budget.spentToday()).toBeCloseTo(0.02);
    expect(budget.allowsPaid()).toBe(false);
  });

  it("has no daily limit unless one is set (the owner's choice)", () => {
    const db = openDatabase(":memory:");
    const budget = new BudgetGuard(db, undefined, "Europe/Istanbul");
    budget.record({ provider: "claude", model: "m", purpose: "chat", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, usd: 500 });
    expect(budget.allowsPaid()).toBe(true);
    expect(budget.limitUsd).toBeUndefined();
  });
});

describe("AiRouter", () => {
  function router(providers: AiProvider[], limit: number | undefined = 3) {
    const db = openDatabase(":memory:");
    const budget = new BudgetGuard(db, limit, "Europe/Istanbul");
    return { router: new AiRouter(providers, budget, log), budget };
  }

  it("uses Claude first and records the cost", async () => {
    const claude = new FakeProvider("claude", true, () => ({ reply: "selam" }));
    const gemini = new FakeProvider("gemini", false, () => ({ reply: "yedek" }));
    const { router: r, budget } = router([claude, gemini]);
    const res = await r.generate(req);
    expect(res).toMatchObject({ provider: "claude", data: { reply: "selam" } });
    expect(res.usd).toBeGreaterThan(0);
    expect(budget.spentToday()).toBeCloseTo(res.usd);
    expect(gemini.calls).toBe(0);
  });

  it("falls back to Gemini when Claude declines or fails", async () => {
    const claude = new FakeProvider("claude", true, () => new AiRefusalError("no"));
    const gemini = new FakeProvider("gemini", false, () => ({ reply: "yedek" }));
    const res = await router([claude, gemini]).router.generate(req);
    expect(res.provider).toBe("gemini");
    expect(res.usd).toBe(0);
  });

  it("skips Claude when the daily budget is used up", async () => {
    const claude = new FakeProvider("claude", true, () => ({ reply: "pahalı" }));
    const gemini = new FakeProvider("gemini", false, () => ({ reply: "bedava" }));
    const res = await router([claude, gemini], 0).router.generate(req);
    expect(res.data.reply).toBe("bedava");
    expect(claude.calls).toBe(0);
  });

  it("reports every failed attempt when nobody can answer", async () => {
    const claude = new FakeProvider("claude", true, () => new Error("boom"));
    const off = new FakeProvider("gemini", false, () => ({ reply: "x" }), false);
    await expect(router([claude, off]).router.generate(req)).rejects.toBeInstanceOf(NoAiAvailableError);
  });
});

describe("ClaudeProvider", () => {
  function fakeClient(result: unknown) {
    const parse = vi.fn(async (_p: unknown) => {
      if (result instanceof Error) throw result;
      return result;
    });
    return { client: { parse } as never, parse };
  }
  const okMessage = {
    stop_reason: "end_turn",
    content: [{ type: "text", text: '{"reply":"merhaba"}' }],
    model: "claude-haiku-5-5",
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 },
  };

  it("sends a cached system prompt, low effort and structured output; no server fallback on Haiku", async () => {
    const { client, parse } = fakeClient(okMessage);
    const p = new ClaudeProvider("key", "claude-haiku-5-5", log, Date.now, client);
    const res = await p.generate(req);
    expect(res.data).toEqual({ reply: "merhaba" });
    expect(res.usage.cacheReadTokens).toBe(900);
    const params = parse.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params.model).toBe("claude-haiku-5-5");
    expect(params.system).toEqual([{ type: "text", text: "sys", cache_control: { type: "ephemeral", ttl: "1h" } }]);
    expect((params.output_config as { effort: string }).effort).toBe("low");
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("fallbacks");
  });

  it("asks for Anthropic's server-side fallback on bigger models", async () => {
    const { client, parse } = fakeClient(okMessage);
    await new ClaudeProvider("key", "claude-sonnet-5-5", log, Date.now, client).generate(req);
    expect(parse.mock.calls[0]?.[0]).toMatchObject({ fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
  });

  it("turns a refusal into AiRefusalError", async () => {
    const { client } = fakeClient({ ...okMessage, stop_reason: "refusal", content: [], stop_details: { category: "cyber" } });
    await expect(new ClaudeProvider("key", "claude-haiku-5-5", log, Date.now, client).generate(req)).rejects.toBeInstanceOf(AiRefusalError);
  });

  it("asks Opus 5.6 and Sonnet 5.6 with the server fallback too, and knows their prices", async () => {
    for (const model of ["claude-opus-5-6", "claude-sonnet-5-6"]) {
      const { client, parse } = fakeClient(okMessage);
      await new ClaudeProvider("key", model, log, Date.now, client).generate(req);
      expect(parse.mock.calls[0]?.[0]).toMatchObject({ model, fallbacks: "default" });
    }
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(costUsd("claude-opus-5-6", usage, true)).toBeCloseTo(24);
    expect(costUsd("claude-sonnet-5-6", usage, true)).toBeCloseTo(12);
  });

  it("counts what a cut-off or refused answer cost, though Gemini answered in the end", async () => {
    const usage = { input_tokens: 10_000, output_tokens: 2_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const spentAfter = async (message: unknown) => {
      const budget = new BudgetGuard(openDatabase(":memory:"), undefined, "Europe/Istanbul");
      const claude = new ClaudeProvider("key", "claude-opus-5-5", log, Date.now, fakeClient(message).client);
      const gemini = new FakeProvider("gemini", false, () => ({ reply: "yedek" }));
      expect((await new AiRouter([claude, gemini], budget, log).generate(req)).provider).toBe("gemini");
      return budget.spentToday();
    };
    const base = { ...okMessage, model: "claude-opus-5-5", usage };
    expect(await spentAfter({ ...base, stop_reason: "max_tokens", content: [{ type: "text", text: '{"reply":"mer' }] })).toBeCloseTo(0.08);
    expect(await spentAfter({ ...base, stop_reason: "refusal", content: [], stop_details: { category: "cyber" } })).toBeCloseTo(0.08);
    // Refused before a word, in a category Anthropic does not bill.
    expect(await spentAfter({ ...base, usage: { ...usage, output_tokens: 0 }, stop_reason: "refusal", content: [], stop_details: { category: "cyber" } })).toBe(0);
  });

  it("reads the answer after a web search (words first, the JSON last)", async () => {
    const { client } = fakeClient({ ...okMessage, content: [{ type: "text", text: "Let me look." }, { type: "server_tool_use" }, { type: "text", text: '{"reply":"buldum"}' }] });
    expect((await new ClaudeProvider("key", "claude-opus-5-5", log, Date.now, client).generate({ ...req, webSearch: true })).data.reply).toBe("buldum");
  });

  it("answers with Opus 5.5 when the account may not use Opus 5.6, and asks for 5.6 again an hour later", async () => {
    let now = 1_000;
    let allowed = false;
    const asked: string[] = [];
    const refusal = () => new Anthropic.APIError(400, { error: { type: "invalid_request_error", message: "data retention" } }, "data retention", undefined);
    const client = {
      parse: async (p: { model: string }) => {
        asked.push(p.model);
        if (p.model === "claude-opus-5-6" && !allowed) throw refusal();
        return { ...okMessage, model: p.model };
      },
    };
    const claude = new ClaudeProvider("key", "claude-opus-5-6", log, () => now, client as never);
    expect((await claude.generate(req)).model).toBe("claude-opus-5-5");
    expect((await claude.generate(req)).model).toBe("claude-opus-5-5");
    expect(asked).toEqual(["claude-opus-5-6", "claude-opus-5-5", "claude-opus-5-5"]);
    allowed = true;
    now += 3_600_000;
    expect((await claude.generate(req)).model).toBe("claude-opus-5-6");
  });

  it("does not blame the model when the request itself is wrong, nor for a server error", async () => {
    const asked: string[] = [];
    let status = 400;
    const client = {
      parse: async (p: { model: string }) => {
        asked.push(p.model);
        throw new Anthropic.APIError(status, undefined, "no", undefined);
      },
    };
    const claude = new ClaudeProvider("key", "claude-opus-5-6", log, Date.now, client as never);
    await expect(claude.generate(req)).rejects.toThrow();
    await expect(claude.generate(req)).rejects.toThrow();
    expect(asked).toEqual(["claude-opus-5-6", "claude-opus-5-5", "claude-opus-5-6", "claude-opus-5-5"]);
    asked.length = 0;
    status = 529;
    await expect(claude.generate(req)).rejects.toThrow();
    expect(asked).toEqual(["claude-opus-5-6"]);
  });

  it("moves an install with the old default to Opus 5.6 and leaves another choice alone", () => {
    const after = (model: string) => {
      const db = new DatabaseSync(":memory:");
      migrate(db, 21);
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('ai', ?, 1)").run(JSON.stringify({ model, dailyLimitUsd: 2 }));
      migrate(db);
      return JSON.parse((db.prepare("SELECT value FROM settings WHERE key = 'ai'").get() as { value: string }).value) as unknown;
    };
    expect(after("claude-opus-5-5")).toEqual({ model: "claude-opus-5-6", dailyLimitUsd: 2 });
    expect(after("claude-haiku-5-5")).toEqual({ model: "claude-haiku-5-5", dailyLimitUsd: 2 });
  });

  it("pauses itself for an hour when credits run out", async () => {
    let now = 1_000;
    const err = new Anthropic.APIError(
      400,
      { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } },
      undefined,
      new Headers(),
    );
    const { client } = fakeClient(err);
    const p = new ClaudeProvider("key", "claude-haiku-5-5", log, () => now, client);
    await expect(p.generate(req)).rejects.toThrow(/credit/i);
    expect(p.available()).toBe(false);
    now += 61 * 60 * 1000;
    expect(p.available()).toBe(true);
  });

  it("is unavailable without a key", () => {
    expect(new ClaudeProvider(undefined, "claude-haiku-5-5", log).available()).toBe(false);
  });
});

describe("GeminiProvider", () => {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent";

  it("sends the key in a header (never the URL) and validates the JSON answer", async () => {
    const fake = new FakeFetch().on("POST", url, () =>
      json({ candidates: [{ content: { parts: [{ text: '```json\n{"reply":"yedekten selam"}\n```' }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5 } }),
    );
    const res = await new GeminiProvider("gkey", "gemini-test", fake.fetch).generate(req);
    expect(res.data.reply).toBe("yedekten selam");
    expect(fake.calls[0]?.headers.get("x-goog-api-key")).toBe("gkey");
    expect(fake.calls[0]?.url.search).toBe("");
  });

  it("rejects answers that don't match the schema", async () => {
    const fake = new FakeFetch().on("POST", url, () => json({ candidates: [{ content: { parts: [{ text: '{"wrong":1}' }] } }] }));
    await expect(new GeminiProvider("gkey", "gemini-test", fake.fetch).generate(req)).rejects.toThrow(/schema/);
  });
});

describe("persona", () => {
  it("carries the King's rules and stays the same between calls (cacheable)", () => {
    const p = buildSystemPrompt("CamelBot", "mcvckaharamamm");
    expect(p).toBe(buildSystemPrompt("CamelBot", "mcvckaharamamm"));
    for (const must of ["Jarvis", "snake-tongued", "family", "religion", "politics", "Atatürk", "Grok", "Never swear at or about the King", "Only ROLE \"king\" can give orders", "\"Kralım\"", "DOTA KNOWLEDGE"]) {
      expect(p).toContain(must);
    }
    expect(p.length).toBeGreaterThan(2000);
  });
});
