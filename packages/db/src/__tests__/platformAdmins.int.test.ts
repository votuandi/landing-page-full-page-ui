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
  const { id: a } = await platformAdmin.create({ data: { ...data, totpSecret: "seed", email: "a" + email } });
  const where = { email: { endsWith: email } };
  t.after(async () => {
    try {
      await platformAdmin.deleteMany({ where });
    } finally { await db.$disconnect(); }
  });
  const session = (platformAdminId: string) => platformSession.create({ data: {
    platformAdminId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
  } });
  const sa = (await session(a)).id;
  await assert.rejects(admins.create({ ...data, actorId: null }));
  await assert.rejects(admins.create({ ...data, name: " ", actorId: a, sessionId: sa }));
  await admins.create({ ...data, email: " " + email.toUpperCase(), actorId: a, sessionId: sa });
  await assert.rejects(admins.create({ ...data, actorId: a, sessionId: sa }));
  const { id: b } = await platformAdmin.update({ where: { email }, data: {
    totpSecret: "seed", totpLastStep: 7, totpBackupCodes: ["code"],
  } });
  const sb = (await session(b)).id;
  await assert.rejects(admins.lock(a, a.toUpperCase(), sa));
  await assert.rejects(admins.resetTotp(b, b, sb));
  await admins.resetTotp(a, b, sa);
  assert.deepEqual(await platformAdmin.findUnique({ where: { id: b }, select: {
    totpSecret: true, totpLastStep: true, totpBackupCodes: true, sessions: true,
  } }), { totpSecret: null, totpLastStep: null, totpBackupCodes: [], sessions: [] });
  // B already passed the request guard, then A revoked B before the mutation.
  const rejectWrites = async (sessionId: string) => {
    await assert.rejects(admins.create({ ...data, email: "c" + email, actorId: b, sessionId }));
    await assert.rejects(admins.lock(b, a, sessionId));
    await assert.rejects(admins.resetTotp(b, a, sessionId));
  };
  await rejectWrites(sb);
  const pending = await session(b);
  await rejectWrites(pending.id);
  const setup = { totpSecret: "seed", totpLastStep: 7, totpBackupCodes: [] };
  const proof = { sessionId: pending.id, tokenHash: pending.tokenHash, sessionTtl: 60_000 };
  assert.equal(await admins.enroll(b, { ...proof, tokenHash: randomUUID() }, setup), false);
  // Absolute session valid for another minute, but the enrollment window is already over.
  assert.equal(await admins.enroll(b, { ...proof, sessionTtl: 3600_000 }, setup), false);
  assert.equal((await platformAdmin.findUniqueOrThrow({ where: { id: b }, select: { totpSecret: true } })).totpSecret, null);
  await platformAdmin.update({ where: { id: b }, data: { totpSecret: "new" } });
  for (const id of ["", randomUUID(), sa, sb]) await rejectWrites(id);
  await platformSession.update({ where: { id: pending.id }, data: { expiresAt: new Date(0) } });
  await rejectWrites(pending.id);
  await platformSession.update({ where: { id: pending.id }, data: { expiresAt: new Date(Date.now()+60000), lastSeenAt: new Date(0) } });
  await rejectWrites(pending.id);
  assert.equal(await platformAdmin.count({ where }), 2);
  const fresh = (await session(b)).id;
  const results = await Promise.allSettled([admins.lock(a, b, sa), admins.lock(b, a, fresh)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(await platformAdmin.count({ where: { ...where, status: "active" } }), 1);
  const locked = await platformAdmin.findFirstOrThrow({ where: { ...where, status: "locked" } });
  assert.equal(await platformSession.count({ where: { platformAdminId: locked.id } }), 0);
  await assert.rejects(admins.create({ ...data, email: "c" + email, actorId: locked.id, sessionId: locked.id === a ? sa : fresh }));
  const entries = await db.auditLog.findMany({ where: { entity: "PlatformAdmin", entityId: { in: [a,b] } } });
  assert.deepEqual(entries.map(e => e.action).sort(), ["platformAdmin.create","platformAdmin.lock","platformAdmin.resetTotp"]);
  assert.ok(entries.every(e => e.actorType === "platform_admin" && e.actorId && e.data === null && !e.tenantId));
});
