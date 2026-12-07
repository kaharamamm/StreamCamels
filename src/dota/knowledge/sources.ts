import type { Logger } from "../../logger.js";

export const OPENDOTA = "https://api.opendota.com/api";
export const VALVE = "https://www.dota2.com/datafeed";
export const LIQUIPEDIA = "https://liquipedia.net/dota2/api.php";
/** Liquipedia asks bots to name themselves and give a contact; the owner chose his Kick channel. */
/** Liquipedia asks every API client for a name and a contact page. */
export const LIQUIPEDIA_AGENT = "StreamCamels (+https://github.com/kaharamamm/StreamCamels)";

/** HTML (Liquipedia's rendered page) to readable text: table cells joined, tags and empty lines gone. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|sup)[\s\S]*?<\/\1>/gi, "")
    .replace(/<span class="mw-editsection[\s\S]*?<\/span>\s*<\/span>/gi, "")
    .replace(/<\/(p|div|li|tr|h[1-6]|table|dd|dt)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&#160;|&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\[edit\]/g, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").replace(/^[\s|]+|[\s|]+$/g, ""))
    .filter((l) => l.length > 0)
    .join("\n");
}

/** Patch-note text without Valve's HTML spans. */
export function plain(note: string): string {
  return note.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Fetches for the knowledge base. Liquipedia is called at most once every 2.5 s, and its expensive "parse" call at
 * most once every 31 s, as its API terms ask.
 */
export class KnowledgeSources {
  private liquipediaAt = 0;
  private parseAt = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly fetchImpl: typeof fetch,
    private readonly log: Logger,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private readonly now: () => number = Date.now,
  ) {}

  async json<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
    const res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return (await res.json()) as T;
  }

  opendota<T>(path: string): Promise<T> {
    return this.json<T>(`${OPENDOTA}${path}`);
  }

  valve<T>(path: string): Promise<T> {
    return this.json<T>(`${VALVE}${path}${path.includes("?") ? "&" : "?"}language=english`);
  }

  /** One Liquipedia call at a time, spaced out. */
  private liquipedia<T>(params: Record<string, string>, parse: boolean): Promise<T> {
    const run = async (): Promise<T> => {
      const gap = Math.max(this.liquipediaAt + 2500 - this.now(), parse ? this.parseAt + 31_000 - this.now() : 0);
      if (gap > 0) await this.wait(gap);
      this.liquipediaAt = this.now();
      if (parse) this.parseAt = this.now();
      const qs = new URLSearchParams({ format: "json", formatversion: "2", ...params });
      return this.json<T>(`${LIQUIPEDIA}?${qs.toString()}`, { "User-Agent": LIQUIPEDIA_AGENT, "Accept-Encoding": "gzip" });
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** A Liquipedia page as rendered text (templates expanded), or null if it does not exist. */
  async liquipediaPage(title: string): Promise<string | null> {
    const r = await this.liquipedia<{ parse?: { text?: string }; error?: { code?: string } }>({ action: "parse", page: title, prop: "text", disabletoc: "1", redirects: "1" }, true);
    if (r.error) {
      if (r.error.code !== "missingtitle") this.log.warn({ page: title, error: r.error.code }, "Liquipedia page not read");
      return null;
    }
    return r.parse?.text ? htmlToText(r.parse.text) : null;
  }
}
