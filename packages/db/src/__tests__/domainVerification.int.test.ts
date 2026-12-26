import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";
import { changeSiteDomain } from "../siteDomains.ts";
import { tenantTransaction } from "../tenantTransaction.ts";

test("Caddy grants only current assignments and drops stale job results", { skip: !process.env.DATABASE_URL }, async t => {
  const db = createPlatformDb({ pool: 2 }), tenantId = randomUUID(), other = randomUUID();
  t.after(async () => {
    await db.tenant.deleteMany({ where: { id: { in: [tenantId, other] } } });
    await db.$disconnect();
  });
  const platformDomain = "solar.vn", actorId = randomUUID(), hostname = tenantId + ".vn";
  const scope = { tenantId, siteId: tenantId, actorId, platformDomain, provider: "caddy" as const };
  const repo = forPlatform(db).domains.verification(platformDomain);
  for (const id of [tenantId, other]) {
    await db.tenant.create({ data: { id, slug: id, name: "[DỮ LIỆU MẪU]", planId: "basic", status: "active" } });
    await db.site.create({ data: { id, tenantId: id, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
  }
  const reserved = "demo." + platformDomain;
  await db.domain.create({ data: { tenantId, siteId: tenantId, hostname: reserved, status: "active", verificationToken: randomUUID() } });
  assert.equal(await repo.allow(reserved), false);
  const add = { operation: "add", hostname } as const;
  await changeSiteDomain(db, scope, add);
  const read = () => db.domain.findUniqueOrThrow({ where: { hostname } });
  const row = await read();
  assert.equal(await repo.allow(hostname), false);
  assert.ok((await repo.scan()).rows.some(d => d.hostname === hostname));
  await t.test("scan audits the tenant batch without tokens", async () => {
    const logs = await db.auditLog.findMany({ where: { tenantId, action: "domain.scan", actorType: "system" } });
    assert.equal(logs.length, 1);
    assert.ok(!JSON.stringify(logs).includes(row.verificationToken));
  });
  const workers = await Promise.all([repo.transition(row, "verified"), repo.transition(row, "verified")]);
  assert.equal(workers.filter(Boolean).length, 1, "only one worker can claim the snapshot");
  assert.equal(await db.auditLog.count({ where: { tenantId, action: "domain.verified" } }), 1);
  const verified = workers.find(Boolean);
  assert.ok(verified?.verifiedAt);
  assert.equal(await repo.allow(hostname), true);
  assert.equal(await repo.allow("www." + hostname), false);
  assert.equal(await repo.transition(row, "pending"), null);
  const active = await repo.transition(verified, "active");
  assert.equal(active?.status, "active");
  assert.equal(await repo.allow(hostname), true);
  await db.tenant.update({ where: { id: tenantId }, data: { status: "suspended" } });
  assert.equal(await repo.allow(hostname), false);
  await db.tenant.update({ where: { id: tenantId }, data: { status: "active" } });
  const release = { ...scope, domainId: row.id };
  await assert.rejects(repo.release({ ...release, tenantId: other, siteId: other }));
  await db.domain.update({ where: { hostname }, data: { isPrimary: true } });
  await assert.rejects(repo.release(release));
  await db.domain.update({ where: { hostname }, data: { isPrimary: false } });
  await repo.release(release);
  assert.equal(await repo.allow(hostname), false);
  await changeSiteDomain(db, { ...scope, tenantId: other, siteId: other }, add);
  const next = await read();
  assert.equal(next.status, "pending");
  assert.notEqual(next.verificationToken, row.verificationToken);
  assert.equal(await repo.transition(verified, "active"), null);
  assert.equal(await repo.allow(hostname), false);
  assert.ok(await db.outbox.count({ where: { tenantId } }));
  const audit = await db.auditLog.findMany({ where: { tenantId } });
  assert.ok(audit.some(item => item.action === "domain.release"));
  assert.ok(!JSON.stringify(audit).includes(row.verificationToken));

  await t.test("allow waits for an uncommitted release and denies the deleted assignment", async () => {
    assert.ok(await repo.transition(next, "verified"));
    let decision!: Promise<boolean>;
    await tenantTransaction(db, other, async tx => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await tx.domain.deleteMany({ where: { tenantId: other, verificationToken: next.verificationToken } });
      let settled = false;
      decision = repo.allow(hostname).finally(() => { settled = true; });
      for (let attempt = 0; attempt < 100 && !settled; attempt++) {
        await tx.$queryRaw`SELECT pg_catalog.pg_stat_clear_snapshot()::text`;
        const [result] = await tx.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (
          SELECT 1 FROM pg_catalog.pg_stat_activity a WHERE ${pid} = ANY(pg_catalog.pg_blocking_pids(a.pid))) AS blocked`;
        if (result.blocked) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.ok(settled, "allow did not reach the contested row");
    });
    assert.equal(await decision, false);
    assert.equal(await db.auditLog.count({ where: { tenantId: other, action: "domain.allow" } }), 0);
  });
});

test("scan skips a tenant deleted while it runs and still returns the others", { skip: !process.env.DATABASE_URL }, async t => {
  const db = createPlatformDb({ pool: 2 }), kept = randomUUID(), deleted = randomUUID();
  t.after(async () => {
    await db.tenant.deleteMany({ where: { id: { in: [kept, deleted] } } });
    await db.$disconnect();
  });
  for (const id of [kept, deleted]) {
    await db.tenant.create({ data: { id, slug: id, name: "[DỮ LIỆU MẪU]", planId: "basic", status: "active" } });
    await db.site.create({ data: { id, tenantId: id, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
    await db.domain.create({ data: { tenantId: id, siteId: id, hostname: id + ".vn", verificationToken: randomUUID() } });
  }
  const repo = forPlatform(db).domains.verification("solar.vn");
  let scan!: ReturnType<typeof repo.scan>;
  await tenantTransaction(db, deleted, async tx => {
    const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    await tx.tenant.delete({ where: { id: deleted } });
    // The scan still sees the tenant, then waits for this transaction before writing its audit row.
    scan = repo.scan();
    scan.catch(() => undefined);
    for (let attempt = 0; attempt < 100; attempt++) {
      await tx.$queryRaw`SELECT pg_catalog.pg_stat_clear_snapshot()::text`;
      const [result] = await tx.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_stat_activity a WHERE ${pid} = ANY(pg_catalog.pg_blocking_pids(a.pid))) AS blocked`;
      if (result.blocked) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail("scan did not reach the deleted tenant");
  });
  const hosts = (await scan).rows.map(row => row.hostname);
  assert.ok(hosts.includes(kept + ".vn"));
  assert.ok(!hosts.includes(deleted + ".vn"));
  assert.equal(await db.auditLog.count({ where: { tenantId: kept, action: "domain.scan" } }), 1);
});
