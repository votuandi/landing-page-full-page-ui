import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";

test("platform admin mutations serialize, revoke sessions and audit without secrets", {
  skip: !process.env.PLATFORM_DATABASE_URL && "requires Postgres",
}, async t => {
  const db = createPlatformDb({ pool: 2 });
  const { admins, platformAdmin, platformSession } = forPlatform(db);
  const tag = randomUUID(), email = tag + "@demo.vn";
  const data = { name: "[DỮ LIỆU MẪU]", passwordHash: "secret", email };
  const { id: a } = await platformAdmin.create({ data: { ...data, email: "a" + email } });
  const where = { email: { endsWith: email } };
  t.after(async () => {
    try {
      await platformAdmin.deleteMany({ where });
    } finally { await db.$disconnect(); }
  });
  await assert.rejects(admins.create({ ...data, actorId: null }));
  await assert.rejects(admins.create({ ...data, name: " ", actorId: a }));
  await admins.create({ ...data, email: " " + email.toUpperCase(), actorId: a });
  await assert.rejects(admins.create({ ...data, actorId: a }));
  const { id: b } = await platformAdmin.update({ where: { email }, data: {
    totpSecret: "seed", totpLastStep: 7, totpBackupCodes: ["code"],
  } });
  const session = (platformAdminId: string) => platformSession.create({ data: {
    platformAdminId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
  } });
  await session(b);
  await assert.rejects(admins.lock(a, a.toUpperCase()));
  await assert.rejects(admins.resetTotp(b, b));
  await admins.resetTotp(a, b);
  assert.deepEqual(await platformAdmin.findUnique({ where: { id: b }, select: {
    totpSecret: true, totpLastStep: true, totpBackupCodes: true, sessions: true,
  } }), { totpSecret: null, totpLastStep: null, totpBackupCodes: [], sessions: [] });
  await Promise.all([session(a), session(b)]);
  const results = await Promise.allSettled([admins.lock(a, b), admins.lock(b, a)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(await platformAdmin.count({ where: { ...where, status: "active" } }), 1);
  const locked = await platformAdmin.findFirstOrThrow({ where: { ...where, status: "locked" } });
  assert.equal(await platformSession.count({ where: { platformAdminId: locked.id } }), 0);
  await assert.rejects(admins.create({ ...data, email: "c" + email, actorId: locked.id }));
  const entries = await db.auditLog.findMany({ where: { entity: "PlatformAdmin", entityId: { in: [a,b] } } });
  assert.deepEqual(entries.map(e => e.action).sort(), ["platformAdmin.create","platformAdmin.lock","platformAdmin.resetTotp"]);
  assert.ok(entries.every(e => e.actorType === "platform_admin" && e.actorId && e.data === null && !e.tenantId));
});
