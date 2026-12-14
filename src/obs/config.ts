import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import type { SettingsStore } from "../settings/settings.js";
import { detectPc, KICK_LIMITS, measureUpload, recommend, type PcInfo, type Plan } from "./autoSetup.js";
import { Ini } from "./ini.js";
import type { ObsBridge } from "./obs.js";

/**
 * Every stream setting of OBS's current profile, read and changed from the panel (owner, 6 Dec 2026): where the
 * stream goes, the encoder, video, audio, network and recording. Plain profile values go through obs-websocket
 * (GetProfileParameter / SetProfileParameter), so OBS's own copy stays in step. The encoder settings of OBS's
 * Advanced output mode only live in the profile's streamEncoder.json, which OBS reads again when a stream starts,
 * so CamelBot changes that file. The stream key is never read out to the panel: it shows whether one is set, and a
 * new one is pasted by the owner.
 */

export type FieldType = "number" | "select" | "bool" | "text";
export interface Field {
  key: string;
  label: string;
  type: FieldType;
  options?: Array<[string, string]>;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  hint?: string;
}

type Vendor = "nvidia" | "amd" | "intel" | "any";

interface EncoderSpec {
  id: string;
  label: string;
  vendor: Vendor | Vendor[];
  /** For an older OBS (jim_nvenc before OBS 31) or a newer one. */
  obs?: "old" | "new";
  /** Only on this system (OBS has AMF and QuickSync's v2 id on Windows, VAAPI and FFmpeg's NVENC on Linux). */
  os?: "windows" | "linux";
  fields: Field[];
  defaults: Record<string, unknown>;
}

const RC_LABEL: Record<string, string> = { CBR: "CBR (steady)", VBR: "VBR (varies)", CQP: "CQP", ABR: "ABR (average)", CRF: "CRF" };
const rc = (opts: string[]): Field => ({ key: "rate_control", label: "Rate control", type: "select", options: opts.map((o) => [o, RC_LABEL[o] ?? o]), hint: "Kick asks for CBR." });
const BITRATE: Field = { key: "bitrate", label: "Video bitrate", type: "number", min: 500, max: 50_000, step: 250, unit: "kbps", hint: `Kick takes up to ${KICK_LIMITS.maxBitrate}.` };
const KEYINT: Field = { key: "keyint_sec", label: "Keyframe every", type: "number", min: 0, max: 10, step: 1, unit: "s", hint: "Kick asks for 2. 0 lets the encoder choose." };
const H264_PROFILE: Field = { key: "profile", label: "Profile", type: "select", options: [["high", "High"], ["main", "Main"], ["baseline", "Baseline"]] };
const NV_PRESETS: Array<[string, string]> = [
  ["p1", "P1 (fastest)"],
  ["p2", "P2"],
  ["p3", "P3"],
  ["p4", "P4 (medium)"],
  ["p5", "P5 (good)"],
  ["p6", "P6 (better)"],
  ["p7", "P7 (best, slowest)"],
];
const NV_COMMON: Field[] = [
  { key: "tune", label: "Tuning", type: "select", options: [["hq", "High quality"], ["ll", "Low latency"], ["ull", "Ultra low latency"]] },
  { key: "multipass", label: "Passes", type: "select", options: [["disabled", "One"], ["qres", "Two, quarter size"], ["fullres", "Two, full size"]], hint: "A second, quick look at each frame gives a sharper picture." },
  H264_PROFILE,
  { key: "lookahead", label: "Look-ahead", type: "bool", hint: "Plans B-frames ahead; costs some speed." },
];
const NV_BF: Field = { key: "bf", label: "B-frames", type: "number", min: 0, max: 4, step: 1 };
const X264_PRESETS: Array<[string, string]> = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower"].map((p) => [p, p]);

const OLD_NVENC_FIELDS: Field[] = [rc(["CBR", "VBR"]), BITRATE, KEYINT, { key: "preset2", label: "Preset", type: "select", options: NV_PRESETS }, ...NV_COMMON, { key: "psycho_aq", label: "Psycho-visual tuning", type: "bool" }, NV_BF];
const OLD_NVENC_DEFAULTS = { rate_control: "CBR", keyint_sec: 2, preset2: "p5", tune: "hq", multipass: "qres", profile: "high", lookahead: false, psycho_aq: true, bf: 2 };

const ENCODERS: EncoderSpec[] = [
  {
    id: "obs_nvenc_h264_tex",
    label: "NVIDIA NVENC H.264",
    vendor: "nvidia",
    obs: "new",
    fields: [rc(["CBR", "VBR"]), BITRATE, KEYINT, { key: "preset", label: "Preset", type: "select", options: NV_PRESETS, hint: "Slower presets look better and cost the graphics card more." }, ...NV_COMMON, { key: "adaptive_quantization", label: "Adaptive quantization", type: "bool", hint: "Sharper detail where the eye looks." }, NV_BF],
    defaults: { rate_control: "CBR", keyint_sec: 2, preset: "p5", tune: "hq", multipass: "qres", profile: "high", lookahead: false, adaptive_quantization: true, bf: 2 },
  },
  {
    id: "jim_nvenc",
    label: "NVIDIA NVENC H.264",
    vendor: "nvidia",
    obs: "old",
    os: "windows",
    fields: OLD_NVENC_FIELDS,
    defaults: OLD_NVENC_DEFAULTS,
  },
  {
    // OBS before 31 on Linux: FFmpeg's NVENC, with the same settings as jim_nvenc (OBS 30's obs-ffmpeg-nvenc.c).
    id: "ffmpeg_nvenc",
    label: "NVIDIA NVENC H.264",
    vendor: "nvidia",
    obs: "old",
    os: "linux",
    fields: OLD_NVENC_FIELDS,
    defaults: OLD_NVENC_DEFAULTS,
  },
  {
    // Linux: AMD and Intel encode through VAAPI (OBS's obs-ffmpeg-vaapi.c); OBS picks the card itself.
    id: "ffmpeg_vaapi_tex",
    label: "VAAPI H.264",
    vendor: ["amd", "intel"],
    os: "linux",
    fields: [rc(["CBR", "VBR"]), BITRATE, KEYINT, { key: "bf", label: "B-frames", type: "number", min: 0, max: 4, step: 1 }],
    defaults: { rate_control: "CBR", keyint_sec: 2, bf: 0 },
  },
  {
    id: "h264_texture_amf",
    label: "AMD H.264",
    vendor: "amd",
    os: "windows",
    fields: [rc(["CBR", "VBR"]), BITRATE, KEYINT, { key: "preset", label: "Preset", type: "select", options: [["quality", "Quality"], ["balanced", "Balanced"], ["speed", "Speed"]] }, H264_PROFILE, { key: "bf", label: "B-frames", type: "number", min: 0, max: 3, step: 1 }],
    defaults: { rate_control: "CBR", keyint_sec: 2, preset: "quality", profile: "high", bf: 0 },
  },
  {
    id: "obs_qsv11_v2",
    label: "Intel QuickSync H.264",
    vendor: "intel",
    os: "windows",
    fields: [rc(["CBR", "VBR"]), BITRATE, KEYINT, H264_PROFILE],
    defaults: { rate_control: "CBR", keyint_sec: 2, profile: "high" },
  },
  {
    id: "obs_x264",
    label: "x264 (processor)",
    vendor: "any",
    fields: [
      rc(["CBR", "VBR", "ABR", "CRF"]),
      BITRATE,
      KEYINT,
      { key: "preset", label: "CPU usage preset", type: "select", options: X264_PRESETS, hint: "Slower presets look better but need a stronger processor." },
      { key: "profile", label: "Profile", type: "select", options: [["", "None"], ["high", "High"], ["main", "Main"], ["baseline", "Baseline"]] },
      { key: "tune", label: "Tune", type: "select", options: [["", "None"], ["film", "Film"], ["animation", "Animation"], ["grain", "Grain"], ["stillimage", "Still image"], ["fastdecode", "Fast decode"], ["zerolatency", "Zero latency"]] },
      { key: "x264opts", label: "x264 options", type: "text", hint: "Extra options separated by spaces. Leave empty unless you know you need one." },
    ],
    defaults: { rate_control: "CBR", keyint_sec: 2, preset: "veryfast", profile: "high", tune: "", x264opts: "" },
  },
];

/** Simple mode: OBS has no AMD choice on Linux (no AMF there). */
const SIMPLE_ENCODERS: Array<[string, string, Vendor]> = [
  ["nvenc", "NVIDIA NVENC H.264", "nvidia"],
  ["amd", "AMD H.264", "amd"],
  ["qsv", "Intel QuickSync H.264", "intel"],
  ["x264", "x264 (processor)", "any"],
];

/** Simple output mode: the video bitrate, and the preset of the NVIDIA or x264 encoder. */
function simpleFields(enc: string): Field[] {
  const fields: Field[] = [{ ...BITRATE, key: "VBitrate" }];
  if (enc.startsWith("nvenc")) fields.push({ key: "NVENCPreset2", label: "Preset", type: "select", options: NV_PRESETS });
  else if (enc === "x264") fields.push({ key: "Preset", label: "CPU usage preset", type: "select", options: X264_PRESETS });
  return fields;
}
const SIMPLE_DEFAULTS: Record<string, unknown> = { VBitrate: 6000, NVENCPreset2: "p5", Preset: "veryfast" };

const SCALE: Array<[string, string]> = [
  ["bilinear", "Bilinear (fastest, softest)"],
  ["area", "Area"],
  ["bicubic", "Bicubic (sharper)"],
  ["lanczos", "Lanczos (sharpest)"],
];
const FORMATS: Array<[string, string]> = [
  ["hybrid_mp4", "Hybrid MP4 (safe if OBS crashes)"],
  ["mkv", "MKV (safe if OBS crashes)"],
  ["mp4", "MP4"],
  ["mov", "MOV"],
  ["flv", "FLV"],
];

export interface ObsConfigView {
  profile: string;
  profiles: string[];
  obsVersion: string;
  mode: "Simple" | "Advanced";
  /** Something is running, so OBS keeps changes for the next stream (and cannot switch profiles). */
  busy: boolean;
  streaming: boolean;
  /** CamelBot found the profile's folder (needed for the Advanced encoder settings). */
  filesFound: boolean;
  destination: { type: string; service: string | null; server: string | null; keySet: boolean };
  encoder: {
    id: string;
    label: string;
    known: boolean;
    h264: boolean;
    fields: Field[];
    values: Record<string, unknown>;
    choices: Array<[string, string]>;
    /** The fields and starting values of each choice, so the panel can show them before switching. */
    specs: Record<string, { fields: Field[]; defaults: Record<string, unknown> }>;
  };
  video: { baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNum: number; fpsDen: number; scaleType: string; scaleOptions: Array<[string, string]> };
  audio: { sampleRate: number; channels: string; bitrate: number };
  network: { reconnect: boolean; retryDelay: number; maxRetries: number; obsDynamic: boolean; delay: boolean; delaySec: number; autoBitrate: boolean; floor: number };
  recording: { path: string; format: string; formatOptions: Array<[string, string]> };
}

export interface Detection {
  at: number;
  pc: PcInfo;
  upload: { mbps: number; samples: number[] };
  plan: Plan;
}

export interface ObsConfigDeps {
  obs: ObsBridge;
  settings: SettingsStore;
  activity: ActivityLog;
  log: Logger;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Tests: the PC without asking Windows. */
  detectPc?: () => Promise<PcInfo>;
}

export const CAMELBOT_PROFILE = "CamelBot";

const isTrue = (v: string | null | undefined) => v === "true" || v === "1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * OBS's settings folders for this user, once OBS has run (CamelBot runs in the streamer's own session): %APPDATA% on
 * Windows; on Linux ~/.config (or $XDG_CONFIG_HOME) for OBS from apt, and the Flatpak's own folder.
 */
export function obsRoots(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home = homedir()): string[] {
  return obsRootCandidates(env, platform, home).filter((root) => existsSync(join(root, "basic", "profiles")));
}

/** Every place OBS keeps its settings on this system, whether or not OBS has been opened yet (Linux: the usual one, then the Flatpak's). */
export function obsRootCandidates(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home = homedir()): string[] {
  if (platform === "linux") return [join(env.XDG_CONFIG_HOME || join(home, ".config"), "obs-studio"), join(home, ".var", "app", "com.obsproject.Studio", "config", "obs-studio")];
  return env.APPDATA ? [join(env.APPDATA, "obs-studio")] : [];
}

/** Does this encoder fit the PC's graphics cards, system and OBS version? */
function fits(e: EncoderSpec, vendors: Set<string>, linux: boolean, major: number): boolean {
  const v = ([] as Vendor[]).concat(e.vendor);
  return (v.includes("any") || v.some((x) => vendors.has(x))) && (!e.os || (e.os === "linux") === linux) && (!e.obs || (e.obs === "new") === major >= 31);
}

/** The folder of the profile with this name ([General] Name in its basic.ini), the newest if several have it. */
export function findProfileDir(roots: string[], name: string): string | null {
  let best: { dir: string; at: number } | null = null;
  for (const root of roots) {
    const base = join(root, "basic", "profiles");
    let dirs: string[] = [];
    try {
      dirs = readdirSync(base);
    } catch {
      continue;
    }
    for (const d of dirs) {
      const file = join(base, d, "basic.ini");
      try {
        const ini = Ini.parse(readFileSync(file, "utf8"));
        if (ini.get("General", "Name") !== name) continue;
        const at = statSync(file).mtimeMs;
        if (!best || at > best.at) best = { dir: join(base, d), at };
      } catch {
        /* not a profile */
      }
    }
  }
  return best?.dir ?? null;
}

function readJson(file: string): Record<string, unknown> {
  try {
    const v = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Writes through a temporary file, keeping the old one as .bak the way OBS does. */
function writeSafe(file: string, text: string): void {
  if (existsSync(file)) copyFileSync(file, `${file}.bak`);
  const tmp = `${file}.camelbot-tmp`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, file);
}

/** Checks one value against its field; returns the cleaned value or throws a plain-words error. */
export function cleanValue(f: Field, v: unknown, current?: unknown): unknown {
  switch (f.type) {
    case "number": {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) throw new Error(`${f.label} must be a number`);
      const r = Math.round(n);
      if ((f.min !== undefined && r < f.min) || (f.max !== undefined && r > f.max)) throw new Error(`${f.label} must be between ${f.min} and ${f.max}`);
      return r;
    }
    case "bool":
      return v === true || v === "true";
    case "select": {
      const s = String(v ?? "");
      if (!f.options?.some(([o]) => o === s) && s !== current) throw new Error(`${f.label}: "${s}" is not one of the choices`);
      return s;
    }
    case "text":
      return String(v ?? "")
        .replace(/[\r\n]+/g, " ")
        .slice(0, 500);
  }
}

export class ObsConfig {
  private detection: Detection | null = null;
  private pc: PcInfo | null = null;
  private readonly now: () => number;

  constructor(private readonly d: ObsConfigDeps) {
    this.now = d.now ?? Date.now;
  }

  /** OBS's settings folders on this PC. */
  roots(): string[] {
    return obsRoots();
  }

  private async param(category: string, name: string): Promise<string | null> {
    try {
      const r = await this.d.obs.request<{ parameterValue?: string | null; defaultParameterValue?: string | null }>("GetProfileParameter", { parameterCategory: category, parameterName: name });
      return r.parameterValue ?? r.defaultParameterValue ?? null;
    } catch {
      return null;
    }
  }

  private async setParam(category: string, name: string, value: string | number | boolean): Promise<void> {
    await this.d.obs.request("SetProfileParameter", { parameterCategory: category, parameterName: name, parameterValue: String(value) });
  }

  private async pcInfo(): Promise<PcInfo> {
    if (!this.pc) this.pc = await (this.d.detectPc ?? detectPc)();
    return this.pc;
  }

  private async obsMajor(): Promise<{ version: string; major: number }> {
    const v = await this.d.obs.request<{ obsVersion?: string }>("GetVersion").catch(() => ({ obsVersion: "" }));
    const version = v.obsVersion ?? "";
    return { version, major: Number(/^(\d+)/.exec(version)?.[1] ?? 0) };
  }

  private connected(): void {
    if (!this.d.obs.snapshot().connected) throw new Error("OBS is not connected");
  }

  private currentProfile(): { name: string; list: string[] } {
    const p = this.d.obs.snapshot().profiles;
    if (!p.current) throw new Error("OBS has not said which profile is open");
    return { name: p.current, list: p.list };
  }

  /** The encoders this PC can use for Kick (H.264 only), for this OBS. */
  private async encoderChoices(major: number): Promise<EncoderSpec[]> {
    const pc = await this.pcInfo();
    const vendors = new Set(pc.gpus.map((g) => g.vendor));
    return ENCODERS.filter((e) => fits(e, vendors, Boolean(pc.linux), major));
  }

  async read(): Promise<ObsConfigView> {
    this.connected();
    const snap = this.d.obs.snapshot();
    const { name: profile, list } = this.currentProfile();
    const { version, major } = await this.obsMajor();
    const dir = findProfileDir(this.roots(), profile);
    const mode = (await this.param("Output", "Mode"))?.toLowerCase() === "advanced" ? "Advanced" : "Simple";
    const advanced = mode === "Advanced";

    const svc = await this.d.obs.request<{ streamServiceType?: string; streamServiceSettings?: Record<string, unknown> }>("GetStreamServiceSettings").catch(() => ({}) as { streamServiceType?: string; streamServiceSettings?: Record<string, unknown> });
    const ss = svc.streamServiceSettings ?? {};
    const destination = {
      type: svc.streamServiceType ?? "rtmp_custom",
      service: typeof ss.service === "string" ? ss.service : null,
      server: typeof ss.server === "string" ? ss.server : null,
      keySet: typeof ss.key === "string" && ss.key.length > 0,
    };

    let encoder: ObsConfigView["encoder"];
    if (advanced) {
      const id = (await this.param("AdvOut", "Encoder")) ?? "obs_x264";
      const spec = ENCODERS.find((e) => e.id === id);
      const choices = await this.encoderChoices(major);
      const values = dir ? readJson(join(dir, "streamEncoder.json")) : {};
      const fields = spec?.fields ?? [rc(["CBR", "VBR"]), BITRATE, KEYINT];
      const shown: Record<string, unknown> = {};
      for (const f of fields) shown[f.key] = values[f.key] ?? spec?.defaults[f.key] ?? (f.key === "bitrate" ? 2500 : f.type === "bool" ? false : "");
      encoder = {
        id,
        label: spec?.label ?? id,
        known: Boolean(spec),
        h264: !/hevc|av1|265/i.test(id),
        fields,
        values: shown,
        choices: [...choices.map((e): [string, string] => [e.id, e.label]), ...(spec && choices.some((c) => c.id === id) ? [] : [[id, spec?.label ?? id] as [string, string]])],
        specs: Object.fromEntries(choices.map((e) => [e.id, { fields: e.fields, defaults: { ...e.defaults, bitrate: values.bitrate ?? 6000 } }])),
      };
    } else {
      const enc = (await this.param("SimpleOutput", "StreamEncoder")) ?? "x264";
      const pc = await this.pcInfo();
      const vendors = new Set(pc.gpus.map((g) => g.vendor));
      const choices = SIMPLE_ENCODERS.filter(([id, , v]) => (v === "any" || vendors.has(v)) && !(pc.linux && id === "amd")).map(([id, label]): [string, string] => [id, label]);
      if (!choices.some(([c]) => c === enc)) choices.push([enc, enc]);
      const values: Record<string, unknown> = {
        VBitrate: Number((await this.param("SimpleOutput", "VBitrate")) ?? 2500),
        NVENCPreset2: (await this.param("SimpleOutput", "NVENCPreset2")) ?? "p5",
        Preset: (await this.param("SimpleOutput", "Preset")) ?? "veryfast",
      };
      const specs = Object.fromEntries(choices.map(([id]) => [id, { fields: simpleFields(id), defaults: { ...SIMPLE_DEFAULTS, ...values } }]));
      encoder = { id: enc, label: choices.find(([c]) => c === enc)?.[1] ?? enc, known: true, h264: !/hevc|av1/i.test(enc), fields: simpleFields(enc), values, choices, specs };
    }

    const v = await this.d.obs.request<{ baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNumerator: number; fpsDenominator: number }>("GetVideoSettings");
    const track = Number((await this.param("AdvOut", "TrackIndex")) ?? 1) || 1;
    const s = this.d.settings.get().obs;
    return {
      profile,
      profiles: list,
      obsVersion: version,
      mode,
      busy: this.d.obs.outputsActive(),
      streaming: Boolean(snap.stream?.active),
      filesFound: Boolean(dir),
      destination,
      encoder,
      video: {
        baseWidth: v.baseWidth,
        baseHeight: v.baseHeight,
        outputWidth: v.outputWidth,
        outputHeight: v.outputHeight,
        fpsNum: v.fpsNumerator,
        fpsDen: v.fpsDenominator,
        scaleType: (await this.param("Video", "ScaleType")) ?? "bicubic",
        scaleOptions: SCALE,
      },
      audio: {
        sampleRate: Number((await this.param("Audio", "SampleRate")) ?? 48000),
        channels: (await this.param("Audio", "ChannelSetup")) ?? "Stereo",
        bitrate: Number((advanced ? await this.param("AdvOut", `Track${track}Bitrate`) : await this.param("SimpleOutput", "ABitrate")) ?? 160),
      },
      network: {
        reconnect: isTrue(await this.param("Output", "Reconnect")),
        retryDelay: Number((await this.param("Output", "RetryDelay")) ?? 2),
        maxRetries: Number((await this.param("Output", "MaxRetries")) ?? 25),
        obsDynamic: isTrue(await this.param("Output", "DynamicBitrate")),
        delay: isTrue(await this.param("Output", "DelayEnable")),
        delaySec: Number((await this.param("Output", "DelaySec")) ?? 20),
        autoBitrate: s.autoBitrate,
        floor: s.bitrateFloor,
      },
      recording: {
        path: (advanced ? await this.param("AdvOut", "RecFilePath") : await this.param("SimpleOutput", "FilePath")) ?? "",
        format: (advanced ? await this.param("AdvOut", "RecFormat2") : await this.param("SimpleOutput", "RecFormat2")) ?? "mkv",
        formatOptions: FORMATS,
      },
    };
  }

  /** OBS answers a profile request before it has switched (OBS 33 does it on its own thread): wait for it. */
  private async waitForProfile(name: string, timeoutMs = 10_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const r = await this.d.obs.request<{ currentProfileName?: string }>("GetProfileList");
      if (r.currentProfileName === name) {
        // OBS sets up video and outputs right after it reports the new name.
        await sleep(400);
        return;
      }
      if (Date.now() > until) throw new Error(`OBS did not switch to the profile "${name}"`);
      await sleep(200);
    }
  }

  private async switchProfile(name: string): Promise<void> {
    await this.d.obs.request("SetCurrentProfile", { profileName: name });
    await this.waitForProfile(name);
  }

  /** Switches to another profile and back, so OBS builds its outputs again (encoder type, output mode). */
  private async reloadProfile(): Promise<boolean> {
    const { name, list } = this.currentProfile();
    const other = list.find((p) => p !== name);
    if (!other || this.d.obs.outputsActive()) return false;
    await this.d.obs.hold(async () => {
      await this.switchProfile(other);
      await this.switchProfile(name);
    });
    return true;
  }

  private note(text: string): void {
    this.d.activity.add("obs", `${text} from the panel`);
  }

  /** Where the stream goes. A key left empty keeps the one OBS has (it is never sent to the panel). */
  async saveDestination(server: string, key: string): Promise<string> {
    this.connected();
    if (this.d.obs.snapshot().stream?.active) throw new Error("Stop the stream first: OBS cannot change where it streams while live.");
    const url = server.trim();
    if (!/^rtmps?:\/\/[^\s/]+/i.test(url)) throw new Error("The server address starts with rtmp:// or rtmps://");
    const cur = await this.d.obs.request<{ streamServiceSettings?: Record<string, unknown> }>("GetStreamServiceSettings").catch(() => ({}) as { streamServiceSettings?: Record<string, unknown> });
    const oldKey = typeof cur.streamServiceSettings?.key === "string" ? cur.streamServiceSettings.key : "";
    const newKey = key.trim() || oldKey;
    if (!newKey) throw new Error("Paste the stream key from Kick (Settings → Stream URL & Key)");
    await this.d.obs.request("SetStreamServiceSettings", { streamServiceType: "rtmp_custom", streamServiceSettings: { server: url, key: newKey, use_auth: false, bwtest: false } });
    await this.d.obs.refreshSetup();
    this.note(key.trim() ? "Stream server and key changed" : "Stream server changed");
    return "Saved. The next stream goes there.";
  }

  /** The encoder: its type and settings. Returns what happens when. */
  async saveEncoder(id: string, values: Record<string, unknown>): Promise<string> {
    const view = await this.read();
    const live = view.busy;
    if (view.mode === "Simple") {
      if (id !== view.encoder.id) {
        if (!view.encoder.choices.some(([c]) => c === id)) throw new Error("That encoder is not available here");
        if (live) throw new Error("Stop streaming and recording first to change the encoder.");
        await this.setParam("SimpleOutput", "StreamEncoder", id);
      }
      for (const f of simpleFields(id)) if (values[f.key] !== undefined) await this.setParam("SimpleOutput", f.key, String(cleanValue(f, values[f.key], view.encoder.values[f.key])));
      await this.d.obs.refreshSetup();
      this.note("Encoder settings changed");
      return live ? "Saved. They apply from the next stream." : "Saved.";
    }

    const dir = findProfileDir(this.roots(), view.profile);
    if (!dir) throw new Error("CamelBot could not find this OBS profile's folder, so it cannot change the encoder settings.");
    const file = join(dir, "streamEncoder.json");
    const spec = ENCODERS.find((e) => e.id === id);
    const changing = id !== view.encoder.id;
    if (changing) {
      if (!spec || !view.encoder.choices.some(([c]) => c === id)) throw new Error("That encoder is not available here");
      if (live) throw new Error("Stop streaming and recording first to change the encoder.");
    }
    const fields = spec?.fields ?? view.encoder.fields;
    const old = readJson(file);
    // Another encoder starts from its own defaults; the bitrate, rate control and keyframes carry over.
    const next: Record<string, unknown> = changing ? { ...spec!.defaults, rate_control: old.rate_control ?? "CBR", bitrate: old.bitrate ?? 6000, keyint_sec: old.keyint_sec ?? 2 } : { ...old };
    for (const f of fields) if (values[f.key] !== undefined) next[f.key] = cleanValue(f, values[f.key], view.encoder.values[f.key]);
    writeSafe(file, JSON.stringify(next));
    if (changing) {
      await this.setParam("AdvOut", "Encoder", id);
      const reloaded = await this.reloadProfile();
      await this.d.obs.refreshSetup();
      this.note(`Encoder changed to ${spec!.label}`);
      return reloaded ? "Saved, and OBS loaded the new encoder." : "Saved. OBS uses the new encoder after it restarts.";
    }
    this.note("Encoder settings changed");
    return live ? "Saved. OBS uses them from the next stream; change the bitrate of this stream under Live bitrate." : "Saved. OBS uses them from the next stream.";
  }

  async saveMode(mode: "Simple" | "Advanced"): Promise<string> {
    this.connected();
    if (this.d.obs.outputsActive()) throw new Error("Stop streaming and recording first to change the output mode.");
    await this.setParam("Output", "Mode", mode);
    const reloaded = await this.reloadProfile();
    await this.d.obs.refreshSetup();
    this.note(`Output mode set to ${mode}`);
    return reloaded ? "Saved." : "Saved. OBS switches after it restarts.";
  }

  async saveVideo(v: { baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNum: number; fpsDen: number; scaleType: string }): Promise<string> {
    this.connected();
    if (!SCALE.some(([s]) => s === v.scaleType)) throw new Error("Unknown scale filter");
    if (this.d.obs.outputsActive()) throw new Error("Stop streaming and recording first: OBS cannot change video while they run.");
    // OBS reads the filter when it sets up video again, which SetVideoSettings does.
    await this.setParam("Video", "ScaleType", v.scaleType);
    await this.d.obs.setVideo(v);
    return "Saved.";
  }

  async saveAudio(a: { sampleRate: number; channels: string; bitrate: number }): Promise<string> {
    const view = await this.read();
    if (![44100, 48000].includes(a.sampleRate)) throw new Error("Sample rate is 44.1 or 48 kHz");
    if (!["Mono", "Stereo"].includes(a.channels)) throw new Error("Channels are Mono or Stereo");
    if (!(a.bitrate >= 64 && a.bitrate <= 320)) throw new Error("Audio bitrate is 64 to 320 kbps");
    const restart = a.sampleRate !== view.audio.sampleRate || a.channels !== view.audio.channels;
    await this.setParam("Audio", "SampleRate", a.sampleRate);
    await this.setParam("Audio", "ChannelSetup", a.channels);
    if (view.mode === "Advanced") {
      const track = Number((await this.param("AdvOut", "TrackIndex")) ?? 1) || 1;
      await this.setParam("AdvOut", `Track${track}Bitrate`, a.bitrate);
    } else await this.setParam("SimpleOutput", "ABitrate", a.bitrate);
    this.note("Audio settings changed");
    return restart ? "Saved. OBS uses the new sample rate or channels after it restarts." : "Saved. They apply from the next stream.";
  }

  async saveNetwork(n: { reconnect: boolean; retryDelay: number; maxRetries: number; obsDynamic: boolean; delay: boolean; delaySec: number; autoBitrate: boolean; floor: number }): Promise<string> {
    this.connected();
    const int = (v: number, min: number, max: number, what: string) => {
      if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${what} must be between ${min} and ${max}`);
      return Math.round(v);
    };
    await this.setParam("Output", "Reconnect", n.reconnect);
    await this.setParam("Output", "RetryDelay", int(n.retryDelay, 1, 30, "Retry delay"));
    await this.setParam("Output", "MaxRetries", int(n.maxRetries, 1, 10_000, "Retries"));
    await this.setParam("Output", "DynamicBitrate", n.obsDynamic);
    await this.setParam("Output", "DelayEnable", n.delay);
    await this.setParam("Output", "DelaySec", int(n.delaySec, 1, 1800, "Stream delay"));
    this.d.settings.update("obs", { autoBitrate: n.autoBitrate, bitrateFloor: int(n.floor, 1000, 8000, "The lowest bitrate") });
    this.note("Network settings changed");
    return this.d.obs.snapshot().stream?.active ? "Saved. OBS's own settings apply from the next stream; CamelBot's at once." : "Saved.";
  }

  async saveRecording(r: { path: string; format: string }): Promise<string> {
    const view = await this.read();
    if (!FORMATS.some(([f]) => f === r.format)) throw new Error("Unknown recording format");
    const path = r.path.trim();
    if (!isAbsolute(path) || (process.platform === "win32" && !/^[a-z]:\\/i.test(path))) {
      throw new Error(process.platform === "win32" ? "The folder is a full path like D:\\OBS Recordings" : "The folder is a full path like /home/you/Videos");
    }
    if (view.mode === "Advanced") {
      await this.setParam("AdvOut", "RecFilePath", path);
      await this.setParam("AdvOut", "RecFormat2", r.format);
    } else {
      await this.setParam("SimpleOutput", "FilePath", path);
      await this.setParam("SimpleOutput", "RecFormat2", r.format);
    }
    this.note("Recording settings changed");
    return view.busy ? "Saved. They apply to the next recording." : "Saved.";
  }

  // ---- Auto setup ---------------------------------------------------------

  lastDetection(): Detection | null {
    return this.detection;
  }

  /** Looks at the PC and the line and works out the settings. Takes about half a minute (the upload test). */
  async detect(): Promise<Detection> {
    this.connected();
    this.pc = null;
    const pc = await this.pcInfo();
    const upload = await measureUpload(this.d.fetchImpl ?? fetch);
    const { major } = await this.obsMajor();
    const v = await this.d.obs.request<{ baseWidth: number; baseHeight: number }>("GetVideoSettings");
    const plan = recommend(pc, upload.mbps, major, { width: v.baseWidth, height: v.baseHeight });
    this.detection = { at: this.now(), pc, upload, plan };
    this.d.log.info({ gpus: pc.gpus.map((g) => g.name), upload: upload.mbps, bitrate: plan.bitrate, size: `${plan.width}x${plan.height}@${plan.fps}` }, "OBS auto setup measured");
    return this.detection;
  }

  /**
   * Puts the measured settings in OBS's "CamelBot" profile (made if missing; the owner's other profiles stay as they
   * are) and switches to it. The new profile starts as a copy of the open one (where it streams, recording, hotkeys),
   * then takes the new encoder, video, audio and network settings.
   */
  async applyDetection(): Promise<{ profile: string; checks: string[] }> {
    this.connected();
    const det = this.detection;
    if (!det) throw new Error("Run the check first");
    if (this.d.obs.outputsActive()) throw new Error("Stop streaming, recording, the replay buffer and the virtual camera first: OBS cannot switch profiles while they run.");
    const plan = det.plan;
    const roots = this.roots();
    const { name: open, list } = this.currentProfile();
    const baseDir = findProfileDir(roots, open);
    if (!baseDir) throw new Error("CamelBot could not find the open profile's folder");

    // Every switch below rebuilds OBS's video: no stats requests meanwhile (see ObsBridge.hold).
    const dir = await this.d.obs.hold(() => this.writeProfile(plan, open, list, baseDir, roots));
    this.d.settings.update("obs", { autoBitrate: true, bitrateFloor: plan.floor });

    // Read back what OBS loaded.
    const checks: string[] = [];
    const got = await this.d.obs.request<{ outputWidth: number; outputHeight: number; fpsNumerator: number; fpsDenominator: number }>("GetVideoSettings");
    const mode = await this.param("Output", "Mode");
    const enc = await this.param("AdvOut", "Encoder");
    const saved = readJson(join(dir, "streamEncoder.json"));
    if (got.outputWidth !== plan.width || got.outputHeight !== plan.height) checks.push(`OBS shows ${got.outputWidth}×${got.outputHeight}, not ${plan.width}×${plan.height}`);
    if (Math.round(got.fpsNumerator / Math.max(1, got.fpsDenominator)) !== plan.fps) checks.push(`OBS shows ${got.fpsNumerator}/${got.fpsDenominator} fps, not ${plan.fps}`);
    if (mode?.toLowerCase() !== "advanced") checks.push(`OBS shows output mode ${mode ?? "?"}`);
    if (enc !== plan.encoderId) checks.push(`OBS shows encoder ${enc ?? "?"}`);
    if (saved.bitrate !== plan.bitrate) checks.push("The encoder settings file did not keep the bitrate");
    await this.d.obs.refreshSetup();
    this.note(`OBS set up for Kick: profile "${CAMELBOT_PROFILE}", ${plan.width}×${plan.height} at ${plan.fps} fps, ${plan.bitrate} kbps`);
    this.d.log.info({ dir, checks }, "OBS CamelBot profile applied");
    return { profile: CAMELBOT_PROFILE, checks };
  }

  /** Makes (or steps away from) the CamelBot profile, writes its files, and switches to it. Returns its folder. */
  private async writeProfile(plan: Plan, open: string, list: string[], baseDir: string, roots: string[]): Promise<string> {
    if (!list.includes(CAMELBOT_PROFILE)) {
      await this.d.obs.request("CreateProfile", { profileName: CAMELBOT_PROFILE });
      await this.waitForProfile(CAMELBOT_PROFILE);
      // CreateProfile opens the new profile; step back so its files can be written while OBS is not using them.
      await this.switchProfile(open);
    } else if (open === CAMELBOT_PROFILE) {
      const other = list.find((p) => p !== CAMELBOT_PROFILE);
      if (!other) throw new Error("OBS needs a second profile to switch away while CamelBot writes this one");
      await this.switchProfile(other);
    }
    let dir: string | null = null;
    for (let i = 0; i < 25 && !dir; i++) {
      dir = findProfileDir(roots, CAMELBOT_PROFILE);
      if (!dir) await sleep(200);
    }
    if (!dir) throw new Error("OBS made the CamelBot profile but CamelBot cannot find its folder");

    const v = await this.d.obs.request<{ baseWidth: number; baseHeight: number }>("GetVideoSettings");
    // Sign-ins to Twitch or YouTube belong to the old profile; the Kick stream does not use them.
    const text = dropSections(readFileSync(join(baseDir, "basic.ini"), "utf8"), ["Twitch", "Auth", "YouTube"]);
    const out = Ini.parse(text)
      .set("General", "Name", CAMELBOT_PROFILE)
      .set("Output", "Mode", "Advanced")
      .set("Output", "DynamicBitrate", false)
      .set("Output", "Reconnect", true)
      .set("AdvOut", "Encoder", plan.encoderId)
      .set("AdvOut", "TrackIndex", 1)
      .set("AdvOut", "Track1Bitrate", plan.audioBitrate)
      .set("AdvOut", "UseRescale", false)
      .set("AdvOut", "ApplyServiceSettings", true)
      .set("Video", "BaseCX", v.baseWidth)
      .set("Video", "BaseCY", v.baseHeight)
      .set("Video", "OutputCX", plan.width)
      .set("Video", "OutputCY", plan.height)
      .set("Video", "FPSType", 2)
      .set("Video", "FPSNum", plan.fps)
      .set("Video", "FPSDen", 1)
      .set("Video", "FPSCommon", plan.fps)
      .set("Video", "ScaleType", "lanczos")
      .set("Audio", "SampleRate", 48000)
      .set("Audio", "ChannelSetup", "Stereo");
    if (dir !== baseDir) {
      for (const f of ["service.json", "recordEncoder.json"]) if (existsSync(join(baseDir, f))) copyFileSync(join(baseDir, f), join(dir, f));
    }
    writeSafe(join(dir, "basic.ini"), out.toString());
    writeSafe(join(dir, "streamEncoder.json"), JSON.stringify(plan.encoderSettings));
    await this.switchProfile(CAMELBOT_PROFILE);
    return dir;
  }
}

/** Removes whole sections from ini text. */
export function dropSections(text: string, names: string[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let skip = false;
  for (const line of lines) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line.replace(/^\uFEFF/, ""));
    if (head) skip = names.includes(head[1]!);
    if (!skip) out.push(line);
  }
  return out.join(eol);
}
