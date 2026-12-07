import type { ServerResponse } from "node:http";

/** Server-sent events to every open panel window. */
export class PanelHub {
  private readonly clients = new Set<ServerResponse>();
  private ping: NodeJS.Timeout | undefined;

  get size(): number {
    return this.clients.size;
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
    if (!this.ping) {
      this.ping = setInterval(() => {
        for (const c of this.clients) c.write(": ping\n\n");
      }, 25_000);
      this.ping.unref();
    }
  }

  send(event: string, data: unknown): void {
    if (!this.clients.size) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(frame);
  }

  close(): void {
    clearInterval(this.ping);
    this.ping = undefined;
    for (const c of this.clients) c.end();
    this.clients.clear();
  }
}
