// @solar/core is CommonJS under tsx, which cannot see its re-exports.
import { normalizeVnPhone } from "../../core/src/phone.ts";
import { z } from "zod";
import type { Prisma } from "../generated/client.ts";
import { platformClient, type PlatformDb } from "./client.ts";
import { PlatformError } from "./platformError.ts";
import { isUuid, likeText, pageOf, PAGE_SIZE } from "./platformList.ts";

const optional = <T extends z.ZodType<string, string>>(schema: T) =>
  z.string().trim().optional().transform(value => value || null).pipe(schema.nullable());
const profile = z.object({
  name: z.string().trim().min(1).max(200),
  contactName: z.string().trim().min(1).max(120),
  taxCode: optional(z.string().regex(/^(\d{10}(-?\d{3})?|\d{12})$/)),
  contactEmail: optional(z.string().toLowerCase().max(254).pipe(z.email())),
  // Hotlines such as 1900 1234 are contacts too, so only the length is checked.
  contactPhone: optional(z.string().transform(normalizeVnPhone).pipe(z.string().regex(/^\d{8,11}$/))),
  address: optional(z.string().max(500)),
  note: optional(z.string().max(2000)),
});
export type CustomerInput = z.input<typeof profile>;

export function platformCustomers(db: PlatformDb) {
  const client = platformClient(db);
  const audit = (actorId: string, action: string, entityId?: string) => ({ actorType: "platform_admin" as const, actorId, action, entity: "Customer", entityId });
  return {
    list({ actorId, q, page }: { actorId: string; q?: string; page?: number }) {
      const contains = { contains: likeText(q?.trim() ?? ""), mode: "insensitive" as const };
      const where: Prisma.CustomerWhereInput = contains.contains
        ? { OR: [{ name: contains }, { contactName: contains }, { contactEmail: contains }, { contactPhone: contains }, { taxCode: contains }] } : {};
      return client.$transaction(async tx => {
        const { skip, ...paging } = pageOf(page, await tx.customer.count({ where }));
        const rows = await tx.customer.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip, take: PAGE_SIZE,
          select: { id: true, name: true, contactName: true, contactEmail: true, contactPhone: true, _count: { select: { tenants: true } } } });
        await tx.auditLog.create({ data: audit(actorId, "customer.list") });
        return { ...paging, rows: rows.map(({ _count, ...row }) => ({ ...row, sites: _count.tenants })) };
      });
    },

    /** Every customer, for the picker on a site. */
    options: (actorId: string) => client.$transaction(async tx => {
      await tx.auditLog.create({ data: audit(actorId, "customer.list") });
      return tx.customer.findMany({ select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
    }),

    async get({ actorId, id }: { actorId: string; id: string }) {
      if (!isUuid(id)) return null;
      return client.$transaction(async tx => {
        const customer = await tx.customer.findUnique({ where: { id },
          include: { tenants: { select: { id: true, name: true, slug: true, status: true }, orderBy: { name: "asc" } } } });
        if (customer) await tx.auditLog.create({ data: audit(actorId, "customer.view", id) });
        return customer;
      });
    },

    async save({ actorId, id, data }: { actorId: string; id?: string; data: CustomerInput }) {
      const parsed = profile.safeParse(data);
      if (!parsed.success) throw new PlatformError("profile");
      return client.$transaction(async tx => {
        if (id === undefined) {
          const created = await tx.customer.create({ data: parsed.data, select: { id: true } });
          await tx.auditLog.create({ data: audit(actorId, "customer.create", created.id) });
          return created.id;
        }
        const current = isUuid(id) && await tx.customer.findUnique({ where: { id } });
        if (!current) throw new PlatformError("missing");
        const fields = (Object.keys(parsed.data) as (keyof typeof parsed.data)[]).filter(key => parsed.data[key] !== current[key]);
        if (!fields.length) return id;
        await tx.customer.update({ where: { id }, data: parsed.data });
        // Audit rows cannot be deleted: record which contact details changed, never their values.
        await tx.auditLog.create({ data: { ...audit(actorId, "customer.update", id), data: { fields } } });
        return id;
      });
    },

    async remove({ actorId, id }: { actorId: string; id: string }) {
      if (!isUuid(id)) throw new PlatformError("missing");
      await client.$transaction(async tx => {
        // Serializes with assign(): the foreign key alone would silently clear a site assigned in between.
        const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public."Customer" WHERE id = ${id}::uuid FOR UPDATE`;
        if (!row) throw new PlatformError("missing");
        if (await tx.tenant.count({ where: { customerId: id } })) throw new PlatformError("hasSites");
        await tx.customer.delete({ where: { id } });
        await tx.auditLog.create({ data: audit(actorId, "customer.delete", id) });
      });
    },

    async assign({ actorId, tenantId, customerId }: { actorId: string; tenantId: string; customerId: string | null }) {
      if (!isUuid(tenantId) || customerId !== null && !isUuid(customerId)) throw new PlatformError("missing");
      await client.$transaction(async tx => {
        if (customerId) {
          const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public."Customer" WHERE id = ${customerId}::uuid FOR SHARE`;
          if (!row) throw new PlatformError("missing");
        }
        const [tenant] = await tx.$queryRaw<{ customerId: string | null }[]>`SELECT "customerId" FROM public."Tenant" WHERE id = ${tenantId}::uuid FOR UPDATE`;
        if (!tenant) throw new PlatformError("missing");
        if (tenant.customerId === customerId) return;
        await tx.tenant.update({ where: { id: tenantId }, data: { customerId } });
        await tx.auditLog.create({ data: { tenantId, actorType: "platform_admin", actorId, action: "tenant.customer.change", entity: "Tenant", entityId: tenantId,
          data: { before: tenant.customerId, after: customerId } } });
      });
    },
  };
}
