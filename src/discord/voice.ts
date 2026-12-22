import { Readable } from "node:stream";
import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  EndBehaviorType,
  entersState,
  joinVoiceChannel,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  type VoiceConnection,
} from "@discordjs/voice";
import type { VoiceBasedChannel } from "discord.js";
import prism from "prism-media";
import type { Logger } from "../logger.js";

export interface HeardClip {
  userId: string;
  /** 48 kHz stereo 16-bit PCM. */
  pcm: Buffer;
  seconds: number;
}

export interface VoiceDeps {
  log: Logger;
  /** Whether CamelBot listens to this person now (listening on; everyone or only the King). */
  listensTo: (userId: string) => boolean;
  /** One finished piece of someone's speech. */
  onClip: (clip: HeardClip) => void;
  /** Joined, left, moved, started or stopped talking (the panel shows it). */
  onChange: () => void;
}

/** Discord sound: 48 kHz, two channels, two bytes a sample. */
const BYTES_PER_SECOND = 48_000 * 4;
/** A pause this long ends a piece of speech. */
const SILENCE_MS = 900;
const MIN_SECONDS = 0.6;
const MAX_SECONDS = 25;

/**
 * CamelBot in one voice channel of the King's server: it talks there (raw PCM, no ffmpeg) and hears each person
 * separately, piece by piece. Discord's voice end-to-end encryption (DAVE) is handled by @discordjs/voice.
 */
export class DiscordVoice {
  private connection: VoiceConnection | null = null;
  private channel: VoiceBasedChannel | null = null;
  private readonly player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  private readonly queue: Buffer[] = [];
  /** Who is being heard now, and how to end that piece of speech. */
  private readonly capturing = new Map<string, () => void>();
  /** When CamelBot last stopped talking (the "go on without its name" time counts from there). */
  private quietAt = 0;

  constructor(private readonly d: VoiceDeps) {
    this.player.on(AudioPlayerStatus.Idle, () => this.playNext());
    this.player.on("error", (err) => {
      d.log.warn({ err: err.message }, "Discord voice playback failed");
      this.playNext();
    });
  }

  current(): VoiceBasedChannel | null {
    return this.connection ? this.channel : null;
  }

  speaking(): boolean {
    return this.player.state.status !== AudioPlayerStatus.Idle;
  }

  /** Since when it has been quiet (now while it talks). */
  quietSince(): number {
    return this.speaking() ? Date.now() : this.quietAt;
  }

  async join(channel: VoiceBasedChannel): Promise<void> {
    if (this.connection && this.channel?.id === channel.id) return;
    // Already in a channel on this server: move the same connection over. Leaving first and joining again let the
    // gateway's late "left" news end the new connection (CamelBot vanished when switched to another channel).
    if (this.connection && this.channel?.guild.id === channel.guild.id) return this.switchTo(this.connection, channel);
    this.leave(true);
    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    });
    this.connection = connection;
    this.channel = channel;
    connection.on(VoiceConnectionStatus.Disconnected, () => {
      // Moved to another channel reconnects on its own; anything else (kicked out, channel deleted) ends it.
      void Promise.race([entersState(connection, VoiceConnectionStatus.Signalling, 5_000), entersState(connection, VoiceConnectionStatus.Connecting, 5_000)]).catch(() => {
        if (this.connection === connection) this.leave();
      });
    });
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch {
      if (this.connection === connection) this.leave(true);
      throw new Error("Could not connect to the voice channel");
    }
    connection.subscribe(this.player);
    connection.receiver.speaking.on("start", (userId) => this.capture(userId));
    this.d.onChange();
  }

  private async switchTo(connection: VoiceConnection, channel: VoiceBasedChannel): Promise<void> {
    const from = this.channel;
    // What was being said ends here, still in the old channel: the library would go on with the same sound after the
    // move, and the words would be handled twice.
    this.endCaptures();
    this.channel = channel;
    this.queue.length = 0;
    this.player.stop(true);
    connection.rejoin({ channelId: channel.id, selfDeaf: false, selfMute: false });
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch {
      if (this.connection === connection) {
        // Could not get there: back where it was if that still works, else out.
        if (from && connection.rejoin({ channelId: from.id, selfDeaf: false, selfMute: false })) this.channel = from;
        else this.leave(true);
      }
      this.d.onChange();
      throw new Error("Could not connect to the voice channel");
    }
    this.d.onChange();
  }

  /** Someone moved CamelBot to another channel. */
  moved(channel: VoiceBasedChannel): void {
    if (!this.connection || this.channel?.id === channel.id) return;
    this.channel = channel;
    this.d.onChange();
  }

  leave(quiet = false): void {
    const was = this.connection;
    this.connection = null;
    this.channel = null;
    this.queue.length = 0;
    this.endCaptures();
    this.player.stop(true);
    if (was) {
      try {
        was.destroy();
      } catch {
        // already gone
      }
    }
    if (was && !quiet) this.d.onChange();
  }

  /** Plays 48 kHz stereo PCM after whatever is playing. */
  say(pcm: Buffer): void {
    if (!this.connection || !pcm.length) return;
    this.queue.push(pcm);
    if (this.player.state.status === AudioPlayerStatus.Idle) this.playNext();
  }

  /** Stops talking and drops what was waiting. */
  hush(): void {
    this.queue.length = 0;
    this.player.stop(true);
  }

  private playNext(): void {
    this.quietAt = Date.now();
    const next = this.queue.shift();
    if (next) this.player.play(createAudioResource(Readable.from(next, { objectMode: false }), { inputType: StreamType.Raw }));
    this.d.onChange();
  }

  /** Ends every piece of speech being heard: handed on while connected, dropped when CamelBot has left. */
  private endCaptures(): void {
    for (const finish of [...this.capturing.values()]) finish();
  }

  /** Hears one piece of speech from a person: until a short pause, at most MAX_SECONDS. */
  private capture(userId: string): void {
    const connection = this.connection;
    if (!connection || this.capturing.has(userId) || !this.d.listensTo(userId)) return;
    const opus = connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: SILENCE_MS } });
    const decoder = new prism.opus.Decoder({ frameSize: 960, channels: 2, rate: 48_000 });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (this.capturing.get(userId) === finish) this.capturing.delete(userId);
      opus.destroy();
      decoder.destroy();
      const pcm = Buffer.concat(chunks);
      const seconds = pcm.length / BYTES_PER_SECOND;
      if (seconds >= MIN_SECONDS && this.connection === connection) this.d.onClip({ userId, pcm, seconds });
    };
    this.capturing.set(userId, finish);
    decoder.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      bytes += chunk.length;
      if (bytes >= MAX_SECONDS * BYTES_PER_SECOND) finish();
    });
    decoder.on("end", finish);
    decoder.on("error", (err: Error) => {
      this.d.log.debug({ err: err.message }, "Discord voice decode error");
      finish();
    });
    opus.on("error", finish);
    opus.pipe(decoder);
  }
}
