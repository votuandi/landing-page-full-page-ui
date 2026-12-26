import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPlatformDb } from "../client.ts";
import { PlatformError } from "../platformError.ts";
import { forPlatform } from "../repository.ts";

const skip = !process.env.PLATFORM_DATABASE_URL && "requires Postgres";
const code = (expected: string) => (error: unknown) => error instanceof PlatformError && error.code === expected;

test("customer: CRUD và audit, gắn, chuyển, gỡ site, dữ liệu sai", { skip }, async t => {
  const db = createPlatformDb({ pool: 3 }), { customers } = forPlatform(db);
  const tag = randomUUID().slice(0, 8), actorId = randomUUID(), tenants = [randomUUID(), randomUUID()] as const;
  t.after(async () => {
    try {
      await db.tenant.deleteMany({ where: { id: { in: [...tenants] } } });
      await db.customer.deleteMany({ where: { name: { contains: tag } } });
    } finally { await db.$disconnect(); }
  });
  for (const [index, id] of tenants.entries()) await db.tenant.create({ data: { id, slug: `kh${index}-${tag}`, name: `KH ${index} ${tag}`, planId: "basic" } });
  const data = { name: ` Cty ${tag} `, contactName: "An", taxCode: "0312345678-001", contactEmail: " A@X.VN ", contactPhone: "+84 901 234 567", address: "", note: "Ghi chú" };
  const id = await customers.save({ actorId, data });
  const view = (await customers.get({ actorId, id }))!;
  assert.deepEqual([view.name, view.taxCode, view.contactEmail, view.contactPhone, view.address, view.note, view.tenants],
    [`Cty ${tag}`, "0312345678-001", "a@x.vn", "0901234567", null, "Ghi chú", []]);

  for (const wrong of [{ name: " " }, { contactName: "" }, { contactEmail: "sai" }, { contactPhone: "12" }, { contactPhone: "abc" }, { taxCode: "12" }, { note: "x".repeat(2001) }]) {
    await assert.rejects(customers.save({ actorId, data: { ...data, name: `Sai ${tag}`, ...wrong } }), code("profile"), JSON.stringify(wrong));
    await assert.rejects(customers.save({ actorId, id, data: { ...data, ...wrong } }), code("profile"));
  }
  assert.equal(await db.customer.count({ where: { name: { contains: tag } } }), 1);
  await customers.save({ actorId, id, data }); // No change, no audit row.
  await customers.save({ actorId, id, data: { ...data, contactPhone: "1900 1234", note: "Mới" } });

  const other = await customers.save({ actorId, data: { name: `Khác ${tag}`, contactName: "B" } });
  const owned = async (customerId: string) => (await customers.get({ actorId, id: customerId }))!.tenants.map(row => row.id).sort();
  for (const tenantId of tenants) await customers.assign({ actorId, tenantId, customerId: id });
  assert.deepEqual(await owned(id), [...tenants].sort());
  await assert.rejects(customers.remove({ actorId, id }), code("hasSites"));
  await customers.assign({ actorId, tenantId: tenants[0], customerId: null });
  await customers.assign({ actorId, tenantId: tenants[0], customerId: null });
  assert.deepEqual(await owned(id), [tenants[1]]);
  await customers.assign({ actorId, tenantId: tenants[1], customerId: other });
  assert.deepEqual([await owned(id), await owned(other)], [[], [tenants[1]]]);
  await assert.rejects(customers.assign({ actorId, tenantId: tenants[0], customerId: randomUUID() }), code("missing"));
  await assert.rejects(customers.assign({ actorId, tenantId: randomUUID(), customerId: id }), code("missing"));

  const list = await customers.list({ actorId, q: tag });
  assert.deepEqual(list.rows.map(row => [row.name, row.sites]), [[`Cty ${tag}`, 0], [`Khác ${tag}`, 1]]);
  assert.deepEqual((await customers.list({ actorId, q: `%${tag}` })).total, 0);

  // A removal racing an assignment must not orphan the site silently.
  const [removed, assigned] = await Promise.allSettled([customers.remove({ actorId, id }), customers.assign({ actorId, tenantId: tenants[0], customerId: id })]);
  assert.notEqual(removed.status, assigned.status);
  if (assigned.status === "fulfilled") {
    await customers.assign({ actorId, tenantId: tenants[0], customerId: null });
    await customers.remove({ actorId, id });
  }
  assert.equal(await customers.get({ actorId, id }), null);
  await assert.rejects(customers.remove({ actorId, id }), code("missing"));
  await assert.rejects(customers.save({ actorId, id, data }), code("missing"));

  const log = await db.auditLog.findMany({ where: { actorId, OR: [{ entityId: id }, { action: "customer.list" }, { action: "tenant.customer.change", tenantId: tenants[1] }] }, orderBy: { createdAt: "asc" } });
  assert.ok(log.some(row => row.action === "customer.view" && row.entityId === id));
  const of = (action: string) => log.filter(row => row.action === action);
  assert.ok(log.every(row => row.actorType === "platform_admin"));
  assert.deepEqual([of("customer.create").length, of("customer.update").length, of("customer.delete").length, of("customer.list").length], [1, 1, 1, 2]);
  // Audit rows cannot be deleted, so personal data stays out of them.
  assert.deepEqual(of("customer.update")[0]!.data, { fields: ["contactPhone", "note"] });
  assert.doesNotMatch(JSON.stringify(log), /0901234567|a@x\.vn/);
  assert.deepEqual(of("tenant.customer.change").map(row => row.data), [{ before: null, after: id }, { before: id, after: other }]);
});
