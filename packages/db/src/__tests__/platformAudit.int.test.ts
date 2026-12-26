import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";

test("nhật ký: lọc và phân trang, tên người thực hiện, ẩn lượt đọc và tài khoản client", {
  skip: !process.env.PLATFORM_DATABASE_URL && "requires Postgres",
}, async t => {
  const db = createPlatformDb({ pool: 2 }), { audit, platformAdmin } = forPlatform(db);
  const tag = randomUUID().slice(0, 8), a = randomUUID(), b = randomUUID();
  const viewer = randomUUID(), admin = await platformAdmin.create({ data: { email: `${tag}@demo.vn`, name: `Admin ${tag}`, passwordHash: "x" } });
  t.after(async () => {
    try {
      await db.tenant.deleteMany({ where: { id: { in: [a, b] } } });
      await platformAdmin.deleteMany({ where: { id: admin.id } });
    } finally { await db.$disconnect(); }
  });
  for (const id of [a, b]) await db.tenant.create({ data: { id, slug: `log-${id}`, name: `Log ${id}`, planId: "basic" } });
  const user = (role: "owner" | "client", name: string) => db.siteUser.create({ data: { tenantId: a, role, name, username: `${role}_${tag}`, status: "active" } });
  const owner = await user("owner", "Chủ site"), client = await user("client", "Khách bí mật");
  const row = (action: string, createdAt: string, rest: object = {}) => ({ tenantId: a, action, entity: "Test", createdAt: new Date(createdAt), ...rest });
  await db.auditLog.createMany({ data: [
    row("t.before", "2026-11-30T16:59:59.999Z"),
    row("t.start", "2026-11-30T17:00:00Z", { actorType: "platform_admin", actorId: admin.id }),
    row("t.end", "2026-12-01T16:59:59.999Z", { actorType: "site_user", actorId: owner.id }),
    row("t.after", "2026-12-01T17:00:00Z", { actorType: "site_user", actorId: client.id }),
    row("site.view", "2026-12-01T10:00:00Z"), row("domain.sites", "2026-12-01T10:00:00Z"),
    row("txy", "2026-12-01T10:00:00Z"),
    { ...row("t.other", "2026-12-01T10:00:00Z"), tenantId: b },
  ] });
  const list = (input: object = {}) => audit.list({ actorId: viewer, tenantId: a, ...input });
  const actions = async (input: object) => (await list(input)).rows.map(item => item.action);
  assert.deepEqual(await actions({}), ["t.after", "t.end", "txy", "t.start", "t.before"]);
  // 1 December in Vietnam, both ends inclusive.
  assert.deepEqual(await actions({ from: new Date("2026-11-30T17:00:00Z"), before: new Date("2026-12-01T17:00:00Z"), action: "t." }), ["t.end", "t.start"]);
  assert.deepEqual(await actions({ action: "t_" }), []);
  assert.deepEqual((await actions({ reads: true })).filter(action => action !== "audit.list").length, 7);
  assert.deepEqual(await actions({ actor: "system" }), ["txy", "t.before"]);
  assert.deepEqual(await actions({ actor: "site" }), ["t.after", "t.end"]);
  assert.deepEqual(await actions({ actor: admin.id }), ["t.start"]);
  assert.deepEqual(await actions({ actor: "rác" }), []);
  assert.deepEqual((await list()).rows.map(item => item.actor), ["Khách hàng của site", "Chủ site", "Hệ thống", `Admin ${tag}`, "Hệ thống"]);
  assert.equal((await list()).rows[0]!.tenant?.name, `Log ${a}`);
  assert.deepEqual((await audit.list({ actorId: viewer, tenantId: b })).rows.map(item => item.action), ["t.other"]);

  // Filters left blank in the form arrive as empty strings.
  assert.ok((await audit.list({ actorId: viewer, tenantId: "", actor: "", action: "", cursor: "" })).rows.length > 0);
  assert.deepEqual((await audit.list({ actorId: viewer, tenantId: randomUUID() })).rows, []);

  // 120 rows in one millisecond: the id breaks ties across pages.
  await db.auditLog.createMany({ data: Array.from({ length: 120 }, (_, i) => row(`bulk.${i}`, "2027-01-01T00:00:00Z")) });
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ action: "bulk.", cursor });
    seen.push(...page.rows.map(item => item.id));
    cursor = page.next;
  } while (cursor);
  assert.deepEqual([seen.length, new Set(seen).size], [120, 120]);
  assert.equal((await list({ action: "bulk.", cursor: "rác" })).rows.length, 50);
  assert.ok(await db.auditLog.count({ where: { actorId: viewer, action: "audit.list", actorType: "platform_admin" } }) > 0);
});
