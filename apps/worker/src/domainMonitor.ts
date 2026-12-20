import { Resolver } from "node:dns/promises";
import { connect } from "node:tls";
import { customHost } from "./domainServer.ts";

type Config = { platform: string; provider: "cloudflare" | "caddy"; ip?: string; apexIps?: string };
const day = 86_400_000;
export const interval = day / 2;
const resolver = new Resolver({ timeout: 2500, tries: 2 });

async function answers(lookup: Promise<string[]>) {
  try { return await lookup; }
  catch (error) {
    if (["ENODATA", "ENOTFOUND"].includes((error as NodeJS.ErrnoException).code ?? "")) return [];
    throw error;
  }
}

// Return only a trusted probe IP, false for a confirmed mismatch, undefined for inconclusive DNS.
export async function checkRoute(host: string, config: Config,
  dns: { resolve4(name: string): Promise<string[]>; resolveCname(name: string): Promise<string[]> } = resolver) {
  const target = "sites." + config.platform;
  try {
    if (config.provider === "caddy" && !host.startsWith("www.")) {
      const ips = await answers(dns.resolve4(host));
      return ips.length && ips.every(ip => ip === config.ip) ? config.ip : false;
    }
    const aliases = await answers(dns.resolveCname(host));
    if (aliases.length && (aliases.length !== 1 || aliases[0].toLowerCase().replace(/\.$/, "") !== target)) return false;
    if (config.provider === "caddy") return aliases.length ? config.ip : false;
    // Apex Proxying can use dedicated addresses unrelated to the fallback origin.
    const dedicated = config.apexIps?.split(",").map(entry => entry.trim().split("="))
      .filter(([name]) => name === host).map(([, ip]) => ip);
    if (dedicated?.length) {
      if (aliases.length) return false;
      const ips = await answers(dns.resolve4(host));
      return ips.length && ips.every(ip => dedicated.includes(ip)) ? ips[0] : false;
    }
    const trusted = await dns.resolve4(target);
    if (!trusted.length) return;
    if (!aliases.length) {
      const ips = await answers(dns.resolve4(host));
      if (!ips.length || !ips.every(ip => trusted.includes(ip))) return false;
    }
    return trusted[0];
  } catch { return undefined; }
}

function certificateExpiry(host: string, ip: string) {
  return new Promise<number>((resolve, reject) => {
    const socket = connect({ host: ip, port: 443, servername: host, rejectUnauthorized: true }, () => {
      resolve(Date.parse(socket.getPeerCertificate()?.valid_to));
      socket.destroy();
    });
    const deadline = setTimeout(() => socket.destroy(), 6000);
    socket.once("error", reject);
    socket.once("close", () => { clearTimeout(deadline); reject(Error("TLS")); });
  });
}

export async function registrationExpiry(apex: string, request = fetch) {
  const tld = apex.split(".").at(-1);
  const base = tld === "org" ? "https://rdap.publicinterestregistry.org/rdap/" :
    tld === "com" || tld === "net" ? "https://rdap.verisign.com/" + tld + "/v1/" : undefined;
  if (!base) return;
  try {
    const response = await request(base + "domain/" + encodeURIComponent(apex),
      { redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    const data = await response.json();
    const event = data?.events?.find((item: { eventAction: string }) => item?.eventAction === "expiration");
    if (typeof event?.eventDate === "string") return Date.parse(event.eventDate);
  } catch { return undefined; }
}

export async function inspect(host: string, config: Config, now: number,
  route = checkRoute, certificate = certificateExpiry, registration = registrationExpiry) {
  const ip = await route(host, config);
  if (ip === false) return { dnsWrong: true, reasons: ["DNS không còn trỏ đúng tới nền tảng."] };
  const reasons: string[] = [];
  const [tls, expiry] = await Promise.all([
    ip ? certificate(host, ip).catch(() => NaN) : undefined,
    registration(host.replace(/^www\./, "")),
  ]);
  if (tls !== undefined && !Number.isFinite(tls)) reasons.push("Không xác minh được chứng chỉ SSL.");
  else if (tls !== undefined && tls <= now + 14 * day) reasons.push("Chứng chỉ SSL đã hoặc sẽ hết hạn trong 14 ngày.");
  if (expiry !== undefined && expiry <= now + 30 * day) reasons.push("Đăng ký tên miền đã hoặc sẽ hết hạn trong 30 ngày.");
  return { dnsWrong: false, reasons };
}

type Repo<T> = {
  scan(platform: string, provider: Config["provider"], after?: string): Promise<{ rows: T[]; after?: string }>;
  record(row: T, result: Awaited<ReturnType<typeof inspect>>, now: Date): Promise<void>;
};

export async function monitorDomains<T extends { id: string; hostname: string }>(
  repo: Repo<T>, config: Config, now: number, check = inspect, signal?: AbortSignal) {
  let cursor: string | undefined;
  do {
    const page = await repo.scan(config.platform, config.provider, cursor);
    cursor = page.after;
    for (let i = 0; i < page.rows.length; i += 5) {
      if (signal?.aborted) return;
      await Promise.all(page.rows.slice(i, i + 5).map(async row => {
        if (!customHost(row.hostname, config.platform)) return;
        try {
          const result = await check(row.hostname, config, now);
          if (!signal?.aborted) await repo.record(row, result, new Date(now));
        } catch { console.warn("[worker] Lỗi giám sát tên miền", row.id); }
      }));
    }
  } while (cursor && !signal?.aborted);
}
