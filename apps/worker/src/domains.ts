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

export function probe(host: string, ip: string, stop: AbortSignal) {
  return new Promise<boolean>(resolve => {
    const options = probeOptions(host, ip);
    const req = get({ ...options, signal: AbortSignal.any([stop, options.signal]) }, res => res.resume());
    req.on("socket", socket => socket.once("secureConnect", () => resolve(true)));
    req.on("error", () => resolve(false));
    req.on("close", () => resolve(false));
  });
}

type Assignment = Parameters<DomainVerification["transition"]>[0];

export function startDomainChecks(repo: Pick<DomainVerification, "scan" | "transition">, config: Config,
  invalidate: (host: string) => void, check = dnsMatches, handshake = probe) {
  const controller = new AbortController();
  const { signal } = controller;
  const pending = new Map<string, Assignment>();
  const running = new Set<Promise<void>>();

  async function activate(row: Assignment) {
    if (!await handshake(row.hostname, config.ip, signal) || signal.aborted) return;
    const valid = await check(row, config);
    if (signal.aborted) return;
    if (valid) await repo.transition(row, "active");
    // A failed recheck belongs to the original scan, even after a slow handshake.
    else await repo.transition(row, "pending", row.lastCheckedAt ?? undefined);
  }

  function nextProbe() {
    if (running.size >= 5 || signal.aborted) return;
    const row = pending.values().next().value;
    if (!row) return;
    pending.delete(row.id);
    const task = activate(row).catch(() => console.error("[worker] Lỗi kiểm tra TLS", row.id))
      .finally(() => {
        running.delete(task);
        nextProbe();
      });
    running.add(task);
  }

  async function verify(row: Assignment, started: Date) {
    try {
      const valid = await check(row, config);
      if (signal.aborted) return;
      const status = row.status === "active" ? "active" : valid ? "verified" : "pending";
      const checked = await repo.transition(row, status, started);
      if (!checked || signal.aborted) return;
      if (checked.status !== "verified") {
        pending.delete(row.id);
        return;
      }
      invalidate(checked.hostname);
      pending.set(row.id, checked);
      nextProbe();
    } catch { console.error("[worker] Lỗi kiểm tra tên miền", row.id); }
  }

  const cron = every(60_000, async tick => {
    // Persist the same clock used for scheduling so DNS latency cannot skip the next minute.
    const started = new Date(tick);
    let cursor: string | undefined;
    do {
      const page = await repo.scan(cursor);
      cursor = page.after;
      const rows = page.rows.filter(row => customHost(row.hostname, config.platform) && due(row, tick));
      while (rows.length && !signal.aborted) {
        await Promise.all(rows.splice(0, 5).map(row => verify(row, started)));
      }
    } while (cursor && !signal.aborted);
  }, "start");

  return { async stop() {
    controller.abort();
    pending.clear();
    await cron.stop();
    await Promise.all(running);
  } };
}

export async function startDomains(repo: DomainVerification, config: Config) {
  const server = await startDomainServer(repo.allow, config.platform);
  const cron = startDomainChecks(repo, config, server.invalidate);
  return { async stop() {
    await cron.stop();
    await new Promise<void>(resolve => server.close(() => resolve()));
  } };
}
