import type { Logger } from "../logger.js";
import { KickApiError, type KickApi } from "./api.js";
import type { TokenStore } from "./tokens.js";

export const MAX_CHAT_GRAPHEMES = 500;
export const MAX_CHAT_BYTES = 2048;

const segmenter = new Intl.Segmenter("tr", { granularity: "grapheme" });
const encoder = new TextEncoder();

/**
 * Splits text into Kick-sized messages: at most 500 grapheme clusters and 2048 UTF-8 bytes each
 * (docs.kick.com/apis/chat). Prefers to break at whitespace.
 */
export function splitChatMessage(text: string, maxGraphemes = MAX_CHAT_GRAPHEMES, maxBytes = MAX_CHAT_BYTES): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const graphemes = Array.from(segmenter.segment(clean), (s) => s.segment);
  const chunks: string[] = [];
  let start = 0;
  while (start < graphemes.length) {
    let end = start;
    let bytes = 0;
    let lastSpace = -1;
    while (end < graphemes.length && end - start < maxGraphemes) {
      const g = graphemes[end] as string;
      const size = encoder.encode(g).length;
      if (bytes + size > maxBytes) break;
      if (g === " ") lastSpace = end;
      bytes += size;
      end++;
    }
    // Break at the last space if we stopped mid-word and a space exists in the back half.
    if (end < graphemes.length && lastSpace > start + (end - start) / 2) end = lastSpace;
    const chunk = graphemes.slice(start, end).join("").trim();
    if (chunk) chunks.push(chunk);
    start = end;
    while (start < graphemes.length && graphemes[start] === " ") start++;
  }
  return chunks;
}

/** The waits before the second and third try of a line that did not reach Kick. */
const RETRY_AFTER_MS = [2000, 8000];

/** No connection was made, or Kick is not serving: only then is sending the line again safe (never twice in chat). */
const NO_CONNECTION = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT"]);
export function neverArrived(err: unknown): boolean {
  if (err instanceof KickApiError) return err.status === 503;
  const cause = (err as { cause?: { code?: string; errors?: Array<{ code?: string }> } }).cause;
  const code = cause?.code ?? cause?.errors?.[0]?.code;
  return code !== undefined && NO_CONNECTION.has(code);
}

/** Kick answered that it did not post the line. Sending it again at once would only be refused again. */
export class NotPostedError extends Error {
  constructor() {
    super("Kick did not post the message");
  }
}

export interface SendOptions {
  replyToMessageId?: string;
}

/**
 * Posts to the streamer's chat, one message at a time with a small gap.
 * With a separate CamelBot account logged in it speaks as that account (type "user");
 * otherwise as the Kick app's own bot identity through the streamer token (type "bot").
 */
export class ChatSender {
  private queue: Promise<unknown> = Promise.resolve();
  private lastSentAt = 0;
  private readonly recentIds: string[] = [];
  /** Lines being posted, for an echo that comes before Kick's answer. */
  private posting: Array<{ text: string; at: number }> = [];

  constructor(
    private readonly api: KickApi,
    private readonly tokens: TokenStore,
    private readonly broadcasterUserId: () => number | undefined,
    private readonly log: Logger,
    private readonly minGapMs = 1100,
    private readonly now: () => number = Date.now,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** True for messages this sender posted recently (so CamelBot never answers itself). */
  isOwnMessage(messageId: string, content?: string): boolean {
    if (this.recentIds.includes(messageId)) return true;
    // Kick's echo can come before its answer to the post (no id yet): a line being posted right now is ours too.
    // Only without CamelBot's own account (with it, its user id tells), and only until Kick answers.
    const i = content === undefined || this.tokens.has("bot") ? -1 : this.posting.findIndex((p) => p.text === content.trim() && this.now() - p.at < 15_000);
    if (i < 0) return false;
    this.posting.splice(i, 1);
    return true;
  }

  send(text: string, opts: SendOptions = {}): Promise<string[]> {
    const parts = splitChatMessage(text);
    const job = this.queue.then(async () => {
      const ids: string[] = [];
      for (const [i, part] of parts.entries()) {
        const gap = this.lastSentAt + this.minGapMs - this.now();
        if (gap > 0) await this.wait(gap);
        const mark = { text: part.trim(), at: this.now() };
        this.posting.push(mark);
        if (this.posting.length > 20) this.posting.shift();
        const id = await this.postAgain(part, i === 0 ? opts.replyToMessageId : undefined).finally(() => {
          this.posting = this.posting.filter((p) => p !== mark);
        });
        this.lastSentAt = this.now();
        if (id) {
          ids.push(id);
          this.recentIds.push(id);
          if (this.recentIds.length > 200) this.recentIds.shift();
        }
      }
      return ids;
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** Posts as the streamer's own account: what the King types in the app. Not CamelBot's line, so commands in it run. */
  async sendAsStreamer(text: string, opts: SendOptions = {}): Promise<string | undefined> {
    const broadcaster = this.broadcasterUserId();
    if (!broadcaster) throw new Error("Sign in your streamer account first.");
    const parts = splitChatMessage(text);
    const content = parts[0];
    if (!content) throw new Error("Write something first.");
    if (parts.length > 1) throw new Error("Too long for one Kick message (500 characters): shorten it.");
    const res = await this.api.sendChat("streamer", {
      content,
      type: "user",
      broadcaster_user_id: broadcaster,
      ...(opts.replyToMessageId ? { reply_to_message_id: opts.replyToMessageId } : {}),
    });
    if (!res.is_sent) throw new Error("Kick did not post the message.");
    return res.message_id;
  }

  /** Posts a line; one that certainly did not reach Kick is tried twice more (a winner or a thank-you must not vanish). */
  private async postAgain(content: string, replyTo: string | undefined): Promise<string | undefined> {
    for (const pause of RETRY_AFTER_MS) {
      try {
        return await this.post(content, replyTo);
      } catch (err) {
        if (!neverArrived(err)) throw err;
        this.log.warn({ err: (err as Error).message, pause }, "chat line did not reach Kick, trying again");
        await this.wait(pause);
      }
    }
    return this.post(content, replyTo);
  }

  private async post(content: string, replyTo: string | undefined): Promise<string | undefined> {
    const reply = replyTo ? { reply_to_message_id: replyTo } : {};
    if (this.tokens.has("bot")) {
      const broadcaster = this.broadcasterUserId();
      if (!broadcaster) throw new Error("Streamer channel is unknown; log in the streamer account first.");
      const res = await this.api.sendChat("bot", { content, type: "user", broadcaster_user_id: broadcaster, ...reply });
      if (res.is_sent === false) throw new NotPostedError();
      return res.message_id;
    }
    const res = await this.api.sendChat("streamer", { content, type: "bot", ...reply });
    if (res.is_sent === false) throw new NotPostedError();
    return res.message_id;
  }
}
