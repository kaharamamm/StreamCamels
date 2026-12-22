import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { KICK_LIMITS } from "./autoSetup.js";
import type { ObsBridge, ObsSnapshot } from "./obs.js";

/**
 * The stream's bitrate while live (owner, 6 Dec 2026: change it from the panel, and lower it when the line struggles
 * but never so far that the stream turns blurry). OBS has no outside control for this, so CamelBot's OBS script
 * (obs/camelbot-bitrate.lua, loaded once in OBS) hands the encoder the bitrate CamelBot writes to a file, and
 * reports back what the encoder uses. OBS's own "dynamic bitrate" can fall to 50 kbps; this one stops at the floor
 * set in the panel.
 */

export const SCRIPT_VERSION = 1;
const SCRIPT = "camelbot-bitrate.lua";
const REQUEST = "camelbot-bitrate.json";
const STATUS = "camelbot-bitrate-status.json";
/** This stream's aim (OBS's own bitrate when it started), kept across a CamelBot restart mid-stream. */
const AIM = "camelbot-bitrate-aim.json";

/** When to step down: frames dropped on the way to Kick, or the send buffer filling up. */
const DROP_RATIO = 0.005;
const CONGESTED = 0.5;
const DOWN_EVERY_MS = 6_000;
/** How long the line must stay clean before going up again, and how often to step up. */
const CALM_MS = 45_000;
const UP_EVERY_MS = 20_000;
const WINDOW_MS = 8_000;

export interface ScriptStatus {
  v: number;
  at: number;
  streaming: boolean;
  bitrate: number | null;
  seq: number;
}

export interface BitrateView {
  script: "ok" | "missing" | "old";
  scriptPath: string;
  streaming: boolean;
  /** What the encoder uses now (from the script). */
  bitrate: number | null;
  /** What this stream aims for: the bitrate it started with, or what the owner set. */
  target: number | null;
  auto: boolean;
  floor: number;
  max: number;
  /** OBS's own dynamic bitrate is on too (it would fight CamelBot's and can fall to 50 kbps). */
  obsDynamic: boolean | null;
  last: { at: number; from: number; to: number; why: string } | null;
}

const round250 = (n: number) => Math.round(n / 250) * 250;

/** The next bitrate for the line's state, or null to stay. Pure, for tests. */
export function nextBitrate(o: {
  now: number;
  current: number;
  target: number;
  floor: number;
  dropRatio: number;
  congestion: number;
  lastDown: number;
  lastUp: number;
  calmSince: number;
}): { to: number; why: string } | null {
  const floor = Math.min(o.floor, o.target);
  const bad = o.dropRatio > DROP_RATIO || o.congestion >= CONGESTED;
  if (bad) {
    if (o.current <= floor || o.now - o.lastDown < DOWN_EVERY_MS) return null;
    const to = Math.max(floor, round250(o.current * 0.85));
    if (to >= o.current) return null;
    const why = o.dropRatio > DROP_RATIO ? `${Math.round(o.dropRatio * 1000) / 10}% of frames dropped on the way to Kick` : "the connection to Kick is backing up";
    return { to, why };
  }
  if (o.current >= o.target) return null;
  if (o.now - o.calmSince < CALM_MS || o.now - o.lastUp < UP_EVERY_MS || o.now - o.lastDown < CALM_MS) return null;
  const to = Math.min(o.target, round250(Math.max(o.current * 1.1, o.current + 500)));
  return to > o.current ? { to, why: "the line is steady again" } : null;
}

export interface LiveBitrateDeps {
  obs: ObsBridge;
  settings: SettingsStore;
  activity: ActivityLog;
  log: Logger;
  /** Where the script and its two files live (data\obs). */
  dir: string;
  /** The script in the project (obs/camelbot-bitrate.lua), copied to `dir`. */
  scriptSource: string;
  now?: () => number;
  /** OBS's own dynamic bitrate setting, read when a stream starts. */
  obsDynamic?: () => Promise<boolean | null>;
}

export class LiveBitrate {
  private readonly now: () => number;
  private seq: number;
  private status: ScriptStatus | null = null;
  private wasStreaming = false;
  private target: number | null = null;
  private current: number | null = null;
  private lastDown = 0;
  private lastUp = 0;
  private calmSince = 0;
  private samples: Array<{ at: number; skipped: number; total: number }> = [];
  private last: BitrateView["last"] = null;
  private obsDynamic: boolean | null = null;
  private timer: NodeJS.Timeout | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly d: LiveBitrateDeps) {
    this.now = d.now ?? Date.now;
    this.seq = Math.floor(this.now() / 1000);
  }

  get scriptPath(): string {
    return join(this.d.dir, SCRIPT);
  }

  /** Puts the script where OBS loads it from and starts watching. */
  start(): void {
    try {
      mkdirSync(this.d.dir, { recursive: true });
      const src = readFileSync(this.d.scriptSource, "utf8");
      const cur = existsSync(this.scriptPath) ? readFileSync(this.scriptPath, "utf8") : null;
      if (cur !== src) copyFileSync(this.d.scriptSource, this.scriptPath);
      // A request left from before a restart is not meant for this stream.
      this.write(null);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "could not place the OBS bitrate script");
    }
    this.unsubscribe = this.d.obs.subscribe((s) => this.onSnapshot(s));
    this.timer = setInterval(() => this.readStatus(), 1000);
    this.timer.unref?.();
  }

  /** StreamCamels closes: a lowered stream gets its own bitrate back, since nobody would raise it again later. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.unsubscribe?.();
    this.readStatus();
    if (!this.wasStreaming || !this.alive() || this.target === null || this.current === null || this.current >= this.target) return;
    this.change(this.target, "StreamCamels is closing", false);
    // The script looks once a second. Once it has the request, it is taken back, so it never reaches a later stream.
    for (let i = 0; i < 25 && (this.status?.seq ?? 0) < this.seq; i++) {
      await new Promise((r) => setTimeout(r, 100));
      this.readStatus();
    }
    this.write(null);
  }

  private readStatus(): void {
    try {
      const s = JSON.parse(readFileSync(join(this.d.dir, STATUS), "utf8")) as ScriptStatus;
      if (typeof s.at === "number") this.status = s;
    } catch {
      /* not there yet, or being written */
    }
  }

  /** The script answered within the last few seconds. */
  private alive(): boolean {
    const s = this.status;
    return Boolean(s && Math.abs(this.now() / 1000 - s.at) <= 5);
  }

  private write(bitrate: number | null): void {
    this.seq += 1;
    const file = join(this.d.dir, REQUEST);
    const tmp = `${file}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify({ seq: this.seq, bitrate }), "utf8");
      renameSync(tmp, file);
    } catch (err) {
      this.d.log.warn({ err: (err as Error).message }, "could not write the OBS bitrate request");
    }
  }

  private readAim(): { target: number; start: number } | null {
    try {
      const o = JSON.parse(readFileSync(join(this.d.dir, AIM), "utf8")) as { target?: unknown; start?: unknown };
      return typeof o.target === "number" && typeof o.start === "number" ? { target: o.target, start: o.start } : null;
    } catch {
      return null;
    }
  }

  private saveAim(aim: { target: number; start: number } | null): void {
    try {
      writeFileSync(join(this.d.dir, AIM), JSON.stringify(aim), "utf8");
    } catch {
      /* the folder is gone: only the restart case loses its aim */
    }
  }

  private change(to: number, why: string, byOwner: boolean): void {
    const from = this.current ?? this.status?.bitrate ?? to;
    this.current = to;
    this.write(to);
    this.last = { at: this.now(), from, to, why };
    this.d.activity.add("obs", byOwner ? `Stream bitrate set to ${to} kbps from the panel` : `Stream bitrate ${to < from ? "lowered" : "raised"} to ${to} kbps: ${why}`);
  }

  private onSnapshot(s: ObsSnapshot): void {
    // OBS away for a moment (a reconnect, before its stream stats are read again) says nothing about the stream: it
    // is not a stream end and a new start.
    if (!s.connected || !s.stream) return;
    const stream = s.stream;
    const streaming = Boolean(stream?.active);
    const now = this.now();
    if (streaming && !this.wasStreaming) {
      // A new stream: OBS has just set the encoder from its settings; that is the aim.
      this.target = null;
      this.current = null;
      this.samples = [];
      this.lastDown = 0;
      this.lastUp = now;
      this.calmSince = now;
      this.last = null;
      void this.d.obsDynamic?.().then((v) => (this.obsDynamic = v));
    }
    if (!streaming && this.wasStreaming) {
      this.target = null;
      this.current = null;
      this.write(null);
      this.saveAim(null);
    }
    this.wasStreaming = streaming;
    if (!streaming || !stream || !this.alive()) return;

    const st = this.status!;
    if (this.target === null && st.streaming && st.bitrate) {
      // The same stream as before a CamelBot restart (it started at the same moment): its aim, not the lowered rate.
      const start = now - stream.durationMs;
      const saved = this.readAim();
      this.target = saved && Math.abs(saved.start - start) < 120_000 && saved.target >= st.bitrate ? saved.target : st.bitrate;
      this.current = st.bitrate;
      this.saveAim({ target: this.target, start });
    }
    if (this.target === null || this.current === null) return;

    this.samples.push({ at: now, skipped: stream.skipped, total: stream.total });
    this.samples = this.samples.filter((p) => now - p.at <= WINDOW_MS);
    const first = this.samples[0]!;
    const frames = stream.total - first.total;
    const dropRatio = frames > 0 ? Math.max(0, stream.skipped - first.skipped) / frames : 0;
    const bad = dropRatio > DROP_RATIO || stream.congestion >= CONGESTED;
    if (bad || stream.reconnecting) this.calmSince = now;
    if (stream.reconnecting) return;

    const cfg = this.d.settings.get().obs;
    if (!cfg.autoBitrate) return;
    const next = nextBitrate({ now, current: this.current, target: this.target, floor: cfg.bitrateFloor, dropRatio, congestion: stream.congestion, lastDown: this.lastDown, lastUp: this.lastUp, calmSince: this.calmSince });
    if (!next) return;
    if (next.to < this.current) this.lastDown = now;
    else this.lastUp = now;
    this.change(next.to, next.why, false);
  }

  view(): BitrateView {
    const cfg = this.d.settings.get().obs;
    const st = this.alive() ? this.status : null;
    return {
      script: !st ? "missing" : st.v < SCRIPT_VERSION ? "old" : "ok",
      scriptPath: this.scriptPath,
      streaming: Boolean(this.d.obs.snapshot().stream?.active),
      bitrate: st?.bitrate ?? null,
      target: this.target,
      auto: cfg.autoBitrate,
      floor: cfg.bitrateFloor,
      max: Math.max(KICK_LIMITS.maxBitrate, this.target ?? 0),
      obsDynamic: this.obsDynamic,
      last: this.last,
    };
  }

  /** The owner sets this stream's bitrate (it becomes the aim; automatic lowering still works below it). */
  set(kbps: number): string {
    const v = this.view();
    if (!v.streaming) throw new Error("This works while live. For the next stream, set the bitrate under OBS setup → Encoder.");
    if (v.script !== "ok") throw new Error("Load CamelBot's script in OBS first (Tools → Scripts).");
    const to = Math.round(kbps);
    if (!Number.isFinite(to) || to < 1000 || to > v.max) throw new Error(`The bitrate is 1000 to ${v.max} kbps`);
    this.target = to;
    const aim = this.readAim();
    if (aim) this.saveAim({ target: to, start: aim.start });
    this.calmSince = this.now();
    this.change(to, "set from the panel", true);
    return `Bitrate set to ${to} kbps for this stream.`;
  }
}
