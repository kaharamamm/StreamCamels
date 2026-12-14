/**
 * The scene screens' music (owner, 13 Dec 2026): one track looped with Web Audio, so the join has no gap. StreamCamels'
 * own loops are cut to join seamlessly; the streamer's own tracks are crossfaded into themselves over two seconds.
 * Comes in and goes out with a fade.
 */
const FADE_S = 1.5;
const OVERLAP_S = 2;
const AHEAD_S = 12;

export class SceneMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private url = "";
  private seamless = true;
  private volume = 0.5;
  private playing = false;
  private loading: Promise<void> | null = null;
  private copies: Array<{ src: AudioBufferSourceNode; ends: number }> = [];
  private next = 0;
  private topUp = 0;
  private stopAt = 0;

  /** The track (a URL) and whether it joins seamlessly; changing it starts it again. */
  track(url: string, seamless: boolean): void {
    if (url === this.url) return;
    const was = this.playing;
    this.halt();
    this.url = url;
    this.seamless = seamless;
    this.buffer = null;
    this.loading = null;
    if (was) this.play(true);
  }

  /** 0…1. */
  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.ctx && this.master && this.playing) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.2);
  }

  /** Fades in (from the start of the track) or out. */
  play(on: boolean): void {
    if (on === this.playing) return;
    this.playing = on;
    if (on) void this.start();
    else this.fadeOut();
  }

  private audio(): { ctx: AudioContext; master: GainNode } {
    if (!this.ctx || !this.master) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    return { ctx: this.ctx, master: this.master };
  }

  private load(): Promise<void> {
    const url = this.url;
    this.loading ??= fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((bytes) => this.audio().ctx.decodeAudioData(bytes))
      .then((b) => {
        if (url === this.url) this.buffer = b;
      })
      .catch(() => {
        // A track that does not load stays quiet; the next try loads it again (the file may be back).
        if (url === this.url) this.loading = null;
      });
    return this.loading;
  }

  /** Loads the track; false when it cannot play (a missing file, audio that does not decode). */
  async ready(): Promise<boolean> {
    if (!this.url) return false;
    await this.load();
    return this.buffer !== null;
  }

  private async start(): Promise<void> {
    if (!this.url) return;
    const { ctx, master } = this.audio();
    await this.load();
    if (!this.playing || !this.buffer) return;
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    // A fade-out still running: its copies stop now, and the track starts again.
    this.stopCopies();
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(0, now);
    master.gain.linearRampToValueAtTime(this.volume, now + FADE_S);
    this.next = now + 0.05;
    this.schedule();
    window.clearInterval(this.topUp);
    this.topUp = window.setInterval(() => this.schedule(), 2000);
  }

  /** Keeps copies of the track queued a few seconds ahead. */
  private schedule(): void {
    const { ctx, master } = this.audio();
    const b = this.buffer;
    if (!b || !this.playing) return;
    const overlap = this.seamless ? 0 : Math.min(OVERLAP_S, b.duration / 4);
    this.copies = this.copies.filter((c) => c.ends > ctx.currentTime);
    while (this.next < ctx.currentTime + AHEAD_S) {
      const src = ctx.createBufferSource();
      src.buffer = b;
      const first = this.copies.length === 0;
      if (overlap > 0) {
        const g = ctx.createGain();
        const t = this.next;
        g.gain.setValueAtTime(first ? 1 : 0, t);
        if (!first) g.gain.linearRampToValueAtTime(1, t + overlap);
        g.gain.setValueAtTime(1, t + b.duration - overlap);
        g.gain.linearRampToValueAtTime(0, t + b.duration);
        src.connect(g).connect(master);
      } else src.connect(master);
      src.start(this.next);
      this.copies.push({ src, ends: this.next + b.duration });
      this.next += b.duration - overlap;
    }
  }

  private fadeOut(): void {
    window.clearInterval(this.topUp);
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(0, now + FADE_S);
    window.clearTimeout(this.stopAt);
    this.stopAt = window.setTimeout(() => {
      if (!this.playing) this.stopCopies();
    }, FADE_S * 1000 + 100);
  }

  private stopCopies(): void {
    window.clearTimeout(this.stopAt);
    for (const c of this.copies) {
      try {
        c.src.stop();
      } catch {
        /* never started */
      }
      c.src.disconnect();
    }
    this.copies = [];
  }

  /** Stops at once (a new track). */
  private halt(): void {
    window.clearInterval(this.topUp);
    this.stopCopies();
    if (this.ctx && this.master) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setValueAtTime(0, this.ctx.currentTime);
    }
    this.playing = false;
  }
}
