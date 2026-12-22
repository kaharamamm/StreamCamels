import type { Server } from "node:http";
import { WebSocketServer } from "ws";
import type { PanelHub } from "./hub.js";
import { isLocalHost, isLocalOrigin } from "./localHost.js";

export const OVERLAY_SOCKET_PATH = "/api/overlay/socket";

/**
 * The overlay pages' live feed at /api/overlay/socket (src/panel/hub.ts says why a WebSocket). Only this PC's own pages:
 * the private server's host check (src/server.ts) does not run for an upgrade, and a WebSocket, unlike an event stream, is open to any
 * site's pages, so both the Host and the Origin must be this PC's. Returns the closer.
 */
export function attachOverlaySocket(server: Server, hub: PanelHub, port: number, firstFrames: () => Array<[string, unknown]>): () => void {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on("upgrade", (req, socket, head) => {
    // Node leaves an upgraded socket's errors to us; one nobody hears ends the whole bot, and so does a throw in here.
    socket.on("error", () => socket.destroy());
    try {
      if (!isLocalHost(req.headers.host) || !isLocalOrigin(req.headers.origin, port)) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      // The path as text: new URL("//") throws.
      if ((req.url ?? "").split("?")[0] !== OVERLAY_SOCKET_PATH) return void socket.destroy();
      sockets.handleUpgrade(req, socket, head, (ws) => {
        hub.addSocket(ws);
        for (const [event, data] of firstFrames()) hub.sendTo(ws, event, data);
      });
    } catch {
      socket.destroy();
    }
  });
  return () => sockets.close();
}
