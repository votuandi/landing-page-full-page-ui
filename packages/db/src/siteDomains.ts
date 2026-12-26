import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { invalidationJob, tenantTag } from "@solar/cache";
import { assertWithinLimit, can, EntitlementError, limit } from "@solar/plans";
import { isPlatformDb, loadRuntimeSettings, type RuntimeSettings, type Db, type PlatformDb } from "./client.ts";
import { tenantTransaction } from "./tenantTransaction.ts";

const messages = {
  invalid: "Tên miền không hợp lệ hoặc dành riêng cho nền tảng.",
  duplicate: "Tên miền đã được sử dụng.",
  limit: "Đã đạt giới hạn tên miền của gói.",
  disabled: "Tính năng tên miền riêng chưa được bật.",
  inactive: "Chỉ có thể đặt tên miền đang hoạt động làm tên miền chính.",
  missing: "Không tìm thấy website hoặc tên miền.",
};
export class SiteDomainError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]); }
}

type Scope = {
  tenantId: string; siteId: string; actorId: string | null; ghostGrantId?: string | null;
  platformDomain: string; provider: "caddy" | "cloudflare";
};
type Command = { operation: "add"; hostname: string } | { operation: "check" | "primary" | "remove"; domainId: string };
export const platformHost = (host: string, platform: string) =>
  host === platform || host.endsWith("." + platform) || host === "localhost" || host.endsWith(".localhost");

export function normalizeApex(raw: string, platform: string) {
  const input = raw.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (input.length > 1024 || /[\s\p{Cc}/\\@%:?#]/u.test(input)) throw new SiteDomainError("invalid");
  const host = domainToASCII(input).toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const labels = host.split(".");
  if (("_solar-verify." + host).length > 253 || labels.length < 2 || isIP(host) || host.startsWith("www.") || platformHost(host, platform)
    || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw new SiteDomainError("invalid");
  return host;
}

type Tx = Parameters<Parameters<typeof tenantTransaction>[2]>[0];
async function readDomains(tx: Tx, { tenantId, siteId, platformDomain }: Scope, settings: RuntimeSettings) {
  const site = await tx.site.findFirst({ where: { tenantId, id: siteId }, select: { tenant: true } });
  if (!site) throw new SiteDomainError("missing");
  const enabled = can(site.tenant, "customDomain", settings);
  const domains = await tx.domain.findMany({ where: { tenantId, siteId }, orderBy: { hostname: "asc" },
    select: { id: true, hostname: true, status: true, statusSince: true, isPrimary: true, sslProvider: true, cfHostnameId: true, lastCheckedAt: true, checkRequestedAt: true, redirectUntil: true, verificationToken: true } });
  const used = new Set<string>();
  const rows = domains.map(({ checkRequestedAt, cfHostnameId, statusSince, redirectUntil, ...row }) => {
    const platform = platformHost(row.hostname, platformDomain);
    const custom = !platform && row.status !== "removed";
    if (custom) used.add(row.hostname.replace(/^www\./, ""));
    return { ...row, platform, cloudflareProvisioned: Boolean(cfHostnameId), lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      redirectUntil: redirectUntil?.toISOString() ?? null,
      primaryWarning: row.isPrimary && row.status === "error" && Date.now() - statusSince.getTime() > 86_400_000,
      checkPending: custom && checkRequestedAt !== null && (!row.lastCheckedAt || checkRequestedAt > row.lastCheckedAt),
      verificationToken: custom && enabled ? row.verificationToken : null };
  });
  return { tenant: site.tenant, model: { rows, enabled, used: used.size, limit: limit(site.tenant, "domains") } };
}

export async function listSiteDomains(db: Db | PlatformDb, scope: Scope) {
  const settings = await loadRuntimeSettings(db);
  return tenantTransaction(db, scope.tenantId, async tx => {
    const { model } = await readDomains(tx, scope, settings);
    if (isPlatformDb(db)) await tx.auditLog.create({ data: { tenantId: scope.tenantId, actorType: "platform_admin",
      actorId: scope.actorId, action: "domain.list", entity: "Site", entityId: scope.siteId } });
    return model;
  });
}

export async function changeSiteDomain(db: Db | PlatformDb, scope: Scope, command: Command) {
  const { tenantId, siteId, actorId, ghostGrantId } = scope;
  const settings = await loadRuntimeSettings(db);
  try {
    await tenantTransaction(db, tenantId, async tx => {
      // Site.tenantId is unique. Lock before counting so two requests cannot claim the last slot.
      await tx.$queryRaw`SELECT id FROM public."Site" WHERE "tenantId" = ${tenantId}::uuid AND id = ${siteId}::uuid FOR UPDATE`;
      const { tenant, model } = await readDomains(tx, scope, settings);
      if (!model.enabled) throw new SiteDomainError("disabled");
      let hostname: string;
      const hosts = model.rows.map(row => row.hostname);
      if (command.operation === "add") {
        hostname = normalizeApex(command.hostname, scope.platformDomain);
        assertWithinLimit(tenant, "domains", model.used, 1);
        const verificationToken = randomUUID();
        const pair = [hostname, "www." + hostname];
        await tx.domain.createMany({ data: pair.map(hostname => ({ tenantId, siteId, hostname, verificationToken, sslProvider: scope.provider })) });
        hosts.push(...pair);
      } else {
        const domain = model.rows.find(row => row.id === command.domainId);
        if (!domain || domain.status === "removed") throw new SiteDomainError("missing");
        hostname = domain.hostname;
        const where = { tenantId, siteId, id: domain.id };
        if (command.operation === "remove" && isPlatformDb(db) && !domain.platform && domain.sslProvider === "cloudflare") {
          const apex = hostname.replace(/^www\./, "");
          const removed = await tx.domain.updateMany({ where: { tenantId, siteId, sslProvider: "cloudflare",
            hostname: { in: [apex, "www." + apex] }, verificationToken: domain.verificationToken!, isPrimary: false,
            status: { not: "removed" } }, data: { status: "removed", checkRequestedAt: null } });
          if (removed.count !== 2) throw new SiteDomainError("invalid");
        } else if (command.operation === "check" && !domain.platform) {
          const result = await tx.domain.updateMany({ where: { ...where, status: { not: "removed" } }, data: { checkRequestedAt: new Date() } });
          if (!result.count) throw new SiteDomainError("missing");
        } else if (command.operation === "primary" && isPlatformDb(db)) {
          await tx.domain.updateMany({ where: { tenantId, siteId, isPrimary: true }, data: { isPrimary: false } });
          const result = await tx.domain.updateMany({ where: { ...where, status: "active", redirectUntil: null }, data: { isPrimary: true } });
          if (!result.count) throw new SiteDomainError("inactive");
        } else throw new SiteDomainError("invalid");
      }
      await tx.auditLog.create({ data: { tenantId, actorType: isPlatformDb(db) || ghostGrantId ? "platform_admin" : "site_user",
        actorId, ghostGrantId, action: "domain." + command.operation, entity: "Site", entityId: siteId, data: { hostname } } });
      if (command.operation !== "check") await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts }) } });
    });
  } catch (error) {
    if (error instanceof EntitlementError) throw new SiteDomainError("limit");
    if (command.operation === "add" && (error as { code?: string })?.code === "P2002") throw new SiteDomainError("duplicate");
    throw error;
  }
}
