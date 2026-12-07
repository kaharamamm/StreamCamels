import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ActivityLog } from "../src/core/activity.js";
import { silentLogger } from "../src/logger.js";
import { readWebSocketConfig } from "../src/obs/helpers.js";
import { collectionHasScript, ScriptLoader, withScript } from "../src/obs/scripts.js";
import { hasLaunchOption, loginUsers, parseVdf, withLaunchOption } from "../src/util/vdf.js";
import { openDatabase } from "../src/db/database.js";

const openDb = () => openDatabase(":memory:");

const LOCALCONFIG = `"UserLocalConfigStore"
{
\t"Software"
\t{
\t\t"Valve"
\t\t{
\t\t\t"Steam"
\t\t\t{
\t\t\t\t"apps"
\t\t\t\t{
\t\t\t\t\t"570"
\t\t\t\t\t{
\t\t\t\t\t\t"LastPlayed"\t\t"1742441288"
\t\t\t\t\t}
\t\t\t\t\t"730"
\t\t\t\t\t{
\t\t\t\t\t\t"LaunchOptions"\t\t"-novid \\"+exec x\\""
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}
\t\t}
\t}
}
`;

describe("Steam's launch options (VDF)", () => {
  it("adds -gamestateintegration in Steam's own layout and changes nothing else", () => {
    expect(hasLaunchOption(LOCALCONFIG, "570", "-gamestateintegration")).toBe(false);
    const once = withLaunchOption(LOCALCONFIG, "570", "-gamestateintegration")!;
    expect(once).toContain('\t\t\t\t\t"570"\n\t\t\t\t\t{\n\t\t\t\t\t\t"LaunchOptions"\t\t"-gamestateintegration"\n\t\t\t\t\t\t"LastPlayed"');
    expect(once.replace('\n\t\t\t\t\t\t"LaunchOptions"\t\t"-gamestateintegration"', "")).toBe(LOCALCONFIG);
    expect(hasLaunchOption(once, "570", "-gamestateintegration")).toBe(true);
    expect(withLaunchOption(once, "570", "-gamestateintegration")).toBeNull();
    // Options already there keep their escapes; the new one goes at the end.
    const cs = withLaunchOption(LOCALCONFIG, "730", "-gamestateintegration")!;
    expect(cs).toContain('"LaunchOptions"\t\t"-novid \\"+exec x\\" -gamestateintegration"');
    expect(parseVdf(cs)).toBeTruthy();
  });

  it("adds an entry for a game the account never opened", () => {
    const out = withLaunchOption(LOCALCONFIG, "440", "-x")!;
    expect(hasLaunchOption(out, "440", "-x")).toBe(true);
    expect(out).toContain('\t\t\t\t\t"440"\n\t\t\t\t\t{\n\t\t\t\t\t\t"LaunchOptions"\t\t"-x"\n\t\t\t\t\t}\n\t\t\t\t}');
    expect(hasLaunchOption(LOCALCONFIG, "440", "-x")).toBeNull();
  });

  it("knows the last account to sign in, with or without MostRecent", () => {
    const vdf = (a: string, b: string) => `"users"\n{\n\t"76561198059031160"\n\t{\n\t\t"PersonaName"\t\t"one"\n${a}\t}\n\t"76561198000000000"\n\t{\n\t\t"PersonaName"\t\t"two"\n${b}\t}\n}\n`;
    const byTime = loginUsers(vdf('\t\t"timestamp"\t\t"100"\n', '\t\t"Timestamp"\t\t"200"\n'));
    expect(byTime.map((u) => [u.accountId, u.name, u.mostRecent])).toEqual([
      ["98765432", "one", false],
      ["39734272", "two", true],
    ]);
    const flagged = loginUsers(vdf('\t\t"MostRecent"\t\t"1"\n\t\t"Timestamp"\t\t"100"\n', '\t\t"Timestamp"\t\t"200"\n'));
    expect(flagged.find((u) => u.mostRecent)?.name).toBe("one");
  });
});

describe("Loading CamelBot's script into OBS", () => {
  const collection = (name: string, modules: unknown = { "scripts-tool": [], "output-timer": {} }) => JSON.stringify({ name, sources: [], modules }, null, 4);

  it("adds the script to a scene collection once", () => {
    const out = withScript(collection("Main"), "C:\\bot\\data\\obs\\camelbot-bitrate.lua")!;
    expect(JSON.parse(out).modules["scripts-tool"]).toEqual([{ path: "C:/bot/data/obs/camelbot-bitrate.lua", settings: {} }]);
    expect(JSON.parse(out).modules["output-timer"]).toEqual({});
    expect(collectionHasScript(out, "c:/BOT/data/obs/camelbot-bitrate.lua")).toBe(true);
    expect(withScript(out, "C:/bot/data/obs/camelbot-bitrate.lua")).toBeNull();
    expect(withScript("not json", "x")).toBeNull();
  });

  it("replaces a copy of the script that sits in an old data folder", () => {
    const old = collection("Main", { "scripts-tool": [{ path: "C:/bot/data/obs/camelbot-bitrate.lua", settings: {} }, { path: "C:/other/zoom.lua", settings: {} }] });
    const out = withScript(old, "C:\\Users\\me\\AppData\\Roaming\\StreamCamels\\obs\\camelbot-bitrate.lua")!;
    expect(JSON.parse(out).modules["scripts-tool"]).toEqual([
      { path: "C:/other/zoom.lua", settings: {} },
      { path: "C:/Users/me/AppData/Roaming/StreamCamels/obs/camelbot-bitrate.lua", settings: {} },
    ]);
  });

  it("with OBS open: leaves the collection, adds the script to the saved file, and comes back", async () => {
    const root = mkdtempSync(join(tmpdir(), "camelbot-obs-"));
    const db = openDb();
    try {
      mkdirSync(join(root, "basic", "scenes"), { recursive: true });
      const file = join(root, "basic", "scenes", "Ana.json");
      writeFileSync(file, collection("Ana"));
      const script = join(root, "camelbot-bitrate.lua");
      writeFileSync(script, "-- script");
      let current = "Ana";
      const calls: string[] = [];
      let running = false;
      const request = vi.fn(async (type: string, data?: Record<string, unknown>) => {
        calls.push(`${type}${data ? ` ${String(Object.values(data)[0])}` : ""}`);
        if (type === "GetSceneCollectionList") return { currentSceneCollectionName: current, sceneCollections: ["Ana"] };
        if (type === "CreateSceneCollection" || type === "SetCurrentSceneCollection") {
          current = String(Object.values(data ?? {})[0]);
          if (type === "CreateSceneCollection") writeFileSync(join(root, "basic", "scenes", "temp.json"), collection(current));
          // Coming back to the collection runs its scripts.
          if (current === "Ana" && collectionHasScript(readFileSync(file, "utf8"), script)) running = true;
        }
        return {};
      });
      const loader = new ScriptLoader({
        roots: () => [root],
        scriptPath: () => script,
        running: () => running,
        obs: { connected: () => true, outputsActive: () => false, request: request as never, hold: (fn) => fn() },
        activity: new ActivityLog(db),
        log: silentLogger(),
        sleep: async () => {},
      });
      expect(await loader.load()).toMatch(/Loaded into OBS/);
      expect(calls.filter((c) => !c.startsWith("Get"))).toEqual(["CreateSceneCollection CamelBot (loading script)", "SetCurrentSceneCollection Ana"]);
      expect(collectionHasScript(readFileSync(file, "utf8"), script)).toBe(true);
      // The helper collection is gone again.
      expect(() => readFileSync(join(root, "basic", "scenes", "temp.json"))).toThrow();
      expect(await loader.load()).toMatch(/already running/);
    } finally {
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses while live", async () => {
    const db = openDb();
    const loader = new ScriptLoader({
      roots: () => [],
      scriptPath: () => __filename,
      running: () => false,
      obs: { connected: () => true, outputsActive: () => true, request: vi.fn() as never, hold: (fn) => fn() },
      activity: new ActivityLog(db),
      log: silentLogger(),
    });
    await expect(loader.load()).rejects.toThrow(/Stop streaming/);
    db.close();
  });
});

describe("OBS WebSocket settings", () => {
  it("reads the port and password OBS keeps for its WebSocket server", () => {
    const root = mkdtempSync(join(tmpdir(), "camelbot-obs-"));
    try {
      expect(readWebSocketConfig([root])).toBeNull();
      mkdirSync(join(root, "plugin_config", "obs-websocket"), { recursive: true });
      writeFileSync(join(root, "plugin_config", "obs-websocket", "config.json"), JSON.stringify({ server_enabled: true, server_port: 4466, auth_required: true, server_password: "pw" }));
      expect(readWebSocketConfig([root])?.cfg).toEqual({ enabled: true, port: 4466, authRequired: true, password: "pw" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
