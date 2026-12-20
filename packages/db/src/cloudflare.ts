import { queueDomainWarning } from "./domainMonitor.ts";
import { invalidationJob, tenantTag } from "@solar/cache";
import { can } from "@solar/plans";
import type { Domain } from "../generated/client.ts";
import { loadDisabledFeatures, platformClient, type PlatformDb } from "./client.ts";

type Candidate = Pick<Domain, "id" | "tenantId" | "siteId" | "hostname" | "updatedAt" | "verificationToken" | "status" | "cfHostnameId">;
type Attempt = { postPending: boolean; beginPost(): Promise<void>; rejectPost(): Promise<void> };
type Result = Pick<Domain, "status" | "cfHostnameId">;

export function cloudflareRepository(db: PlatformDb) {
  const client = platformClient(db);
  return {
    cost: (actorId: string) => client.$transaction(async tx => {
      await tx.auditLog.create({ data: { actorType: "platform_admin", actorId, action: "domain.cost", entity: "Domain" } });
      const [row] = await tx.$queryRaw<{ count: number }[]>`SELECT count(DISTINCT "cfHostnameId")::int AS count
        FROM public."Domain" WHERE "sslProvider" = 'cloudflare'`;
      const count = row!.count;
      return { count, usd: Math.max(0, count - 100) / 10 };
    }),
    page: (platform: string, after?: string) => client.$transaction(async tx => {
      await tx.auditLog.create({ data: { actorType: "system", action: "domain.scan", entity: "Domain" } });
      const rows = await tx.domain.findMany({
        where: { sslProvider: "cloudflare", id: after ? { gt: after } : undefined,
          NOT: { OR: [{ hostname: platform }, { hostname: { endsWith: "." + platform } },
            { hostname: "localhost" }, { hostname: { endsWith: ".localhost" } }] } },
        select: { id: true, tenantId: true, siteId: true, hostname: true, status: true,
          verificationToken: true, cfHostnameId: true, updatedAt: true },
        orderBy: { id: "asc" }, take: 100,
      });
      return rows.map(row => ({ ...row, platform }));
    }),
    async sync({ platform: _platform, ...row }: Candidate & { platform: string }, reconcile: (current: Candidate & Attempt) => Promise<Result | undefined>) {
      const disabled = await loadDisabledFeatures(db);
      const { tenantId, siteId, id, hostname } = row;
      // Same lock order as changeSiteDomain. Keep the bounded provider request inside
      // the lock so removal cannot release a hostname between POST and saving its ID.
      await client.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM public."Site" WHERE "tenantId" = ${tenantId}::uuid AND id = ${siteId}::uuid FOR UPDATE`;
        const current = await tx.domain.findFirst({ where: { ...row, sslProvider: "cloudflare" }, include: { tenant: true } });
        if (!current || (current.status !== "removed" && !can(current.tenant, "customDomain", { disabled }))) return;
        const audit = { tenantId, actorType: "system" as const, entity: "Domain", entityId: id };
        const latest = !current.cfHostnameId && await tx.auditLog.findFirst({
          where: { ...audit, action: { in: ["domain.cf.post", "domain.cf.resolved"] } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { action: true },
        });
        let postPending = !!latest && latest.action === "domain.cf.post";
        let next = await reconcile({ ...row, postPending,
          // Commit the intent on a separate connection BEFORE sending. A timeout or
          // rollback of this transaction must not release a possibly live hostname.
          async beginPost() {
            if (postPending || current.status === "removed") throw new Error("Cloudflare POST chưa xử lý xong");
            await client.auditLog.create({ data: { ...audit, action: "domain.cf.post" } });
            postPending = true;
          },
          async rejectPost() {
            await client.auditLog.create({ data: { ...audit, action: "domain.cf.resolved" } });
            postPending = false;
          },
        });
        if (postPending && next?.cfHostnameId) {
          await tx.auditLog.create({ data: { ...audit, action: "domain.cf.resolved", createdAt: new Date() } });
        }
        let hosts = [hostname];
        const where = { tenantId, siteId, id };
        if (current.status === "removed" && next?.status === "removed") {
          await tx.domain.deleteMany({ where: { ...where, status: "removed", isPrimary: false } });
        } else {
          if (current.status === "active" && next && (next.status === "pending" || next.status === "error")) {
            await queueDomainWarning(tx, current, "Cloudflare không còn xác nhận tên miền hoặc SSL. Kiểm tra DNS và trạng thái Cloudflare.", new Date());
            next = { ...next, status: "error" };
          } else if (current.isPrimary && next && next.status !== "active") {
            // Preserve the selection and the outage start across repeated pending SSL polls.
            next = { ...next, status: "error" };
          }
          if (current.isPrimary && next && current.status !== next.status) {
            const domains = await tx.domain.findMany({ where: { tenantId, siteId }, select: { hostname: true } });
            hosts = domains.map(item => item.hostname);
          }
          await tx.domain.updateMany({ where, data: { ...next, lastCheckedAt: new Date(), checkRequestedAt: null,
            verifiedAt: next?.status === "active" && !current.verifiedAt ? new Date() : undefined } });
          if (!next || (next.status === current.status && next.cfHostnameId === current.cfHostnameId)) return;
        }
        await tx.auditLog.create({ data: { tenantId, actorType: "system", action: "domain.sync", entity: "Domain",
          entityId: id, data: { hostname, status: next.status } } });
        await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts }) } });
      }, { timeout: 15_000 });
    },
  };
}
