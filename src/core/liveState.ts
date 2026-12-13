import { t } from "../i18n/i18n.js";
import type { Logger } from "../logger.js";
import type { KickApi } from "../kick/api.js";
import type { KickEventEnvelope } from "../kick/types.js";

interface StatusPayload {
  is_live?: boolean;
  title?: string;
  started_at?: string | null;
}

interface MetadataPayload {
  metadata?: { title?: string; category?: { name?: string } };
}

/** Is the stream live, with what title and category. Updated from webhooks and refreshed from the API. */
export class LiveState {
  isLive = false;
  title = "";
  category = "";
  startedAt: number | undefined;
  /** Viewers right now and the peak of this stream (from Kick's channel info, refreshed every minute). */
  viewers = 0;
  peak = 0;
  private readonly listeners = new Set<(s: LiveState) => void>();

  constructor(
    private readonly api: KickApi,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  onEvent(e: KickEventEnvelope): void {
    if (e.type === "livestream.status.updated") {
      const p = e.payload as StatusPayload;
      if (Boolean(p.is_live) && !this.isLive) this.peak = 0;
      this.isLive = Boolean(p.is_live);
      if (!this.isLive) this.viewers = 0;
      if (p.title) this.title = p.title;
      this.startedAt = this.isLive && p.started_at ? Date.parse(p.started_at) : undefined;
      this.log.info({ live: this.isLive, title: this.title }, "stream status changed");
    } else if (e.type === "livestream.metadata.updated") {
      const m = (e.payload as MetadataPayload).metadata;
      if (m?.title) this.title = m.title;
      if (m?.category?.name) this.category = m.category.name;
    }
    this.changed();
  }

  /** True when Kick answered. */
  async refresh(): Promise<boolean> {
    try {
      const ch = await this.api.myChannel();
      if (!ch) return false;
      const live = Boolean(ch.stream?.is_live);
      if (live && !this.isLive) this.peak = 0;
      this.isLive = live;
      this.viewers = live ? (ch.stream?.viewer_count ?? this.viewers) : 0;
      this.peak = Math.max(this.peak, this.viewers);
      this.title = ch.stream_title ?? this.title;
      this.category = ch.category?.name ?? this.category;
      this.startedAt = this.isLive && ch.stream?.start_time ? Date.parse(ch.stream.start_time) : undefined;
      this.changed();
      return true;
    } catch (err) {
      this.log.warn({ err }, "could not refresh stream status");
      return false;
    }
  }

  subscribe(listener: (s: LiveState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Plain data for the panel. */
  view(): { isLive: boolean; title: string; category: string; startedAt: number | null; viewers: number; peak: number } {
    return { isLive: this.isLive, title: this.title, category: this.category, startedAt: this.startedAt ?? null, viewers: this.viewers, peak: this.peak };
  }

  private changed(): void {
    for (const l of this.listeners) l(this);
  }

  uptimeMs(): number | undefined {
    return this.isLive && this.startedAt && Number.isFinite(this.startedAt) ? Math.max(0, this.now() - this.startedAt) : undefined;
  }
}

export function formatDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? t("time.hm", { h, m }) : t("time.m", { m });
}
