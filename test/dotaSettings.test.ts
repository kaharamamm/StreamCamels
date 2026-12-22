import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActivityLog } from "../src/core/activity.js";
import { openDatabase } from "../src/db/database.js";
import { DotaSettingsCopy, guideFiles } from "../src/dota/dotaSettings.js";
import { silentLogger } from "../src/logger.js";

const MAIN = "111";
const SMURF = "222";
const steam64 = (id: string) => String(76561197960265728n + BigInt(id));

const LOGINUSERS = `"users"
{
\t"${steam64(MAIN)}"
\t{
\t\t"AccountName"\t\t"main_login"
\t\t"PersonaName"\t\t"main persona"
\t\t"MostRecent"\t\t"1"
\t}
\t"${steam64(SMURF)}"
\t{
\t\t"AccountName"\t\t"smurf_login"
\t\t"PersonaName"\t\t"smurf persona"
\t\t"MostRecent"\t\t"0"
\t}
}
`;

const convars = (v: string) => `"config"\r\n{\r\n\t"convars"\r\n\t{\r\n\t\t"chat_wheel_phrase_0"\t\t"${v}"\r\n\t}\r\n}\r\n`;
const builds = (guide: string) => Buffer.concat([Buffer.from([0x56, 0x42, 0x4b, 0x56, 0x00, 0x9f]), Buffer.from(`HeroBuilds\0axe\0cloud: ${guide}\0mirana\0itembuild: mirana\0`, "latin1")]);

let root: string;
let dir: string;
let active: string;
let steamRunning: boolean;
let dotaRunning: boolean;
let copy: DotaSettingsCopy;
let activity: ActivityLog;

function put(account: string, rel: string, data: string | Buffer): void {
  const file = join(root, "userdata", account, "570", rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}
const read = (account: string, rel: string) => readFileSync(join(root, "userdata", account, "570", rel));
const has = (account: string, rel: string) => existsSync(join(root, "userdata", account, "570", rel));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cb-steam-"));
  dir = join(mkdtempSync(join(tmpdir(), "cb-data-")), "dota-settings");
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "loginusers.vdf"), LOGINUSERS);

  // MAIN: the settings to copy.
  for (const rel of ["local/cfg/user_convars_0_slot0.vcfg", "local/cfg/user_convars_0_slot0.vcfg_lastclouded"]) put(MAIN, rel, convars("main"));
  put(MAIN, "remote/user_convars.vcfg", convars("main").replace(/\r\n/g, "\n"));
  put(MAIN, "local/cfg/user_keys_0_slot0.vcfg", '"config"\r\n{\r\n\t"bindings"\r\n\t{\r\n\t\t"F5"\t\t"main"\r\n\t}\r\n}\r\n');
  put(MAIN, "local/cfg/user_keys_0_slot1.vcfg", '"config"\r\n{\r\n}\r\n');
  put(MAIN, "local/cfg/video.txt", "main video");
  put(MAIN, "remote/cfg/dotakeys_personal.lst", '"KeyBindings"\n{\n\t"Name"\t\t"main"\n}\n');
  put(MAIN, "remote/cfg/hero_grid_config.json", '{ "version": 3, "configs": [] }');
  put(MAIN, "remote/cfg/herobuilds.cfg", builds("guides/axe_1565533766.build"));
  put(MAIN, "remote/guides/axe_1565533766.build", "main axe guide");
  put(MAIN, "remote/cfg/stats.dat", "main stats");
  put(MAIN, "remotecache.vdf", '"570"\n{\n}\n');

  // SMURF: its own settings, no hero grid, Dota has run on it here.
  for (const rel of ["local/cfg/user_convars_0_slot0.vcfg", "local/cfg/user_convars_0_slot0.vcfg_lastclouded"]) put(SMURF, rel, convars("smurf"));
  put(SMURF, "remote/user_convars.vcfg", convars("smurf").replace(/\r\n/g, "\n"));
  put(SMURF, "local/cfg/video.txt", "smurf video");
  put(SMURF, "remote/cfg/dotakeys_personal.lst", '"KeyBindings"\n{\n\t"Name"\t\t"smurf"\n}\n');
  put(SMURF, "remote/cfg/herobuilds.cfg", builds("guides/axe_9.build"));
  put(SMURF, "remotecache.vdf", '"570"\n{\n}\n');

  active = MAIN;
  steamRunning = true;
  dotaRunning = false;
  activity = new ActivityLog(openDatabase(":memory:"));
  copy = new DotaSettingsCopy({
    steamRoot: async () => root,
    dir,
    accountNames: () => [
      { id: 111, name: "MAIN" },
      { id: 222, name: "SMURF" },
    ],
    activity,
    log: silentLogger(),
    now: () => 1_000,
    running: async (program) => (program === "steam" ? steamRunning : dotaRunning),
    activeUser: async () => active,
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(dirname(dir), { recursive: true, force: true });
});

describe("Dota settings copy", () => {
  it("finds the guides herobuilds.cfg points to", () => {
    expect(guideFiles(builds("guides/axe_1565533766.build"))).toEqual(["remote/guides/axe_1565533766.build"]);
    expect(guideFiles(Buffer.from("itembuild: mirana"))).toEqual([]);
  });

  it("saves the signed-in account and applies it to another, keeping Dota's cloud copies in step", async () => {
    expect((await copy.view()).current).toEqual({ accountId: MAIN, name: "MAIN", hasDota: true });
    expect(await copy.save()).toContain("Saved MAIN's Dota settings");
    const v = await copy.view();
    expect(v.saved).toEqual({ accountId: MAIN, name: "MAIN", at: 1_000, files: 7 });
    await expect(copy.apply()).rejects.toThrow("came from MAIN");

    active = SMURF;
    expect(await copy.view()).toMatchObject({ current: { accountId: SMURF, name: "SMURF", hasDota: true }, applied: false, undoAt: null });
    expect(await copy.apply()).toContain("MAIN's settings are on SMURF");

    expect(read(SMURF, "local/cfg/user_convars_0_slot0.vcfg").toString()).toBe(convars("main"));
    expect(read(SMURF, "local/cfg/user_convars_0_slot0.vcfg_lastclouded").toString()).toBe(convars("main"));
    expect(read(SMURF, "remote/user_convars.vcfg").toString()).toBe(convars("main").replace(/\r\n/g, "\n"));
    expect(read(SMURF, "remote/user_keys.vcfg").toString()).not.toContain("\r");
    expect(read(SMURF, "remote/cfg/dotakeys_personal.lst").toString()).toContain('"main"');
    expect(read(SMURF, "remote/cfg/hero_grid_config.json").toString()).toContain('"version": 3');
    expect(read(SMURF, "remote/guides/axe_1565533766.build").toString()).toBe("main axe guide");
    expect(read(SMURF, "remote/cfg/herobuilds.cfg").equals(builds("guides/axe_1565533766.build"))).toBe(true);
    // This PC's video settings and the account's stats stay its own.
    expect(read(SMURF, "local/cfg/video.txt").toString()).toBe("smurf video");
    expect(has(SMURF, "remote/cfg/stats.dat")).toBe(false);

    expect(await copy.view()).toMatchObject({ applied: true, undoAt: 1_000 });
    expect(await copy.apply()).toBe("SMURF already has these settings.");
    expect(activity.list({ limit: 10 }).map((e) => e.text)).toContain("Applied the Dota settings of MAIN to SMURF");
  });

  it("Undo puts back the account's own files after several Applies, with a new saved set in between", async () => {
    const all = ["local/cfg/user_convars_0_slot0.vcfg", "local/cfg/user_convars_0_slot0.vcfg_lastclouded", "remote/user_convars.vcfg", "remote/cfg/dotakeys_personal.lst", "remote/cfg/herobuilds.cfg", "local/cfg/user_keys_0_slot2.vcfg"];
    put(SMURF, "local/cfg/user_keys_0_slot2.vcfg", "smurf slot 2");
    const own = all.map((f) => read(SMURF, f).toString("latin1"));
    await copy.save();
    active = SMURF;
    await copy.apply();
    // Dota wrote a file when it closed, so the settings are no longer the same and Apply runs again.
    put(SMURF, "remote/cfg/dotakeys_personal.lst", "changed by Dota");
    await copy.apply();
    // A new set from MAIN, with a file the first one did not have.
    active = MAIN;
    put(MAIN, "local/cfg/user_keys_0_slot2.vcfg", "main slot 2");
    put(MAIN, "local/cfg/user_convars_0_slot0.vcfg", convars("main new"));
    await copy.save();
    active = SMURF;
    await copy.apply();
    expect(read(SMURF, "local/cfg/user_keys_0_slot2.vcfg").toString()).toBe("main slot 2");

    await copy.undo();
    expect(all.map((f) => read(SMURF, f).toString("latin1"))).toEqual(own);
    expect(has(SMURF, "remote/cfg/hero_grid_config.json")).toBe(false);
    expect(has(SMURF, "remote/guides/axe_1565533766.build")).toBe(false);
    expect((await copy.view()).undoAt).toBeNull();
  });

  it("a second Apply that fails changes nothing and keeps Undo", async () => {
    await copy.save();
    active = SMURF;
    await copy.apply();
    put(SMURF, "remote/cfg/dotakeys_personal.lst", "changed by Dota");
    // One saved file is gone, so the writing stops half way.
    rmSync(join(dir, "saved", "remote/guides/axe_1565533766.build"));
    await expect(copy.apply()).rejects.toThrow("Nothing was changed");
    expect(read(SMURF, "remote/cfg/dotakeys_personal.lst").toString()).toBe("changed by Dota");
    await copy.undo();
    expect(read(SMURF, "remote/cfg/dotakeys_personal.lst").toString()).toContain('"smurf"');
  });

  it("Undo puts back the account's own files and removes the ones Apply added", async () => {
    await copy.save();
    active = SMURF;
    const before = read(SMURF, "remote/user_convars.vcfg");
    await copy.apply();
    expect(await copy.undo()).toBe("SMURF's own settings are back.");
    expect(read(SMURF, "local/cfg/user_convars_0_slot0.vcfg").toString()).toBe(convars("smurf"));
    expect(read(SMURF, "remote/user_convars.vcfg").equals(before)).toBe(true);
    expect(read(SMURF, "remote/cfg/dotakeys_personal.lst").toString()).toContain('"smurf"');
    expect(read(SMURF, "remote/cfg/herobuilds.cfg").equals(builds("guides/axe_9.build"))).toBe(true);
    for (const rel of ["remote/cfg/hero_grid_config.json", "remote/guides/axe_1565533766.build", "local/cfg/user_keys_0_slot0.vcfg", "remote/user_keys.vcfg"]) expect(has(SMURF, rel)).toBe(false);
    expect((await copy.view()).undoAt).toBeNull();
    await expect(copy.undo()).rejects.toThrow("Nothing to undo on SMURF");
  });

  it("waits for Dota to close and for Dota to have run on the account here", async () => {
    dotaRunning = true;
    await expect(copy.save()).rejects.toThrow("Close Dota first");
    dotaRunning = false;
    await copy.save();
    active = "333";
    put("333", "local/cfg/user_convars_0_slot0.vcfg", convars("new"));
    expect((await copy.view()).current).toEqual({ accountId: "333", name: "333", hasDota: false });
    await expect(copy.apply()).rejects.toThrow("Open Dota once on 333");
    expect(read("333", "local/cfg/user_convars_0_slot0.vcfg").toString()).toBe(convars("new"));
  });

  it("uses the last signed-in account while Steam is closed, and none while Steam is signed out", async () => {
    steamRunning = false;
    active = SMURF;
    expect((await copy.view()).current?.accountId).toBe(MAIN);
    steamRunning = true;
    active = "0";
    expect((await copy.view()).current).toBeNull();
    await expect(copy.save()).rejects.toThrow("not signed in");
  });

  it("refuses to save an account with no Dota settings", async () => {
    active = "444";
    await expect(copy.save()).rejects.toThrow("444 has no Dota settings on this PC yet");
  });
});
