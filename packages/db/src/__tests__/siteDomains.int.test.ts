import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createDb, createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";
import { changeSiteDomain, listSiteDomains, SiteDomainError } from "../siteDomains.ts";

test("domain pairs, tenant boundaries, concurrent quota, refresh and primary", { skip: !process.env.DATABASE_URL }, async t => {
  const db = createDb({ pool: 2 }), ops = createPlatformDb({ pool: 2 });
  const tenantId = randomUUID(), other = randomUUID(), siteId = randomUUID(), actorId = randomUUID();
  const platformDomain = "solar.vn", scope = { tenantId, siteId, actorId, platformDomain, provider: "caddy" as const };
  const host = tenantId + ".vn", add = (hostname: string) => changeSiteDomain(db, scope, { operation: "add", hostname });
  t.after(async () => {
    await ops.tenant.deleteMany({ where: { id: { in: [tenantId, other] } } });
    await ops.plan.deleteMany({ where: { id: tenantId } });
    await Promise.all([db.$disconnect(), ops.$disconnect()]);
  });
  for (const [id, site] of [[tenantId, siteId], [other, other]] as const) {
    await ops.tenant.create({ data: { id, slug: id, name: "[DỮ LIỆU MẪU]", planId: "basic", status: "active" } });
    await ops.site.create({ data: { id: site, tenantId: id, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
    await ops.domain.create({ data: { siteId: site, tenantId: id, hostname: id === other ? "www." + host : id + "." + platformDomain,
      status: "active", isPrimary: true, verificationToken: randomUUID() } });
  }
  assert.ok((await forPlatform(ops).domains.sites(actorId)).some(row => row.siteId === siteId && row.slug === tenantId));
  await assert.rejects(listSiteDomains(ops, { ...scope, siteId: other }), SiteDomainError);
  await ops.plan.create({ data: { id: tenantId, name: "[DỮ LIỆU MẪU]", features: [], limits: {} } });
  await ops.tenant.update({ where: { id: tenantId }, data: { planId: tenantId, addons: ["customDomain"] } });
  await assert.rejects(add("zero." + host), /giới hạn/);
  await ops.tenant.update({ where: { id: tenantId }, data: { planId: "basic", addons: [] } });
  await assert.rejects(add(host), /đã/);
  assert.equal((await listSiteDomains(db, scope)).used, 0);
  const race = await Promise.allSettled([add("www.a." + host), add("b." + host)]);
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
  await assert.rejects(add("c." + host), /giới hạn/);
  const model = await listSiteDomains(ops, scope);
  assert.equal(model.used, 1);
  assert.equal(model.rows.find(row => row.platform)?.verificationToken, null);
  const pair = model.rows.filter(row => !row.platform);
  assert.equal(pair.length, 2);
  const target = pair[0]!;
  assert.ok(target.verificationToken && target.verificationToken === pair[1]?.verificationToken);
  assert.equal(target.status, "pending");
  const primary = { operation: "primary", domainId: target.id } as const;
  await assert.rejects(changeSiteDomain(ops, scope, primary), SiteDomainError);
  await ops.domain.update({ where: { id: target.id }, data: { status: "verified" } });
  await assert.rejects(changeSiteDomain(ops, scope, primary), SiteDomainError);
  assert.equal((await listSiteDomains(db, scope)).rows.find(r => r.isPrimary)?.platform, true);
  await changeSiteDomain(db, scope, { operation: "check", domainId: target.id });
  assert.ok((await ops.domain.findUniqueOrThrow({ where: { id: target.id } })).checkRequestedAt);
  await ops.domain.update({ where: { id: target.id }, data: { status: "active" } });
  await assert.rejects(changeSiteDomain(db, scope, primary), SiteDomainError);
  await assert.rejects(changeSiteDomain(ops, { ...scope, tenantId: other, siteId: other }, primary), SiteDomainError);
  await changeSiteDomain(ops, scope, primary);
  assert.deepEqual((await listSiteDomains(db, scope)).rows.filter(r => r.isPrimary).map(r => r.id), [target.id]);
  assert.ok(await ops.outbox.count({ where: { tenantId } }));
  assert.ok(!JSON.stringify(await ops.auditLog.findMany({ where: { tenantId } })).includes(target.verificationToken));
  await ops.tenant.update({ where: { id: tenantId }, data: { planId: "premium" } });
  await add("c." + host);
  await add("d." + host);
  await assert.rejects(add("e." + host), /giới hạn/);
  await ops.tenant.update({ where: { id: tenantId }, data: { featureOverrides: { customDomain: { on: false, reason: "Khóa tính năng" } } } });
  assert.equal((await listSiteDomains(db, scope)).enabled, false);
  await assert.rejects(changeSiteDomain(ops, scope, primary), SiteDomainError);
});
