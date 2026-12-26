import { invalidationJob, tenantTag } from "@solar/cache";
import { can } from "@solar/plans";
import type { Domain, Tenant } from "../generated/client.ts";
import { checkConnection, loadDisabledFeatures, platformClient, type PlatformDb } from "./client.ts";
import { normalizeApex, platformHost, SiteDomainError } from "./siteDomains.ts";
import { tenantTransaction } from "./tenantTransaction.ts";

export function domainVerification(db: PlatformDb, platform: string) {
  const client = platformClient(db);
  function eligible(tenant: Tenant, disabled: string[]) {
    return can(tenant, "customDomain", { disabled });
  }
  return {
    async scan(after?: string) {
      const disabled = await loadDisabledFeatures(db);
      const rows = await client.domain.findMany({
        where: { sslProvider: "caddy", id: { gt: after }, OR: [
          { status: { in: ["pending", "verified"] } },
          { status: { in: ["error", "active"] }, checkRequestedAt: { not: null } },
        ] },
        take: 100, orderBy: { id: "asc" }, include: { tenant: true },
      });
      // A tenant can be deleted after the read. Hold the ones still there so their audit rows are valid; skip the rest.
      const live = await client.$transaction(async tx => {
        const tenants = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public."Tenant"
          WHERE id = ANY(${rows.map(row => row.tenantId)}::uuid[]) ORDER BY id FOR KEY SHARE`;
        await tx.auditLog.createMany({ data: tenants.map(({ id: tenantId }) => ({
          tenantId, actorType: "system" as const, action: "domain.scan", entity: "Domain",
        })) });
        return new Set(tenants.map(tenant => tenant.id));
      });
      return { after: rows.at(-1)?.id, rows: rows.filter(row => live.has(row.tenantId) && !platformHost(row.hostname, platform) && eligible(row.tenant, disabled))
        .map(({ tenant: _, ...domain }) => domain) };
    },
    async allow(hostname: string) {
      if (platformHost(hostname, platform)) return false;
      await checkConnection(db);
      return client.$transaction(async tx => {
        // Share the assignment through the decision and audit. A concurrent DELETE must serialize with us.
        const [row] = await tx.$queryRaw<{ id: string; tenantId: string }[]>`
          SELECT id, "tenantId" FROM public."Domain"
          WHERE hostname = ${hostname} AND "sslProvider" = 'caddy' AND status IN ('verified', 'active')
          FOR SHARE`;
        if (!row) return false;
        const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: row.tenantId } });
        const [settings] = await tx.$queryRaw<{ features: string[] }[]>`SELECT public.platform_disabled_features() AS features`;
        if (!eligible(tenant, settings.features)) return false;
        await tx.auditLog.create({ data: { tenantId: row.tenantId, actorType: "system", action: "domain.allow", entity: "Domain", entityId: row.id } });
        return true;
      });
    },
    async transition(snapshot: Domain, status: "pending" | "verified" | "active", checkedAt = new Date()) {
      const { tenantId, siteId, id, hostname, verificationToken, updatedAt, checkRequestedAt } = snapshot;
      if (snapshot.status === "removed" || (status === "active" && !["verified", "active"].includes(snapshot.status)) ||
        (snapshot.status === "active" && status !== "active")) return null;
      normalizeApex(hostname, platform);
      const disabled = await loadDisabledFeatures(db);
      return tenantTransaction(db, tenantId, async tx => {
        const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
        if (!eligible(tenant, disabled)) return null;
        const [row] = await tx.domain.updateManyAndReturn({
          where: { tenantId, siteId, id, hostname, verificationToken, updatedAt, checkRequestedAt, status: snapshot.status, sslProvider: "caddy" },
          data: { status, verifiedAt: status === "pending" ? null : snapshot.verifiedAt ?? new Date(), checkRequestedAt: null, lastCheckedAt: checkedAt },
        });
        if (!row) return null;
        if (row.status !== snapshot.status) {
          await tx.auditLog.create({ data: { tenantId, actorType: "system", action: "domain." + status, entity: "Domain", entityId: id } });
          await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts: [hostname] }) } });
        }
        return row;
      });
    },
    async release({ tenantId, siteId, domainId, actorId }: { tenantId: string; siteId: string; domainId: string; actorId: string }) {
      return tenantTransaction(db, tenantId, async tx => {
        await tx.$queryRaw`SELECT id FROM public."Site" WHERE "tenantId" = ${tenantId}::uuid AND id = ${siteId}::uuid FOR UPDATE`;
        const row = await tx.domain.findFirst({ where: { tenantId, siteId, id: domainId, sslProvider: "caddy" } });
        if (!row) throw new SiteDomainError("missing");
        const apex = normalizeApex(row.hostname, platform);
        const hosts = [apex, "www." + apex];
        const where = { tenantId, siteId, hostname: { in: hosts }, sslProvider: "caddy" as const, verificationToken: row.verificationToken };
        if (await tx.domain.count({ where: { ...where, isPrimary: true } })) throw new SiteDomainError("invalid");
        await tx.domain.deleteMany({ where });
        await tx.auditLog.create({ data: { tenantId, actorType: "platform_admin", actorId, action: "domain.release", entity: "Domain", entityId: domainId } });
        await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts }) } });
      });
    },
  };
}
