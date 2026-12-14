import { t } from "../i18n/i18n.js";
import type { ActivityLog } from "../core/activity.js";
import { foldTr } from "../core/text.js";
import type { Database } from "../db/database.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { type SpokenLanguage, spokenLanguage } from "./language.js";

/**
 * CamelBot's voice: its own default and a menu viewers can switch it to with channel points, KICKs, a BynoGame
 * donation or a sub (owner's design, 3 Dec 2026). A switched voice holds for a few minutes; paid switches that come
 * meanwhile wait their turn (KICKs and donations cannot be refunded). The King and mods change it any time. It goes
 * back to the default when the stream ends, and each change is said aloud in the new voice.
 */

export type SwitchSource = "points" | "kicks" | "donation" | "sub" | "king" | "mod" | "panel" | "reset";

export interface VoiceChoice {
  name: string;
  /** Its Turkish side, or its only side. */
  voiceId: string;
  /** Its English side ("" = voiceId speaks English too). */
  enVoiceId: string;
  isDefault: boolean;
}

type Sides = { voiceId: string; enVoiceId: string };

/** The side of a voice for a line: English lines with its English side, everything else with its Turkish side. */
export function sideFor(v: Sides, text: string): { voiceId: string; lang: SpokenLanguage } {
  const lang = spokenLanguage(text);
  return { voiceId: lang === "en" ? v.enVoiceId || v.voiceId : v.voiceId, lang };
}

/** A voice's sides after the King keeps a sample for one language (how the voice settings store them). */
export function withSide(cur: Sides, lang: SpokenLanguage, id: string): Sides {
  if (lang === "tr") return { voiceId: id, enVoiceId: cur.enVoiceId };
  return { voiceId: trSide(cur) || id, enVoiceId: id };
}

/** The voice's own Turkish side, or "" while only an English side is kept. */
export function trSide(v: Sides): string {
  return v.voiceId && v.voiceId !== v.enVoiceId ? v.voiceId : "";
}

export type SwitchResult =
  | { ok: true; applied: true; voice: VoiceChoice }
  | { ok: true; applied: false; voice: VoiceChoice; waitMs: number; position: number }
  | { ok: false; code: "unknown" | "same" | "busy" | "noVoice" };

interface Pending {
  voice: VoiceChoice;
  by: string;
  source: SwitchSource;
  redemptionId: string | null;
}

interface Current {
  name: string;
  voiceId: string;
  by: string | null;
  source: SwitchSource | null;
  at: number;
}

const QUEUE_MAX = 5;
const DEFAULT_WORDS = new Set(["camelbot", "camel", "normal", "varsayilan", "default", "orijinal", "eski", "kendi"]);

/** How alike two words are, 0…1 (edit distance). */
function likeness(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}

export class VoiceBox {
  private queue: Pending[] = [];
  private timer: NodeJS.Timeout | undefined;
  /** Viewers a sub or gift gave one switch, until a time. */
  private readonly grants = new Map<number, { username: string; until: number }>();

  constructor(
    private readonly d: {
      db: Database;
      settings: SettingsStore;
      activity: ActivityLog;
      log: Logger;
      now: () => number;
      /** Says a line aloud with this voice (the change announcement). */
      announce: (text: string, voice: VoiceChoice) => Promise<void>;
      /** A channel-point switch was applied (accept) or dropped (refund). */
      redemptionDone?: (redemptionId: string, applied: boolean) => void;
      onChange?: () => void;
    },
  ) {}

  private load(): Current | null {
    const raw = (this.d.db.prepare("SELECT value FROM kv WHERE key = 'voice_current'").get() as { value: string } | undefined)?.value;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Current;
    } catch {
      return null;
    }
  }

  private store(c: Current | null): void {
    if (c === null) this.d.db.prepare("DELETE FROM kv WHERE key = 'voice_current'").run();
    else
      this.d.db
        .prepare("INSERT INTO kv (key, value, updated_at) VALUES ('voice_current', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(JSON.stringify(c), this.d.now());
  }

  defaultVoice(): VoiceChoice | null {
    const v = this.d.settings.get().voice;
    return v.defaultId ? { name: v.defaultName, voiceId: v.defaultId, enVoiceId: v.defaultEnId, isDefault: true } : null;
  }

  private menuVoices(): Array<VoiceChoice & { key: string }> {
    return this.d.settings.get().voice.menu.map((m) => ({ name: m.name, voiceId: m.voiceId, enVoiceId: m.enVoiceId, isDefault: false, key: foldTr(m.name) }));
  }

  /** The voice CamelBot speaks with now (null until it has a default voice). */
  current(): (VoiceChoice & { by: string | null; source: SwitchSource | null; at: number | null }) | null {
    const c = this.load();
    const def = this.defaultVoice();
    // Looked up by name, so a side kept later is used at once; a voice taken off the menu meanwhile falls back to
    // the default.
    const voice = !c ? null : def && (c.voiceId === def.voiceId || foldTr(c.name) === foldTr(def.name)) ? def : (this.menuVoices().find((m) => m.key === foldTr(c.name)) ?? null);
    if (c && voice) return { name: voice.name, voiceId: voice.voiceId, enVoiceId: voice.enVoiceId, isDefault: voice.isDefault, by: c.by, source: c.source, at: c.at };
    return def ? { ...def, by: null, source: null, at: null } : null;
  }

  /** The voice for a line CamelBot reads aloud now: its Turkish or English side, by the line's language. */
  speakingVoice(text: string): { name: string; voiceId: string; lang: SpokenLanguage } | null {
    const c = this.current();
    return c ? { name: c.name, ...sideFor(c, text) } : null;
  }

  /** The voice a viewer means by a name or a few letters of it ("kazıcı", "kazici", "büyü"), or the default. */
  find(text: string): VoiceChoice | null {
    const q = foldTr(text).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    if (q.length < 2) return null;
    const def = this.defaultVoice();
    if (def && (DEFAULT_WORDS.has(q) || foldTr(def.name) === q)) return def;
    const menu = this.menuVoices();
    const strip = ({ key: _key, ...v }: VoiceChoice & { key: string }): VoiceChoice => v;
    const exact = menu.find((m) => m.key === q) ?? menu.find((m) => q.split(" ").includes(m.key));
    if (exact) return strip(exact);
    const starts = menu.filter((m) => m.key.startsWith(q) || q.startsWith(m.key));
    if (starts.length === 1) return strip(starts[0]!);
    const best = menu.map((m) => ({ m, s: likeness(m.key, q) })).sort((a, b) => b.s - a.s)[0];
    return best && best.s >= 0.75 ? strip(best.m) : null;
  }

  /** A voice named anywhere in a longer text (a KICKs or donation message), or null. */
  findIn(text: string): VoiceChoice | null {
    const words = foldTr(text).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
    for (const { key: name, ...m } of this.menuVoices()) {
      const key = name.split(/\s+/);
      for (let i = 0; i + key.length <= words.length; i++) if (key.every((k, j) => words[i + j] === k)) return m;
    }
    const def = this.defaultVoice();
    if (def && words.some((w) => w === foldTr(def.name) || w === "normal" || w === "varsayilan")) return def;
    return null;
  }

  /** The voice whose name starts this text ("Derin ses lütfen" → Derin, 1 word), for "!sesdeğiştir <name>" in a paid message. */
  leading(text: string): { choice: VoiceChoice; words: number } | null {
    const words = foldTr(text).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
    let best: { choice: VoiceChoice; words: number } | null = null;
    for (const { key: name, ...m } of this.menuVoices()) {
      const key = name.split(/\s+/);
      if (key.length <= words.length && key.every((k, j) => words[j] === k) && (!best || key.length > best.words)) best = { choice: m, words: key.length };
    }
    if (best) return best;
    const def = this.defaultVoice();
    if (def && words[0] && (words[0] === foldTr(def.name) || words[0] === "normal" || words[0] === "varsayilan")) return { choice: def, words: 1 };
    return null;
  }

  /** How long the current voice is still protected from viewer switches (ms). */
  heldFor(): number {
    const c = this.load();
    if (!c || c.source === "reset") return 0;
    const hold = this.d.settings.get().voice.holdMinutes * 60_000;
    return Math.max(0, c.at + hold - this.d.now());
  }

  waiting(): Array<{ name: string; by: string; source: SwitchSource }> {
    return this.queue.map((p) => ({ name: p.voice.name, by: p.by, source: p.source }));
  }

  /** Redemptions whose voice switch is still waiting its turn. */
  queuedRedemptions(): string[] {
    return this.queue.flatMap((p) => (p.redemptionId ? [p.redemptionId] : []));
  }

  /**
   * A switch request. The King, mods and the panel switch at once; viewers' switches wait while the current voice is
   * protected (their turn comes when it ends). Channel-point switches are accepted when they happen.
   */
  async request(text: string, by: string, source: SwitchSource, redemptionId: string | null = null): Promise<SwitchResult> {
    if (!this.defaultVoice()) return { ok: false, code: "noVoice" };
    const voice = this.find(text);
    if (!voice) return { ok: false, code: "unknown" };
    const force = source === "king" || source === "mod" || source === "panel";
    const last = this.queue[this.queue.length - 1]?.voice ?? this.current();
    if (last && foldTr(last.name) === foldTr(voice.name) && !force) return { ok: false, code: "same" };
    if (force || (this.heldFor() === 0 && this.queue.length === 0)) {
      if (force) this.dropQueue();
      await this.apply({ voice, by, source, redemptionId });
      return { ok: true, applied: true, voice };
    }
    if (this.queue.length >= QUEUE_MAX) return { ok: false, code: "busy" };
    this.queue.push({ voice, by, source, redemptionId });
    this.schedule();
    const hold = this.d.settings.get().voice.holdMinutes * 60_000;
    const waitMs = this.heldFor() + (this.queue.length - 1) * hold;
    this.d.onChange?.();
    return { ok: true, applied: false, voice, waitMs, position: this.queue.length };
  }

  private async apply(p: Pending): Promise<void> {
    this.store({ name: p.voice.name, voiceId: p.voice.voiceId, by: p.by, source: p.source, at: this.d.now() });
    if (p.redemptionId) this.d.redemptionDone?.(p.redemptionId, true);
    this.d.activity.add("kick", `CamelBot's voice is now ${p.voice.name} (${p.source === "reset" ? "back to the default" : `by ${p.by}, ${p.source}`})`);
    this.d.onChange?.();
    if (this.d.settings.get().voice.announce && p.source !== "reset") {
      const line = p.voice.isDefault ? t("voice.announce.default", { by: p.by }) : t("voice.announce", { voice: p.voice.name, by: p.by });
      await this.d.announce(line, p.voice).catch((err: Error) => this.d.log.warn({ err: err.message }, "voice change not announced"));
    }
  }

  /** Applies the next waiting switch when the current one's time is up. */
  private schedule(): void {
    if (this.timer || !this.queue.length) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.next();
    }, Math.max(250, this.heldFor()));
    this.timer.unref();
  }

  /** For tests and the timer: applies the next waiting switch if its turn has come. */
  async next(): Promise<void> {
    if (this.heldFor() > 0) return this.schedule();
    const p = this.queue.shift();
    if (!p) return;
    await this.apply(p);
    this.schedule();
  }

  private dropQueue(): void {
    for (const p of this.queue) if (p.redemptionId) this.d.redemptionDone?.(p.redemptionId, false);
    this.queue = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Back to CamelBot's own voice (the King, a mod, the panel, or the stream ending). */
  async reset(by: string, quiet = false): Promise<void> {
    this.dropQueue();
    const def = this.defaultVoice();
    if (!def) return;
    if (quiet) {
      this.store({ name: def.name, voiceId: def.voiceId, by, source: "reset", at: this.d.now() });
      this.d.activity.add("kick", "CamelBot's voice is back to its own");
      this.d.onChange?.();
      return;
    }
    await this.apply({ voice: def, by, source: "king", redemptionId: null });
  }

  /** When the stream ends: back to the default if the King wants that. */
  async streamEnded(): Promise<void> {
    if (!this.d.settings.get().voice.resetAtStreamEnd) return;
    // Switches still waiting are dropped (their points given back) even when the default voice is already on.
    if (!this.current()?.isDefault) await this.reset("the stream ended", true);
    else this.dropQueue();
  }

  /** A new sub or gift: that person may switch the voice once, for a few minutes. */
  grant(userId: number, username: string): void {
    const v = this.d.settings.get().voice;
    if (!v.subsGrant || !this.defaultVoice() || !v.menu.length) return;
    this.grants.set(userId, { username, until: this.d.now() + v.subGrantMinutes * 60_000 });
    this.d.onChange?.();
  }

  /** Uses the person's sub switch; false when they have none (or it ran out). */
  useGrant(userId: number): boolean {
    const g = this.grants.get(userId);
    this.grants.delete(userId);
    return Boolean(g && g.until > this.d.now());
  }

  /** The person's sub switch as it is (to give it back unchanged), or null. */
  grantOf(userId: number): { username: string; until: number } | null {
    const g = this.grants.get(userId);
    return g ? { ...g } : null;
  }

  /** Gives back a switch taken with useGrant that changed nothing, with its own end time. */
  giveBack(userId: number, g: { username: string; until: number }): void {
    this.grants.set(userId, g);
    this.d.onChange?.();
  }

  hasGrant(userId: number): boolean {
    const g = this.grants.get(userId);
    return Boolean(g && g.until > this.d.now());
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}
