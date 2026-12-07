import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { join } from "node:path";

/**
 * OBS auto setup (owner, 6 Dec 2026): looks at this PC (graphics card, processor, memory) and the upload speed, and
 * picks stream settings within Kick's limits. Kick's help page "How to stream on KICK.com" (read 6 Dec 2026): at most
 * 8000 kbps, 1920×1080, 60 fps, H.264 only, CBR, keyframes every 2 s, stereo at most 48 kHz. Its NVENC table says
 * P6 / Ultra Low Latency / single pass / main; CamelBot keeps P6 with OBS's quality tune, two-pass (quarter res),
 * High profile and 2 B-frames, which the owner's stream already used on Kick and which look sharper at the same
 * bitrate.
 */

export const KICK_LIMITS = { maxBitrate: 8000, maxWidth: 1920, maxHeight: 1080, maxFps: 60, keyintSec: 2, audioKbps: 160 } as const;

export type GpuVendor = "nvidia" | "amd" | "intel" | "other";

export interface PcInfo {
  gpus: Array<{ name: string; vendor: GpuVendor }>;
  cpu: string;
  cores: number;
  threads: number;
  ramGb: number;
  /** Linux: OBS has VAAPI for AMD and Intel, and no AMF; NVENC before OBS 31 is the FFmpeg one. */
  linux?: boolean;
}

export interface Plan {
  encoderId: string;
  encoderName: string;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  /** CamelBot's automatic lowering never goes under this (owner: no blurry stream). */
  floor: number;
  audioBitrate: number;
  encoderSettings: Record<string, unknown>;
  why: string[];
}

function vendorOf(name: string): GpuVendor {
  if (/nvidia|geforce|rtx|gtx|quadro/i.test(name)) return "nvidia";
  if (/\bamd\b|radeon/i.test(name)) return "amd";
  if (/intel|\barc\b|iris|uhd graphics/i.test(name)) return "intel";
  return "other";
}

/** Virtual screens (Parsec, remote desktop, the basic display driver) are not graphics cards. */
const VIRTUAL = /parsec|virtual|basic display|remote|meta|spacedesk|idd|citrix|vmware|hyper-v/i;

export function parseGpus(json: string): PcInfo["gpus"] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const list = (Array.isArray(raw) ? raw : [raw]) as Array<{ Name?: unknown }>;
  return list
    .map((g) => String(g?.Name ?? "").trim())
    .filter((n) => n && !VIRTUAL.test(n))
    .map((name) => ({ name, vendor: vendorOf(name) }));
}

/** Linux: the graphics cards in `lspci -mm` ("VGA compatible controller", "3D controller", "Display controller"). */
export function parseLspci(text: string): PcInfo["gpus"] {
  const gpus: PcInfo["gpus"] = [];
  for (const line of text.split(/\r?\n/)) {
    const q = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
    if (q.length < 3 || !/vga|3d controller|display controller/i.test(q[0]!)) continue;
    const name = `${q[1]} ${q[2]}`.replace(/\s+/g, " ").trim();
    if (!VIRTUAL.test(name)) gpus.push({ name, vendor: vendorOf(name) });
  }
  return gpus;
}

const PCI_VENDORS: Record<string, { name: string; vendor: GpuVendor }> = {
  "0x10de": { name: "NVIDIA graphics card", vendor: "nvidia" },
  "0x1002": { name: "AMD graphics card", vendor: "amd" },
  "0x8086": { name: "Intel graphics", vendor: "intel" },
};

/** Linux without lspci: the vendor of each card the kernel shows (/sys/class/drm/card<n>/device/vendor). */
export function sysGpus(drm = "/sys/class/drm"): PcInfo["gpus"] {
  let cards: string[] = [];
  try {
    cards = readdirSync(drm).filter((c) => /^card\d+$/.test(c));
  } catch {
    return [];
  }
  const gpus: PcInfo["gpus"] = [];
  for (const card of cards) {
    try {
      const known = PCI_VENDORS[readFileSync(join(drm, card, "device", "vendor"), "utf8").trim().toLowerCase()];
      if (known) gpus.push(known);
    } catch {
      /* not a PCI card */
    }
  }
  return gpus;
}

const output = (file: string, args: string[]) =>
  new Promise<string | null>((resolve) => {
    execFile(file, args, { timeout: 15_000, windowsHide: true }, (err, stdout) => resolve(err ? null : stdout));
  });

/** The graphics cards (from Windows, or lspci on Linux), processor and memory. */
export async function detectPc(): Promise<PcInfo> {
  const linux = process.platform === "linux";
  let gpus: PcInfo["gpus"];
  if (linux) {
    const lspci = await output("lspci", ["-mm"]);
    gpus = lspci ? parseLspci(lspci) : [];
    if (!gpus.length) gpus = sysGpus();
  } else {
    gpus = parseGpus((await output("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_VideoController | Select-Object Name | ConvertTo-Json -Compress"])) ?? "[]");
  }
  const c = cpus();
  return {
    linux,
    gpus,
    cpu: (c[0]?.model ?? "?").replace(/\s+/g, " ").trim(),
    // Node only sees threads; most desktop processors run two per core.
    cores: Math.max(1, Math.round(c.length / 2)),
    threads: c.length,
    ramGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
  };
}

/**
 * Upload speed in Mbit/s: sends random data to Cloudflare's public speed test (speed.cloudflare.com, nothing about the
 * owner goes with it), 1, 4 and 8 MB, and takes the best of the larger sends (the first one includes the connection
 * warming up).
 */
export async function measureUpload(fetchImpl: typeof fetch): Promise<{ mbps: number; samples: number[] }> {
  const samples: number[] = [];
  for (const size of [1_000_000, 4_000_000, 8_000_000]) {
    const body = randomBytes(size);
    const t0 = performance.now();
    const res = await fetchImpl("https://speed.cloudflare.com/__up", { method: "POST", body, headers: { "content-type": "application/octet-stream" }, signal: AbortSignal.timeout(40_000) });
    await res.arrayBuffer().catch(() => undefined);
    if (!res.ok) throw new Error(`The speed test answered ${res.status}`);
    const seconds = (performance.now() - t0) / 1000;
    samples.push(Math.round(((size * 8) / seconds / 1e6) * 10) / 10);
    // A slow line: the bigger sends would only take long.
    if (seconds > 8) break;
  }
  const best = samples.length > 1 ? Math.max(...samples.slice(1)) : (samples[0] ?? 0);
  return { mbps: best, samples };
}

const STEPS: Array<{ min: number; width: number; height: number; fps: number }> = [
  { min: 6000, width: 1920, height: 1080, fps: 60 },
  { min: 4500, width: 1664, height: 936, fps: 60 },
  { min: 3500, width: 1280, height: 720, fps: 60 },
  { min: 2500, width: 1280, height: 720, fps: 30 },
  { min: 0, width: 852, height: 480, fps: 30 },
];

/** The output size for a width on this canvas (same shape, even numbers, never bigger than the canvas). */
export function outputFor(width: number, base: { width: number; height: number }): { width: number; height: number } {
  const w = Math.min(width, base.width);
  return { width: w - (w % 2), height: Math.round((base.height * w) / base.width / 2) * 2 };
}

/** Stream settings for this PC and line, within Kick's limits. */
export function recommend(pc: PcInfo, uploadMbps: number, obsMajor: number, base: { width: number; height: number }): Plan {
  const why: string[] = [];
  // A quarter of the line stays free for the game, chat and the line's own ups and downs.
  const usable = Math.floor((uploadMbps * 1000 * 0.75 - KICK_LIMITS.audioKbps) / 250) * 250;
  let bitrate = Math.max(1000, Math.min(KICK_LIMITS.maxBitrate, usable));
  why.push(
    usable >= KICK_LIMITS.maxBitrate
      ? `Upload ${uploadMbps} Mbps: Kick's maximum of ${KICK_LIMITS.maxBitrate} kbps fits with room to spare.`
      : `Upload ${uploadMbps} Mbps: ${bitrate} kbps leaves a quarter of the line free (Kick allows up to ${KICK_LIMITS.maxBitrate}).`,
  );

  const gpu = pc.gpus.find((g) => g.vendor === "nvidia") ?? pc.gpus.find((g) => g.vendor === "amd") ?? pc.gpus.find((g) => g.vendor === "intel");
  let step = STEPS.find((s) => bitrate >= s.min)!;
  let encoderId: string;
  let encoderName: string;
  let encoderSettings: Record<string, unknown>;
  const common = { rate_control: "CBR", bitrate, keyint_sec: KICK_LIMITS.keyintSec };
  if (gpu?.vendor === "nvidia") {
    // RTX 30 and newer have the encoder that P6 is made for; older cards get P5 so they keep up at 60 fps.
    const modern = /rtx\s*[3-9]\d{3}|rtx\s*a\d{3,4}|rtx\s*pro/i.test(gpu.name);
    const preset = modern ? "p6" : "p5";
    // Before OBS 31 the NVENC encoder was jim_nvenc on Windows and FFmpeg's on Linux, with the same settings.
    encoderId = obsMajor >= 31 ? "obs_nvenc_h264_tex" : pc.linux ? "ffmpeg_nvenc" : "jim_nvenc";
    encoderName = "NVIDIA NVENC H.264";
    encoderSettings =
      obsMajor >= 31
        ? { ...common, preset, tune: "hq", multipass: "qres", profile: "high", bf: 2, lookahead: false, adaptive_quantization: true }
        : { ...common, preset2: preset, tune: "hq", multipass: "qres", profile: "high", bf: 2, lookahead: false, psycho_aq: true };
    why.push(`${gpu.name}: its NVENC encoder does the work, so the game keeps the processor (preset ${preset.toUpperCase()}).`);
  } else if (pc.linux && (gpu?.vendor === "amd" || gpu?.vendor === "intel")) {
    // OBS on Linux reaches AMD and Intel encoders through VAAPI (Mesa or Intel's media driver).
    encoderId = "ffmpeg_vaapi_tex";
    encoderName = "VAAPI H.264";
    encoderSettings = { ...common, bf: 0 };
    why.push(`${gpu.name}: its encoder does the work through VAAPI, so the game keeps the processor.`);
  } else if (gpu?.vendor === "amd") {
    encoderId = "h264_texture_amf";
    encoderName = "AMD HW H.264";
    encoderSettings = { ...common, preset: "quality", profile: "high", bf: 0 };
    why.push(`${gpu.name}: its AMD encoder does the work, so the game keeps the processor.`);
  } else if (gpu?.vendor === "intel") {
    encoderId = "obs_qsv11_v2";
    encoderName = "Intel QuickSync H.264";
    encoderSettings = { ...common, profile: "high" };
    why.push(`${gpu.name}: Intel QuickSync does the work.`);
  } else {
    // The processor encodes: keep it within what a gaming PC can spare.
    encoderId = "obs_x264";
    encoderName = "x264 (processor)";
    encoderSettings = { ...common, preset: pc.threads >= 16 ? "veryfast" : "superfast", profile: "high", tune: "" };
    const cap = pc.threads >= 16 ? STEPS[1]! : STEPS[2]!;
    if (step.width > cap.width) step = cap;
    why.push(`No graphics card encoder found: the processor (${pc.cpu}, ${pc.threads} threads) encodes, so the picture stays at ${cap.height}p.`);
  }
  const out = outputFor(step.width, base);
  why.push(`${out.width}×${out.height} at ${step.fps} fps is the sharpest that ${bitrate} kbps carries well (Kick allows up to 1080p60).`);
  if (bitrate > 6000 && step.fps === 60 && out.height <= 1080) bitrate = Math.min(bitrate, KICK_LIMITS.maxBitrate);
  const floor = Math.min(bitrate, Math.max(2500, Math.round((bitrate * 0.6) / 250) * 250));
  why.push(`When the line struggles CamelBot lowers the bitrate step by step, never under ${floor} kbps so the picture does not turn blurry, and raises it again when it settles.`);
  return { encoderId, encoderName, width: out.width, height: out.height, fps: step.fps, bitrate, floor, audioBitrate: KICK_LIMITS.audioKbps, encoderSettings, why };
}
