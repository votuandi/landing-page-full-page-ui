import type { Prisma } from "../generated/client.ts";
import { platformClient, type PlatformDb } from "./client.ts";
import { isUuid, likeText } from "./platformList.ts";

const TAKE = 50;
/** Rows written because someone or a job looked at data; hidden unless asked for, or they bury the changes. */
const reads: Prisma.AuditLogWhereInput = { OR: [
  { action: { endsWith: ".list" } }, { action: { endsWith: ".view" } },
  { action: { in: ["domain.sites", "domain.cost", "domain.scan", "domain.monitor", "domain.allow", "domain.admins"] } },
] };
type Filters = { actorId: string; tenantId?: string; actor?: string; action?: string; from?: Date; before?: Date; reads?: boolean; cursor?: string };

function actorFilter(actor: string): Prisma.AuditLogWhereInput {
  if (actor === "system") return { actorType: "system" };
  if (actor === "site") return { actorType: "site_user" };
  return isUuid(actor) ? { actorType: "platform_admin", actorId: actor } : { id: { in: [] } };
}

function after(cursor: string): Prisma.AuditLogWhereInput {
  const [time, id] = cursor.split("_"), createdAt = new Date(Number(time));
  if (!isUuid(id) || !Number.isFinite(createdAt.getTime())) return {};
  return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] };
}

export function platformAudit(db: PlatformDb) {
  const client = platformClient(db);
  return {
    list: ({ actorId, tenantId, actor, action, from, before, reads: withReads, cursor }: Filters) => client.$transaction(async tx => {
      const found = await tx.auditLog.findMany({
        where: { AND: [
          tenantId ? isUuid(tenantId) ? { tenantId } : { id: { in: [] } } : {},
          actor ? actorFilter(actor) : {}, action ? { action: { startsWith: likeText(action) } } : {},
          { createdAt: { gte: from, lt: before } }, withReads ? {} : { NOT: reads }, cursor ? after(cursor) : {},
        ] },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: TAKE + 1,
        select: { id: true, createdAt: true, action: true, entity: true, entityId: true, data: true, actorType: true, actorId: true, ghostGrantId: true,
          tenant: { select: { id: true, name: true } } },
      });
      const page = found.slice(0, TAKE), last = page.at(-1);
      const ids = (type: string) => [...new Set(page.flatMap(row => row.actorType === type && row.actorId ? [row.actorId] : []))];
      const [admins, users] = [
        await tx.platformAdmin.findMany({ where: { id: { in: ids("platform_admin") } }, select: { id: true, name: true } }),
        await tx.siteUser.findMany({ where: { id: { in: ids("site_user") } }, select: { id: true, name: true, role: true } }),
      ];
      // End customers stay anonymous in the console (D20).
      const names = new Map([...admins.map(row => [row.id, row.name] as const),
        ...users.map(row => [row.id, row.role === "client" ? "Khách hàng của site" : row.name] as const)]);
      const fallback = { system: "Hệ thống", platform_admin: "Super admin đã xóa", site_user: "Tài khoản đã xóa" };
      // A row on this page proves the tenant exists; an unknown id would break the foreign key.
      await tx.auditLog.create({ data: { tenantId: last && tenantId ? tenantId : null, actorType: "platform_admin", actorId, action: "audit.list", entity: "AuditLog" } });
      return {
        rows: page.map(({ actorId: id, ...row }) => ({ ...row, actor: row.actorType !== "system" && id && names.get(id) || fallback[row.actorType] })),
        next: found.length > TAKE && last ? `${last.createdAt.getTime()}_${last.id}` : undefined,
      };
    }),
  };
}
export type AuditRow = Awaited<ReturnType<ReturnType<typeof platformAudit>["list"]>>["rows"][number];
