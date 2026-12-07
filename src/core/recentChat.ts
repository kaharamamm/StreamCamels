export interface ChatLine {
  at: number;
  userId: number;
  username: string;
  content: string;
  /** Written by CamelBot. */
  bot: boolean;
}

/** Short in-memory history of the chat, for AI context, spam checks and timers. */
export class RecentChat {
  private readonly lines: ChatLine[] = [];

  constructor(private readonly max = 300) {}

  push(line: ChatLine): void {
    this.lines.push(line);
    if (this.lines.length > this.max) this.lines.shift();
  }

  last(n: number): ChatLine[] {
    return this.lines.slice(-n);
  }

  /** Messages from viewers (not CamelBot) since a time. */
  viewerLinesSince(at: number): number {
    let count = 0;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i] as ChatLine;
      if (l.at < at) break;
      if (!l.bot) count++;
    }
    return count;
  }

  /** One user's messages within the last `windowMs`. */
  fromUserSince(userId: number, since: number): ChatLine[] {
    return this.lines.filter((l) => l.userId === userId && l.at >= since);
  }
}
