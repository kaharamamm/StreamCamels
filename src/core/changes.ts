/**
 * "Something changed" signals for the panel, so open screens reload by themselves when chat, an order or kick.com
 * changes their data (the panel only re-reads; the data itself stays in each screen's own request).
 */
export type ChangeTopic = "commands" | "people" | "moderation" | "songs" | "rewards" | "voice" | "donations" | "sounds" | "lines" | "discord" | "events" | "stats" | "giveaway";

export class Changes {
  private readonly listeners = new Set<(topic: ChangeTopic) => void>();
  private readonly pending = new Map<ChangeTopic, NodeJS.Timeout>();

  constructor(private readonly debounceMs = 250) {}

  /** Bursts (a vote storm, ten strikes in a row) become one signal per topic. */
  emit(topic: ChangeTopic): void {
    if (this.pending.has(topic)) return;
    const t = setTimeout(() => {
      this.pending.delete(topic);
      for (const l of this.listeners) l(topic);
    }, this.debounceMs);
    t.unref();
    this.pending.set(topic, t);
  }

  subscribe(fn: (topic: ChangeTopic) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  stop(): void {
    for (const t of this.pending.values()) clearTimeout(t);
    this.pending.clear();
  }
}
