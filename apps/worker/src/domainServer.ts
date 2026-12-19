import { once } from "node:events";
import { createServer } from "node:http";
import { isIP } from "node:net";

export function customHost(host: string, platform: string) {
  return host.length <= 253 && host.includes(".") && !isIP(host) && host !== platform &&
    !host.endsWith("." + platform) && !host.endsWith(".localhost") &&
    host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

// Cache only denials. A positive answer must never survive a release and reassignment.
export async function startDomainServer(lookup: (host: string) => Promise<boolean>, platformDomain: string,
  port = 4000, now = Date.now) {
  const misses = new Map<string, number>();
  let generation = 0;
  const server = createServer(async (req, res) => {
    let status = 404;
    try {
      const url = new URL(req.url!, "http://worker");
      const host = url.searchParams.get("domain")?.toLowerCase();
      if (req.method === "GET" && url.pathname === "/domains/allow" && url.searchParams.size === 1 &&
        host && customHost(host, platformDomain) && (misses.get(host) ?? 0) <= now()) {
        const version = generation;
        if (await lookup(host)) status = 200;
        else if (version === generation) {
          if (misses.size >= 10000) misses.delete(misses.keys().next().value!);
          misses.set(host, now() + 60_000);
        }
      }
    } catch { /* A malformed URL or unavailable DB must deny issuance. */ }
    res.writeHead(status, { "Cache-Control": "no-store" }).end();
  });
  server.listen(port, "0.0.0.0");
  await once(server, "listening");
  return Object.assign(server, { invalidate(host: string) { generation++; misses.delete(host); } });
}
