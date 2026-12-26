import { createHash } from "node:crypto";
import { invalidationJob, tenantTag } from "@solar/cache";
import { readSettings } from "@solar/platform";
import { can } from "@solar/plans";
import type { Domain } from "../generated/client.ts";
import { loadRuntimeSettings, platformClient, readRuntimeSettings, type PlatformDb } from "./client.ts";
import { platformHost } from "./siteDomains.ts";
import { tenantTransaction } from "./tenantTransaction.ts";

type Tx = Parameters<Parameters<typeof tenantTransaction>[2]>[0];

export async function queueDomainWarning(tx: Tx, { tenantId, hostname, id }: Domain, reason: string, now: Date) {
  const digest = createHash("sha256").update(reason).digest("hex");
  const key = [id, now.toISOString().slice(0, 10), digest].join(":");
  await tx.outbox.createMany({ skipDuplicates: true, data: ["notify.domain-warning", "notify.domain-warning-admin"].map(topic => ({
    tenantId, topic, payload: { tenantId, hostname, reason }, idempotencyKey: topic + ":" + key,
  })) });
}

export function domainMonitor(db: PlatformDb) {
  const client = platformClient(db);
  return {
    async scan(platform: string, provider: Domain["sslProvider"], after?: string) {
      const settings = await loadRuntimeSettings(db);
      return client.$transaction(async tx => {
        await tx.auditLog.create({ data: { actorType: "system", action: "domain.monitor", entity: "Domain" } });
        const page = await tx.domain.findMany({
          where: { sslProvider: provider, status: "active", id: { gt: after } },
          orderBy: { id: "asc" }, take: 100, include: { tenant: true },
        });
        const rows = page.filter(row => !platformHost(row.hostname, platform) && can(row.tenant, "customDomain", settings))
          .map(({ tenant: _, ...domain }) => domain);
        return { rows, after: page.length === 100 ? page.at(-1)?.id : undefined };
      });
    },

    async record(row: Domain, { dnsWrong, reasons }: { dnsWrong: boolean; reasons: string[] }, now: Date) {
      if (row.status !== "active") return;
      const { tenantId, siteId, id, hostname, verificationToken, sslProvider, cfHostnameId, statusSince } = row;
      await tenantTransaction(db, tenantId, async tx => {
        // Serialize with Cloudflare sync so an in-flight poll cannot undo this DNS decision.
        await tx.$queryRaw`SELECT id FROM public."Site" WHERE "tenantId" = ${tenantId}::uuid AND id = ${siteId}::uuid FOR UPDATE`;
        const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
        const settings = await readRuntimeSettings(tx);
        if (!can(tenant, "customDomain", settings)) return;
        // statusSince identifies the current active period even when a Cloudflare poll changes updatedAt.
        const [current] = await tx.domain.updateManyAndReturn({
          where: { tenantId, siteId, id, hostname, verificationToken, sslProvider, cfHostnameId, statusSince, status: "active" },
          data: { lastCheckedAt: now, status: dnsWrong ? "error" : undefined },
          select: { isPrimary: true },
        });
        if (!current) return;
        if (dnsWrong) {
          const hosts = current.isPrimary
            ? (await tx.domain.findMany({ where: { tenantId, siteId }, select: { hostname: true } })).map(d => d.hostname)
            : [hostname];
          await tx.outbox.create({ data: { tenantId, ...invalidationJob([tenantTag(tenantId)], { hosts }) } });
        }
        if (!reasons.length && !dnsWrong) return;
        await tx.auditLog.create({ data: { tenantId, actorType: "system", action: dnsWrong ? "domain.error" : "domain.warning", entity: "Domain", entityId: id } });
        const reason = reasons.join(" ") || "DNS không còn trỏ đến nền tảng.";
        await queueDomainWarning(tx, row, reason, now);
      });
    },

    admins(tenantId: string) {
      return tenantTransaction(db, tenantId, async tx => {
        const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
        await tx.auditLog.create({ data: { tenantId, actorType: "system", action: "domain.admins", entity: "PlatformAdmin" } });
        // `id` becomes part of the mail idempotency key, which the provider caps at 256 characters.
        const alerts = await tx.platformSetting.findMany({ where: { key: "ops.alerts" } });
        const { emails } = readSettings(alerts)["ops.alerts"];
        if (emails.length) return emails.map(email => ({ id: createHash("sha256").update(email).digest("hex"), email, tenant }));
        const admins = await tx.platformAdmin.findMany({
          where: { status: "active" }, select: { id: true, email: true }, orderBy: { id: "asc" },
        });
        return admins.map(admin => ({ ...admin, tenant }));
      });
    },
  };
}
