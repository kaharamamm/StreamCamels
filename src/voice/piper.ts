import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Logger } from "../logger.js";
import { resampleMono } from "../discord/audio.js";

/**
 * The free voice on this PC (owner, 20 Dec 2026): Piper (rhasspy/piper, MIT) speaks CamelBot's Discord talk so the
 * King's own conversations cost nothing at ElevenLabs. Piper and its voices are downloaded on the King's press from
 * their official places, pinned to one version and checked against these SHA-256 sums before use. The last Piper
 * build (2023.11.14-2) is the one with Windows and Linux programs; its repository moved to OHF-Voice/piper1-gpl
 * (Python only) in October 2025. Voices: CC0 (Turkish) and public domain (English), free for any use; the newer
 * retrained voices on Hugging Face need Piper 1.5, so these are pinned to revisions the 2023 build reads.
 */

export interface FreeVoiceInfo {
  id: string;
  lang: "tr" | "en";
  label: string;
  /** What it sounds like, for the picker. */
  note: string;
  licence: string;
  url: string;
  sha256: string;
  configUrl: string;
  configSha256: string;
}

const HF = "https://huggingface.co/rhasspy/piper-voices/resolve";
/** Hugging Face revision of the English voices (main on 20 Dec 2026). */
const EN_REV = "c6f97394e50f7b497d4c739188a49a0f1b532767";

function voice(id: string, lang: "tr" | "en", label: string, note: string, licence: string, path: string, sha256: string, configSha256: string): FreeVoiceInfo {
  const url = `${HF}/${path}.onnx`;
  return { id, lang, label, note, licence, url, sha256, configUrl: `${url}.json`, configSha256 };
}

export const FREE_VOICES: readonly FreeVoiceInfo[] = [
  voice("fahrettin", "tr", "Fahrettin", "Turkish, man", "CC0", "v1.0.0/tr/tr_TR/fahrettin/medium/tr_TR-fahrettin-medium", "39081c47270180e8a0dfac69b07bf329fb6d039fcc1279dbe26c2daf2848b190", "93741b234acc5f123430a0e343f619e01cfda6b1dc0970ee80bce7da22b1a09b"),
  voice("fettah", "tr", "Fettah", "Turkish, man", "CC0", "v1.0.0/tr/tr_TR/fettah/medium/tr_TR-fettah-medium", "5d14d5222f36aea2b8fc8dba097fcb18dcf8f5b33e5b2aa76b5e0b44602aa8d7", "0738ecd770d4102fa967a784ae89f64d846b1b5f104076e410c978fefa70b3e7"),
  voice("norman", "en", "Norman", "English, man", "public domain", `${EN_REV}/en/en_US/norman/medium/en_US-norman-medium`, "b9739443232a80a59c7d18810dd856899bf16a7964725f5ab81ea49b1351cb71", "6c2db7f558a4a8deb9fe822583c1c5105f6c4e834dd0f9de8ad17a888ee9fe1d"),
  voice("john", "en", "John", "English, man", "public domain", `${EN_REV}/en/en_US/john/medium/en_US-john-medium`, "789c6c875726e627ddee93d51d8727859abe9c091c3d141591f4b83c2072e988", "af60f177b6b550f3d7a302720c0fb89e7f94a82b5dca464775ef63b1c69ba09a"),
];

/** About how much one voice downloads (MB). */
export const VOICE_MB = 63;

interface Build {
  url: string;
  sha256: string;
  mb: number;
  /** The program inside the archive. */
  exe: string;
}

const RELEASE = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2";
const BUILDS: Record<string, Build> = {
  "win32-x64": { url: `${RELEASE}/piper_windows_amd64.zip`, sha256: "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea", mb: 22, exe: "piper/piper.exe" },
  "linux-x64": { url: `${RELEASE}/piper_linux_x86_64.tar.gz`, sha256: "a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992", mb: 26, exe: "piper/piper" },
};

export interface FreeVoiceStatus {
  /** Piper has a program for this PC. */
  supported: boolean;
  /** The program is downloaded. */
  installed: boolean;
  /** Each voice: downloaded or not. */
  voices: Array<{ id: string; lang: "tr" | "en"; label: string; note: string; licence: string; ready: boolean }>;
  /** The download running now. */
  busy: { what: string; done: number; total: number } | null;
  /** The last download's failure. */
  error: string | null;
  /** About how many MB the program and one voice take. */
  sizes: { program: number; voice: number };
}

/** The sample rate of the sound pcm() returns (what Discord's player takes from ElevenLabs too). */
const OUT_RATE = 24_000;
/** A line that takes longer than this is stopped. */
const SPEAK_MS = 30_000;

export class FreeVoice {
  private busy: FreeVoiceStatus["busy"] = null;
  private error: string | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly d: {
      /** Where Piper and its voices live (data/piper). */
      dir: string;
      fetchImpl: typeof fetch;
      log: Logger;
      /** process.platform-process.arch; tests pass their own. */
      platform?: string;
      /** Extracts an archive into a folder; tests pass their own. */
      extract?: (archive: string, into: string) => Promise<void>;
    },
  ) {}

  private build(): Build | undefined {
    return BUILDS[this.d.platform ?? `${process.platform}-${process.arch}`];
  }

  private exe(): string | null {
    const b = this.build();
    return b ? join(this.d.dir, "bin", b.exe) : null;
  }

  private voiceFile(v: FreeVoiceInfo): string {
    return join(this.d.dir, "voices", `${v.id}.onnx`);
  }

  private archive(b: Build): string {
    return join(this.d.dir, b.url.endsWith(".zip") ? "piper.zip" : "piper.tar.gz");
  }

  /** The program is there and whole: its archive goes only after the last file came out of it. */
  installed(): boolean {
    const b = this.build();
    const exe = this.exe();
    return Boolean(b && exe && existsSync(exe) && !existsSync(this.archive(b)));
  }

  hasVoice(id: string): boolean {
    const v = FREE_VOICES.find((x) => x.id === id);
    return Boolean(v && existsSync(this.voiceFile(v)) && existsSync(`${this.voiceFile(v)}.json`));
  }

  /** Ready to speak this language: the program and at least one voice for it. */
  ready(lang: "tr" | "en"): boolean {
    return this.installed() && FREE_VOICES.some((v) => v.lang === lang && this.hasVoice(v.id));
  }

  status(): FreeVoiceStatus {
    const b = this.build();
    return {
      supported: Boolean(b),
      installed: this.installed(),
      voices: FREE_VOICES.map((v) => ({ id: v.id, lang: v.lang, label: v.label, note: v.note, licence: v.licence, ready: this.hasVoice(v.id) })),
      busy: this.busy,
      error: this.error,
      sizes: { program: b?.mb ?? 0, voice: VOICE_MB },
    };
  }

  /** Downloads the program (if missing) and these voices (if missing). One download at a time; a second call waits for it. */
  install(ids: string[]): Promise<void> {
    if (this.running) return this.running;
    this.error = null;
    // Busy from the press on, so the screen shows the download before its first bytes arrive.
    this.busy = { what: this.installed() ? "voices" : "Piper", done: 0, total: 0 };
    this.running = this.doInstall(ids)
      .catch((err: Error) => {
        this.error = err.message;
        this.d.log.warn({ err: err.message }, "free voice download failed");
        throw err;
      })
      .finally(() => {
        this.busy = null;
        this.running = null;
      });
    return this.running;
  }

  private async doInstall(ids: string[]): Promise<void> {
    const b = this.build();
    if (!b) throw new Error("The free voice has no program for this computer (Windows and Linux x64 only).");
    const voices = ids.map((id) => FREE_VOICES.find((v) => v.id === id)).filter((v): v is FreeVoiceInfo => Boolean(v));
    if (!this.installed()) {
      const archive = this.archive(b);
      await this.download(b.url, archive, b.sha256, "Piper");
      const bin = join(this.d.dir, "bin");
      rmSync(bin, { recursive: true, force: true });
      mkdirSync(bin, { recursive: true });
      try {
        await (this.d.extract ?? extract)(archive, bin);
      } catch (err) {
        // Half a program is worse than none: the next press starts over.
        rmSync(bin, { recursive: true, force: true });
        rmSync(archive, { force: true });
        throw err;
      }
      rmSync(archive, { force: true });
      if (!this.installed()) throw new Error("Piper's download did not hold its program.");
    }
    for (const v of voices) {
      if (this.hasVoice(v.id)) continue;
      const file = this.voiceFile(v);
      await this.download(v.configUrl, `${file}.json`, v.configSha256, `${v.label} (settings)`);
      await this.download(v.url, file, v.sha256, v.label);
    }
  }

  /** Downloads a file, checks its SHA-256 and only then puts it in place. */
  private async download(url: string, file: string, sha256: string, what: string): Promise<void> {
    mkdirSync(dirname(file), { recursive: true });
    const res = await this.d.fetchImpl(url, { redirect: "follow" });
    if (!res.ok || !res.body) throw new Error(`${what} could not be downloaded (${res.status}).`);
    const total = Number(res.headers.get("content-length") ?? 0);
    this.busy = { what, done: 0, total };
    const hash = createHash("sha256");
    const parts: Buffer[] = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      hash.update(chunk);
      parts.push(chunk);
      this.busy = { what, done: this.busy.done + chunk.length, total };
    }
    if (hash.digest("hex") !== sha256) throw new Error(`${what} did not match its checksum; nothing was kept.`);
    writeFileSync(`${file}.part`, Buffer.concat(parts));
    renameSync(`${file}.part`, file);
  }

  /** The voice for a language: the King's pick, or another downloaded one of that language. */
  private pick(lang: "tr" | "en", wanted: string): FreeVoiceInfo | undefined {
    const own = FREE_VOICES.find((v) => v.id === wanted && v.lang === lang && this.hasVoice(v.id));
    return own ?? FREE_VOICES.find((v) => v.lang === lang && this.hasVoice(v.id));
  }

  /**
   * Says a line as 24 kHz mono 16-bit PCM (like ElevenLabs' pcm_24000). Uses the language's voice, or the other
   * language's when that one is not downloaded; throws when none is.
   */
  async pcm(text: string, lang: "tr" | "en", picks: { tr: string; en: string }): Promise<Buffer> {
    const v = this.pick(lang, picks[lang]) ?? this.pick(lang === "tr" ? "en" : "tr", picks[lang === "tr" ? "en" : "tr"]);
    const exe = this.exe();
    if (!v || !exe || !this.installed()) throw new Error("The free voice is not downloaded (Settings → Voice).");
    return this.say(exe, v, text);
  }

  /** One voice saying a line (the picker's "Hear it"), as 24 kHz mono PCM. */
  async sample(id: string, text: string): Promise<Buffer> {
    const v = FREE_VOICES.find((x) => x.id === id);
    const exe = this.exe();
    if (!v || !this.hasVoice(id) || !exe || !this.installed()) throw new Error("That free voice is not downloaded.");
    return this.say(exe, v, text);
  }

  private async say(exe: string, v: FreeVoiceInfo, text: string): Promise<Buffer> {
    const file = this.voiceFile(v);
    let rate = 22_050;
    try {
      rate = (JSON.parse(readFileSync(`${file}.json`, "utf8")) as { audio?: { sample_rate?: number } }).audio?.sample_rate ?? rate;
    } catch {
      // The voices pinned above all use 22,050 Hz.
    }
    const raw = await runPiper(exe, file, text.replace(/\s+/g, " ").trim());
    return resampleMono(raw, rate, OUT_RATE);
  }
}

/** Runs Piper once: the line on stdin, raw 16-bit mono sound from stdout. */
function runPiper(exe: string, model: string, text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const dir = dirname(exe);
    const env = process.platform === "linux" ? { ...process.env, LD_LIBRARY_PATH: [dir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } : process.env;
    const child = spawn(exe, ["--model", model, "--output_raw", "--quiet"], { cwd: dir, env, windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => child.kill(), SPEAK_MS);
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => (err = (err + b.toString()).slice(-500)));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const pcm = Buffer.concat(out);
      if (code === 0 && pcm.length) resolve(pcm);
      else reject(new Error(`The free voice could not speak (${code ?? "stopped"}): ${err.trim().slice(0, 200)}`));
    });
    // Piper gone before it read the whole line: "close" above tells it, this only keeps the write error from being uncaught.
    child.stdin.on("error", () => undefined);
    child.stdin.end(`${text}\n`, "utf8");
  });
}

/** Unpacks Piper's zip (Windows' own tar reads zip files) or .tar.gz (Linux). */
function extract(archive: string, into: string): Promise<void> {
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  const args = archive.endsWith(".zip") ? ["-xf", archive, "-C", into] : ["-xzf", archive, "-C", into];
  return new Promise((resolve, reject) => {
    execFile(tar, args, { windowsHide: true }, (err, _out, stderr) => (err ? reject(new Error(`Piper could not be unpacked: ${stderr || err.message}`)) : resolve()));
  });
}
