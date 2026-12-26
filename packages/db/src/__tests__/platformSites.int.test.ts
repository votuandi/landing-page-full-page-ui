import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createDb, createPlatformDb } from "../client.ts";
import { PlatformError } from "../platformError.ts";
import { forPlatform } from "../repository.ts";
import { changeSiteDomain, listSiteDomains } from "../siteDomains.ts";

const skip = !process.env.PLATFORM_DATABASE_URL && "requires Postgres";
const DAY = 86_400_000, platformDomain = "e15.test";
const code = (expected: string) => (error: unknown) => error instanceof PlatformError && error.code === expected;

function setup(t: test.TestContext) {
  const db = createPlatformDb({ pool: 4 }), { sites, customers, domains, tenants } = forPlatform(db);
  const tag = randomUUID().slice(0, 8), actorId = randomUUID(), ids: string[] = [], customerIds: string[] = [];
  t.after(async () => {
    try {
      await db.tenant.deleteMany({ where: { id: { in: ids } } });
      await db.customer.deleteMany({ where: { id: { in: customerIds } } });
    } finally { await db.$disconnect(); }
  });
  async function site(name: string, data: { planId?: string; status?: "trial" | "active" | "suspended"; themeId?: string; planExpiresAt?: Date; addons?: string[]; domain?: boolean } = {}) {
    const { themeId = "t15", domain = true, ...tenant } = data;
    const id = randomUUID(), slug = `${name.replace("_", "-")}-${tag}`;
    ids.push(id);
    await db.tenant.create({ data: { id, slug, name: `${name} ${tag}`, planId: "basic", status: "active", ...tenant } });
    const row = await db.site.create({ data: { tenantId: id, name: `${name} ${tag}`, themeId } });
    if (domain) await db.domain.create({ data: { tenantId: id, siteId: row.id, hostname: `${slug}.${platformDomain}`, status: "active", isPrimary: true, verificationToken: id } });
    return { id, slug, siteId: row.id };
  }
  const audits = (tenantId: string, action: string) => db.auditLog.findMany({ where: { tenantId, action }, orderBy: { createdAt: "asc" } });
  const hosts = (tenantId: string) => db.domain.findMany({ where: { tenantId }, orderBy: { hostname: "asc" },
    select: { hostname: true, status: true, isPrimary: true, redirectUntil: true } });
  const lastHosts = async (tenantId: string) => ((await db.outbox.findFirstOrThrow({ where: { tenantId, topic: "invalidate" }, orderBy: { id: "desc" } }))
    .payload as { hosts: string[] }).hosts;
  const rename = (tenantId: string, slug: string, now?: Date) => sites.rename({ actorId, tenantId, slug, platformDomain, now });
  return { db, sites, customers, domains, tenants, tag, actorId, ids, customerIds, site, audits, hosts, lastHosts, rename };
}

test("danh sách đủ cột, không lẫn tenant, tìm và lọc", { skip }, async t => {
  const { db, sites, tag, actorId, site, customerIds } = setup(t);
  const a = await site("alpha", { planId: "pro", addons: ["shorts"], planExpiresAt: new Date("2040-01-15T16:59:59.999Z"), themeId: "t12" });
  const b = await site("beta_x", { status: "trial", domain: false });
  const customer = await db.customer.create({ data: { name: `Cty ${tag}`, contactName: "A" } });
  customerIds.push(customer.id);
  const permissionPolicy = { deny: ["domains.manage"] };
  await db.tenant.update({ where: { id: a.id }, data: { customerId: customer.id, permissionPolicy } });
  assert.deepEqual((await sites.get({ actorId, tenantId: a.id }))?.permissionPolicy, permissionPolicy);
  const media = (tenantId: string, size: number, status: "ready" | "failed") => ({ tenantId, key: `tenants/${tenantId}/${randomUUID()}`, mime: "image/png", size, status, driver: "local" as const });
  await db.media.createMany({ data: [media(a.id, 2_000_000_000, "ready"), media(a.id, 2_000_000_000, "ready"), media(a.id, 5, "failed")] });
  const now = new Date("2026-12-31T18:00:00Z"); // 01:00 on 1 January in Vietnam.
  const lead = (createdAt: string) => ({ tenantId: a.id, siteId: a.siteId, source: "test", phone: "0900000000", data: {}, createdAt: new Date(createdAt) });
  await db.lead.createMany({ data: [lead("2026-12-31T16:59:59.999Z"), lead("2026-12-31T17:00:00Z")] });
  await db.page.create({ data: { tenantId: a.id, siteId: a.siteId, slug: "", sections: [], publishedAt: new Date("2026-12-01T00:00:00Z") } });

  const list = (input: object = {}) => sites.list({ actorId, q: tag, now, ...input });
  const all = await list();
  assert.deepEqual((await db.auditLog.findMany({ where: { actorId, action: "site.list" }, select: { actorType: true, tenantId: true } })), [{ actorType: "platform_admin", tenantId: null }]);
  assert.deepEqual([all.total, all.page, all.pages], [2, 1, 1]);
  const [first, second] = all.rows;
  assert.deepEqual({ ...first, updatedAt: null, createdAt: null }, {
    id: a.id, siteId: a.siteId, name: `alpha ${tag}`, slug: a.slug, themeId: "t12", status: "active", planId: "pro", addons: ["shorts"],
    planExpiresAt: new Date("2040-01-15T16:59:59.999Z"), customer: { id: customer.id, name: customer.name },
    domain: { hostname: `${a.slug}.${platformDomain}`, status: "active", sslProvider: "caddy" },
    featureOverrides: {}, limitOverrides: {}, permissionPolicy, updatedAt: null, createdAt: null,
    mediaBytes: 4_000_000_000, leads: 1, publishedAt: new Date("2026-12-01T00:00:00Z"),
  });
  assert.deepEqual([second!.id, second!.domain, second!.customer, second!.mediaBytes, second!.leads, second!.publishedAt], [b.id, null, null, 0, 0, null]);

  const found = async (input: object) => (await sites.list({ actorId, ...input })).rows.map(row => row.id);
  assert.deepEqual(await found({ q: `ALPHA ${tag}` }), [a.id]);
  assert.deepEqual(await found({ q: `cty ${tag}` }), [a.id]);
  assert.deepEqual(await found({ q: `${a.slug}.${platformDomain}` }), [a.id]);
  assert.deepEqual(await found({ q: tag, plan: "pro", status: "active", theme: "t12" }), [a.id]);
  assert.deepEqual(await found({ q: tag, plan: "pro", status: "trial" }), []);
  // LIKE metacharacters are literal.
  assert.deepEqual(await found({ q: `a_pha ${tag}` }), []);
  assert.deepEqual(await found({ q: `%${tag}` }), []);
  assert.deepEqual(await found({ q: `beta_x ${tag}` }), [b.id]);
  assert.deepEqual(await found({ q: `\\${tag}` }), []);
  assert.deepEqual(await found({ q: "x".repeat(300) }), []);
  for (const page of [0, -1, NaN, 9999]) assert.equal((await list({ page })).page, 1);
});

test("500 site: 25 dòng mỗi trang, dưới 1 giây", { skip }, async t => {
  const { db, sites, tag, actorId, ids } = setup(t);
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: randomUUID(), siteId: randomUUID(), slug: `bulk-${i}-${tag}` }));
  ids.push(...rows.map(row => row.id));
  await db.tenant.createMany({ data: rows.map(({ id, slug }) => ({ id, slug, name: slug, planId: "basic" })) });
  await db.site.createMany({ data: rows.map(({ id, siteId, slug }) => ({ id: siteId, tenantId: id, name: slug, themeId: "t15" })) });
  await db.domain.createMany({ data: rows.map(({ id, siteId, slug }) => ({ tenantId: id, siteId, hostname: `${slug}.${platformDomain}`, isPrimary: true, status: "active" as const, verificationToken: id })) });
  await db.lead.createMany({ data: rows.flatMap(({ id, siteId }) => Array.from({ length: 20 }, () => ({ tenantId: id, siteId, source: "t", phone: "0900000000", data: {} }))) });
  await sites.list({ actorId, q: tag }); // Connection and role check are not part of the measurement.
  const started = performance.now();
  const first = await sites.list({ actorId, q: tag }), last = await sites.list({ actorId, q: tag, page: 99 });
  const elapsed = (performance.now() - started) / 2;
  assert.ok(elapsed < 1000, `${elapsed} ms`);
  t.diagnostic(`list: ${elapsed.toFixed(0)} ms`);
  assert.deepEqual([first.total, first.pages, first.rows.length, last.page, last.rows.length], [500, 20, 25, 20, 25]);
  assert.ok(first.rows.every(row => row.leads === 20));
  assert.equal(new Set([...first.rows, ...last.rows].map(row => row.id)).size, 50);
});

test("đổi gói, stale, tạm ngưng và kích hoạt lại; audit từng action", { skip }, async t => {
  const { db, sites, tenants, domains, actorId, site, audits, lastHosts } = setup(t);
  const { id, slug } = await site("plan");
  const opened = (await sites.get({ actorId, tenantId: id }))!;
  await tenants.changePlan({ actorId, tenantId: id, changes: { planId: "pro", addons: ["shorts"] }, expectedUpdatedAt: opened.updatedAt });
  await assert.rejects(tenants.changePlan({ actorId, tenantId: id, changes: { planId: "basic" }, expectedUpdatedAt: opened.updatedAt }), code("stale"));
  assert.equal((await sites.get({ actorId, tenantId: id }))!.planId, "pro");
  assert.deepEqual((await audits(id, "tenant.plan.change")).map(row => [row.actorType, row.actorId]), [["platform_admin", actorId]]);
  assert.equal((await audits(id, "site.view")).length, 2);

  await assert.rejects(sites.setStatus({ actorId, tenantId: id, status: "suspended", reason: " " }), code("reason"));
  await sites.setStatus({ actorId, tenantId: id, status: "suspended", reason: "Nợ phí" });
  const host = `${slug}.${platformDomain}`;
  assert.equal((await domains.resolve(host))?.tenantStatus, "suspended");
  assert.equal((await tenants.bySlug(slug))?.tenantStatus, "suspended");
  assert.deepEqual(await lastHosts(id), [host]);
  const log = (await audits(id, "tenant.plan.change")).at(-1)!;
  assert.deepEqual([log.actorType, log.actorId, (log.data as { reason: string }).reason], ["platform_admin", actorId, "Nợ phí"]);
  await sites.setStatus({ actorId, tenantId: id, status: "active" });
  assert.equal((await domains.resolve(host))?.tenantStatus, "active");
  assert.equal((await audits(id, "tenant.plan.change")).length, 3);

  // Billing suspends again after the 7-day grace period, so an activation there would silently revert.
  await db.tenant.update({ where: { id }, data: { status: "suspended", planExpiresAt: new Date(Date.now() - 8 * DAY) } });
  await assert.rejects(sites.setStatus({ actorId, tenantId: id, status: "active" }), code("expired"));
  await db.tenant.update({ where: { id }, data: { planExpiresAt: new Date(Date.now() - 6 * DAY) } });
  await sites.setStatus({ actorId, tenantId: id, status: "active" });
  await assert.rejects(sites.setStatus({ actorId, tenantId: randomUUID(), status: "active" }), code("missing"));
  assert.equal(await sites.get({ actorId, tenantId: randomUUID() }), null);
  assert.equal(await sites.get({ actorId, tenantId: "khong-hop-le" }), null);
});

test("đổi subdomain: host mới chính, host cũ chuyển hướng 90 ngày, CMS theo slug mới, giữ username", { skip }, async t => {
  const { db, tenants, domains, tag, actorId, site, audits, hosts, lastHosts, rename } = setup(t);
  const { id, slug, siteId } = await site("cu");
  await db.siteUser.create({ data: { tenantId: id, name: "Owner", username: "cu_admin", role: "owner", status: "active" } });
  const now = new Date("2026-12-26T00:00:00Z"), moi = `moi-${tag}`, until = new Date(now.getTime() + 90 * DAY);
  const host = (name: string) => `${name}.${platformDomain}`;
  await rename(id, ` ${moi.toUpperCase()} `, now);
  assert.deepEqual(await hosts(id), [
    { hostname: host(slug), status: "active", isPrimary: false, redirectUntil: until },
    { hostname: host(moi), status: "active", isPrimary: true, redirectUntil: null },
  ]);
  const old = await domains.resolve(host(slug));
  assert.deepEqual([old?.isPrimary, old?.primaryHost], [false, host(moi)]); // proxy.ts turns this into a 308.
  assert.equal(await tenants.bySlug(slug), null);
  assert.equal((await tenants.bySlug(moi))?.tenantId, id);
  assert.equal((await db.siteUser.findFirstOrThrow({ where: { tenantId: id } })).username, "cu_admin");
  const [log] = await audits(id, "site.subdomain.change");
  assert.deepEqual([log!.actorType, log!.actorId, log!.data], ["platform_admin", actorId, { from: slug, to: moi, redirectUntil: until.toISOString() }]);
  assert.deepEqual((await lastHosts(id)).sort(), [host(slug), host(moi), `${slug}.preview.${platformDomain}`, `${moi}.preview.${platformDomain}`].sort());

  // An expiring host can never become primary, or the cleanup would take the site down.
  const alias = await db.domain.findUniqueOrThrow({ where: { hostname: host(slug) } });
  const scope = { tenantId: id, siteId, actorId, platformDomain, provider: "caddy" as const };
  await assert.rejects(changeSiteDomain(db, scope, { operation: "primary", domainId: alias.id }), { code: "inactive" });
  assert.equal((await listSiteDomains(db, scope)).rows.find(row => row.id === alias.id)?.redirectUntil, until.toISOString());

  await t.test("đổi nhiều lần: C rồi quay lại tên đầu, mọi host cũ về thẳng tên hiện tại", async () => {
    const c = `c-${tag}`;
    await rename(id, c, now);
    for (const name of [slug, moi]) assert.equal((await domains.resolve(host(name)))?.primaryHost, host(c));
    await rename(id, slug, now);
    assert.deepEqual((await hosts(id)).filter(row => row.isPrimary), [{ hostname: host(slug), status: "active", isPrimary: true, redirectUntil: null }]);
    assert.equal((await hosts(id)).length, 3);
  });
});

test("đổi subdomain giữ tên miền riêng đang là chính và chạy khi thiếu host nền tảng cũ", { skip }, async t => {
  const { db, tag, site, hosts, rename } = setup(t);
  const custom = await site("rieng", { domain: false });
  await db.domain.create({ data: { tenantId: custom.id, siteId: custom.siteId, hostname: `${tag}.vn`, status: "active", isPrimary: true, verificationToken: "x" } });
  await rename(custom.id, `rieng2-${tag}`);
  assert.deepEqual((await hosts(custom.id)).map(row => [row.hostname, row.isPrimary]), [[`${tag}.vn`, true], [`rieng2-${tag}.${platformDomain}`, false]]);
  // Seeded demos look like this: the primary host is not <slug>.<platform>.
  const demo = await site("demo", { domain: false });
  await db.domain.create({ data: { tenantId: demo.id, siteId: demo.siteId, hostname: `ngan-${tag}.${platformDomain}`, status: "active", isPrimary: true, verificationToken: "x" } });
  await rename(demo.id, `ngan-${tag}`);
  assert.deepEqual((await hosts(demo.id)).map(row => [row.hostname, row.isPrimary]), [[`ngan-${tag}.${platformDomain}`, true]]);
  const bare = await site("trong", { domain: false });
  await rename(bare.id, `trong2-${tag}`);
  assert.deepEqual((await hosts(bare.id)).map(row => [row.hostname, row.isPrimary]), [[`trong2-${tag}.${platformDomain}`, true]]);
});

test("từ chối subdomain dành riêng, sai dạng, trùng, đang chuyển hướng; đua rename chỉ một bên thắng", { skip }, async t => {
  const { db, tag, site, hosts, audits, rename } = setup(t);
  const a = await site("a1"), b = await site("b1"), c = await site("c1");
  for (const slug of ["admin", "a--b", "ab", "", "a_b", "-abc", "x".repeat(64), "abc.def"]) await assert.rejects(rename(a.id, slug), code("invalid"), slug);
  await assert.rejects(rename(a.id, a.slug), code("unchanged"));
  await assert.rejects(rename(a.id, b.slug), code("duplicate"));
  await assert.rejects(rename(randomUUID(), `zz-${tag}`), code("missing"));
  assert.deepEqual([(await hosts(a.id)).length, (await audits(a.id, "site.subdomain.change")).length], [1, 0]);
  await rename(b.id, `b2-${tag}`);
  await assert.rejects(rename(a.id, b.slug), code("duplicate")); // Still redirecting for site B.
  const race = await Promise.allSettled([rename(a.id, `win-${tag}`), rename(c.id, `win-${tag}`)]);
  assert.equal(race.filter(result => result.status === "fulfilled").length, 1);
  assert.ok(race.some(result => result.status === "rejected" && code("duplicate")(result.reason)));
  assert.equal(await db.tenant.count({ where: { slug: `win-${tag}` } }), 1);
});

test("kích hoạt lại trả về trạng thái trước khi tạm ngưng", { skip }, async t => {
  const { db, sites, actorId, site } = setup(t);
  for (const status of ["trial", "active"] as const) {
    const { id } = await site("tt-" + status, { status });
    await sites.setStatus({ actorId, tenantId: id, status: "suspended", reason: "Nhầm" });
    await sites.setStatus({ actorId, tenantId: id, status: "active" });
    assert.equal((await db.tenant.findUniqueOrThrow({ where: { id } })).status, status);
  }
});

test("dọn chuyển hướng: chỉ xóa host phụ đã quá hạn, có audit và invalidate", { skip }, async t => {
  const { sites, domains, tag, site, audits, hosts, lastHosts, rename } = setup(t);
  const now = new Date("2020-01-01T00:00:00Z"), at = (days: number) => new Date(now.getTime() + days * DAY);
  const a = await site("don");
  await rename(a.id, `don2-${tag}`, now);
  await sites.purgeRedirects({ now: at(89) });
  assert.equal((await hosts(a.id)).length, 2);
  await sites.purgeRedirects({ now: at(90) });
  assert.deepEqual((await hosts(a.id)).map(row => row.hostname), [`don2-${tag}.${platformDomain}`]);
  assert.equal(await domains.resolve(`${a.slug}.${platformDomain}`), null);
  assert.deepEqual((await audits(a.id, "site.subdomain.expired")).map(row => [row.actorType, row.data]), [["system", { hostnames: [`${a.slug}.${platformDomain}`] }]]);
  assert.deepEqual(await lastHosts(a.id), [`${a.slug}.${platformDomain}`]);
  await sites.purgeRedirects({ now: at(91) });
  assert.equal((await audits(a.id, "site.subdomain.expired")).length, 1);
});

test("chỉ kết nối platform có repo console", { skip: !process.env.DATABASE_URL && "requires Postgres" }, async t => {
  const db = createDb({ pool: 1 });
  t.after(() => db.$disconnect());
  for (const name of ["sites", "customers", "audit"]) assert.ok(!(name in forPlatform(db)), name);
});
