import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityLog } from "../core/activity.js";
import type { Logger } from "../logger.js";
import { Ini } from "./ini.js";

/**
 * Loading CamelBot's bitrate script into OBS without Tools → Scripts. OBS keeps the scripts it runs inside each scene
 * collection file (basic/scenes/<name>.json, "modules" → "scripts-tool": [{ path, settings }]) and loads them when it
 * opens that collection. So CamelBot adds its script to the file and has OBS open the collection again: when OBS is
 * closed, the edit alone is enough (it loads the script next start); when it is open, CamelBot switches OBS to
 * another collection (OBS saves the current one as it leaves), edits the saved file, and switches back.
 * obs-websocket has no request to add a script, so this is the only way without clicking in OBS.
 */

const TEMP_COLLECTION = "CamelBot (loading script)";

/** Script paths as OBS writes them (forward slashes), compared without case. */
const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();

export function collectionHasScript(json: string, scriptPath: string): boolean {
  try {
    const j = JSON.parse(json.replace(/^﻿/, "")) as { modules?: Record<string, unknown> };
    const list = j.modules?.["scripts-tool"];
    return Array.isArray(list) && list.some((s) => typeof (s as { path?: unknown }).path === "string" && norm((s as { path: string }).path) === norm(scriptPath));
  } catch {
    return false;
  }
}

/** The collection text with the script added, or null when it is already there (or the text is not a collection). */
export function withScript(json: string, scriptPath: string): string | null {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(json.replace(/^﻿/, "")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!j || typeof j !== "object" || typeof j.name !== "string") return null;
  if (collectionHasScript(json, scriptPath)) return null;
  const modules = (j.modules && typeof j.modules === "object" ? j.modules : {}) as Record<string, unknown>;
  // A copy of the same script in another folder (CamelBot's data folder moved, e.g. into StreamCamels) is replaced.
  const name = norm(scriptPath).split("/").pop() ?? "";
  const list = (Array.isArray(modules["scripts-tool"]) ? (modules["scripts-tool"] as unknown[]) : []).filter((s) => {
    const p = (s as { path?: unknown }).path;
    return typeof p !== "string" || norm(p).split("/").pop() !== name;
  });
  modules["scripts-tool"] = [...list, { path: scriptPath.replace(/\\/g, "/"), settings: {} }];
  j.modules = modules;
  return `${JSON.stringify(j, null, 4)}\n`;
}

/** The file of the scene collection with this name in one OBS settings folder, or null. */
export function collectionFile(root: string, name: string): string | null {
  const dir = join(root, "basic", "scenes");
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".json"));
  } catch {
    return null;
  }
  for (const f of files) {
    try {
      const j = JSON.parse(readFileSync(join(dir, f), "utf8").replace(/^﻿/, "")) as { name?: unknown };
      if (j.name === name) return join(dir, f);
    } catch {
      /* not a collection */
    }
  }
  return null;
}

/** The collection OBS opens (user.ini on OBS 31+, global.ini before), from the newest OBS settings folder. */
export function currentCollection(roots: string[]): { root: string; name: string; file: string | null } | null {
  let best: { root: string; name: string; at: number } | null = null;
  for (const root of roots) {
    for (const ini of ["user.ini", "global.ini"]) {
      const path = join(root, ini);
      if (!existsSync(path)) continue;
      const name = Ini.parse(readFileSync(path, "utf8")).get("Basic", "SceneCollection");
      if (!name) continue;
      const at = statSync(path).mtimeMs;
      if (!best || at > best.at) best = { root, name, at };
      break;
    }
  }
  return best ? { root: best.root, name: best.name, file: collectionFile(best.root, best.name) } : null;
}

function addTo(file: string, scriptPath: string): boolean {
  const text = readFileSync(file, "utf8");
  const next = withScript(text, scriptPath);
  if (next === null) return collectionHasScript(text, scriptPath);
  copyFileSync(file, `${file}.camelbot.bak`);
  writeFileSync(file, next, "utf8");
  return true;
}

export interface ScriptLoaderDeps {
  roots: () => string[];
  scriptPath: () => string;
  /** OBS is reporting the script's status file (it runs). */
  running: () => boolean;
  /** OBS's program is open (connected or not). */
  obsOpen?: () => Promise<boolean>;
  obs: {
    connected: () => boolean;
    outputsActive: () => boolean;
    request: <T = Record<string, unknown>>(type: string, data?: Record<string, unknown>) => Promise<T>;
    hold: <T>(fn: () => Promise<T>, settleMs?: number) => Promise<T>;
  };
  activity: ActivityLog;
  log: Logger;
  sleep?: (ms: number) => Promise<void>;
}

export class ScriptLoader {
  private busy = false;

  constructor(private readonly d: ScriptLoaderDeps) {}

  /** Puts the script into OBS. Answers with what happened, or throws with what the patron should do. */
  async load(): Promise<string> {
    if (this.d.running()) return "The script is already running in OBS.";
    if (this.busy) throw new Error("Already loading the script.");
    if (!existsSync(this.d.scriptPath())) throw new Error("CamelBot's script file is missing; restart CamelBot.");
    this.busy = true;
    try {
      if (this.d.obs.connected()) return await this.loadLive();
      // Open but not connected: OBS would write its scenes over the file when it closes, and the script with them.
      if (await this.d.obsOpen?.().catch(() => false)) throw new Error("OBS is open but CamelBot is not connected to it: close OBS (or connect it), then try again.");
      return this.loadClosed();
    } finally {
      this.busy = false;
    }
  }

  private loadClosed(): string {
    const cur = currentCollection(this.d.roots());
    if (!cur?.file) throw new Error("CamelBot cannot find OBS's scene collection. Start OBS once, then try again.");
    addTo(cur.file, this.d.scriptPath());
    this.d.activity.add("order", `Bitrate script added to OBS scene collection "${cur.name}" (loads when OBS starts)`);
    return `Added to "${cur.name}". OBS runs it the next time it starts.`;
  }

  private async loadLive(): Promise<string> {
    if (this.d.obs.outputsActive()) throw new Error("Stop streaming and recording first: OBS reloads your scenes for a moment.");
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const list = () => this.d.obs.request<{ currentSceneCollectionName: string; sceneCollections: string[] }>("GetSceneCollectionList");
    const waitFor = async (name: string) => {
      for (let i = 0; i < 50; i++) {
        if ((await list()).currentSceneCollectionName === name) return;
        await sleep(200);
      }
      throw new Error(`OBS did not open "${name}".`);
    };
    const start = await list();
    const home = start.currentSceneCollectionName;
    const roots = this.d.roots();
    const result = await this.d.obs.hold(async () => {
      // Leave the collection, so OBS writes it to disk with everything as it is now.
      const away = start.sceneCollections.find((c) => c !== home);
      let made = false;
      if (away) await this.d.obs.request("SetCurrentSceneCollection", { sceneCollectionName: away });
      else {
        await this.d.obs.request("CreateSceneCollection", { sceneCollectionName: TEMP_COLLECTION });
        made = true;
      }
      let added = false;
      let problem: string | null = null;
      try {
        // Inside the try: if OBS never gets there, it is still put back on the streamer's own collection.
        await waitFor(away ?? TEMP_COLLECTION);
        const file = roots.map((r) => collectionFile(r, home)).find(Boolean);
        if (!file) problem = `CamelBot cannot find the file of "${home}".`;
        else added = addTo(file, this.d.scriptPath());
      } finally {
        // Always go back, even when the edit failed.
        await this.d.obs.request("SetCurrentSceneCollection", { sceneCollectionName: home });
        await waitFor(home);
      }
      if (made) {
        for (const r of roots) {
          const f = collectionFile(r, TEMP_COLLECTION);
          if (f) rmSync(f, { force: true });
        }
      }
      if (problem) throw new Error(problem);
      return added;
    }, 3000);
    if (!result) throw new Error("OBS's scene collection could not be changed.");
    // The script writes its status file within a second or two of loading.
    for (let i = 0; i < 20 && !this.d.running(); i++) await sleep(500);
    this.d.activity.add("order", `Bitrate script loaded into OBS (scene collection "${home}")`);
    return this.d.running() ? `Loaded into OBS ("${home}").` : `Added to "${home}"; OBS has not reported back yet.`;
  }
}
