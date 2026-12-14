import type { ServerResponse } from "node:http";
import type { WebSocket } from "ws";

/**
 * Live updates to every open panel window (server-sent events) and every overlay page (a WebSocket: OBS's browser
 * keeps at most 6 connections to one address, and each page's event stream held one for good, so with more than six
 * overlays in OBS the rest never connected. WebSockets don't count toward that limit).
 */
export class PanelHub {
  private readonly clients = new Set<ServerResponse>();
  private ping: NodeJS.Timeout | undefined;

  private readonly sockets = new Set<WebSocket>();

  get size(): number {
    return this.clients.size + this.sockets.size;
  }

  /** An overlay page's WebSocket; frames are {event, data}. */
  addSocket(ws: WebSocket): void {
    this.sockets.add(ws);
    ws.on("close", () => this.sockets.delete(ws));
    ws.on("error", () => ws.terminate());
    this.startPing();
  }

  /** One frame to one page (its first settings and state). */
  sendTo(ws: WebSocket, event: string, data: unknown): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ event, data }));
  }

  add(res: ServerResponse): void {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write("retry: 3000\n\n");
    this.clients.add(res);
    res.on("close", () => this.clients.delete(res));
    this.startPing();
  }

  private startPing(): void {
    if (this.ping) return;
    this.ping = setInterval(() => {
      for (const c of this.clients) c.write(": ping\n\n");
      for (const s of this.sockets) if (s.readyState === s.OPEN) s.ping();
    }, 25_000);
    this.ping.unref();
  }

  send(event: string, data: unknown): void {
    if (this.clients.size) {
      const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const c of this.clients) c.write(frame);
    }
    if (this.sockets.size) {
      const frame = JSON.stringify({ event, data });
      for (const s of this.sockets) if (s.readyState === s.OPEN) s.send(frame);
    }
  }

  close(): void {
    clearInterval(this.ping);
    this.ping = undefined;
    for (const c of this.clients) c.end();
    this.clients.clear();
    for (const s of this.sockets) s.terminate();
    this.sockets.clear();
  }
}
