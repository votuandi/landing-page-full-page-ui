import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { createDb, createPlatformDb } from "../client.ts";
import { forPlatform } from "../repository.ts";
import { changeSiteDomain, listSiteDomains } from "../siteDomains.ts";
import { cloudflareCost } from "../index.ts";

test("Cloudflare removal is scoped, primary protected and tombstones retry", { skip: !process.env.DATABASE_URL }, async t => {
  const db = createDb({ pool: 2 }), ops = createPlatformDb({ pool: 2 });
  const tenantId = randomUUID(), siteId = randomUUID(), actorId = randomUUID(), hostname = tenantId + ".vn";
  const scope = { tenantId, siteId, actorId, platformDomain: "solar.vn", provider: "cloudflare" as const };
  t.after(async () => {
    await ops.tenant.deleteMany({ where: { id: tenantId } });
    await Promise.all([db.$disconnect(), ops.$disconnect()]);
  });
  await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name: "[DỮ LIỆU MẪU]", planId: "basic", status: "active" } });
  await ops.site.create({ data: { id: siteId, tenantId, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
  await changeSiteDomain(ops, scope, { operation: "add", hostname });
  const where = { tenantId, siteId };
  const apex = await ops.domain.findUniqueOrThrow({ where: { hostname } });
  const remove = { operation: "remove", domainId: apex.id } as const;
  await assert.rejects(changeSiteDomain(db, scope, remove));
  await assert.rejects(changeSiteDomain(ops, { ...scope, tenantId: randomUUID() }, remove));
  const www = { hostname: "www." + hostname };
  await ops.domain.update({ where: www, data: { isPrimary: true, status: "active" } });
  await assert.rejects(changeSiteDomain(ops, scope, remove));
  await ops.domain.update({ where: www, data: { isPrimary: false } });
  const cf = forPlatform(ops).cloudflare;
  const candidates = (await cf.page("solar.vn")).filter(row => row.tenantId === tenantId);
  assert.equal(candidates.length, 2);
  await ops.tenant.update({ where: { id: tenantId }, data: { featureOverrides: { customDomain: { on: false, reason: "Khóa tính năng" } } } });
  await cf.sync(candidates[0]!, async () => assert.fail("entitlement disabled"));
  await ops.tenant.update({ where: { id: tenantId }, data: { featureOverrides: {} } });
  const before = await cloudflareCost(ops, actorId);
  const saved = { status: "active" as const, cfHostnameId: randomUUID() };
  await cf.sync(candidates[0]!, async () => saved);
  assert.equal((await listSiteDomains(ops, scope)).rows.filter(item => item.cloudflareProvisioned).length, 1);
  assert.equal((await cloudflareCost(ops, actorId)).count, before.count + 1);
  await changeSiteDomain(ops, scope, remove);
  await assert.rejects(changeSiteDomain(ops, scope, remove));
  await cf.sync(candidates[1]!, async () => assert.fail("stale candidate"));
  assert.equal(await ops.domain.count({ where: { ...where, status: "removed" } }), 2);
  const removed = (await cf.page("solar.vn")).filter(row => row.tenantId === tenantId);
  await assert.rejects(cf.sync(removed[0]!, async () => { throw new Error("retry"); }));
  for (const item of removed) await cf.sync(item, async () => ({ status: "removed", cfHostnameId: null }));
  assert.equal(await ops.domain.count({ where }), 0);
  const sample = (i: number) => ({ ...where, hostname: i + "." + hostname,
    verificationToken: randomUUID(), sslProvider: "cloudflare" as const, cfHostnameId: randomUUID() });
  await ops.domain.createMany({ data: Array.from({ length: 100 }, (_, i) => sample(i)) });
  assert.equal((await cloudflareCost(ops, actorId)).usd, before.count / 10);
  await ops.domain.create({ data: sample(100) });
  const cost = await cloudflareCost(ops, actorId);
  assert.equal(cost.usd, (before.count + 1) / 10);
});

async function fixture(t: TestContext) {
  const ops = createPlatformDb({ pool: 2 });
  const tenantId = randomUUID(), siteId = randomUUID(), actorId = randomUUID(), hostname = tenantId + ".vn";
  const scope = { tenantId, siteId, actorId, platformDomain: "solar.vn", provider: "cloudflare" as const };
  t.after(async () => {
    await ops.tenant.deleteMany({ where: { id: tenantId } });
    await ops.$disconnect();
  });
  await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name: "[DỮ LIỆU MẪU]", planId: "basic", status: "active" } });
  await ops.site.create({ data: { id: siteId, tenantId, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
  return { ops, scope, tenantId, siteId, hostname };
}

test("SSL loss and remote deletion keep the selected primary and invalidate all hosts", { skip: !process.env.DATABASE_URL }, async t => {
  const { ops, scope, tenantId, siteId, hostname } = await fixture(t);
  const platform = tenantId + ".solar.vn";
  await ops.domain.create({ data: { tenantId, siteId, hostname: platform, isPrimary: true, status: "active", verificationToken: randomUUID() } });
  await changeSiteDomain(ops, scope, { operation: "add", hostname });
  const www = "www." + hostname;
  const cf = forPlatform(ops).cloudflare;
  for (const status of ["pending", "error"] as const) {
    const cfHostnameId = randomUUID();
    const row = await ops.domain.update({ where: { hostname: www }, data: { status: "active", cfHostnameId } });
    await changeSiteDomain(ops, scope, { operation: "primary", domainId: row.id });
    const candidate = (await cf.page(scope.platformDomain)).find(item => item.id === row.id)!;
    const before = await ops.outbox.findMany({ where: { tenantId } });
    await cf.sync(candidate, async () => ({ status, cfHostnameId: status === "pending" ? cfHostnameId : null }));
    const primary = await ops.domain.findMany({ where: { tenantId, isPrimary: true } });
    assert.deepEqual(primary.map(domain => domain.hostname), [www]);
    assert.equal(primary[0]!.status, "error");
    const since = primary[0]!.statusSince;
    const clock = t.mock.method(Date, "now", () => since.getTime() + 86_400_000);
    const warning = async () => (await listSiteDomains(ops, scope)).rows.find(item => item.id === row.id)?.primaryWarning;
    assert.equal(await warning(), false);
    clock.mock.mockImplementation(() => since.getTime() + 86_400_001);
    assert.equal(await warning(), true);
    clock.mock.restore();
    const job = await ops.outbox.findFirstOrThrow({ where: { tenantId, topic: "invalidate", id: { notIn: before.map(item => item.id) } } });
    assert.deepEqual((job.payload as { hosts: string[] }).hosts.sort(), [hostname, www, platform].sort());
    await cf.sync((await cf.page(scope.platformDomain)).find(item => item.id === row.id)!, async () => ({ status: "pending", cfHostnameId }));
    assert.deepEqual((await ops.domain.findUniqueOrThrow({ where: { hostname: www } })).statusSince, since);
    await changeSiteDomain(ops, scope, { operation: "primary", domainId: (await ops.domain.findUniqueOrThrow({ where: { hostname: platform } })).id });
    assert.equal(await warning(), false);
  }
});

test("timed out POST retains tombstone until a late owned hostname can be deleted", { skip: !process.env.DATABASE_URL }, async t => {
  const { ops, scope, hostname } = await fixture(t);
  await changeSiteDomain(ops, scope, { operation: "add", hostname });
  const cf = forPlatform(ops).cloudflare;
  const candidate = async () => (await cf.page(scope.platformDomain)).find(item => item.hostname === "www." + hostname)!;
  const row = await candidate();
  await assert.rejects(cf.sync(row, async current => {
    await current.beginPost();
    throw new Error("timeout");
  }), /timeout/);
  await changeSiteDomain(ops, scope, { operation: "remove", domainId: row.id });
  await cf.sync(await candidate(), async current => {
    assert.equal(current.postPending, true);
    return undefined;
  });
  assert.equal((await candidate()).status, "removed");
  await assert.rejects(changeSiteDomain(ops, scope, { operation: "add", hostname }));
  await cf.sync(await candidate(), async current => {
    assert.equal(current.postPending, true);
    return { status: "removed", cfHostnameId: null };
  });
  assert.equal(await candidate(), undefined);
});

test("a Cloudflare poll losing an active secondary alerts both audiences before the daily scan", { skip: !process.env.DATABASE_URL }, async t => {
  const { ops, scope, tenantId, hostname } = await fixture(t);
  await changeSiteDomain(ops, scope, { operation: "add", hostname });
  const cf = forPlatform(ops).cloudflare;
  for (const host of [hostname, "www." + hostname]) {
    const cfHostnameId = randomUUID();
    const row = await ops.domain.update({ where: { hostname: host }, data: { status: "active", cfHostnameId } });
    const candidate = (await cf.page(scope.platformDomain)).find(item => item.id === row.id)!;
    await cf.sync(candidate, async () => host === hostname ? { status: "pending", cfHostnameId } : { status: "error", cfHostnameId: null });
    assert.equal((await ops.domain.findUniqueOrThrow({ where: { id: row.id } })).status, "error");
    const jobs = await ops.outbox.findMany({ where: { tenantId, topic: { startsWith: "notify." } } });
    assert.deepEqual(jobs.filter(job => (job.payload as { hostname: string }).hostname === host).map(job => job.topic).sort(),
      ["notify.domain-warning", "notify.domain-warning-admin"]);
  }
});
