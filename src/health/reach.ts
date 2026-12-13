import { Resolver } from "node:dns/promises";
import { request } from "node:https";

/**
 * Asks https://host/health the way Kick does: through Tailscale's public relay, found with a public DNS server. This
 * PC's own DNS sends its Tailscale name straight inside the tailnet, which would prove nothing. true: the relay
 * answered with StreamCamels' webhook server; false: no relay did; null: the public DNS could not be asked.
 */
export async function reachable(host: string, timeoutMs = 8000): Promise<boolean | null> {
  const dns = new Resolver({ timeout: 4000, tries: 1 });
  dns.setServers(["1.1.1.1", "8.8.8.8"]);
  const ips = await dns.resolve4(host).catch(() => null);
  if (!ips?.length) return null;
  for (const ip of ips.slice(0, 2)) if (await ask(ip, host, timeoutMs)) return true;
  return false;
}

function ask(ip: string, host: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request({ host: ip, servername: host, port: 443, path: "/health", method: "GET", headers: { host }, timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c.slice(0, 200)));
      res.on("end", () => resolve(res.statusCode === 200 && /"ok"\s*:\s*true/.test(body)));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve(false));
    req.end();
  });
}
