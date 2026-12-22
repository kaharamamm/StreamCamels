import OBSWebSocket, { EventSubscription, OBSWebSocketError } from "obs-websocket-js/json";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import type { SecretStore, SettingsStore } from "../settings/settings.js";
import {
  ADDABLE_KINDS,
  ONLY_WITHOUT,
  KIND_FIELDS,
  MEDIA_TO_OBS,
  MONITOR_TO_OBS,
  kindLabel,
  monitorFromObs,
  unversioned,
  type FieldSpec,
  type MediaAction,
  type MonitorType,
  type TransformPreset,
} from "./inputs.js";
import { cameraFrameBox } from "../overlays/cameraFrame.js";
import { isLocalHost } from "./helpers.js";
import { boxOf, placeTo, readTransform, type Box, type ItemTransform } from "./layout.js";

export interface ObsSource {
  id: number;
  name: string;
  kind: string;
  label: string;
  enabled: boolean;
  locked: boolean;
  /** OBS's draw order (higher = on top). */
  index: number;
}

export interface ObsAudio {
  name: string;
  kind: string;
  muted: boolean;
  /** Fader in dB (-100 … 26). */
  db: number;
  /** Live level 0…1 from OBS's meters (-60 dB … 0 dB). */
  level: number;
  monitor: MonitorType;
  syncMs: number;
  /** 0 = left, 0.5 = centre, 1 = right. */
  balance: number;
}

export interface ObsSnapshot {
  configured: boolean;
  connected: boolean;
  /** Why it is not connected, in plain words. */
  problem: string | null;
  /** Not connected but OBS's program is open on this PC (its WebSocket server is off): the panel offers Find OBS. */
  serverOff?: boolean;
  version: string | null;
  stats: { fps: number; cpu: number; memoryMb: number; diskMb: number; renderMs: number; renderSkipped: number; renderTotal: number } | null;
  stream: { active: boolean; reconnecting: boolean; durationMs: number; kbps: number; skipped: number; total: number; congestion: number } | null;
  record: { active: boolean; paused: boolean; durationMs: number } | null;
  replay: { available: boolean; active: boolean };
  virtualCam: { available: boolean; active: boolean };
  studio: { enabled: boolean; preview: string | null };
  transitions: { current: string | null; durationMs: number | null; list: string[] };
  profiles: { current: string | null; list: string[] };
  collections: { current: string | null; list: string[] };
  scene: string | null;
  scenes: string[];
  sources: ObsSource[];
  audio: ObsAudio[];
  /** Every source OBS has (any scene), for "add existing source". */
  inputs: Array<{ name: string; kind: string; label: string }>;
  video: { baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNum: number; fpsDen: number } | null;
  output: { resolution: string; fps: string; mode: string; encoder: string | null; bitrate: string | null; service: string | null } | null;
  /** Source kinds this OBS can add, as [kind id, label]. */
  addable: Array<[string, string]>;
  /** One point per minute while streaming: average kbps and frames dropped in that minute. */
  history: Array<{ at: number; kbps: number; dropped: number }>;
}

export interface InputField extends FieldSpec {
  value: unknown;
  options?: Array<{ value: string; label: string; enabled: boolean }>;
}

export interface InputDetails {
  name: string;
  kind: string;
  label: string;
  fields: InputField[];
  /** Settings that differ from OBS's defaults (for the raw editor). */
  raw: Record<string, unknown>;
  filters: Array<{ name: string; kind: string; enabled: boolean; settings: Record<string, unknown> }>;
  filterKinds: string[];
  media: { state: string; durationMs: number | null; cursorMs: number | null } | null;
  browser: boolean;
}

type Client = Pick<OBSWebSocket, "connect" | "disconnect" | "call" | "on" | "off">;

export interface ObsBridgeDeps {
  settings: SettingsStore;
  secrets: SecretStore;
  activity: ActivityLog;
  log: Logger;
  now?: () => number;
  /** Tests pass a fake client. */
  createClient?: () => Client;
  /** Is OBS's program open on this PC? Tells "not running" from "server off" (issue #1). */
  running?: () => Promise<boolean>;
  /** Takes the port and password from OBS's own settings on this PC when they differ; true when they did. */
  sync?: () => boolean;
  pollMs?: number;
}

const HISTORY_MINUTES = 30;

function empty(configured: boolean, problem: string | null): ObsSnapshot {
  return {
    configured,
    connected: false,
    problem,
    version: null,
    stats: null,
    stream: null,
    record: null,
    replay: { available: false, active: false },
    virtualCam: { available: false, active: false },
    studio: { enabled: false, preview: null },
    transitions: { current: null, durationMs: null, list: [] },
    profiles: { current: null, list: [] },
    collections: { current: null, list: [] },
    scene: null,
    scenes: [],
    sources: [],
    audio: [],
    inputs: [],
    video: null,
    output: null,
    addable: [],
    history: [],
  };
}

/** OBS refused the password (or wants one): not a closed OBS. */
const authFailed = (err: unknown): boolean =>
  (err instanceof OBSWebSocketError && [4007, 4008, 4009].includes(err.code)) || /authentication/i.test((err as Error | undefined)?.message ?? "");

/**
 * Plain-words reason for a failed connection. `running`: whether OBS's program is open on this PC (null: unknown, or
 * OBS on another PC).
 */
export function obsProblem(err: unknown, hasPassword: boolean, running: boolean | null = null): string {
  if (authFailed(err)) return hasPassword ? "OBS refused the WebSocket password. Settings → OBS → Find OBS reads it again." : "OBS needs its WebSocket password: Settings → OBS → Find OBS reads it from OBS.";
  if (running === true) return "OBS is open, but CamelBot cannot reach its WebSocket server (it is off). Settings → OBS → Find OBS turns it on.";
  if (running === false) return "OBS is not running. Open OBS starts it.";
  return "OBS is not running, or its WebSocket server is off (Tools → WebSocket Server Settings).";
}

/** How long an open OBS may take to start its WebSocket server before the panel says the server is off. */
const SERVER_START_MS = 15_000;

const levelFromMul = (mul: number): number => {
  if (!(mul > 0)) return 0;
  const db = 20 * Math.log10(mul);
  return Math.min(1, Math.max(0, (db + 60) / 60));
};

/** Live link to OBS through its built-in WebSocket server: everything the panel shows and can change in OBS. */
export class ObsBridge {
  private client: Client | undefined;
  private snap: ObsSnapshot;
  private readonly listeners = new Set<(s: ObsSnapshot) => void>();
  private poll: NodeJS.Timeout | undefined;
  private retry: NodeJS.Timeout | undefined;
  private retryMs = 5000;
  /** When CamelBot first found OBS open with nothing answering (0: not now). */
  private offSince = 0;
  private stopped = true;
  private connecting = false;
  /** Goes up with every reconnect(), so a connection still being made for the old address is dropped. */
  private turn = 0;
  private lastBytes: { at: number; bytes: number } | undefined;
  private minute: { start: number; kbpsSum: number; n: number; skippedAtStart: number } | undefined;
  private lastEmit = 0;
  private emitTimer: NodeJS.Timeout | undefined;
  private kinds: string[] = [];
  private readonly now: () => number;
  private readonly unsubscribe: Array<() => void> = [];
  /** While OBS switches profiles or resets video, CamelBot asks it nothing that touches video (see hold()). */
  private holds = 0;
  private quietUntil = 0;
  private polling: Promise<void> | null = null;
  /** Screenshots on their way, which hold() lets finish first. */
  private readonly shots = new Set<Promise<unknown>>();

  constructor(private readonly d: ObsBridgeDeps) {
    this.now = d.now ?? Date.now;
    this.snap = empty(d.settings.get().obs.enabled, null);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const link = () => {
      const o = this.d.settings.get().obs;
      return `${o.enabled}|${o.host}|${o.port}`;
    };
    let current = link();
    this.unsubscribe.push(
      this.d.settings.onChange((_s, group) => {
        // Only a different address (or turning it on or off) needs a new connection, not CamelBot's own OBS options.
        if (group !== "obs" || link() === current) return;
        current = link();
        void this.reconnect();
      }),
      this.d.secrets.onChange((name) => {
        if (name === "obsPassword") void this.reconnect();
      }),
    );
    void this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const u of this.unsubscribe.splice(0)) u();
    clearInterval(this.poll);
    clearTimeout(this.retry);
    clearTimeout(this.emitTimer);
    const c = this.client;
    this.client = undefined;
    if (c) await c.disconnect().catch(() => undefined);
  }

  snapshot(): ObsSnapshot {
    return this.snap;
  }

  subscribe(listener: (s: ObsSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Connect now instead of waiting for the next retry (OBS was just started). */
  async reconnect(): Promise<void> {
    clearInterval(this.poll);
    clearTimeout(this.retry);
    const c = this.client;
    this.client = undefined;
    this.turn += 1;
    if (c) await c.disconnect().catch(() => undefined);
    this.retryMs = 5000;
    this.snap = empty(this.d.settings.get().obs.enabled, null);
    this.emit(true);
    void this.connect();
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.connecting || this.client) return;
    const cfg = this.d.settings.get().obs;
    if (!cfg.enabled) {
      this.snap = empty(false, null);
      this.emit(true);
      return;
    }
    this.connecting = true;
    const turn = this.turn;
    const client = this.d.createClient ? this.d.createClient() : new OBSWebSocket();
    try {
      const hello = await client.connect(`ws://${cfg.host}:${cfg.port}`, this.d.secrets.get("obsPassword"), {
        eventSubscriptions: EventSubscription.All | EventSubscription.InputVolumeMeters,
      });
      if (this.stopped || turn !== this.turn) {
        await client.disconnect().catch(() => undefined);
        return;
      }
      this.client = client;
      this.retryMs = 5000;
      this.offSince = 0;
      this.snap = { ...empty(true, null), connected: true, version: hello.obsWebSocketVersion ?? null };
      this.attach(client);
      await this.refreshAll();
      // Lost, or replaced by a reconnect, while OBS answered: this connection is over.
      if (this.client !== client) return;
      let polls = 0;
      this.poll = setInterval(() => {
        void this.pollStats();
        // OBS answers nothing while it loads its scenes, and it always has one: ask again until they are there.
        if (++polls % 2 === 0 && !this.snap.scenes.length && !this.quiet()) void this.refreshAll();
      }, this.d.pollMs ?? 2000);
      this.poll.unref?.();
      await this.pollStats();
      if (this.client !== client) return;
      this.d.activity.add("obs", `Connected to OBS (WebSocket ${this.snap.version ?? "?"})`);
      this.d.log.info({ version: this.snap.version }, "OBS connected");
    } catch (err) {
      if (this.stopped || turn !== this.turn) return;
      // OBS opened before StreamCamels, or its password changed: take OBS's own port and password and try again soon.
      const synced = isLocalHost(cfg.host) && (this.d.sync?.() ?? false);
      const running = this.d.running && isLocalHost(cfg.host) && !authFailed(err) ? await this.d.running().catch(() => null) : null;
      const now = this.now();
      if (running === true && !synced) this.offSince ||= now;
      else this.offSince = 0;
      // Just took OBS's own settings, or OBS opened moments ago (its server starts after its window): still connecting.
      const waiting = synced || (running === true && now - this.offSince < SERVER_START_MS);
      const problem = waiting ? null : obsProblem(err, Boolean(this.d.secrets.get("obsPassword")), running);
      if (problem && this.snap.problem !== problem) this.d.log.info({ err: (err as Error).message }, "OBS not reachable");
      this.snap = { ...empty(true, problem), serverOff: running === true && !waiting };
      this.emit(true);
      if (synced) this.retryMs = 1000;
      this.scheduleRetry();
    } finally {
      this.connecting = false;
      // reconnect() came meanwhile and could not start its own: now it can.
      if (turn !== this.turn) void this.connect();
    }
  }

  private scheduleRetry(): void {
    if (this.stopped) return;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.connect(), this.retryMs);
    this.retry.unref?.();
    this.retryMs = Math.min(this.retryMs * 2, 30_000);
  }

  private set(patch: Partial<ObsSnapshot>, force = false): void {
    this.snap = { ...this.snap, ...patch };
    this.emit(force);
  }

  private attach(client: Client): void {
    client.on("ConnectionClosed", () => {
      if (this.client !== client) return;
      this.client = undefined;
      clearInterval(this.poll);
      this.d.activity.add("obs", "Lost the connection to OBS");
      this.snap = empty(true, "OBS closed the connection (was it closed?). Retrying…");
      this.emit(true);
      this.scheduleRetry();
    });
    client.on("CurrentProgramSceneChanged", (e) => {
      this.set({ scene: e.sceneName });
      void this.refreshSources();
    });
    client.on("CurrentPreviewSceneChanged", (e) => this.set({ studio: { ...this.snap.studio, preview: e.sceneName } }));
    client.on("StudioModeStateChanged", (e) => {
      this.set({ studio: { ...this.snap.studio, enabled: e.studioModeEnabled } });
      void this.refreshStudio();
    });
    client.on("SceneListChanged", () => void this.refreshScenes());
    client.on("SceneNameChanged", () => void this.refreshScenes());
    client.on("SceneItemEnableStateChanged", (e) => {
      if (e.sceneName !== this.snap.scene) return;
      this.set({ sources: this.snap.sources.map((s) => (s.id === e.sceneItemId ? { ...s, enabled: e.sceneItemEnabled } : s)) });
    });
    client.on("SceneItemLockStateChanged", (e) => {
      if (e.sceneName !== this.snap.scene) return;
      this.set({ sources: this.snap.sources.map((s) => (s.id === e.sceneItemId ? { ...s, locked: e.sceneItemLocked } : s)) });
    });
    for (const ev of ["SceneItemCreated", "SceneItemRemoved", "SceneItemListReindexed"] as const) client.on(ev, () => void this.refreshSources());
    client.on("InputMuteStateChanged", (e) => this.patchAudio(e.inputName, { muted: e.inputMuted }));
    client.on("InputVolumeChanged", (e) => this.patchAudio(e.inputName, { db: e.inputVolumeDb }));
    client.on("InputAudioMonitorTypeChanged", (e) => this.patchAudio(e.inputName, { monitor: monitorFromObs(e.monitorType) }));
    client.on("InputAudioSyncOffsetChanged", (e) => this.patchAudio(e.inputName, { syncMs: e.inputAudioSyncOffset }));
    client.on("InputAudioBalanceChanged", (e) => this.patchAudio(e.inputName, { balance: e.inputAudioBalance }));
    for (const ev of ["InputCreated", "InputRemoved", "InputNameChanged"] as const)
      client.on(ev, () => {
        void this.refreshAudio();
        void this.refreshSources();
      });
    client.on("InputVolumeMeters", (e) => {
      const levels = new Map<string, number>();
      for (const input of e.inputs as Array<{ inputName?: string; inputLevelsMul?: number[][] }>) {
        if (!input.inputName) continue;
        const peak = Math.max(0, ...(input.inputLevelsMul ?? []).map((ch) => ch[1] ?? 0));
        levels.set(input.inputName, levelFromMul(peak));
      }
      this.set({ audio: this.snap.audio.map((a) => ({ ...a, level: levels.get(a.name) ?? 0 })) });
    });
    client.on("CurrentSceneTransitionChanged", (e) => this.set({ transitions: { ...this.snap.transitions, current: e.transitionName } }));
    client.on("CurrentSceneTransitionDurationChanged", (e) => this.set({ transitions: { ...this.snap.transitions, durationMs: e.transitionDuration } }));
    // A switch started in OBS itself: pause the stats until it is done (see hold()).
    client.on("CurrentProfileChanging", () => (this.quietUntil = Date.now() + 15_000));
    client.on("CurrentSceneCollectionChanging", () => (this.quietUntil = Date.now() + 15_000));
    client.on("CurrentProfileChanged", () => {
      this.quietUntil = Date.now() + 2000;
      void this.refreshProfiles();
      void this.refreshOutput();
    });
    client.on("ProfileListChanged", () => void this.refreshProfiles());
    client.on("CurrentSceneCollectionChanged", () => {
      this.quietUntil = Date.now() + 2000;
      void this.refreshAll();
    });
    client.on("SceneCollectionListChanged", () => void this.refreshProfiles());
    client.on("StreamStateChanged", (e) => {
      if (e.outputState === "OBS_WEBSOCKET_OUTPUT_STARTED") this.d.activity.add("obs", "OBS started streaming");
      if (e.outputState === "OBS_WEBSOCKET_OUTPUT_STOPPED") this.d.activity.add("obs", "OBS stopped streaming");
      this.lastBytes = undefined;
      void this.pollStats();
    });
    client.on("RecordStateChanged", (e) => {
      if (e.outputState === "OBS_WEBSOCKET_OUTPUT_STARTED") this.d.activity.add("obs", "Recording started");
      if (e.outputState === "OBS_WEBSOCKET_OUTPUT_STOPPED") this.d.activity.add("obs", `Recording stopped${e.outputPath ? ` · saved to ${e.outputPath}` : ""}`);
      void this.pollStats();
    });
    client.on("ReplayBufferStateChanged", (e) => this.set({ replay: { available: true, active: e.outputActive } }));
    client.on("ReplayBufferSaved", (e) => this.d.activity.add("obs", `Replay clip saved · ${e.savedReplayPath}`));
    client.on("VirtualcamStateChanged", (e) => this.set({ virtualCam: { available: true, active: e.outputActive } }));
  }

  private patchAudio(name: string, patch: Partial<ObsAudio>): void {
    this.set({ audio: this.snap.audio.map((a) => (a.name === name ? { ...a, ...patch } : a)) });
  }

  private async safe<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      this.d.log.debug({ err: (err as Error).message }, "OBS request failed");
      return undefined;
    }
  }

  /** Each part on its own: one OBS answer we do not understand never takes the others (or the connection) down. */
  private async refreshAll(): Promise<void> {
    const parts = [this.refreshScenes(), this.refreshAudio(), this.refreshOutput(), this.refreshStudio(), this.refreshTransitions(), this.refreshProfiles(), this.refreshOutputs(), this.refreshKinds()];
    for (const r of await Promise.allSettled(parts)) if (r.status === "rejected") this.d.log.debug({ err: String(r.reason) }, "OBS refresh part failed");
    await this.refreshSources().catch(() => undefined);
  }

  private async refreshScenes(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const res = await this.safe(() => c.call("GetSceneList"));
    if (!res) return;
    const scenes = ((res.scenes ?? []) as Array<{ sceneName?: string; sceneIndex?: number }>)
      .slice()
      .sort((a, b) => (b.sceneIndex ?? 0) - (a.sceneIndex ?? 0))
      .map((s) => String(s.sceneName ?? ""))
      .filter(Boolean);
    this.set({ scenes, scene: res.currentProgramSceneName ?? this.snap.scene });
  }

  private async refreshSources(): Promise<void> {
    const c = this.client;
    const scene = this.snap.scene;
    if (!c || !scene) return;
    const res = await this.safe(() => c.call("GetSceneItemList", { sceneName: scene }));
    if (!res) return;
    const sources = (
      (res.sceneItems ?? []) as Array<{ sceneItemId?: number; sourceName?: string; inputKind?: string | null; isGroup?: boolean; sceneItemEnabled?: boolean; sceneItemLocked?: boolean; sceneItemIndex?: number }>
    )
      .slice()
      .sort((a, b) => (b.sceneItemIndex ?? 0) - (a.sceneItemIndex ?? 0))
      .map((s) => {
        const kind = s.isGroup ? "group" : String(s.inputKind ?? "scene");
        return {
          id: Number(s.sceneItemId),
          name: String(s.sourceName ?? ""),
          kind,
          label: kindLabel(kind),
          enabled: Boolean(s.sceneItemEnabled),
          locked: Boolean(s.sceneItemLocked),
          index: Number(s.sceneItemIndex ?? 0),
        };
      });
    this.set({ sources });
  }

  private async refreshAudio(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const res = await this.safe(() => c.call("GetInputList"));
    if (!res) return;
    const inputs = (res.inputs ?? []) as Array<{ inputName?: string; inputKind?: string }>;
    const audio = await Promise.all(
      inputs.map(async (i): Promise<ObsAudio | undefined> => {
        const name = String(i.inputName ?? "");
        try {
          const [vol, mute] = await Promise.all([c.call("GetInputVolume", { inputName: name }), c.call("GetInputMute", { inputName: name })]);
          const [mon, sync, bal] = await Promise.all([
            this.safe(() => c.call("GetInputAudioMonitorType", { inputName: name })),
            this.safe(() => c.call("GetInputAudioSyncOffset", { inputName: name })),
            this.safe(() => c.call("GetInputAudioBalance", { inputName: name })),
          ]);
          const old = this.snap.audio.find((a) => a.name === name);
          return {
            name,
            kind: String(i.inputKind ?? ""),
            muted: mute.inputMuted,
            db: vol.inputVolumeDb,
            level: old?.level ?? 0,
            monitor: monitorFromObs(mon?.monitorType),
            syncMs: sync?.inputAudioSyncOffset ?? 0,
            balance: bal?.inputAudioBalance ?? 0.5,
          };
        } catch {
          return undefined; // not an audio source
        }
      }),
    );
    this.set({
      audio: audio.filter((a): a is ObsAudio => a !== undefined),
      inputs: inputs.map((i) => ({ name: String(i.inputName ?? ""), kind: String(i.inputKind ?? ""), label: kindLabel(String(i.inputKind ?? "")) })).filter((i) => i.name),
    });
  }

  private async refreshStudio(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const s = await this.safe(() => c.call("GetStudioModeEnabled"));
    const enabled = Boolean(s?.studioModeEnabled);
    const preview = enabled ? ((await this.safe(() => c.call("GetCurrentPreviewScene")))?.currentPreviewSceneName ?? null) : null;
    this.set({ studio: { enabled, preview } });
  }

  private async refreshTransitions(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const t = await this.safe(() => c.call("GetSceneTransitionList"));
    if (!t) return;
    const list = ((t.transitions ?? []) as Array<{ transitionName?: string }>).map((x) => String(x.transitionName ?? "")).filter(Boolean);
    const cur = await this.safe(() => c.call("GetCurrentSceneTransition"));
    this.set({ transitions: { list, current: t.currentSceneTransitionName ?? null, durationMs: cur?.transitionDuration ?? null } });
  }

  private async refreshProfiles(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const [p, sc] = await Promise.all([this.safe(() => c.call("GetProfileList")), this.safe(() => c.call("GetSceneCollectionList"))]);
    this.set({
      profiles: { current: p?.currentProfileName ?? null, list: p?.profiles ?? [] },
      collections: { current: sc?.currentSceneCollectionName ?? null, list: sc?.sceneCollections ?? [] },
    });
  }

  private async refreshOutputs(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const [rb, vc] = await Promise.all([this.safe(() => c.call("GetReplayBufferStatus")), this.safe(() => c.call("GetVirtualCamStatus"))]);
    this.set({
      replay: { available: rb !== undefined, active: Boolean(rb?.outputActive) },
      virtualCam: { available: vc !== undefined, active: Boolean(vc?.outputActive) },
    });
  }

  private async refreshKinds(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const res = await this.safe(() => c.call("GetInputKindList", { unversioned: false }));
    this.kinds = res?.inputKinds ?? [];
    const addable = ADDABLE_KINDS.filter((k) => !ONLY_WITHOUT[k] || !this.versioned(ONLY_WITHOUT[k]))
      .map((k) => this.versioned(k))
      .filter((k): k is string => k !== undefined)
      .map((k): [string, string] => [k, kindLabel(k)]);
    this.set({ addable });
  }

  /** "text_gdiplus" → "text_gdiplus_v3" (whatever this OBS has). */
  private versioned(kind: string): string | undefined {
    return this.kinds.find((k) => k === kind) ?? this.kinds.filter((k) => unversioned(k) === kind).sort().at(-1);
  }

  private async refreshOutput(): Promise<void> {
    const c = this.client;
    if (!c) return;
    const param = async (category: string, name: string): Promise<string | null> => {
      const r = await this.safe(() => c.call("GetProfileParameter", { parameterCategory: category, parameterName: name }));
      return r ? (r.parameterValue ?? r.defaultParameterValue ?? null) : null;
    };
    const video = await this.safe(() => c.call("GetVideoSettings"));
    if (!video) return;
    const mode = (await param("Output", "Mode")) ?? "Simple";
    const simple = mode.toLowerCase() === "simple";
    const encoder = simple ? await param("SimpleOutput", "StreamEncoder") : await param("AdvOut", "Encoder");
    const bitrate = simple ? await param("SimpleOutput", "VBitrate") : null;
    let service: string | null = null;
    const s = await this.safe(() => c.call("GetStreamServiceSettings"));
    if (s) {
      const settings = s.streamServiceSettings as { service?: string; server?: string };
      // Only the service name or the server's host: never the stream key.
      service = settings.service ?? (settings.server ? (/^[a-z]+:\/\/([^/]+)/i.exec(settings.server)?.[1] ?? null) : null);
    }
    const fps = video.fpsDenominator ? Math.round((video.fpsNumerator / video.fpsDenominator) * 100) / 100 : 0;
    this.set({
      video: { baseWidth: video.baseWidth, baseHeight: video.baseHeight, outputWidth: video.outputWidth, outputHeight: video.outputHeight, fpsNum: video.fpsNumerator, fpsDen: video.fpsDenominator },
      output: { resolution: `${video.outputWidth}×${video.outputHeight}`, fps: String(fps), mode, encoder, bitrate: bitrate ? `${bitrate} kbps` : null, service },
    });
  }

  /** OBS is switching profiles or resetting video right now. */
  private quiet(): boolean {
    return this.holds > 0 || Date.now() < this.quietUntil;
  }

  /**
   * Runs a profile switch or video change with CamelBot's stats requests paused. OBS 33's WebSocket server crashes OBS
   * when GetStats arrives while OBS rebuilds its video (seen 6 Dec 2026: obs_get_video during a profile switch), so
   * nothing that reads video goes out until OBS has settled.
   */
  async hold<T>(fn: () => Promise<T>, settleMs = 2000): Promise<T> {
    this.holds += 1;
    try {
      await Promise.allSettled([this.polling, ...this.shots]);
      return await fn();
    } finally {
      this.holds -= 1;
      this.quietUntil = Math.max(this.quietUntil, Date.now() + settleMs);
    }
  }

  private async pollStats(): Promise<void> {
    if (!this.client || this.quiet() || this.polling) return;
    this.polling = this.readStats().finally(() => (this.polling = null));
    await this.polling;
  }

  private async readStats(): Promise<void> {
    const c = this.client;
    if (!c) return;
    try {
      const [stats, stream, rec] = await Promise.all([c.call("GetStats"), c.call("GetStreamStatus"), c.call("GetRecordStatus")]);
      const now = this.now();
      let kbps = 0;
      if (stream.outputActive) {
        const prev = this.lastBytes;
        if (prev && now > prev.at && stream.outputBytes >= prev.bytes) kbps = Math.round(((stream.outputBytes - prev.bytes) * 8) / (now - prev.at));
        else kbps = this.snap.stream?.kbps ?? 0;
        this.lastBytes = { at: now, bytes: stream.outputBytes };
        this.track(now, kbps, stream.outputSkippedFrames);
      } else {
        this.lastBytes = undefined;
        this.minute = undefined;
      }
      this.snap = {
        ...this.snap,
        stats: {
          fps: Math.round(stats.activeFps * 100) / 100,
          cpu: Math.round(stats.cpuUsage * 10) / 10,
          memoryMb: Math.round(stats.memoryUsage),
          diskMb: Math.round(stats.availableDiskSpace),
          renderMs: Math.round(stats.averageFrameRenderTime * 100) / 100,
          renderSkipped: stats.renderSkippedFrames,
          renderTotal: stats.renderTotalFrames,
        },
        stream: {
          active: stream.outputActive,
          reconnecting: stream.outputReconnecting,
          durationMs: stream.outputDuration,
          kbps,
          skipped: stream.outputSkippedFrames,
          total: stream.outputTotalFrames,
          congestion: stream.outputCongestion,
        },
        record: { active: rec.outputActive, paused: Boolean(rec.outputPaused), durationMs: rec.outputDuration },
      };
      this.emit(true);
    } catch (err) {
      this.d.log.debug({ err }, "OBS stats failed");
    }
  }

  /** Per-minute averages for the bitrate chart. */
  private track(now: number, kbps: number, skipped: number): void {
    const m = this.minute;
    if (!m) {
      this.minute = { start: now, kbpsSum: kbps, n: 1, skippedAtStart: skipped };
      return;
    }
    if (now - m.start < 60_000) {
      m.kbpsSum += kbps;
      m.n += 1;
      return;
    }
    const point = { at: m.start, kbps: Math.round(m.kbpsSum / m.n), dropped: Math.max(0, skipped - m.skippedAtStart) };
    this.snap = { ...this.snap, history: [...this.snap.history, point].slice(-HISTORY_MINUTES) };
    this.minute = { start: now, kbpsSum: kbps, n: 1, skippedAtStart: skipped };
  }

  /** Pushes the snapshot to listeners, at most 5 times a second unless forced. */
  private emit(force = false): void {
    const now = this.now();
    if (force || now - this.lastEmit >= 200) {
      clearTimeout(this.emitTimer);
      this.emitTimer = undefined;
      this.lastEmit = now;
      for (const l of this.listeners) l(this.snap);
      return;
    }
    if (!this.emitTimer) {
      this.emitTimer = setTimeout(() => this.emit(true), 200);
      this.emitTimer.unref?.();
    }
  }

  private need(): Client {
    if (!this.client) throw new Error("OBS is not connected");
    return this.client;
  }

  private note(text: string): void {
    this.d.activity.add("obs", `${text} from the panel`);
  }

  private currentScene(): string {
    const s = this.snap.scene;
    if (!s) throw new Error("No current scene");
    return s;
  }

  // ---- Outputs ----------------------------------------------------------

  async startStream(): Promise<void> {
    await this.need().call("StartStream");
    this.note("Go live pressed");
  }

  async endStream(): Promise<void> {
    await this.need().call("StopStream");
    this.note("Stream ended");
  }

  async setRecording(on: boolean): Promise<void> {
    await this.need().call(on ? "StartRecord" : "StopRecord");
  }

  async pauseRecording(paused: boolean): Promise<void> {
    await this.need().call(paused ? "PauseRecord" : "ResumeRecord");
    this.note(paused ? "Recording paused" : "Recording resumed");
  }

  async replayBuffer(action: "start" | "stop" | "save"): Promise<void> {
    await this.need().call(action === "start" ? "StartReplayBuffer" : action === "stop" ? "StopReplayBuffer" : "SaveReplayBuffer");
    if (action !== "save") this.note(`Replay buffer ${action === "start" ? "started" : "stopped"}`);
  }

  async setVirtualCam(on: boolean): Promise<void> {
    await this.need().call(on ? "StartVirtualCam" : "StopVirtualCam");
    this.note(`Virtual camera ${on ? "started" : "stopped"}`);
  }

  // ---- Scenes and studio mode -------------------------------------------

  /** A small JPEG of a scene as a data URL (scene buttons, the program preview). */
  async screenshot(name: string, width = 384, quality = 70): Promise<string> {
    if (this.quiet()) throw new Error("OBS is switching settings; the picture is back in a moment");
    const shot = this.need().call("GetSourceScreenshot", { sourceName: name, imageFormat: "jpg", imageWidth: width, imageCompressionQuality: quality });
    this.shots.add(shot);
    try {
      return (await shot).imageData;
    } finally {
      this.shots.delete(shot);
    }
  }

  /** quiet: an order or a reward effect, which writes its own activity line. */
  async setScene(name: string, quiet = false): Promise<void> {
    await this.need().call("SetCurrentProgramScene", { sceneName: name });
    if (!quiet) this.note(`Switched to scene "${name}"`);
  }

  async setStudioMode(on: boolean): Promise<void> {
    await this.need().call("SetStudioModeEnabled", { studioModeEnabled: on });
    this.note(`Studio mode ${on ? "on" : "off"}`);
  }

  async setPreview(name: string): Promise<void> {
    await this.need().call("SetCurrentPreviewScene", { sceneName: name });
  }

  async transition(): Promise<void> {
    await this.need().call("TriggerStudioModeTransition");
    this.note(`Transitioned to "${this.snap.studio.preview ?? "preview"}"`);
  }

  async setTransition(name: string, durationMs?: number): Promise<void> {
    const c = this.need();
    if (name) await c.call("SetCurrentSceneTransition", { transitionName: name });
    if (durationMs !== undefined) await c.call("SetCurrentSceneTransitionDuration", { transitionDuration: Math.min(20_000, Math.max(50, Math.round(durationMs))) });
  }

  async createScene(name: string): Promise<void> {
    await this.need().call("CreateScene", { sceneName: name.trim() });
    this.note(`Created scene "${name.trim()}"`);
  }

  async renameScene(name: string, to: string): Promise<void> {
    await this.need().call("SetSceneName", { sceneName: name, newSceneName: to.trim() });
    this.note(`Renamed scene "${name}" to "${to.trim()}"`);
  }

  async removeScene(name: string): Promise<void> {
    await this.need().call("RemoveScene", { sceneName: name });
    this.note(`Deleted scene "${name}"`);
  }

  // ---- Sources in the current scene ---------------------------------------

  private source(id: number): ObsSource {
    const s = this.snap.sources.find((x) => x.id === id);
    if (!s) throw new Error("That source is not in the current scene");
    return s;
  }

  async setSourceEnabled(id: number, enabled: boolean): Promise<void> {
    const scene = this.currentScene();
    await this.need().call("SetSceneItemEnabled", { sceneName: scene, sceneItemId: id, sceneItemEnabled: enabled });
    this.note(`${enabled ? "Showed" : "Hid"} "${this.snap.sources.find((s) => s.id === id)?.name ?? id}" in "${scene}"`);
  }

  /** Every place a source sits (each scene, and groups inside them) and whether it shows there. */
  async placesOf(sourceName: string): Promise<Array<{ scene: string; id: number; shown: boolean }>> {
    const c = this.need();
    const out: Array<{ scene: string; id: number; shown: boolean }> = [];
    type Item = { sourceName?: string; sceneItemId?: number; sceneItemEnabled?: boolean; isGroup?: boolean | null };
    const visit = (scene: string, items: Item[]) => {
      for (const it of items) if (it.sourceName === sourceName) out.push({ scene, id: Number(it.sceneItemId), shown: Boolean(it.sceneItemEnabled) });
    };
    for (const scene of this.snap.scenes) {
      const items = ((await this.safe(() => c.call("GetSceneItemList", { sceneName: scene })))?.sceneItems ?? []) as Item[];
      visit(scene, items);
      for (const g of items.filter((it) => it.isGroup && it.sourceName)) {
        visit(g.sourceName!, ((await this.safe(() => c.call("GetGroupSceneItemList", { sceneName: g.sourceName! })))?.sceneItems ?? []) as Item[]);
      }
    }
    return out;
  }

  /**
   * The scenes whose items viewers can see now: the one on air, its groups and the scenes shown inside it (nested,
   * at any depth), each only while its item is on.
   */
  async scenesOnAir(): Promise<Set<string>> {
    const c = this.need();
    const out = new Set<string>();
    const todo = this.snap.scene ? [this.snap.scene] : [];
    type Item = { sourceName?: string; sceneItemEnabled?: boolean; isGroup?: boolean | null };
    while (todo.length) {
      const scene = todo.pop()!;
      if (out.has(scene)) continue;
      out.add(scene);
      const call = out.size === 1 || this.snap.scenes.includes(scene) ? "GetSceneItemList" : "GetGroupSceneItemList";
      const items = ((await this.safe(() => c.call(call, { sceneName: scene })))?.sceneItems ?? []) as Item[];
      for (const it of items) if (it.sceneItemEnabled !== false && it.sourceName && (it.isGroup || this.snap.scenes.includes(it.sourceName))) todo.push(it.sourceName);
    }
    return out;
  }

  /** Shows or hides one scene item, quietly (reward effects put back exactly what they changed). */
  async setItemEnabled(scene: string, id: number, enabled: boolean): Promise<void> {
    await this.need().call("SetSceneItemEnabled", { sceneName: scene, sceneItemId: id, sceneItemEnabled: enabled });
  }

  /** Whether a source's filter is on now. */
  async filterEnabled(source: string, filter: string): Promise<boolean> {
    const res = await this.need().call("GetSourceFilter", { sourceName: source, filterName: filter });
    return Boolean(res.filterEnabled);
  }

  /** Shows or hides a source everywhere it sits (nothing is deleted). Returns how many places changed. */
  async setShownEverywhere(sourceName: string, shown: boolean, quiet = false): Promise<number> {
    const c = this.need();
    let n = 0;
    for (const p of await this.placesOf(sourceName)) {
      if (p.shown === shown) continue;
      await c.call("SetSceneItemEnabled", { sceneName: p.scene, sceneItemId: p.id, sceneItemEnabled: shown });
      n++;
    }
    if (n && !quiet) this.note(`${shown ? "Showed" : "Hid"} "${sourceName}" in ${n} place${n === 1 ? "" : "s"}`);
    return n;
  }

  /** Whether a browser source stops its page while it is hidden (OBS's "Shutdown source when not visible"). */
  async browserStopsWhenHidden(name: string): Promise<boolean> {
    const { inputSettings } = await this.need().call("GetInputSettings", { inputName: name });
    return (inputSettings as Record<string, unknown>).shutdown === true;
  }

  async setSourceLocked(id: number, locked: boolean): Promise<void> {
    await this.need().call("SetSceneItemLocked", { sceneName: this.currentScene(), sceneItemId: id, sceneItemLocked: locked });
  }

  /** Up = drawn above the source over it. */
  async moveSource(id: number, direction: "up" | "down"): Promise<void> {
    const s = this.source(id);
    const max = Math.max(0, this.snap.sources.length - 1);
    const index = Math.min(max, Math.max(0, s.index + (direction === "up" ? 1 : -1)));
    await this.need().call("SetSceneItemIndex", { sceneName: this.currentScene(), sceneItemId: id, sceneItemIndex: index });
  }

  /** Puts a source at a place in OBS's order (0 = the bottom, drawn under everything): dragged in the panel. */
  async moveSourceTo(id: number, index: number): Promise<void> {
    const s = this.source(id);
    if (!Number.isFinite(index)) throw new Error("Where should it go?");
    const max = Math.max(0, this.snap.sources.length - 1);
    const to = Math.min(max, Math.max(0, Math.round(index)));
    if (to === s.index) return;
    await this.need().call("SetSceneItemIndex", { sceneName: this.currentScene(), sceneItemId: id, sceneItemIndex: to });
  }

  async removeSource(id: number): Promise<void> {
    const s = this.source(id);
    await this.need().call("RemoveSceneItem", { sceneName: this.currentScene(), sceneItemId: id });
    this.note(`Removed "${s.name}" from "${this.currentScene()}"`);
  }

  /** Adds an existing source (from another scene) to the current scene. */
  async addExisting(sourceName: string): Promise<void> {
    await this.need().call("CreateSceneItem", { sceneName: this.currentScene(), sourceName });
    this.note(`Added "${sourceName}" to "${this.currentScene()}"`);
  }

  /** Creates a new source in the current scene. */
  async createSource(kind: string, name: string, settings: Record<string, unknown> = {}): Promise<void> {
    const inputKind = this.kinds.includes(kind) ? kind : this.versioned(kind);
    if (!inputKind) throw new Error(`This OBS cannot add "${kind}" sources`);
    await this.need().call("CreateInput", { sceneName: this.currentScene(), inputName: name.trim(), inputKind, inputSettings: settings as never, sceneItemEnabled: true });
    this.note(`Added a new ${kindLabel(inputKind)} source "${name.trim()}" to "${this.currentScene()}"`);
  }

  /**
   * Puts one of CamelBot's overlay pages into the current scene as a browser source: full screen for alerts,
   * bottom-left for the chat box (scaled to the canvas). An existing source of that name is reused.
   */
  async addBrowserOverlay(name: string, url: string, width: number, height: number, place: "fill" | "bottom-left" | "top-right" | "top-left"): Promise<void> {
    const c = this.need();
    const scene = this.currentScene();
    if (this.snap.sources.some((s) => s.name === name)) throw new Error(`"${name}" is already in "${scene}"`);
    let id: number;
    if (this.snap.inputs.some((i) => i.name === name)) {
      id = (await c.call("CreateSceneItem", { sceneName: scene, sourceName: name })).sceneItemId;
    } else {
      const kind = this.versioned("browser_source") ?? "browser_source";
      const settings = { url, width, height, shutdown: false, restart_when_active: false, css: "body { background-color: rgba(0, 0, 0, 0); margin: 0; overflow: hidden; }" };
      id = (await c.call("CreateInput", { sceneName: scene, inputName: name, inputKind: kind, inputSettings: settings as never, sceneItemEnabled: true })).sceneItemId;
    }
    const v = this.snap.video;
    if (v) {
      const s = v.baseHeight / 1080;
      const t =
        place === "fill"
          ? { positionX: 0, positionY: 0, alignment: 5, boundsType: "OBS_BOUNDS_SCALE_INNER", boundsAlignment: 0, boundsWidth: v.baseWidth, boundsHeight: v.baseHeight }
          : place === "top-right"
            ? { positionX: Math.round(v.baseWidth - 24 * s), positionY: Math.round(24 * s), alignment: 6, scaleX: s, scaleY: s, boundsType: "OBS_BOUNDS_NONE" }
            : place === "top-left"
              ? { positionX: Math.round(24 * s), positionY: Math.round(24 * s), alignment: 5, scaleX: s, scaleY: s, boundsType: "OBS_BOUNDS_NONE" }
            : { positionX: Math.round(24 * s), positionY: Math.round(v.baseHeight - 24 * s), alignment: 9, scaleX: s, scaleY: s, boundsType: "OBS_BOUNDS_NONE" };
      await c.call("SetSceneItemTransform", { sceneName: scene, sceneItemId: id, sceneItemTransform: t as never });
    }
    this.note(`Added "${name}" to "${scene}"`);
  }

  /**
   * The camera frame: put over the camera in the current scene (the camera's box, plus the strip's height under it),
   * or, with no camera there, at the top left in the camera's usual size. Returns the camera's name, or null.
   */
  async addCameraFrame(name: string, url: string, size: { thickness: number; shadow: number }): Promise<string | null> {
    const c = this.need();
    const scene = this.currentScene();
    if (this.snap.sources.some((s) => s.name === name)) throw new Error(`"${name}" is already in "${scene}"`);
    const cam = await this.cameraIn(scene);
    const v = this.snap.video;
    const s = v ? v.baseHeight / 1080 : 1;
    const camBox = cam?.box ?? { x: Math.round(24 * s), y: Math.round(24 * s), w: Math.round(480 * s), h: Math.round(270 * s) };
    const b = cameraFrameBox(camBox, size);
    let id: number;
    if (this.snap.inputs.some((i) => i.name === name)) {
      id = (await c.call("CreateSceneItem", { sceneName: scene, sourceName: name })).sceneItemId;
      await c.call("SetInputSettings", { inputName: name, inputSettings: { width: b.width, height: b.height } as never });
    } else {
      const kind = this.versioned("browser_source") ?? "browser_source";
      const settings = { url, width: b.width, height: b.height, shutdown: false, restart_when_active: false, css: "body { background-color: rgba(0, 0, 0, 0); margin: 0; overflow: hidden; }" };
      id = (await c.call("CreateInput", { sceneName: scene, inputName: name, inputKind: kind, inputSettings: settings as never, sceneItemEnabled: true })).sceneItemId;
    }
    const t = { positionX: b.x, positionY: b.y, alignment: 5, scaleX: 1, scaleY: 1, boundsType: "OBS_BOUNDS_NONE" };
    await c.call("SetSceneItemTransform", { sceneName: scene, sceneItemId: id, sceneItemTransform: t as never });
    this.note(cam ? `Added "${name}" around "${cam.name}" in "${scene}"` : `Added "${name}" to "${scene}"`);
    return cam?.name ?? null;
  }

  /**
   * Puts the camera frame around the camera again (after the camera moved, or the frame's width or shadow changed):
   * in the scene on air first, else the first scene that has both. The camera's name, or null when no scene has both.
   */
  async fitCameraFrame(name: string, size: { thickness: number; shadow: number }): Promise<string | null> {
    const c = this.need();
    const current = this.snap.scene;
    const order = [...(current ? [current] : []), ...this.snap.scenes.filter((x) => x !== current)];
    for (const scene of order) {
      const items = ((await this.safe(() => c.call("GetSceneItemList", { sceneName: scene })))?.sceneItems ?? []) as Array<{ sourceName?: string; sceneItemId?: number }>;
      const frame = items.find((i) => i.sourceName === name);
      if (!frame) continue;
      const cam = await this.cameraIn(scene);
      if (!cam) continue;
      const b = cameraFrameBox(cam.box, size);
      await c.call("SetInputSettings", { inputName: name, inputSettings: { width: b.width, height: b.height } as never });
      const t = { positionX: b.x, positionY: b.y, alignment: 5, scaleX: 1, scaleY: 1, rotation: 0, cropLeft: 0, cropTop: 0, cropRight: 0, cropBottom: 0, boundsType: "OBS_BOUNDS_NONE" };
      await c.call("SetSceneItemTransform", { sceneName: scene, sceneItemId: Number(frame.sceneItemId), sceneItemTransform: t as never });
      this.note(`Fitted "${name}" around "${cam.name}" in "${scene}"`);
      return cam.name;
    }
    return null;
  }

  /** The camera in a scene (the top one when there are several), shown or hidden, with its box on the canvas. */
  private async cameraIn(scene: string): Promise<{ name: string; box: Box } | null> {
    const c = this.need();
    const items = ((await this.safe(() => c.call("GetSceneItemList", { sceneName: scene })))?.sceneItems ?? []) as Array<{
      sourceName?: string;
      sceneItemId?: number;
      sceneItemIndex?: number;
      inputKind?: string | null;
    }>;
    const cam = items
      .filter((i) => /dshow_input|av_capture_input|macos-avcapture|v4l2_input|pipewire-camera/.test(i.inputKind ?? ""))
      .sort((a, b) => Number(b.sceneItemIndex ?? 0) - Number(a.sceneItemIndex ?? 0))[0];
    if (!cam) return null;
    const res = await c.call("GetSceneItemTransform", { sceneName: scene, sceneItemId: Number(cam.sceneItemId) });
    return { name: String(cam.sourceName ?? ""), box: boxOf(readTransform(res.sceneItemTransform as Record<string, unknown>)) };
  }

  /**
   * A scene screen (Starting soon, Be right back, Ending): makes the scene when it is missing and puts the page in it,
   * filling the canvas at the bottom, so a camera or anything else added later sits on top. True when the scene was made.
   */
  async addSceneScreen(sceneName: string, name: string, url: string): Promise<boolean> {
    const c = this.need();
    const made = !this.snap.scenes.includes(sceneName);
    if (made) await c.call("CreateScene", { sceneName });
    else {
      const items = ((await c.call("GetSceneItemList", { sceneName })).sceneItems ?? []) as Array<{ sourceName?: string }>;
      if (items.some((i) => i.sourceName === name)) throw new Error(`"${name}" is already in "${sceneName}"`);
    }
    let id: number;
    // The screen plays music: OBS takes its sound as a source of the scene ("Control audio via OBS"), so it is in the
    // stream's mix only while the scene is on air and shows in OBS's mixer with its own volume.
    if (this.snap.inputs.some((i) => i.name === name)) {
      id = (await c.call("CreateSceneItem", { sceneName, sourceName: name })).sceneItemId;
      await c.call("SetInputSettings", { inputName: name, inputSettings: { reroute_audio: true } as never });
    } else {
      const kind = this.versioned("browser_source") ?? "browser_source";
      const settings = { url, width: 1920, height: 1080, shutdown: false, restart_when_active: false, reroute_audio: true, css: "body { background-color: rgba(0, 0, 0, 0); margin: 0; overflow: hidden; }" };
      id = (await c.call("CreateInput", { sceneName, inputName: name, inputKind: kind, inputSettings: settings as never, sceneItemEnabled: true })).sceneItemId;
    }
    const v = this.snap.video;
    if (v) {
      const t = { positionX: 0, positionY: 0, alignment: 5, boundsType: "OBS_BOUNDS_SCALE_INNER", boundsAlignment: 0, boundsWidth: v.baseWidth, boundsHeight: v.baseHeight };
      await c.call("SetSceneItemTransform", { sceneName, sceneItemId: id, sceneItemTransform: t as never });
    }
    await c.call("SetSceneItemIndex", { sceneName, sceneItemId: id, sceneItemIndex: 0 });
    this.note(made ? `Made the scene "${sceneName}" with "${name}"` : `Added "${name}" to "${sceneName}"`);
    return made;
  }

  /**
   * Every item of a scene with its box on the canvas, for moving and resizing them on the panel's picture (top item
   * first). Hidden items are included (the panel leaves them out).
   */
  async layout(scene: string): Promise<{ scene: string; width: number; height: number; items: Array<{ id: number; name: string; enabled: boolean; locked: boolean; rotated: boolean; box: Box }> }> {
    const c = this.need();
    const v = this.snap.video;
    if (!v) throw new Error("OBS video settings unknown");
    const res = await c.call("GetSceneItemList", { sceneName: scene });
    const list = ((res.sceneItems ?? []) as Array<{ sceneItemId?: number; sourceName?: string; sceneItemEnabled?: boolean; sceneItemLocked?: boolean; sceneItemIndex?: number; sceneItemTransform?: Record<string, unknown> }>)
      .slice()
      .sort((a, b) => (b.sceneItemIndex ?? 0) - (a.sceneItemIndex ?? 0));
    const items = list.map((s) => {
      const t = readTransform(s.sceneItemTransform ?? {});
      return { id: Number(s.sceneItemId), name: String(s.sourceName ?? ""), enabled: Boolean(s.sceneItemEnabled), locked: Boolean(s.sceneItemLocked), rotated: Math.abs(t.rotation % 360) > 0.01, box: boxOf(t) };
    });
    return { scene, width: v.baseWidth, height: v.baseHeight, items };
  }

  /** Moves (and, by its new width, resizes) one item of a scene to a box on the canvas. */
  async placeSource(scene: string, id: number, to: Box): Promise<void> {
    const c = this.need();
    if (![to.x, to.y, to.w, to.h].every(Number.isFinite) || to.w < 4 || to.h < 4) throw new Error("That place is not on the canvas");
    const res = await c.call("GetSceneItemTransform", { sceneName: scene, sceneItemId: id });
    const t = readTransform(res.sceneItemTransform as Record<string, unknown>);
    // A rotated item only moves: resizing its unrotated box would not match what OBS shows.
    const box = Math.abs(t.rotation % 360) > 0.01 ? { ...to, w: boxOf(t).w, h: boxOf(t).h } : to;
    await c.call("SetSceneItemTransform", { sceneName: scene, sceneItemId: id, sceneItemTransform: placeTo(t, box) as never });
  }

  async transformSource(id: number, preset: TransformPreset): Promise<void> {
    const v = this.snap.video;
    if (!v) throw new Error("OBS video settings unknown");
    const t: Record<string, unknown> =
      preset === "fit" || preset === "stretch"
        ? {
            positionX: 0,
            positionY: 0,
            alignment: 5,
            rotation: 0,
            boundsType: preset === "fit" ? "OBS_BOUNDS_SCALE_INNER" : "OBS_BOUNDS_STRETCH",
            boundsAlignment: 0,
            boundsWidth: v.baseWidth,
            boundsHeight: v.baseHeight,
          }
        : preset === "center"
          ? { positionX: v.baseWidth / 2, positionY: v.baseHeight / 2, alignment: 0 }
          : { positionX: 0, positionY: 0, alignment: 5, rotation: 0, scaleX: 1, scaleY: 1, boundsType: "OBS_BOUNDS_NONE", cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 };
    await this.need().call("SetSceneItemTransform", { sceneName: this.currentScene(), sceneItemId: id, sceneItemTransform: t as never });
    this.note(`${preset === "fit" ? "Fitted" : preset === "stretch" ? "Stretched" : preset === "center" ? "Centred" : "Reset"} "${this.source(id).name}"`);
  }

  /** A source in the scene on air, with its transform (reward effects move it and put it back). */
  async itemOnAir(sourceName: string): Promise<{ scene: string; id: number; t: ItemTransform } | null> {
    const c = this.need();
    const scene = this.snap.scene;
    if (!scene) return null;
    type Item = { sourceName?: string; sceneItemId?: number; sceneItemEnabled?: boolean; isGroup?: boolean | null };
    const items = ((await c.call("GetSceneItemList", { sceneName: scene })).sceneItems ?? []) as Item[];
    // On the scene itself, else inside one of its groups (a group's items are addressed by the group's name).
    let where = scene;
    // A copy that shows (a hidden copy, or one in a hidden group, would move where nobody sees it).
    const shown = (i: Item) => i.sourceName === sourceName && i.sceneItemEnabled !== false;
    let hit = items.find(shown);
    for (const g of hit ? [] : items.filter((i) => i.isGroup && i.sourceName && i.sceneItemEnabled !== false)) {
      const inner = ((await this.safe(() => c.call("GetGroupSceneItemList", { sceneName: g.sourceName! })))?.sceneItems ?? []) as Item[];
      hit = inner.find(shown);
      if (hit) {
        where = g.sourceName!;
        break;
      }
    }
    if (!hit) return null;
    const id = Number(hit.sceneItemId);
    const res = await c.call("GetSceneItemTransform", { sceneName: where, sceneItemId: id });
    return { scene: where, id, t: readTransform(res.sceneItemTransform as Record<string, unknown>) };
  }

  /** Sets transform fields of one item, quietly (effects call it many times a second). */
  async setItemTransform(scene: string, id: number, fields: Record<string, number>): Promise<void> {
    await this.need().call("SetSceneItemTransform", { sceneName: scene, sceneItemId: id, sceneItemTransform: fields as never });
  }

  /** Adds a chapter to the recording (OBS 30.2+, kept only by Hybrid MP4); fails when OBS cannot. */
  async recordChapter(name: string): Promise<void> {
    await this.need().call("CreateRecordChapter" as never, { chapterName: name } as never);
  }

  // ---- A source's own settings, filters and media ---------------------------

  /** The address of the first browser source whose address matches (e.g. the BynoGame alert), or null. */
  async findBrowserUrl(match: RegExp): Promise<string | null> {
    return (await this.findBrowser(match))?.url ?? null;
  }

  /** The addresses of the browser sources shown in the scene on air (OBS's program scene). */
  async browsersOnAir(): Promise<string[]> {
    const c = this.need();
    const out: string[] = [];
    for (const src of this.snap.sources.filter((x) => x.enabled && /browser/.test(x.kind))) {
      const res = await this.safe(() => c.call("GetInputSettings", { inputName: src.name }));
      const url = (res?.inputSettings as { url?: unknown } | undefined)?.url;
      if (typeof url === "string") out.push(url);
    }
    return out;
  }

  /** The first browser source (any scene) whose address matches, with its name. */
  async findBrowser(match: RegExp): Promise<{ name: string; url: string } | null> {
    return (await this.findBrowsers(match))[0] ?? null;
  }

  /** Every browser source (any scene) whose address matches, with its name, in OBS's order. */
  async findBrowsers(match: RegExp): Promise<Array<{ name: string; url: string }>> {
    const c = this.need();
    const out: Array<{ name: string; url: string }> = [];
    for (const i of this.snap.inputs.filter((x) => /browser/.test(x.kind))) {
      const res = await this.safe(() => c.call("GetInputSettings", { inputName: i.name }));
      const url = (res?.inputSettings as { url?: unknown } | undefined)?.url;
      if (typeof url === "string" && match.test(url)) out.push({ name: i.name, url });
    }
    return out;
  }

  async inputDetails(name: string): Promise<InputDetails> {
    const c = this.need();
    const { inputSettings, inputKind } = await c.call("GetInputSettings", { inputName: name });
    const defaults = (await this.safe(() => c.call("GetInputDefaultSettings", { inputKind })))?.defaultInputSettings ?? {};
    const merged: Record<string, unknown> = { ...(defaults as Record<string, unknown>), ...(inputSettings as Record<string, unknown>) };
    const specs = KIND_FIELDS[unversioned(inputKind)] ?? [];
    const fields: InputField[] = [];
    for (const spec of specs) {
      if (spec.type !== "list") {
        fields.push({ ...spec, value: merged[spec.key] ?? (spec.type === "bool" ? false : "") });
        continue;
      }
      const items = await this.safe(() => c.call("GetInputPropertiesListPropertyItems", { inputName: name, propertyName: spec.key }));
      if (!items) continue;
      fields.push({
        ...spec,
        value: merged[spec.key] ?? "",
        options: (items.propertyItems as Array<{ itemName?: string; itemValue?: unknown; itemEnabled?: boolean }>).map((i) => ({
          value: String(i.itemValue ?? ""),
          label: String(i.itemName ?? i.itemValue ?? ""),
          enabled: i.itemEnabled !== false,
        })),
      });
    }
    const filterRes = await this.safe(() => c.call("GetSourceFilterList", { sourceName: name }));
    const kindsRes = await this.safe(() => c.call("GetSourceFilterKindList"));
    const isMedia = ["ffmpeg_source", "vlc_source"].includes(unversioned(inputKind));
    const media = isMedia ? await this.safe(() => c.call("GetMediaInputStatus", { inputName: name })) : undefined;
    return {
      name,
      kind: inputKind,
      label: kindLabel(inputKind),
      fields,
      raw: inputSettings as Record<string, unknown>,
      filters: ((filterRes?.filters ?? []) as Array<{ filterName?: string; filterKind?: string; filterEnabled?: boolean; filterSettings?: Record<string, unknown> }>).map((f) => ({
        name: String(f.filterName ?? ""),
        kind: String(f.filterKind ?? ""),
        enabled: Boolean(f.filterEnabled),
        settings: f.filterSettings ?? {},
      })),
      filterKinds: kindsRes?.sourceFilterKinds ?? [],
      media: media ? { state: String(media.mediaState ?? ""), durationMs: media.mediaDuration ?? null, cursorMs: media.mediaCursor ?? null } : null,
      browser: unversioned(inputKind) === "browser_source",
    };
  }

  async setInputSettings(name: string, settings: Record<string, unknown>, replace = false): Promise<void> {
    const c = this.need();
    // The panel's lists send text; a list of numbers (Linux's screen capture picks its screen by number) gets numbers back.
    const { inputSettings, inputKind } = await c.call("GetInputSettings", { inputName: name });
    const defaults = (await this.safe(() => c.call("GetInputDefaultSettings", { inputKind })))?.defaultInputSettings ?? {};
    const before: Record<string, unknown> = { ...(defaults as Record<string, unknown>), ...(inputSettings as Record<string, unknown>) };
    const out = { ...settings };
    for (const f of KIND_FIELDS[unversioned(inputKind)] ?? []) {
      const v = out[f.key];
      if (f.type === "list" && typeof before[f.key] === "number" && typeof v === "string" && /^-?\d+$/.test(v)) out[f.key] = Number(v);
    }
    await c.call("SetInputSettings", { inputName: name, inputSettings: out as never, overlay: !replace });
    this.note(`Changed the settings of "${name}"`);
  }

  async renameInput(name: string, to: string): Promise<void> {
    await this.need().call("SetInputName", { inputName: name, newInputName: to.trim() });
    this.note(`Renamed "${name}" to "${to.trim()}"`);
  }

  async refreshBrowser(name: string): Promise<void> {
    await this.need().call("PressInputPropertiesButton", { inputName: name, propertyName: "refreshnocache" });
  }

  async media(name: string, action: MediaAction): Promise<void> {
    await this.need().call("TriggerMediaInputAction", { inputName: name, mediaAction: MEDIA_TO_OBS[action] });
  }

  async setFilterEnabled(source: string, filter: string, enabled: boolean, quiet = false): Promise<void> {
    await this.need().call("SetSourceFilterEnabled", { sourceName: source, filterName: filter, filterEnabled: enabled });
    if (!quiet) this.note(`${enabled ? "Turned on" : "Turned off"} filter "${filter}" on "${source}"`);
  }

  async addFilter(source: string, name: string, kind: string): Promise<void> {
    await this.need().call("CreateSourceFilter", { sourceName: source, filterName: name.trim(), filterKind: kind });
    this.note(`Added filter "${name.trim()}" to "${source}"`);
  }

  async removeFilter(source: string, filter: string): Promise<void> {
    await this.need().call("RemoveSourceFilter", { sourceName: source, filterName: filter });
    this.note(`Removed filter "${filter}" from "${source}"`);
  }

  async setFilterSettings(source: string, filter: string, settings: Record<string, unknown>): Promise<void> {
    await this.need().call("SetSourceFilterSettings", { sourceName: source, filterName: filter, filterSettings: settings as never, overlay: false });
    this.note(`Changed filter "${filter}" on "${source}"`);
  }

  // ---- Audio ------------------------------------------------------------

  async setMute(name: string, muted: boolean): Promise<void> {
    await this.need().call("SetInputMute", { inputName: name, inputMuted: muted });
    this.note(`${muted ? "Muted" : "Unmuted"} "${name}"`);
  }

  async setVolume(name: string, db: number): Promise<void> {
    await this.need().call("SetInputVolume", { inputName: name, inputVolumeDb: Math.min(26, Math.max(-100, db)) });
  }

  async setMonitor(name: string, type: MonitorType): Promise<void> {
    await this.need().call("SetInputAudioMonitorType", { inputName: name, monitorType: MONITOR_TO_OBS[type] as never });
  }

  async setSyncOffset(name: string, ms: number): Promise<void> {
    await this.need().call("SetInputAudioSyncOffset", { inputName: name, inputAudioSyncOffset: Math.min(20_000, Math.max(-950, Math.round(ms))) });
  }

  async setBalance(name: string, balance: number): Promise<void> {
    await this.need().call("SetInputAudioBalance", { inputName: name, inputAudioBalance: Math.min(1, Math.max(0, balance)) });
  }

  // ---- OBS setup --------------------------------------------------------

  /** A plain obs-websocket request, for the OBS setup (profile settings, stream destination). */
  async request<T = Record<string, unknown>>(type: string, data?: Record<string, unknown>): Promise<T> {
    const c = this.need() as unknown as { call(type: string, data?: Record<string, unknown>): Promise<unknown> };
    return (await c.call(type, data)) as T;
  }

  /** Streaming, recording, the replay buffer or the virtual camera is running (OBS cannot switch profiles then). */
  outputsActive(): boolean {
    const s = this.snap;
    return Boolean(s.stream?.active || s.record?.active || s.replay.active || s.virtualCam.active);
  }

  /** Reads the profile list and the output summary again (after the OBS setup changed them). */
  async refreshSetup(): Promise<void> {
    await this.refreshProfiles();
    await this.refreshOutput();
  }

  async setProfile(name: string): Promise<void> {
    await this.hold(async () => {
      await this.need().call("SetCurrentProfile", { profileName: name });
      // OBS answers before it has switched; wait for it, so the pause covers the video reset.
      for (let i = 0; i < 50; i++) {
        const r = await this.need().call("GetProfileList");
        if (r.currentProfileName === name) break;
        await new Promise((ok) => setTimeout(ok, 200));
      }
    });
    this.note(`Switched to profile "${name}"`);
  }

  async setCollection(name: string): Promise<void> {
    await this.need().call("SetCurrentSceneCollection", { sceneCollectionName: name });
    this.note(`Switched to scene collection "${name}"`);
  }

  async setVideo(v: { baseWidth: number; baseHeight: number; outputWidth: number; outputHeight: number; fpsNum: number; fpsDen: number }): Promise<void> {
    if (this.snap.stream?.active || this.snap.record?.active) throw new Error("Stop streaming and recording first: OBS cannot change video while they run.");
    await this.hold(() => this.need().call("SetVideoSettings", {
      baseWidth: v.baseWidth,
      baseHeight: v.baseHeight,
      outputWidth: v.outputWidth,
      outputHeight: v.outputHeight,
      fpsNumerator: v.fpsNum,
      fpsDenominator: v.fpsDen,
    }));
    await this.refreshOutput();
    this.note(`Video set to ${v.outputWidth}×${v.outputHeight} at ${Math.round((v.fpsNum / v.fpsDen) * 100) / 100} fps`);
  }
}
