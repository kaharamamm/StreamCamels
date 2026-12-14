/**
 * The panel and the overlays answer only to this PC's own names. The host NAME is what stops DNS rebinding: an outside
 * domain pointed at 127.0.0.1 still sends its own name.
 */
const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** "localhost:3000" → "localhost", "[::1]:3000" → "[::1]". */
export function hostName(host: string): string {
  return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : (host.split(":")[0] ?? "");
}

export function isLocalHost(host: string | undefined): boolean {
  return LOCAL_NAMES.has(hostName(host ?? "").toLowerCase());
}

/** A page's Origin header from this PC's own pages on this port (not another site, which a WebSocket would let in). */
export function isLocalOrigin(origin: string | undefined, port: number): boolean {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && isLocalHost(u.host) && Number(u.port || 80) === port;
  } catch {
    return false;
  }
}
