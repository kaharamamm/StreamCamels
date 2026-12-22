import type { Logger } from "../logger.js";

/**
 * Finds songs on YouTube without an API key: the public search page for names, the watch page for a video's length
 * and whether it may play here (embeddable, not live, not age-restricted). Both carry their data as JSON in the page
 * (ytInitialData / ytInitialPlayerResponse), read on 2 Dec 2026; if YouTube changes them, search stops finding songs
 * and links still work as long as the watch page parses.
 */

export interface VideoHit {
  id: string;
  title: string;
  author: string;
  /** 0 when YouTube gave no length (live streams, premieres). */
  seconds: number;
  live: boolean;
}

export interface VideoInfo extends VideoHit {
  /** YouTube says it can play (not private, removed or blocked here). */
  playable: boolean;
  /** The owner allows playing it on other sites (OBS's player is one). */
  embeddable: boolean;
  /** Not age-restricted. */
  familySafe: boolean;
  /** How many times it was watched, when YouTube says. */
  views?: number | null;
  /** Width / height of the picture (a Short is 0.5625), when YouTube says. */
  aspect?: number | null;
}

const HEADERS = {
  "accept-language": "tr-TR,tr;q=0.9,en;q=0.8",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  // Skips the cookie-consent page some regions get.
  cookie: "CONSENT=YES+1; SOCS=CAI",
};

/** The video id in a YouTube link (watch, youtu.be, shorts, music, embed), or null. */
export function videoIdFrom(text: string): string | null {
  const t = text.trim();
  const m =
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/|music\.youtube\.com\/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{11})/i.exec(t) ??
    (/^[A-Za-z0-9_-]{11}$/.test(t) && /[0-9_-]|[A-Z].*[a-z]|[a-z].*[A-Z]/.test(t) ? [t, t] : null);
  return m?.[1] ?? null;
}

/** A link that is not one YouTube video: a playlist, a channel, a clip, Spotify or any other site. */
export function otherLink(text: string): boolean {
  return /https?:\/\/\S|\bwww\.\S|\bspotify:\w+:|\b(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|spotify\.com|spotify\.link|soundcloud\.com|apple\.com|deezer\.com|tidal\.com|kick\.com|twitch\.tv|tiktok\.com)\/\S/i.test(text) && videoIdFrom(text) === null;
}

/** The playlist id in a YouTube link (…?list=PL…, also on a watch link), or a bare playlist id; null otherwise. */
export function playlistIdFrom(text: string): string | null {
  const t = text.trim();
  const m = /(?:youtube\.com|youtu\.be)\/[^\s]*[?&]list=([A-Za-z0-9_-]{10,64})/i.exec(t) ?? (/^(?:PL|OL|UU|FL)[A-Za-z0-9_-]{10,62}$/.test(t) ? [t, t] : null);
  return m?.[1] ?? null;
}

/** How long YouTube may take to send a page: a request (and its channel points) must not hang on it. */
const PAGE_MS = 12_000;

export interface PlaylistPage {
  id: string;
  title: string;
  /** The first 100 videos (what the public page shows); deleted, private and live ones left out. */
  videos: VideoHit[];
}

/** "4:02" → 242, "1:02:03" → 3723. */
export function parseLength(text: string | undefined): number {
  if (!text) return 0;
  const parts = text.trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function extractJson(html: string, name: string): unknown {
  const start = html.indexOf(`${name} = {`);
  if (start < 0) return null;
  // Walk to the matching closing brace (strings may contain braces).
  const i = html.indexOf("{", start);
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = i; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(i, j + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export class YouTube {
  constructor(
    private readonly fetchImpl: typeof fetch,
    private readonly log: Logger,
  ) {}

  private page(url: string): Promise<Response> {
    // The limit covers reading the page too.
    return this.fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(PAGE_MS) });
  }

  /** Videos for a song name, best match first (live streams included, marked). */
  async search(query: string, limit = 5): Promise<VideoHit[]> {
    // sp=EgIQAQ%3D%3D = videos only.
    const res = await this.page(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D`);
    if (!res.ok) throw new Error(`YouTube search answered ${res.status}`);
    const data = extractJson(await res.text(), "ytInitialData");
    const out: VideoHit[] = [];
    const walk = (o: unknown): void => {
      if (!o || typeof o !== "object" || out.length >= limit) return;
      const v = (o as { videoRenderer?: Record<string, unknown> }).videoRenderer;
      if (v && typeof v.videoId === "string") {
        const runs = (x: unknown) => ((x as { runs?: Array<{ text?: string }> } | undefined)?.runs ?? []).map((r) => r.text ?? "").join("");
        const lengthText = (v.lengthText as { simpleText?: string } | undefined)?.simpleText;
        out.push({
          id: v.videoId,
          title: runs(v.title),
          author: runs(v.ownerText) || runs(v.longBylineText),
          seconds: parseLength(lengthText),
          live: !lengthText || /BADGE_STYLE_TYPE_LIVE_NOW|"LIVE"/.test(JSON.stringify(v.badges ?? [])),
        });
        return;
      }
      for (const k of Object.keys(o)) walk((o as Record<string, unknown>)[k]);
    };
    walk(data);
    if (!data) this.log.warn("YouTube search page had no ytInitialData");
    return out;
  }

  /**
   * A playlist's name and songs from its public page (no key): the first 100 only, as more would need YouTube's
   * internal "load more" call, which CamelBot does not use (owner's playlists, 6 Dec 2026). Null when YouTube shows
   * no such playlist (private, deleted or a wrong id). The page lists videos as lockupViewModel (2026) or, in the
   * older layout, playlistVideoRenderer.
   */
  async playlist(listId: string): Promise<PlaylistPage | null> {
    const res = await this.page(`https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`);
    if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
    const data = extractJson(await res.text(), "ytInitialData") as { metadata?: { playlistMetadataRenderer?: { title?: string } } } | null;
    if (!data) return null;
    const text = (x: unknown) => ((x as { runs?: Array<{ text?: string }>; simpleText?: string } | undefined)?.runs ?? []).map((r) => r.text ?? "").join("") || ((x as { simpleText?: string } | undefined)?.simpleText ?? "");
    const videos: VideoHit[] = [];
    const seen = new Set<string>();
    const add = (v: VideoHit) => {
      if (seen.has(v.id) || !v.seconds || /^\[(private|deleted) video\]$/i.test(v.title)) return;
      seen.add(v.id);
      videos.push(v);
    };
    const walk = (o: unknown): void => {
      if (!o || typeof o !== "object") return;
      const l = (o as { lockupViewModel?: Record<string, unknown> }).lockupViewModel;
      if (l) {
        if (l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && typeof l.contentId === "string") {
          const md = (l.metadata as { lockupMetadataViewModel?: { title?: { content?: string }; metadata?: { contentMetadataViewModel?: { metadataRows?: Array<{ metadataParts?: Array<{ text?: { content?: string } }> }> } } } } | undefined)?.lockupMetadataViewModel;
          const badge = /"text":"(\d{1,2}:\d\d(?::\d\d)?)"/.exec(JSON.stringify(l.contentImage ?? {}))?.[1];
          add({ id: l.contentId, title: md?.title?.content ?? "?", author: md?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content ?? "", seconds: parseLength(badge), live: !badge });
        }
        return;
      }
      const v = (o as { playlistVideoRenderer?: Record<string, unknown> }).playlistVideoRenderer;
      if (v) {
        if (typeof v.videoId === "string" && v.isPlayable !== false) add({ id: v.videoId, title: text(v.title), author: text(v.shortBylineText), seconds: Number(v.lengthSeconds ?? 0) || 0, live: !v.lengthSeconds });
        return;
      }
      for (const k of Object.keys(o)) walk((o as Record<string, unknown>)[k]);
    };
    walk(data);
    const title = data.metadata?.playlistMetadataRenderer?.title;
    if (!title && !videos.length) return null;
    return { id: listId, title: title || "YouTube playlist", videos: videos.slice(0, 100) };
  }

  /** Everything needed to decide whether a video may be queued, or null when YouTube does not know it. */
  async info(id: string): Promise<VideoInfo | null> {
    const res = await this.page(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
    const p = extractJson(await res.text(), "ytInitialPlayerResponse") as {
      videoDetails?: { videoId?: string; title?: string; author?: string; lengthSeconds?: string; isLiveContent?: boolean; isLive?: boolean; viewCount?: string };
      playabilityStatus?: { status?: string; playableInEmbed?: boolean };
      microformat?: { playerMicroformatRenderer?: { isFamilySafe?: boolean; liveBroadcastDetails?: { isLiveNow?: boolean } } };
      streamingData?: { formats?: Array<{ width?: number; height?: number }>; adaptiveFormats?: Array<{ width?: number; height?: number }> };
    } | null;
    const d = p?.videoDetails;
    if (!d?.videoId) return null;
    const mf = p?.microformat?.playerMicroformatRenderer;
    const size = [...(p?.streamingData?.formats ?? []), ...(p?.streamingData?.adaptiveFormats ?? [])].find((f) => f.width && f.height);
    return {
      id: d.videoId,
      title: d.title ?? "?",
      author: d.author ?? "",
      seconds: Number(d.lengthSeconds ?? 0) || 0,
      live: Boolean(d.isLive || mf?.liveBroadcastDetails?.isLiveNow || (d.isLiveContent && !Number(d.lengthSeconds))),
      playable: p?.playabilityStatus?.status === "OK",
      embeddable: p?.playabilityStatus?.playableInEmbed !== false,
      familySafe: mf?.isFamilySafe !== false,
      views: d.viewCount && /^\d+$/.test(d.viewCount) ? Number(d.viewCount) : null,
      aspect: size ? size.width! / size.height! : null,
    };
  }
}
