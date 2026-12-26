import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryCache } from "@solar/cache";
import { createDb, createPlatformDb, forPlatform, forTenant, loadRuntimeSettings, Prisma, withTenantTransaction } from "@solar/db";
import { PageRenderer, sectionRegistry } from "@solar/sections";
import { createInvalidate } from "../../../../../worker/src/handlers/invalidate.ts";
import { runOnce } from "../../../../../worker/src/loop.ts";
import { createTenantLeadHandler, MIN_FILL_MS } from "../leadIntake";
import { createRateLimiter } from "../rateLimit";
import { createRevalidateHandler, memoryNonces } from "../revalidate";
import { createSiteData, siteCanUse } from "../siteData";

const skip = !(process.env.DATABASE_URL && process.env.PLATFORM_DATABASE_URL) && "requires migrated DB";
const shorts = /data-section-type="shorts"/, calculator = /data-section-type="calculator"/, tiktok = /data-section-type="tiktok"/;

test("E15-S06 AC1: kill switch và số ngày dùng thử có hiệu lực trên mọi site qua Outbox, không chờ TTL", { skip }, async t => {
  const db = createDb({ pool: 2 }), ops = createPlatformDb({ pool: 2 }), { settings, outbox } = forPlatform(ops);
  const globals = globalThis as typeof globalThis & { React?: typeof React }, previous = globals.React;
  globals.React = React;
  const before = await ops.platformSetting.findMany(), ids: string[] = [], name = "[DỮ LIỆU MẪU]", actorId = randomUUID(), jobs: string[] = [];
  t.after(async () => {
    globals.React = previous;
    try {
      await ops.platformSetting.deleteMany();
      await ops.platformSetting.createMany({ data: before.map(row => ({ ...row, value: row.value as Prisma.InputJsonValue })) });
      await ops.outbox.deleteMany({ where: { id: { in: jobs } } });
      await ops.tenant.deleteMany({ where: { id: { in: ids } } });
      await ops.platformAdmin.deleteMany({ where: { id: actorId } });
    } finally { await Promise.all([db.$disconnect(), ops.$disconnect()]); }
  });
  await ops.platformSetting.deleteMany();
  await ops.platformAdmin.create({ data: { id: actorId, email: `kill-switch-${actorId}@example.test`, name, passwordHash: "unused" } });

  // The same cache wiring as siteData.ts, on one memory cache; the long TTL proves the tag did the work.
  const cache = createMemoryCache();
  const data = createSiteData(id => forTenant(db, id), () => cache.cached(async () => {
    const { disabled, trialDays } = await loadRuntimeSettings(db);
    return { disabled, trialDays };
  }, { keyParts: ["platform-entitlements"], tags: ["platform:entitlements"], ttlMs: 3_600_000 }), cache,
  (id, work) => withTenantTransaction(db, id, work, { isolationLevel: "RepeatableRead" }));
  const tags: string[] = [], secret = () => "test-secret";
  const post = createRevalidateHandler({ secret, invalidate: cache.invalidate, revalidateTag: tag => { tags.push(tag); }, limit: createRateLimiter(), claimNonce: memoryNonces() });
  const handle = createInvalidate({ secret, urls: () => "http://web/api/revalidate", now: () => Date.now(), fetch: (url, init) => post(new Request(url, init)) });

  async function fixture(tenant: { planId: string; status: "active" | "trial"; createdAt?: Date; featureOverrides?: Prisma.InputJsonValue }) {
    const tenantId = randomUUID();
    ids.push(tenantId);
    await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name, ...tenant } });
    const repo = forTenant(db, tenantId), { id: siteId } = await repo.site.create({ name, themeId: "t15" });
    await repo.domain.create({ siteId, hostname: tenantId + ".localhost", status: "active", isPrimary: true, verificationToken: randomUUID() });
    const sections = (["shorts", "calculator", "tiktok"] as const).map(type => ({ type, id: randomUUID(), variant: "t15", enabled: true }));
    const page = await repo.page.create({ siteId, slug: "", publishedAt: new Date(), sections });
    const video = { id: "video", title: name, segment: "shop", location: name, kwp: 10, kind: "done",
      poster: { id: "/poster.webp", alt: { vi: name } }, source: { provider: "file", idOrSrc: "/video.mp4" } };
    for (const { type, id } of sections) {
      await repo.sectionContent.create({ siteId, pageId: page.id, sectionId: id, type,
        data: type === "shorts" ? { ...sectionRegistry.types.shorts.defaults, items: [video] } : sectionRegistry.types[type].defaults });
    }
    return { tenantId, siteId, async render() {
      const site = await data.loadTenantSite(tenantId, siteId), home = await data.loadPublishedPage(tenantId, siteId, "");
      assert.ok(site && home);
      return renderToStaticMarkup(await PageRenderer({ page: home.config, site: site.context, canUse: siteCanUse(site) }));
    } };
  }
  const paid = await fixture({ planId: "premium", status: "active" });
  const other = await fixture({ planId: "pro", status: "active", featureOverrides: { tiktok: { on: true, reason: "Hợp đồng riêng" } } });
  const trial = await fixture({ planId: "basic", status: "trial", createdAt: new Date(Date.now() - 20 * 86_400_000) });

  /** Saves through the console repository, then lets the worker deliver only the job this save queued. */
  async function save(key: string, value: unknown, deliver = true) {
    const since = new Date(), { versions } = await settings.load();
    const result = await settings.save({ actorId, key, value, expectedVersion: versions[key as keyof typeof versions] });
    assert.ok(result.ok && result.changed);
    const job = (await ops.outbox.findMany({ where: { tenantId: null, topic: "invalidate", createdAt: { gte: since } } }))
      .find(row => (row.payload as { tags: string[] }).tags.includes("platform:settings"));
    assert.ok(job);
    jobs.push(job.id);
    async function deliverJob() {
      tags.length = 0;
      // Claim by id: tests in other files have their own jobs waiting in this shared table.
      const only = { ...outbox, claim: async () => [await ops.outbox.update({ where: { id: job!.id },
        data: { status: "processing", attempts: { increment: 1 }, runAt: new Date(Date.now() + 60_000) } })] };
      assert.equal(await runOnce({ outbox: only, topics: { invalidate: { handle } } }), 1);
      assert.ok(tags.includes("platform:entitlements"));
    }
    if (deliver) await deliverJob();
    return deliverJob;
  }
  const lead = createTenantLeadHandler({ loadSite: async (tenantId, siteId) => {
    // `calculator` guards /api/lead, but switching it off for real would break files running at the same time.
    const site = await data.loadTenantSite(tenantId, siteId);
    return site && { ...site, entitlements: { ...site.entitlements, disabled: ["calculator"] } };
  }, limiter: createRateLimiter(), verifyTurnstile: async () => true, saveLead: async () => assert.fail("không được lưu lead") });
  const send = () => lead(new Request("http://test.localhost/api/lead", { method: "POST", headers: { "x-tenant-id": paid.tenantId, "x-site-id": paid.siteId },
    body: JSON.stringify({ name, phone: "0901234567", source: "calculator", consent: true, elapsedMs: MIN_FILL_MS }) }));

  const both = async (check: (html: string) => void) => { for (const site of [paid, other]) check(await site.render()); };
  await both(html => assert.match(html, tiktok));
  const start = Date.now(), deliver = await save("features.disabled", ["tiktok"], false);
  assert.match(await paid.render(), tiktok, "cache trước khi xử lý Outbox");
  await deliver();
  // Neither the plan nor the tenant override beats the kill switch.
  await both(html => { assert.doesNotMatch(html, tiktok); assert.match(html, calculator); });
  assert.match(await paid.render(), shorts, "tính năng khác không đổi");
  assert.equal((await send()).status, 403);
  assert.ok(Date.now() - start <= 60_000);
  await save("features.disabled", []);
  await both(html => assert.match(html, tiktok));

  assert.doesNotMatch(await trial.render(), shorts, "hết 14 ngày mặc định");
  await save("site.defaults", { trialDays: 30, planId: "basic" });
  assert.match(await trial.render(), shorts);
  assert.doesNotMatch(await other.render(), shorts, "site trả phí không đổi theo trialDays");
});
