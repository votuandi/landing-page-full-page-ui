import { invalidationJob, tenantTag } from "@solar/cache";
// @solar/core is CommonJS under tsx, which cannot see its re-exports.
import { isTenantSlug } from "../../core/src/tenantSlug.ts";
import type { Prisma } from "../generated/client.ts";
import type { TenantStatus } from "../generated/enums.ts";
import { EXPIRY_GRACE_MS } from "./billing.ts";
import { checkConnection, platformClient, type PlatformDb } from "./client.ts";
import { usageStatuses } from "./media.ts";
import { PlatformError } from "./platformError.ts";
import { isUuid, likeText, pageOf, PAGE_SIZE } from "./platformList.ts";
import { changeTenantPlan } from "./tenantPlan.ts";

const REDIRECT_MS = 90 * 86_400_000, VN_OFFSET_MS = 7 * 3_600_000;
type Tx = Parameters<Parameters<ReturnType<typeof platformClient>["$transaction"]>[0]>[0];
type Filters = { actorId: string; q?: string; plan?: string; status?: TenantStatus; theme?: string; page?: number; now?: Date };

const columns = {
  id: true, name: true, slug: true, status: true, planId: true, addons: true, planExpiresAt: true, createdAt: true, updatedAt: true,
  featureOverrides: true, limitOverrides: true, permissionPolicy: true,
  customer: { select: { id: true, name: true } },
  sites: { select: { id: true, themeId: true } },
  domains: { where: { isPrimary: true }, select: { hostname: true, status: true, sslProvider: true }, take: 1 },
} satisfies Prisma.TenantSelect;

async function summaries(tx: Tx, tenants: Prisma.TenantGetPayload<{ select: typeof columns }>[], now: Date) {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  const month = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth()) - VN_OFFSET_MS).toISOString();
  // Aggregates only touch the tenants on this page. Sizes add up past int4, so sum as bigint.
  const stats = await tx.$queryRaw<{ id: string; mediaBytes: number; leads: number; publishedAt: Date | null }[]>`
    SELECT t.id,
      (SELECT COALESCE(sum(m.size::bigint), 0)::float8 FROM public."Media" m
        WHERE m."tenantId" = t.id AND m.status::text = ANY(${[...usageStatuses]}::text[])) AS "mediaBytes",
      (SELECT count(*)::int FROM public."Lead" l WHERE l."tenantId" = t.id AND l."createdAt" >= ${month}::timestamp) AS leads,
      (SELECT max(p."publishedAt") FROM public."Page" p WHERE p."tenantId" = t.id) AS "publishedAt"
    FROM unnest(${tenants.map(tenant => tenant.id)}::uuid[]) AS t(id)`;
  const byId = new Map(stats.map(({ id, ...row }) => [id, row]));
  return tenants.map(({ sites: [site], domains: [domain], ...tenant }) => ({
    ...tenant, siteId: site!.id, themeId: site!.themeId, domain: domain ?? null, ...byId.get(tenant.id)!,
  }));
}
export type SiteSummary = Awaited<ReturnType<typeof summaries>>[number];

export function platformSites(db: PlatformDb) {
  const client = platformClient(db);
  return {
    async list({ actorId, q, plan, status, theme, page, now = new Date() }: Filters) {
      const contains = { contains: likeText(q?.trim() ?? ""), mode: "insensitive" as const };
      const where: Prisma.TenantWhereInput = {
        planId: plan || undefined, status, sites: { some: { themeId: theme || undefined } },
        ...(contains.contains && { OR: [{ name: contains }, { slug: contains }, { customer: { name: contains } }, { domains: { some: { hostname: contains } } }] }),
      };
      return client.$transaction(async tx => {
        const { skip, ...paging } = pageOf(page, await tx.tenant.count({ where }));
        const tenants = await tx.tenant.findMany({ where, select: columns, orderBy: [{ name: "asc" }, { id: "asc" }], skip, take: PAGE_SIZE });
        await tx.auditLog.create({ data: { actorType: "platform_admin", actorId, action: "site.list", entity: "Site" } });
        return { ...paging, rows: await summaries(tx, tenants, now) };
      });
    },

    async get({ actorId, tenantId, now = new Date() }: { actorId: string; tenantId: string; now?: Date }) {
      if (!isUuid(tenantId)) return null;
      return client.$transaction(async tx => {
        const tenant = await tx.tenant.findFirst({ where: { id: tenantId, sites: { some: {} } }, select: columns });
        if (!tenant) return null;
        await tx.auditLog.create({ data: { tenantId, actorType: "platform_admin", actorId, action: "site.view", entity: "Tenant", entityId: tenantId } });
        return (await summaries(tx, [tenant], now))[0]!;
      });
    },

    async setStatus({ actorId, tenantId, status, reason }: { actorId: string; tenantId: string; status: "active" | "suspended"; reason?: string }) {
      reason = reason?.trim();
      if (status === "suspended" && !reason || (reason?.length ?? 0) > 500) throw new PlatformError("reason");
      const tenant = isUuid(tenantId) && await client.tenant.findUnique({ where: { id: tenantId }, select: { planExpiresAt: true, updatedAt: true } });
      if (!tenant) throw new PlatformError("missing");
      // Billing would suspend it again within the hour.
      if (status === "active" && tenant.planExpiresAt && tenant.planExpiresAt.getTime() + EXPIRY_GRACE_MS <= Date.now()) throw new PlatformError("expired");
      return changeTenantPlan(db, { actorId, tenantId, changes: { status }, resume: true, reason: reason || undefined, expectedUpdatedAt: tenant.updatedAt });
    },

    /** The CMS host follows Tenant.slug; the former public host keeps answering 308 (proxy.ts) until purgeRedirects. */
    async rename({ actorId, tenantId, slug: raw, platformDomain, now = new Date() }: {
      actorId: string; tenantId: string; slug: string; platformDomain: string; now?: Date;
    }) {
      const slug = raw.trim().toLowerCase();
      if (!isTenantSlug(slug)) throw new PlatformError("invalid");
      if (!isUuid(tenantId)) throw new PlatformError("missing");
      await checkConnection(db);
      try {
        await client.$transaction(async tx => {
          // Same order as changeSiteDomain, which locks Site and then references Tenant through its audit row.
          const [site] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public."Site" WHERE "tenantId" = ${tenantId}::uuid FOR UPDATE`;
          if (!site) throw new PlatformError("missing");
          await tx.$queryRaw`SELECT id FROM public."Tenant" WHERE id = ${tenantId}::uuid FOR UPDATE`;
          const { slug: from } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
          if (from === slug) throw new PlatformError("unchanged");
          const hostname = `${slug}.${platformDomain}`, former = `${from}.${platformDomain}`;
          const domains = await tx.domain.findMany({ where: { tenantId }, select: { hostname: true, isPrimary: true } });
          const primary = domains.find(domain => domain.isPrimary);
          // The new host can already be primary where hostnames never matched the slug (seeded demos).
          const isPrimary = !primary || [former, hostname].includes(primary.hostname);
          const redirectUntil = new Date(now.getTime() + REDIRECT_MS);
          await tx.domain.updateMany({ where: { tenantId, hostname: former }, data: { isPrimary: false, redirectUntil } });
          const live = { status: "active" as const, isPrimary, redirectUntil: null };
          // Going back to a name that is still redirecting here reuses its row; anyone else's row is a unique violation.
          if (domains.some(domain => domain.hostname === hostname)) await tx.domain.updateMany({ where: { tenantId, hostname }, data: live });
          else await tx.domain.create({ data: { tenantId, siteId: site.id, hostname, verificationToken: crypto.randomUUID(), ...live } });
          await tx.tenant.update({ where: { id: tenantId }, data: { slug } });
          await tx.auditLog.create({ data: { tenantId, actorType: "platform_admin", actorId, action: "site.subdomain.change", entity: "Tenant", entityId: tenantId,
            data: { from, to: slug, redirectUntil: redirectUntil.toISOString() } } });
          const hosts = new Set([...domains.map(domain => domain.hostname), hostname, `${from}.preview.${platformDomain}`, `${slug}.preview.${platformDomain}`]);
          await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts: [...hosts] }) } });
        });
      } catch (error) {
        if ((error as { code?: string })?.code === "P2002") throw new PlatformError("duplicate");
        throw error;
      }
    },

    async purgeRedirects({ now = new Date() }: { now?: Date } = {}) {
      await checkConnection(db);
      const due = { redirectUntil: { lte: now }, isPrimary: false };
      const tenants = await client.domain.findMany({ where: due, select: { tenantId: true }, distinct: ["tenantId"] });
      for (const { tenantId } of tenants) await client.$transaction(async tx => {
        // A rename may be bringing this host back to life.
        await tx.$queryRaw`SELECT id FROM public."Site" WHERE "tenantId" = ${tenantId}::uuid FOR UPDATE`;
        const hostnames = (await tx.domain.findMany({ where: { tenantId, ...due }, select: { hostname: true } })).map(row => row.hostname);
        if (!hostnames.length) return;
        await tx.domain.deleteMany({ where: { tenantId, hostname: { in: hostnames } } });
        await tx.auditLog.create({ data: { tenantId, actorType: "system", action: "site.subdomain.expired", entity: "Tenant", entityId: tenantId, data: { hostnames } } });
        await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts: hostnames }) } });
      });
    },
  };
}
