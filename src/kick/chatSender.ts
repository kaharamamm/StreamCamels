import type { Logger } from "../logger.js";
import type { KickApi } from "./api.js";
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
  isOwnMessage(messageId: string): boolean {
    return this.recentIds.includes(messageId);
  }

  send(text: string, opts: SendOptions = {}): Promise<string[]> {
    const parts = splitChatMessage(text);
    const job = this.queue.then(async () => {
      const ids: string[] = [];
      for (const [i, part] of parts.entries()) {
        const gap = this.lastSentAt + this.minGapMs - this.now();
        if (gap > 0) await this.wait(gap);
        const id = await this.post(part, i === 0 ? opts.replyToMessageId : undefined);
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
    const content = splitChatMessage(text)[0];
    if (!content) throw new Error("Write something first.");
    const res = await this.api.sendChat("streamer", {
      content,
      type: "user",
      broadcaster_user_id: broadcaster,
      ...(opts.replyToMessageId ? { reply_to_message_id: opts.replyToMessageId } : {}),
    });
    if (!res.is_sent) throw new Error("Kick did not post the message.");
    return res.message_id;
  }

  private async post(content: string, replyTo: string | undefined): Promise<string | undefined> {
    const reply = replyTo ? { reply_to_message_id: replyTo } : {};
    if (this.tokens.has("bot")) {
      const broadcaster = this.broadcasterUserId();
      if (!broadcaster) throw new Error("Streamer channel is unknown; log in the streamer account first.");
      const res = await this.api.sendChat("bot", { content, type: "user", broadcaster_user_id: broadcaster, ...reply });
      return res.message_id;
    }
    const res = await this.api.sendChat("streamer", { content, type: "bot", ...reply });
    if (!res.is_sent) this.log.warn({ content }, "Kick reported the chat message as not sent");
    return res.message_id;
  }
}
