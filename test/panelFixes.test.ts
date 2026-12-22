import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeyUnreadable, loadSecret, replaceSecret, type SystemKey } from "../desktop/appSecret.js";
import { placeOnScreen } from "../desktop/windowPlace.js";
import { changes, follow, merge, settle } from "../panel/src/draft.js";
import { allZones, findZones, usableZone, zoneNote } from "../panel/src/zones.js";
import { CamelBot, type AppOptions } from "../src/app.js";
import { backupDatabase } from "../src/db/backup.js";
import { LATEST_VERSION, migrate, openDatabase, schemaVersion } from "../src/db/database.js";
import { silentLogger } from "../src/logger.js";
import { AlertCenter, HELD_MAX_MS } from "../src/overlays/alerts.js";
import { PanelHub } from "../src/panel/hub.js";
import { attachOverlaySocket } from "../src/panel/overlaySocket.js";
import { buildPrivateServer } from "../src/server.js";
import { setAsideSealed } from "../src/settings/newKey.js";
import { pcTimeZone, SecretStore, SettingsStore } from "../src/settings/settings.js";
import { crashHandler } from "../src/util/crash.js";
import { SecretBox } from "../src/util/secretBox.js";
import { FakeFetch, testConfig } from "./helpers.js";

const bots: CamelBot[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const b of bots.splice(0)) await b.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});
function start(opts: Partial<AppOptions> = {}): CamelBot {
  const bot = new CamelBot(testConfig(), { log: silentLogger(), fetchImpl: new FakeFetch().fetch, dbFile: ":memory:", aiProviders: [], obs: false, ...opts });
  bots.push(bot);
  return bot;
}
function folder(): string {
  const d = mkdtempSync(join(tmpdir(), "camelbot-panelfixes-"));
  dirs.push(d);
  return d;
}
const local = { host: "localhost:3000", "x-camelbot": "panel" };

describe("the private server's guard", () => {
  it("holds however the address is written: the router reads %61pi as api, and so does the guard", async () => {
    const bot = start();
    const evil = { host: "evil.example:3000" };
    const page = { host: "localhost:3000" };
    for (const url of ["/api/settings", "/%61pi/settings", "/ap%69/%73ettings"]) expect((await bot.privateServer.inject({ method: "GET", url, headers: evil })).statusCode, url).toBe(403);
    for (const url of ["/api/settings/talk", "/%61pi/settings/talk"]) {
      const res = await bot.privateServer.inject({ method: "PATCH", url, headers: page, payload: { aiReplies: false } });
      expect(res.statusCode, url).toBe(403);
    }
    expect(bot.settings.get().talk.aiReplies).toBe(true);
    expect((await bot.privateServer.inject({ method: "PATCH", url: "/%61pi/settings/talk", headers: local, payload: { aiReplies: false } })).statusCode).toBe(200);
  });

  it("asks for this PC's own name on every address, the sign-in and unknown ones too", async () => {
    const bot = start();
    for (const url of ["/login", "/accounts", "/health", "/callback?code=x&state=y", "/api/overview", "/nothing-here"]) {
      expect((await bot.privateServer.inject({ method: "GET", url, headers: { host: "evil.example" } })).statusCode, url).toBe(403);
    }
    expect((await bot.privateServer.inject({ method: "GET", url: "/health", headers: { host: "127.0.0.1:3000" } })).statusCode).toBe(200);
    expect((await bot.privateServer.inject({ method: "GET", url: "/login", headers: { host: "[::1]:3000" } })).statusCode).toBe(302);
    expect((await bot.privateServer.inject({ method: "POST", url: "/nothing-here", headers: { host: "localhost" } })).statusCode).toBe(404);
  });

  it("lets Dota's game state and a restart through without the panel's header: each has its own check", async () => {
    let restarts = 0;
    const bot = start({ onRestart: () => void restarts++ });
    const token = bot.dota.token();
    const gsi = (auth: string) => bot.privateServer.inject({ method: "POST", url: "/dota/gsi", headers: { host: "127.0.0.1:3000", "content-type": "text/plain" }, payload: JSON.stringify({ auth: { token: auth } }) });
    expect((await gsi("wrong")).body).not.toMatch(/panel header/);
    expect((await gsi(token)).statusCode).toBe(200);
    expect((await bot.privateServer.inject({ method: "POST", url: "/admin/restart", headers: { host: "localhost:3000" } })).json()).toEqual({ error: "forbidden" });
    expect((await bot.privateServer.inject({ method: "POST", url: "/admin/restart", headers: { host: "localhost:3000", "x-camelbot": "restart" } })).statusCode).toBe(202);
    await vi.waitFor(() => expect(restarts).toBe(1));
  });

  it("lets a sign-in come back to a redirect address of the streamer's own, and nothing else on that name", async () => {
    const app = buildPrivateServer({
      log: silentLogger(),
      oauth: { createAuthorizeUrl: () => ({ url: "https://id.kick.test/" }) } as never,
      status: () => ({ channelSlug: "", publicPort: 3001 }),
      completeLogin: async () => ({ account: "streamer", username: "falcon", notes: [] }),
      redirectUri: "http://my-pc:3000/callback",
    });
    expect((await app.inject({ method: "GET", url: "/callback?code=a&state=b", headers: { host: "my-pc:3000" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/login", headers: { host: "my-pc:3000" } })).statusCode).toBe(403);
    await app.close();
  });

  it("points a browser to the app from the panel's page, however that address is written", async () => {
    const panelDir = folder();
    writeFileSync(join(panelDir, "index.html"), "<h1>the panel</h1>");
    const bot = start({ appToken: "t0ken", panelDir });
    await (bot as unknown as { panelReady: Promise<void> }).panelReady;
    for (const url of ["/", "/index.html", "/%69ndex.html", "/INDEX.html", "/?a=1"]) {
      expect((await bot.privateServer.inject({ method: "GET", url, headers: { host: "localhost:3000" } })).body, url).not.toContain("the panel");
    }
    expect((await bot.privateServer.inject({ method: "GET", url: "/", headers: { host: "localhost:3000", "x-camelbot-app": "t0ken" } })).body).toContain("the panel");
  });
});

describe("the overlay socket", () => {
  it("survives an address no page would ask for", async () => {
    const server = createServer((_req, res) => res.end());
    const hub = new PanelHub();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as AddressInfo).port;
    const close = attachOverlaySocket(server, hub, port, () => []);
    const thrown: unknown[] = [];
    const heard = (err: unknown) => void thrown.push(err);
    process.on("uncaughtException", heard);
    const ask = (path: string, host: string, origin: string) =>
      new Promise<string>((done) => {
        let got = "";
        const s = connect(port, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`));
        s.on("data", (d) => (got += String(d)));
        s.on("error", () => undefined);
        s.on("close", () => done(got));
      });
    // From another site: refused before the address is looked at. From this PC: closed.
    expect(await ask("//", `127.0.0.1:${port}`, "https://evil.example")).toMatch(/403/);
    expect(await ask("//", `127.0.0.1:${port}`, `http://127.0.0.1:${port}`)).toBe("");
    expect(await ask("/api/overlay/socket/..", `127.0.0.1:${port}`, `http://127.0.0.1:${port}`)).toBe("");
    process.off("uncaughtException", heard);
    expect(thrown).toEqual([]);
    close();
    hub.close();
    await new Promise<void>((done) => server.close(() => done()));
  });
});

describe("an error nothing caught", () => {
  it("is logged with its reason, closes everything and ends with code 1, once", async () => {
    const said: unknown[] = [];
    const exits: number[] = [];
    let stops = 0;
    const crash = crashHandler({ log: { fatal: (o: object) => void said.push(o) } as never, stop: async () => void stops++, exit: (c) => void exits.push(c) });
    crash(new Error("the overlay broke"));
    await vi.waitFor(() => expect(exits).toEqual([1]));
    expect((said[0] as { err: Error }).err.message).toBe("the overlay broke");
    expect(stops).toBe(1);
  });

  it("ends even when stopping fails or never finishes", async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    crashHandler({ log: { fatal: () => undefined } as never, stop: () => new Promise(() => undefined), exit: (c) => void exits.push(c) })("text, not an error");
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    expect(exits).toEqual([1]);
    const thrown: number[] = [];
    crashHandler({ log: { fatal: () => undefined } as never, stop: () => { throw new Error("no"); }, exit: (c) => void thrown.push(c) })(new Error("x"));
    await vi.waitFor(() => expect(thrown).toEqual([1]));
  });
});

describe("the time zone", () => {
  it("must be a real one, and says so in plain words", async () => {
    const bot = start();
    const patch = (timezone: string) => bot.privateServer.inject({ method: "PATCH", url: "/api/settings/bot", headers: local, payload: { timezone } });
    for (const bad of ["Istanbul", "GMT+3", "Europe/İstanbul", ""]) {
      const res = await patch(bad);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().error).toContain("is not a time zone. Pick one from the list");
    }
    expect(bot.settings.get().bot.timezone).toBe("Europe/Istanbul");
    expect((await patch("America/New_York")).statusCode).toBe(200);
  });

  it("saved wrong by an older version becomes the PC's own; the rest of the group stays", () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('bot', ?, 1)").run(JSON.stringify({ name: "DeveBot", language: "de", timezone: "Istanbul", characterNotes: "Never mention pineapples." }));
    const bot = new SettingsStore(db).get().bot;
    expect(bot).toMatchObject({ name: "DeveBot", language: "de", timezone: pcTimeZone(), characterNotes: "Never mention pineapples." });
    // The same from .env on a first start.
    expect(new SettingsStore(openDatabase(":memory:"), { bot: { name: "DeveBot", timezone: "Istanbul" } }).get().bot).toMatchObject({ name: "DeveBot", timezone: pcTimeZone() });
  });

  it("never breaks a line of the panel", async () => {
    const { timeOf } = (await import(["../panel/src/format", "ts"].join("."))) as { timeOf(at: number, zone: string | undefined, seconds?: boolean): string };
    for (const zone of ["Istanbul", "GMT+3", "", undefined]) expect(timeOf(0, zone, true)).toMatch(/^\d\d:\d\d:\d\d$/);
    expect(timeOf(0, "Europe/Istanbul")).toBe("02:00");
    expect(usableZone("Istanbul")).toBe(pcTimeZone());
  });

  it("is found by typing a city, in Turkish letters or with a space too", () => {
    expect(findZones("istanbul")[0]).toBe("Europe/Istanbul");
    expect(findZones("İstanbul")[0]).toBe("Europe/Istanbul");
    expect(findZones("new york")[0]).toBe("America/New_York");
    expect(findZones("europe ber")).toContain("Europe/Berlin");
    expect(findZones("utc")).toContain("UTC");
    expect(findZones("nowhere at all")).toEqual([]);
    expect(findZones("")).toEqual(allZones());
    // The list may spell a city the old way; the right new name is still offered.
    expect(findZones("Asia/Kolkata")[0]).toBe("Asia/Kolkata");
    expect(zoneNote("Europe/Istanbul", 0)).toBe("GMT+2 · 02:00");
  });
});

describe("a form over settings that change meanwhile", () => {
  const saved = { cost: 500, title: "", enabled: true, tts: { model: "a", volume: 1 }, list: [1, 2] };

  it("sends only what was changed in it", () => {
    expect(changes(saved, { ...saved, cost: 777 })).toEqual({ cost: 777 });
    expect(changes(saved, { ...saved, list: [1, 2] })).toEqual({});
  });

  it("keeps the edits and follows the rest", () => {
    const d = follow({ base: saved, mine: { ...saved, cost: 777, tts: { model: "a", volume: 0.5 } } }, { ...saved, enabled: false, tts: { model: "b", volume: 1 } });
    expect(d.mine).toEqual({ cost: 777, title: "", enabled: false, tts: { model: "b", volume: 0.5 }, list: [1, 2] });
    // The reward's cost and longest message in one save: neither goes back (it was two saves, the second from old values).
    expect(changes(d.base, d.mine)).toEqual({ cost: 777, tts: { model: "b", volume: 0.5 } });
  });

  it("is not touched by a settings update with the same values, and is clean once saved", () => {
    const products = [{ name: "Polygmalion", link: "" }];
    const typed = [...products, { name: "New ga", link: "" }];
    const d = follow({ base: products, mine: typed }, structuredClone(products));
    expect(d.mine).toBe(typed);
    const kept = [products[0]!, { name: "New ga", link: "https://example.com" }];
    expect(settle(d, typed, kept)).toEqual({ base: kept, mine: kept });
    // Typed on while it was being saved: that part is still unsaved.
    const more = [...products, { name: "New game", link: "" }];
    expect(settle({ base: products, mine: more }, typed, kept).mine).toEqual(more);
  });

  it("a design saved in one place keeps the alerts changed in another", () => {
    const design = { name: "Mine", radius: 8, words: { a: "x", b: "y" }, alerts: { place: "top", kinds: { sub: [{ sound: "a.mp3" }] } } };
    const mine = { ...design, radius: 20, words: { a: "x" } };
    const now = { ...design, alerts: { place: "top", kinds: { sub: [{ sound: "b.mp3" }], raid: [{ sound: "c.mp3" }] } } };
    expect(merge<unknown>(design, mine, now)).toEqual({ ...now, radius: 20, words: { a: "x" } });
  });
});

describe("alerts waiting in a pause", () => {
  const follow1 = { type: "follow" as const, who: "falcon", amount: null, message: null, title: null };

  it("survive a restart with the pause, play once, in order, and never again", () => {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    const now = 1_800_000_000_000;
    const before = new AlertCenter(settings, () => now, db);
    before.setPaused(true);
    before.push(follow1);
    before.push({ ...follow1, who: "deve" });

    const after = new AlertCenter(settings, () => now + 60_000, db);
    expect(after.waiting()).toBe(2);
    const played: string[] = [];
    after.subscribe((a) => played.push(a.who));
    const third = after.push({ ...follow1, who: "third" })!;
    expect(after.list().filter((a) => a.id === third.id)).toHaveLength(1);
    after.setPaused(false);
    expect(played).toEqual(["falcon", "deve", "third"]);
    expect(new AlertCenter(settings, () => now + 120_000, db).waiting()).toBeNull();
  });

  it("drop what is older than a long stream, and a pause from yesterday is over", () => {
    const db = openDatabase(":memory:");
    const settings = new SettingsStore(db);
    let now = 1_800_000_000_000;
    const before = new AlertCenter(settings, () => now, db);
    before.setPaused(true);
    before.push(follow1);
    now += HELD_MAX_MS - 1000;
    before.push({ ...follow1, who: "late" });
    now += 2000;
    expect(new AlertCenter(settings, () => now, db).waiting()).toBe(1);
    now += HELD_MAX_MS;
    expect(new AlertCenter(settings, () => now, db).waiting()).toBeNull();
  });
});

describe("the person's data", () => {
  it("keeps a copy of settings that could not be read before they are written over", () => {
    const db = openDatabase(":memory:");
    const row = JSON.stringify({ port: "not a port", enabled: false });
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('talk', '{broken', 1), ('obs', ?, 1)").run(row);
    const s = new SettingsStore(db, {}, () => 42);
    // Only the value that cannot be read goes back to its default.
    expect(s.get().obs.enabled).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM kv").get()).toEqual({ n: 0 });
    s.update("talk", { aiReplies: false });
    s.update("obs", { enabled: true });
    s.update("obs", { enabled: false });
    expect(db.prepare("SELECT key, value FROM kv ORDER BY key").all()).toEqual([
      { key: "settings.unreadable.obs.42", value: row },
      { key: "settings.unreadable.talk.42", value: "{broken" },
    ]);
  });

  /** A database as an older version left it. */
  const older = (file: string, version: number) => {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL");
    migrate(db, version);
    db.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('mark', 'before', 1)").run();
    return db;
  };

  it("copies the database, WAL included, before a new version changes it, and only then", () => {
    const dir = folder();
    const file = join(dir, "camelbot.db");
    openDatabase(file).close();
    expect(existsSync(join(dir, "backups"))).toBe(false);
    rmSync(file);

    // Left open, so what was written sits in the WAL file only.
    const old = older(file, LATEST_VERSION - 1);
    const db = openDatabase(file);
    expect(schemaVersion(db)).toBe(LATEST_VERSION);
    const copies = readdirSync(join(dir, "backups"));
    expect(copies).toEqual([expect.stringMatching(new RegExp(`^camelbot-v${LATEST_VERSION - 1}-\\d{8}-\\d{6}\\.db$`))]);
    const copy = new DatabaseSync(join(dir, "backups", copies[0]!), { readOnly: true });
    expect(schemaVersion(copy)).toBe(LATEST_VERSION - 1);
    expect(copy.prepare("SELECT value FROM kv WHERE key = 'mark'").get()).toEqual({ value: "before" });
    for (const d of [copy, db, old]) d.close();
    openDatabase(file).close();
    expect(readdirSync(join(dir, "backups"))).toEqual(copies);
  });

  it("copies at the first start of every version, also when the tables stay as they are", () => {
    const dir = folder();
    const file = join(dir, "camelbot.db");
    const copies = () => (existsSync(join(dir, "backups")) ? readdirSync(join(dir, "backups")).length : 0);
    openDatabase(file, undefined, "1.0.0").close();
    openDatabase(file, undefined, "1.0.0").close();
    expect(copies()).toBe(0);
    openDatabase(file, undefined, "1.0.1").close();
    openDatabase(file, undefined, "1.0.1").close();
    expect(copies()).toBe(1);
  });

  it("keeps the last copy from before the tables changed, however many updates follow", () => {
    const dir = folder();
    const file = join(dir, "camelbot.db");
    const db = older(file, 3);
    for (let day = 1; day <= 7; day++) backupDatabase(db, file, day < 3 ? 20 : 21, undefined, () => Date.UTC(2026, 11, day));
    db.close();
    expect(readdirSync(join(dir, "backups")).sort()).toEqual(["camelbot-v20-20261202-000000.db", "camelbot-v21-20261205-000000.db", "camelbot-v21-20261206-000000.db", "camelbot-v21-20261207-000000.db"]);
  });

  it("keeps the newest three copies and clears a half one", () => {
    const dir = folder();
    const file = join(dir, "camelbot.db");
    const db = older(file, 3);
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "backups", "camelbot-v2-20260101-000000.db.part"), "half");
    writeFileSync(join(dir, "backups", "my own notes.txt"), "mine");
    for (let day = 1; day <= 5; day++) expect(backupDatabase(db, file, 13 - day, undefined, () => Date.UTC(2026, 11, day))).not.toBeNull();
    db.close();
    expect(readdirSync(join(dir, "backups")).sort()).toEqual(["camelbot-v10-20261203-000000.db", "camelbot-v8-20261205-000000.db", "camelbot-v9-20261204-000000.db", "my own notes.txt"]);
  });

  it("starts without the copy when it cannot be made, and says so in the log", () => {
    const dir = folder();
    const file = join(dir, "camelbot.db");
    older(file, LATEST_VERSION - 1).close();
    writeFileSync(join(dir, "backups"), "a file where the folder should be");
    const warned: string[] = [];
    const db = openDatabase(file, { info: () => undefined, warn: (_d, m) => void warned.push(m) });
    expect(schemaVersion(db)).toBe(LATEST_VERSION);
    expect(warned).toEqual([expect.stringMatching(/could not be copied/)]);
    db.close();
  });
});

describe("the key that encrypts the sign-ins", () => {
  /** Encrypts by turning the text around with a mark; `name` stands for the system's own key. */
  const system = (name: string, available = true): SystemKey => ({
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (t) => Buffer.from(`${name}:${[...t].reverse().join("")}`),
    decryptStringAsync: async (b) => {
      const [who, text] = b.toString().split(/:(.*)/s);
      if (who !== name) throw new Error("Error while decrypting the ciphertext");
      return { result: [...text!].reverse().join(""), shouldReEncrypt: false };
    },
  });

  it("is made once and read back; one written without a keyring is encrypted when there is one", async () => {
    const file = join(folder(), "app-secret.bin");
    const made = await loadSecret(file, system("a", false));
    expect(made.made).toBe(true);
    expect(await loadSecret(file, system("a"))).toEqual({ secret: made.secret, made: false });
    expect(readFileSync(file, "utf8")).toMatch(/^a:/);
    expect(await loadSecret(file, system("a"))).toEqual({ secret: made.secret, made: false });
    // The keyring is locked: never the encrypted bytes taken for the key.
    await expect(loadSecret(file, system("a", false))).rejects.toBeInstanceOf(KeyUnreadable);
  });

  it("can be replaced when the system cannot read it; the old file stays under another name", async () => {
    const dir = folder();
    const file = join(dir, "app-secret.bin");
    const old = (await loadSecret(file, system("old"))).secret;
    const bytes = readFileSync(file);
    await expect(loadSecret(file, system("new"))).rejects.toBeInstanceOf(KeyUnreadable);
    const kept = await replaceSecret(file, system("new"), new Date(Date.UTC(2026, 11, 22, 10, 5, 7)));
    expect(kept).toBe(join(dir, "app-secret-old-20261222-100507.bin"));
    expect(readFileSync(kept)).toEqual(bytes);
    const fresh = await loadSecret(file, system("new"));
    expect(fresh.made).toBe(false);
    expect(fresh.secret).not.toBe(old);
    expect(fresh.secret.length).toBeGreaterThanOrEqual(32);
  });

  it("then CamelBot starts signed out instead of failing on what the old one encrypted, with a copy kept", () => {
    const db = openDatabase(":memory:");
    const oldBox = new SecretBox("o".repeat(40));
    const box = new SecretBox("n".repeat(40));
    new SecretStore(db, oldBox).set("anthropicApiKey", "old-key");
    new SecretStore(db, box).set("groqApiKey", "new-key");
    db.prepare("INSERT INTO kick_tokens VALUES ('streamer', 1001, 'falcon', ?, ?, 9, '', 1)").run(oldBox.seal("AT"), oldBox.seal("RT"));
    expect(setAsideSealed(db, box, "2026-12-22", 7)).toBe(2);
    const secrets = new SecretStore(db, box);
    expect(secrets.get("anthropicApiKey")).toBeUndefined();
    expect(secrets.get("groqApiKey")).toBe("new-key");
    expect(db.prepare("SELECT COUNT(*) AS n FROM kick_tokens").get()).toEqual({ n: 0 });
    const kept = JSON.parse((db.prepare("SELECT value FROM kv WHERE key = 'secrets.old.7'").get() as { value: string }).value) as { secrets: Array<{ sealed: string }> };
    expect(oldBox.open(kept.secrets[0]!.sealed)).toBe("old-key");
    // Once per new key: a later start with the same one leaves everything.
    new SecretStore(db, oldBox).set("steamApiKey", "x");
    expect(setAsideSealed(db, box, "2026-12-22", 8)).toBe(0);
  });
});

describe("where the window opens", () => {
  const main = { x: 0, y: 0, width: 2560, height: 1400 };
  const right = { x: 2560, y: 0, width: 1920, height: 1040 };
  const size = { width: 1440, height: 900 };
  it("is its old place while a screen is there, else the system's choice", () => {
    expect(placeOnScreen({ x: 2700, y: 40, ...size }, [main, right])).toEqual({ x: 2700, y: 40 });
    expect(placeOnScreen({ x: 2700, y: 40, ...size }, [main])).toBeNull();
    // A maximized window's border hangs a little over the edge; that is still on screen.
    expect(placeOnScreen({ x: -8, y: -8, ...size }, [main])).toEqual({ x: -8, y: -8 });
    // Only a corner, or only the part under the title bar, cannot be grabbed.
    expect(placeOnScreen({ x: 2520, y: 40, ...size }, [main])).toBeNull();
    expect(placeOnScreen({ x: 100, y: -400, ...size }, [main])).toBeNull();
    expect(placeOnScreen({ ...size }, [main])).toBeNull();
    expect(placeOnScreen(undefined, [main])).toBeNull();
  });
});
