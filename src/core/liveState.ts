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
  /** When Kick's last stream start/end event came: its channel answer can lag behind it for a few minutes. */
  private statusAt = -Infinity;
  /** When Kick sent the last start/end event applied: a late retry of an older one is not applied after it. */
  private statusSentAt = -Infinity;

  constructor(
    private readonly api: KickApi,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  onEvent(e: KickEventEnvelope): void {
    if (e.type === "livestream.status.updated") {
      const sent = Date.parse(e.timestamp);
      if (Number.isFinite(sent)) {
        if (sent < this.statusSentAt) {
          this.log.info({ messageId: e.messageId }, "an older stream start/end event came late; ignored");
          return;
        }
        this.statusSentAt = sent;
      }
      const p = e.payload as StatusPayload;
      const was = this.isLive;
      if (Boolean(p.is_live) && !was) this.peak = 0;
      this.isLive = Boolean(p.is_live);
      this.statusAt = this.now();
      if (!this.isLive) this.viewers = 0;
      if (p.title) this.title = p.title;
      this.startedAt = this.isLive ? (time(p.started_at) ?? (was ? this.startedAt : undefined) ?? this.now()) : undefined;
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
      this.title = ch.stream_title ?? this.title;
      this.category = ch.category?.name ?? this.category;
      // Within 3 minutes of Kick's start/end event its channel answer may still say the opposite: the event wins, so
      // AI replies, timers and the goal bar do not switch off (or on) for those minutes.
      if (live !== this.isLive && this.now() - this.statusAt < 3 * 60_000) {
        this.changed();
        return true;
      }
      const was = this.isLive;
      if (live && !was) this.peak = 0;
      this.isLive = live;
      this.viewers = live ? (ch.stream?.viewer_count ?? this.viewers) : 0;
      this.peak = Math.max(this.peak, this.viewers);
      this.startedAt = live ? (time(ch.stream?.start_time) ?? (was ? this.startedAt : undefined) ?? this.now()) : undefined;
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

/** A time from Kick (ISO text), or undefined when it is missing or unreadable. */
function time(text: string | null | undefined): number | undefined {
  const at = text ? Date.parse(text) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

export function formatDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? t("time.hm", { h, m }) : t("time.m", { m });
}
