import { BlockList, isIP } from "node:net";

export function validHost(host: string | null, platform?: string) {
  return !!platform && !!host && host.toLowerCase().replace(/:[0-9]+$/, "") === "console." + platform;
}

// Only the last hop added by the trusted reverse proxy is authoritative.
export function clientIp(headers: Headers) {
  const ip = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "";
  return isIP(ip) ? ip : "";
}

export function allowed(ip: string, ranges?: string) {
  if (!ranges) return true;
  if (!isIP(ip)) return false;
  const list = new BlockList();
  for (const range of ranges.split(",")) {
    const [address, prefix, ...extra] = range.trim().split("/");
    const version = isIP(address);
    const max = version === 4 ? 32 : 128;
    if (!version || extra.length || !/^\d{1,3}$/.test(prefix) || Number(prefix) > max) return false;
    list.addSubnet(address, Number(prefix), version === 4 ? "ipv4" : "ipv6");
  }
  return list.check(ip, isIP(ip) === 4 ? "ipv4" : "ipv6");
}
