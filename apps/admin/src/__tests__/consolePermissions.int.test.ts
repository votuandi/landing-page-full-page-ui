import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { z } from "zod";
import { createLoginLimiter, createRealm, denyPermissions, hashPassword, type Permission } from "@solar/auth";
import { siteStore } from "@solar/auth/db";
import { createDb, createPlatformDb, forPlatform, forTenant } from "@solar/db";
import { change } from "../app/(admin)/ten-mien/actions.ts";
import { createAction } from "../lib/action.ts";
import { adminNav } from "../lib/nav.ts";

const skip = !(process.env.DATABASE_URL && process.env.PLATFORM_DATABASE_URL) && "requires migrated DB";

test("AC3: deny domains.manage áp dụng cho phiên owner đang mở, bỏ deny khôi phục menu và action", { skip }, async t => {
  const db = createDb({ pool: 2 }), ops = createPlatformDb({ pool: 2 });
  const tenantId = randomUUID(), actorId = randomUUID(), name = "[DỮ LIỆU MẪU]", password = "Solar!Test-password";
  t.after(async () => {
    try { await ops.tenant.deleteMany({ where: { id: tenantId } }); }
    finally { await Promise.all([db.$disconnect(), ops.$disconnect()]); }
  });
  await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name, planId: "pro", status: "active" } });
  const repo = forTenant(db, tenantId);
  await repo.site.create({ name, themeId: "t15" });
  await repo.siteUser.create({ role: "owner", status: "active", username: "chu_site", name, passwordHash: await hashPassword(password) });
  const realm = createRealm({ name: "site", secret: "s".repeat(32), store: siteStore(db, { audience: "admin" }),
    limiter: createLoginLimiter(), sessionTtl: 86400_000, idleTtl: 3600_000 });
  const login = await realm.login({ tenantId, identifier: "chu_site", password, ip: "test", userAgent: "node:test" });
  assert.ok(login.ok);
  const session = () => realm.requireSession(login.cookie.value, { tenantOfHost: tenantId });
  const menu = async () => adminNav({ permissions: (await session()).permissions, can: () => true })
    .some(group => group.items.some(item => item.href === "/ten-mien"));
  const run = createAction(async () => ({ tenantId, slug: tenantId, session: await session() }))(
    change.permission, z.object({}), async () => ({ ok: true }));
  const platform = forPlatform(ops), reason = "Đội vận hành quản lý";
  async function save(deny: Permission[]) {
    const site = await platform.sites.get({ actorId, tenantId });
    assert.ok(site);
    return platform.tenants.changePlan({ actorId, tenantId, expectedUpdatedAt: site.updatedAt, reason,
      changes: { permissionPolicy: denyPermissions(site.permissionPolicy, deny) } });
  }
  assert.ok(await menu());
  const saved = await save(["domains.manage"]);
  assert.ok(saved.changed);
  assert.equal((await run({}, new FormData())).status, 403);
  assert.equal(await menu(), false);
  assert.ok((await session()).permissions.has("domains.view"));
  const audit = await ops.auditLog.findFirstOrThrow({ where: { id: saved.auditId, tenantId, actorId, action: "tenant.plan.change" } });
  assert.deepEqual(audit.data, { before: { permissionPolicy: {} }, after: { permissionPolicy: { deny: ["domains.manage"] } }, reason });
  assert.deepEqual((await repo.outbox.first({ where: { topic: "invalidate" } }))?.payload, { tags: ["tenant:" + tenantId] });
  await save([]);
  assert.ok(await menu());
  assert.ok((await run({}, new FormData())).ok);
});
