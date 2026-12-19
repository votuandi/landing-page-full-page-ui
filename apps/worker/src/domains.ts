import { Resolver } from "node:dns/promises";
import { get } from "node:https";
import type { DomainVerification } from "@solar/db";
import { customHost, startDomainServer } from "./domainServer.ts";
import { every } from "./loop.ts";

type Config = { platform: string; ip: string };
type Schedule = { createdAt: Date; lastCheckedAt: Date | null; checkRequestedAt: Date | null; status: string };
const hour = 3_600_000;

export function due(row: Schedule, now: number) {
  const last = row.lastCheckedAt?.getTime() ?? 0;
  if (row.checkRequestedAt && row.checkRequestedAt.getTime() > last) return true;
  const age = now - row.createdAt.getTime();
  return (row.status === "pending" || row.status === "verified") && age < 73 * hour &&
    (!row.lastCheckedAt || now - last >= (age < hour ? 60_000 : hour / 2));
}

const resolver = new Resolver({ timeout: 3000, tries: 2 });
export async function dnsMatches({ hostname, verificationToken }: { hostname: string; verificationToken: string },
  { platform, ip }: Config, dns: Pick<Resolver, "resolveTxt" | "resolveCname"> & { resolve4(host: string): Promise<string[]> } = resolver) {
  const apex = hostname.replace(/^www\./, "");
  if (!verificationToken || !customHost(apex, platform)) return false;
  try {
    const tokens = await dns.resolveTxt("_solar-verify." + apex);
    if (!tokens.some(chunks => chunks.join("") === verificationToken)) return false;
    if (apex === hostname) {
      const addresses = await dns.resolve4(hostname);
      return addresses.length > 0 && addresses.every(address => address === ip);
    }
    const aliases = await dns.resolveCname(hostname);
    return aliases.length === 1 && aliases[0].toLowerCase().replace(/\.$/, "") === "sites." + platform;
  } catch { return false; }
}

// Never connect to a tenant-controlled IP, follow redirects or reuse another host's TLS socket.
export function probeOptions(host: string, ip: string) {
  return { hostname: ip, servername: host, headers: { Host: host }, path: "/api/health",
    agent: false as const, rejectUnauthorized: true, signal: AbortSignal.timeout(30_000) };
}

export function probe(host: string, ip: string) {
  return new Promise<boolean>(resolve => {
    const req = get(probeOptions(host, ip), res => res.resume());
    req.on("socket", socket => socket.once("secureConnect", () => resolve(true)));
    req.on("error", () => resolve(false));
    req.on("close", () => resolve(false));
  });
}

export async function scanDomains(repo: Pick<DomainVerification, "scan" | "transition">, config: Config,
  invalidate: (host: string) => void, check = dnsMatches, handshake = probe) {
  let cursor: string | undefined;
  do {
    const page = await repo.scan(cursor);
    cursor = page.after;
    const rows = page.rows.filter(row => customHost(row.hostname, config.platform) && due(row, Date.now()));
    while (rows.length) {
      await Promise.all(rows.splice(0, 5).map(async row => {
        try {
          const valid = await check(row, config);
          if (row.status === "active") {
            await repo.transition(row, "active");
            return;
          }
          const checked = await repo.transition(row, valid ? "verified" : "pending");
          if (checked?.status !== "verified") return;
          invalidate(checked.hostname);
          if (await handshake(checked.hostname, config.ip)) await repo.transition(checked, "active");
        } catch { console.error("[worker] Lỗi kiểm tra tên miền", row.id); }
      }));
    }
  } while (cursor);
}

export async function startDomains(repo: DomainVerification, config: Config) {
  const server = await startDomainServer(repo.allow, config.platform);
  const cron = every(60_000, () => scanDomains(repo, config, server.invalidate));
  return { async stop() {
    await cron.stop();
    await new Promise<void>(resolve => server.close(() => resolve()));
  } };
}
