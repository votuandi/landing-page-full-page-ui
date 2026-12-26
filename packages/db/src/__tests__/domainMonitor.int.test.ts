import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";

test("monitor commits current assignments and separate audited warnings", { skip: !process.env.DATABASE_URL }, async t => {
  const db = createPlatformDb({ pool: 2 }), tenantId = randomUUID(), other = randomUUID();
  const monitor = forPlatform(db).domainMonitor;
  const hostname = tenantId + ".vn", reserved = hostname + ".solar.vn";
  const now = new Date(), wrong = { dnsWrong: true, reasons: ["DNS sai"] };
  const adminIds: string[] = [randomUUID(), randomUUID()];
  t.after(async () => {
    await db.tenant.deleteMany({ where: { id: { in: [tenantId, other] } } });
    await db.platformAdmin.deleteMany({ where: { id: { in: adminIds } } });
    await db.$disconnect();
  });
  for (const id of [tenantId, other]) {
    await db.tenant.create({ data: { id, slug: id, name: "[DỮ LIỆU MẪU]", planId: "basic", status: "active" } });
    await db.site.create({ data: { id, tenantId: id, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
  }
  const data = { tenantId, siteId: tenantId, verificationToken: randomUUID(), status: "active" as const };
  await db.domain.create({ data: { ...data, hostname: reserved } });
  const row = await db.domain.create({ data: { ...data, hostname, isPrimary: true } });
  const read = () => db.domain.findUniqueOrThrow({ where: { hostname } });
  const jobs = () => db.outbox.findMany({ where: { tenantId, topic: { startsWith: "notify." } } });
  const scan = async () => {
    let cursor: string | undefined;
    const hosts: string[] = [];
    do {
      const page = await monitor.scan("solar.vn", "caddy", cursor);
      cursor = page.after;
      hosts.push(...page.rows.filter(d => d.tenantId === tenantId).map(d => d.hostname));
    } while (cursor);
    return hosts;
  };
  assert.deepEqual(await scan(), [hostname]);
  await db.tenant.update({ where: { id: tenantId }, data: { status: "suspended" } });
  assert.deepEqual(await scan(), []);
  await monitor.record(row, wrong, now);
  await db.tenant.update({ where: { id: tenantId }, data: { status: "active" } });
  await monitor.record({ ...row, verificationToken: randomUUID() }, wrong, now);
  await monitor.record({ ...row, tenantId: other }, wrong, now);
  await monitor.record({ ...row, statusSince: new Date(0) }, wrong, now);
  assert.equal((await read()).status, "active");
  assert.equal((await jobs()).length, 0);
  const warn = () => monitor.record(row, { dnsWrong: false, reasons: ["SSL", "RDAP"] }, now);
  await Promise.all([warn(), warn()]);
  assert.equal((await jobs()).length, 2);
  assert.equal((await read()).status, "active");
  const snapshot = await read();
  await Promise.all([monitor.record(snapshot, wrong, now), monitor.record(snapshot, wrong, now)]);
  const failed = await read();
  assert.equal(failed.status, "error");
  assert.equal(failed.isPrimary, true);
  assert.equal(await db.auditLog.count({ where: { tenantId, action: "domain.error", entityId: row.id } }), 1);
  const warnings = await jobs();
  assert.equal(warnings.length, 4);
  for (const topic of ["notify.domain-warning", "notify.domain-warning-admin"]) {
    assert.deepEqual(warnings.find(job => job.topic === topic && JSON.stringify(job.payload).includes("DNS"))?.payload,
      { tenantId, hostname, reason: "DNS sai" });
  }
  const invalidate = await db.outbox.findFirstOrThrow({ where: { tenantId, topic: "invalidate" } });
  assert.deepEqual((invalidate.payload as { hosts: string[] }).hosts.sort(), [hostname, reserved].sort());

  await db.platformAdmin.createMany({ data: adminIds.map((id, index) => ({
    id, email: id + "@example.com", passwordHash: "x", name: "Test", status: index ? "disabled" as const : "active" as const,
  })) });
  // platformSettings.int.test.ts sets the global alert emails while it holds this lock.
  const lock = new pg.Client({ connectionString: process.env.PLATFORM_DATABASE_URL });
  await lock.connect();
  await lock.query("SELECT pg_advisory_lock(1506)");
  const admins = await monitor.admins(tenantId).finally(() => lock.end());
  assert.deepEqual(admins.filter(a => adminIds.includes(a.id)).map(a => a.email), [adminIds[0] + "@example.com"]);
  assert.ok(await db.auditLog.count({ where: { tenantId, action: "domain.admins" } }));

  const cf = await db.domain.create({ data: { ...data, hostname: "www." + hostname, sslProvider: "cloudflare", cfHostnameId: "cf1" } });
  await db.domain.update({ where: { id: cf.id }, data: { lastCheckedAt: now } });
  await monitor.record(cf, wrong, now);
  assert.equal((await db.domain.findUniqueOrThrow({ where: { id: cf.id } })).status, "error");
  const sent = (await jobs()).length;
  await db.domain.delete({ where: { id: cf.id } });
  const reassigned = await db.domain.create({ data: { ...data, tenantId: other, siteId: other, hostname: cf.hostname, verificationToken: randomUUID() } });
  await monitor.record(cf, wrong, now);
  assert.equal((await db.domain.findUniqueOrThrow({ where: { id: reassigned.id } })).status, "active");
  assert.equal(await db.outbox.count({ where: { tenantId: other } }), 0);
  assert.equal((await jobs()).length, sent);
});
