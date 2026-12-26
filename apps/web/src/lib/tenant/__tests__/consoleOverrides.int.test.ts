import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryCache, tenantTag } from "@solar/cache";
import { createDb, createPlatformDb, forPlatform, forTenant, withTenantTransaction } from "@solar/db";
import { PageRenderer, sectionRegistry } from "@solar/sections";
import { createInvalidate } from "../../../../../worker/src/handlers/invalidate.ts";
import { runOnce } from "../../../../../worker/src/loop.ts";
import { createTenantLeadHandler, MIN_FILL_MS } from "../leadIntake";
import { createRateLimiter } from "../rateLimit";
import { createRevalidateHandler, memoryNonces } from "../revalidate";
import { createSiteData, siteCanUse } from "../siteData";

const skip = !(process.env.DATABASE_URL && process.env.PLATFORM_DATABASE_URL) && "requires migrated DB";
const shorts = /data-section-type="shorts"/, calculator = /data-section-type="calculator"/;

async function setup(t: test.TestContext, planId: "pro" | "premium") {
  const db = createDb({ pool: 2 }), ops = createPlatformDb({ pool: 2 }), platform = forPlatform(ops);
  const globals = globalThis as typeof globalThis & { React?: typeof React }, previous = globals.React;
  globals.React = React;
  const ids: string[] = [], name = "[DỮ LIỆU MẪU]", actorId = randomUUID();
  t.after(async () => {
    globals.React = previous;
    try { await ops.tenant.deleteMany({ where: { id: { in: ids } } }); }
    finally { await Promise.all([db.$disconnect(), ops.$disconnect()]); }
  });
  const cache = createMemoryCache();
  const data = createSiteData(id => forTenant(db, id), undefined, cache,
    (id, work) => withTenantTransaction(db, id, work, { isolationLevel: "RepeatableRead" }));
  const tags: string[] = [], secret = () => "test-secret";
  const post = createRevalidateHandler({ secret, invalidate: cache.invalidate, revalidateTag: tag => { tags.push(tag); },
    limit: createRateLimiter(), claimNonce: memoryNonces() });
  const handle = createInvalidate({ secret, urls: () => "http://web/api/revalidate", now: () => Date.now(),
    fetch: (url, init) => post(new Request(url, init)) });

  async function fixture() {
    const tenantId = randomUUID();
    ids.push(tenantId);
    await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name, planId, status: "active" } });
    const repo = forTenant(db, tenantId), { id: siteId } = await repo.site.create({ name, themeId: "t15" });
    await repo.domain.create({ siteId, hostname: tenantId + ".localhost", status: "active", isPrimary: true, verificationToken: randomUUID() });
    const sections = (["shorts", "calculator"] as const).map(type => ({ type, id: randomUUID(), variant: "t15", enabled: true }));
    const page = await repo.page.create({ siteId, slug: "", publishedAt: new Date(), sections });
    const video = { id: "video", title: name, segment: "shop", location: name, kwp: 10, kind: "done",
      poster: { id: "/poster.webp", alt: { vi: name } }, source: { provider: "file", idOrSrc: "/video.mp4" } };
    for (const { type, id } of sections) {
      const content = type === "shorts" ? { ...sectionRegistry.types.shorts.defaults, items: [video] } : sectionRegistry.types.calculator.defaults;
      await repo.sectionContent.create({ siteId, pageId: page.id, sectionId: id, type, data: content });
    }
    async function render() {
      const site = await data.loadTenantSite(tenantId, siteId), home = await data.loadPublishedPage(tenantId, siteId, "");
      assert.ok(site && home);
      const html = renderToStaticMarkup(await PageRenderer({ page: home.config, site: site.context, canUse: siteCanUse(site) }));
      assert.doesNotMatch(html, /data-section-fallback/);
      return html;
    }
    return { tenantId, siteId, repo, render };
  }
  const a = await fixture(), b = await fixture(), { tenantId } = a;
  async function poll() {
    tags.length = 0;
    assert.equal(await runOnce({ outbox: platform.outbox, tenantId, topics: { invalidate: { handle } } }), 1);
    assert.deepEqual(tags, [tenantTag(tenantId)]);
  }
  async function change(key: "shorts" | "calculator", on: boolean, until?: string) {
    const reason = "Hợp đồng riêng";
    const site = await platform.sites.get({ actorId, tenantId });
    assert.ok(site);
    const result = await platform.tenants.changePlan({ actorId, tenantId, expectedUpdatedAt: site.updatedAt, reason,
      changes: { featureOverrides: { [key]: { on, reason, ...(until && { until }) } } } });
    assert.ok(result.changed);
    const audit = await ops.auditLog.findFirstOrThrow({ where: { id: result.auditId, tenantId, actorId, action: "tenant.plan.change" } });
    assert.equal((audit.data as { reason: string }).reason, reason);
  }
  return { a, b, change, poll, platform, data };
}

test("AC1: pro bật shorts có hạn, worker quét sau hạn tự tắt, không ảnh hưởng tenant B", { skip }, async t => {
  const { a, b, change, poll, platform } = await setup(t, "pro");
  assert.doesNotMatch(await a.render(), shorts);
  const until = new Date(Date.now() + 2 * 86_400_000);
  await change("shorts", true, until.toISOString());
  await poll();
  const html = await a.render();
  assert.match(html, shorts);
  assert.match(html, /Thi công &amp; bàn giao/);
  assert.doesNotMatch(await b.render(), shorts);
  t.mock.timers.enable({ apis: ["Date"], now: until.getTime() + 1 });
  await platform.tenants.scanExpiredOverrides();
  await poll();
  assert.doesNotMatch(await a.render(), shorts);
  assert.equal(await a.repo.auditLog.count({ where: { action: "tenant.override.expired" } }), 1);
});

test("AC2: premium tắt calculator trong 60 giây, POST /api/lead trả 403, giữ SectionContent và bật lại", { skip }, async t => {
  const { a, b, change, poll, data } = await setup(t, "premium");
  const content = () => a.repo.sectionContent.list({ where: { siteId: a.siteId, type: "calculator" } });
  const before = await content();
  assert.equal(before.length, 1);
  assert.match(await a.render(), calculator);
  const start = Date.now();
  await change("calculator", false);
  assert.match(await a.render(), calculator, "cache trước khi xử lý Outbox");
  await poll();
  assert.doesNotMatch(await a.render(), calculator);
  assert.ok(Date.now() - start <= 60_000);
  const post = createTenantLeadHandler({ loadSite: data.loadTenantSite, limiter: createRateLimiter(),
    verifyTurnstile: async () => true, saveLead: async () => assert.fail("không được lưu lead") });
  const response = await post(new Request("http://test.localhost/api/lead", { method: "POST",
    headers: { "x-tenant-id": a.tenantId, "x-site-id": a.siteId },
    body: JSON.stringify({ name: "[DỮ LIỆU MẪU]", phone: "0901234567", source: "calculator", consent: true, elapsedMs: MIN_FILL_MS }) }));
  assert.equal(response.status, 403);
  assert.match(await b.render(), calculator);
  assert.deepEqual(await content(), before);
  await change("calculator", true);
  await poll();
  assert.match(await a.render(), calculator);
  assert.deepEqual(await content(), before);
});
