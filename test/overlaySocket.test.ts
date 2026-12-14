import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { PanelHub } from "../src/panel/hub.js";
import { isLocalHost, isLocalOrigin } from "../src/panel/localHost.js";
import { attachOverlaySocket, OVERLAY_SOCKET_PATH } from "../src/panel/overlaySocket.js";

let server: Server | undefined;
let hub: PanelHub | undefined;
afterEach(async () => {
  hub?.close();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = hub = undefined;
});

async function start(): Promise<number> {
  server = createServer((_req, res) => res.end());
  hub = new PanelHub();
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  attachOverlaySocket(server, hub, port, () => [["settings", { lang: "tr" }]]);
  return port;
}

/** Opens a socket like an OBS overlay page, returning the frames it got (or the refusal). */
function open(port: number, origin: string | undefined, host = `localhost:${port}`): Promise<{ frames: unknown[]; ws: WebSocket } | { refused: number }> {
  return new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${OVERLAY_SOCKET_PATH}`, { headers: { host, ...(origin ? { origin } : {}) } });
    const frames: unknown[] = [];
    ws.on("message", (m) => frames.push(JSON.parse(String(m))));
    ws.on("open", () => setTimeout(() => done({ frames, ws }), 100));
    ws.on("unexpected-response", (_req, res) => done({ refused: res.statusCode ?? 0 }));
    ws.on("error", () => undefined);
  });
}

describe("overlay WebSocket", () => {
  it("gives a page from this PC its first frames, then every event the hub sends", async () => {
    const port = await start();
    const got = await open(port, `http://localhost:${port}`);
    if (!("frames" in got)) throw new Error("refused");
    expect(got.frames).toEqual([{ event: "settings", data: { lang: "tr" } }]);
    hub!.send("alert", { id: 1 });
    await new Promise((r) => setTimeout(r, 100));
    expect(got.frames.at(-1)).toEqual({ event: "alert", data: { id: 1 } });
    got.ws.close();
  });

  it("is not limited to six pages (the OBS browser's limit for event streams)", async () => {
    const port = await start();
    const pages = await Promise.all(Array.from({ length: 9 }, () => open(port, `http://127.0.0.1:${port}`)));
    expect(pages.every((p) => "frames" in p && p.frames.length === 1)).toBe(true);
    expect(hub!.size).toBe(9);
    for (const p of pages) if ("ws" in p) p.ws.close();
  });

  it("turns away other sites' pages, outside host names and pages without an origin", async () => {
    const port = await start();
    expect(await open(port, "https://evil.example")).toEqual({ refused: 403 });
    expect(await open(port, `http://localhost:${port}`, `evil.example:${port}`)).toEqual({ refused: 403 });
    expect(await open(port, undefined)).toEqual({ refused: 403 });
    expect(await open(port, `http://localhost:${port + 1}`)).toEqual({ refused: 403 });
  });
});

describe("local host names", () => {
  it("knows this PC's names only", () => {
    expect(isLocalHost("localhost:3000")).toBe(true);
    expect(isLocalHost("[::1]:3000")).toBe(true);
    expect(isLocalHost("127.0.0.1.evil.example")).toBe(false);
    expect(isLocalOrigin("http://127.0.0.1:3000", 3000)).toBe(true);
    expect(isLocalOrigin("null", 3000)).toBe(false);
  });
});
