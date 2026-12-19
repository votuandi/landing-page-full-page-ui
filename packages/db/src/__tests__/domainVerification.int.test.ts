import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";
import { changeSiteDomain } from "../siteDomains.ts";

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
  const verified = await repo.transition(row, "verified");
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
});
