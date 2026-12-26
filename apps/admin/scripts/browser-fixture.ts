import { createHmac, randomUUID } from "node:crypto";
import { createPlatformDb, forTenant, forPlatform, withTenantTransaction, enqueueInvalidate } from "@solar/db";
import { hashPassword, totp, createRealm } from "@solar/auth";
import { siteStore } from "@solar/auth/db";
import { sectionRegistry, widgetRegistry } from "@solar/sections";

const platformDomain = process.env.ADMIN_E2E_PLATFORM_DOMAIN ?? "solar.localhost";
const fixtures = [
  { id: "e7000000-0000-4000-8000-000000000001", slug: "admin-e7-a", status: "active" as const },
  { id: "e7000000-0000-4000-8000-000000000002", slug: "admin-e7-b", status: "active" as const },
  { id: "e7000000-0000-4000-8000-000000000003", slug: "nang-luong-solar", status: "active" as const },
  { id: "e7000000-0000-4000-8000-000000000004", slug: "admin-e7-paused", status: "suspended" as const },
  { id: "e7060000-0000-4000-8000-000000000001", slug: "admin-e7-collections-basic", status: "active" as const },
  { id: "e8030000-0000-4000-8000-000000000001", slug: "admin-e8-media-denied", status: "active" as const, permissionPolicy: { deny: ["media.view"] } },
  { id: "e1100300-0000-4000-8000-000000000001", slug: "admin-e11-leads", status: "active" as const },
  { id: "e1100300-0000-4000-8000-000000000002", slug: "admin-e11-other", status: "active" as const },
  { id: "e9010000-0000-4000-8000-000000000001", slug: "admin-e9", status: "active" as const },
];
async function main() {
  const db = createPlatformDb({ pool: 2 });
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("SEED_PASSWORD is required");
  const action = process.argv[2], tenantId = fixtures[0].id;
  try {
    if (action === "setup" || action === "cleanup") {
      await db.tenant.deleteMany({ where: { id: { in: fixtures.map(f => f.id) } } });
      if (action === "setup") {
        const hashes = await Promise.all(["t15", "t12"].map(s => hashPassword(`${password}-${s}`)));
        for (const [index, fixture] of fixtures.entries()) {
          await db.tenant.create({ data: { ...fixture, name: "[DỮ LIỆU MẪU] Admin E2E", planId: fixture.slug === "admin-e7-collections-basic" ? "basic" : "premium" } });
          await withTenantTransaction(db, fixture.id, async repo => {
            const site = await repo.site.create({ name: "[DỮ LIỆU MẪU] Admin E2E", themeId: "t15", profile: { name: "[DỮ LIỆU MẪU] Admin E2E", brand: { legalName: "[DỮ LIỆU MẪU] Pháp lý" } } });
            await repo.domain.create({ siteId: site.id, hostname: `${fixture.slug}.${platformDomain}`, status: "active", isPrimary: true, verificationToken: randomUUID() });
            await repo.page.create({ siteId: site.id, slug: "lien-he", title: { vi: "Liên hệ" }, sections: [] });
            const home = await repo.page.create({ siteId: site.id, slug: "", kind: "home", title: { vi: "Trang chủ" }, publishedAt: new Date(),
              sections: [{ id: "hero", type: "hero", variant: "t12", enabled: true }] });
            await repo.sectionContent.create({ siteId: site.id, pageId: home.id, sectionId: "hero", type: "hero", data: sectionRegistry.types.hero.defaults });
            await repo.siteUser.create({ email: "owner@demo.vn", phone: "0901234567", name: "[DỮ LIỆU MẪU] Owner", role: "owner", status: "active", emailVerifiedAt: new Date(), passwordHash: hashes[index === 1 ? 1 : 0] });
            if (index === 0) {
              for (const [source, hours] of [["lead-form", 0], ['"☀"'.repeat(80), 1], ["calculator", 25]] as const) {
                await repo.lead.create({ siteId: site.id, source, phone: "0900000000", name: "[DỮ LIỆU MẪU]", data: {}, createdAt: new Date(Date.now() - hours * 3_600_000) });
              }
              await repo.auditLog.create({ action: "ghost.start", entity: "Site", entityId: site.id });
              await repo.auditLog.create({ action: '"☀"'.repeat(80), entity: "Site", entityId: site.id });
              await repo.page.create({ siteId: site.id, slug: "dashboard-draft", title: { vi: "[DỮ LIỆU MẪU] Bản nháp tổng quan" }, sections: [], draftSections: [] });
            }
            if (index === 0 || fixture.slug === "admin-e11-leads") for (const [username, role] of [["editor_admin", "editor"], ["viewer_admin", "viewer"], ["staff_admin", "staff"], ["customer_client", "client"]] as const) {
              await repo.siteUser.create({ username, name: "[DỮ LIỆU MẪU]", role, status: "active", passwordHash: hashes[0] });
            }
            if (index === 2) for (const [username, expired] of [["nangluongsolar_admin", false], ["expired_admin", true]] as const) {
              await repo.siteUser.create({ username, name: "[DỮ LIỆU MẪU] Bàn giao", role: "owner", status: "active", passwordHash: hashes[0], mustChangePassword: true,
                tempPasswordExpiresAt: new Date(Date.now() + (expired ? -1 : 7 * 86400_000)) });
            }
            // Fixture writes use the same durable invalidation contract as application writes.
            await enqueueInvalidate(repo, [`tenant:${fixture.id}`], [`${fixture.slug}.admin.${platformDomain}`]);
          });
        }
      } else {
        // Survives deletion of the tenant, so running subscribers can evict old entries.
        await forPlatform(db).outbox.enqueue(fixtures.map(f => ({ topic: "invalidate", idempotencyKey: `admin-fixture:${randomUUID()}`,
          payload: { tags: [`tenant:${f.id}`], hosts: [`${f.slug}.admin.${platformDomain}`] } })));
      }
    } else if (action === "builder-page") {
      // Recreated per test; the disabled section never reaches the canvas but must keep its place in the list.
      const slug = process.argv[3] ?? "admin-e7-a", id = fixtures.find(f => f.slug === slug)!.id;
      const pageId = await withTenantTransaction(db, id, async repo => {
        const site = (await repo.site.first())!;
        const old = await repo.page.first({ where: { slug: "builder-page" } });
        if (old) { for (const row of await repo.sectionContent.list({ where: { pageId: old.id } })) await repo.sectionContent.delete(row.id); await repo.page.delete(old.id); }
        const sections = [{ id: "s-hero", type: "hero", variant: "t15", enabled: true }, { id: "s-stats", type: "stats", variant: sectionRegistry.variantsOf("stats")![0], enabled: false },
          { id: "s-faq", type: "faq", variant: "t15", enabled: true }, { id: "s-cta", type: "cta-banner", variant: "t15", enabled: true }];
        const page = await repo.page.create({ siteId: site.id, slug: "builder-page", title: { vi: "[DỮ LIỆU MẪU] Trang builder" }, publishedAt: new Date(), sections });
        for (const s of sections) await repo.sectionContent.create({ siteId: site.id, pageId: page.id, sectionId: s.id, type: s.type, data: sectionRegistry.getType(s.type)!.defaults as object });
        return page.id;
      });
      process.stdout.write(pageId);
    } else if (action === "builder-page-read") {
      const page = (await forTenant(db, tenantId).page.first({ where: { slug: "builder-page" } }))!;
      process.stdout.write(JSON.stringify({ draftSections: page.draftSections }));
    } else if (action === "builder-section-read") {
      const repo = forTenant(db, tenantId), page = (await repo.page.first({ where: { slug: "builder-page" } }))!;
      const row = (await repo.sectionContent.first({ where: { pageId: page.id, sectionId: process.argv[3] } }))!;
      process.stdout.write(JSON.stringify({ data: row.draftData ?? row.data }));
    } else if (action === "builder-page-versions") {
      // Four published versions through the real publish path; V3 drops the FAQ so restoring V1 must bring structure back.
      const { saveDraft, publishPage } = await import("@solar/db");
      const repo = forTenant(db, tenantId), page = (await repo.page.first({ where: { slug: "builder-page" } }))!;
      const actor = { siteUserId: (await repo.siteUser.first({ where: { email: "owner@demo.vn" } }))!.id };
      const all = page.sections as { id: string }[], hero = sectionRegistry.types.hero.defaults, revisions: number[] = [];
      let revision = page.revision;
      for (const n of [1, 2, 3, 4]) {
        const draftData = { ...hero, title: { ...hero.title, highlight: { vi: `V${n}` } } };
        revision = (await saveDraft(db, tenantId, { pageId: page.id, expectedRevision: revision, actor,
          draftSections: n >= 3 ? all.filter(s => s.id !== "s-faq") : all, sections: [{ sectionId: "s-hero", type: "hero", draftData }] })).revision;
        revision = (await publishPage(db, tenantId, { pageId: page.id, expectedRevision: revision, actor })).revision;
        revisions.push(revision);
      }
      process.stdout.write(JSON.stringify({ pageId: page.id, revisions }));
    } else if (action === "builder-page-published") {
      const repo = forTenant(db, tenantId), page = (await repo.page.first({ where: { slug: "builder-page" } }))!;
      const hero = (await repo.sectionContent.first({ where: { pageId: page.id, sectionId: "s-hero" } }))!;
      process.stdout.write(JSON.stringify({ sections: (page.sections as { id: string }[]).map(s => s.id), draftSections: page.draftSections,
        hero: (hero.data as { title: { highlight: { vi: string } } }).title.highlight.vi, versions: await repo.pageVersion.count({ where: { pageId: page.id } }) }));
    } else if (action === "builder-page-bump") {
      // Another editor saving: the revision the open builder holds is now stale.
      const repo = forTenant(db, tenantId), page = (await repo.page.first({ where: { slug: "builder-page" } }))!;
      await repo.page.update(page.id, { revision: page.revision + 1 });
    } else if (action === "staff-client") {
      const id = fixtures.find(f => f.slug === "admin-e11-other")!.id;
      await withTenantTransaction(db, id, async repo => {
        if (!await repo.siteUser.first({ where: { phone: "0987654321" } })) await repo.siteUser.create({ phone: "0987654321", name: "[DỮ LIỆU MẪU] Khách hàng", role: "client", status: "active" });
      });
    } else if (action === "lead-inbox-setup") {
      const id = fixtures.find(f => f.slug === "admin-e11-leads")!.id;
      const json = (value: unknown) => JSON.parse(JSON.stringify(value));
      await db.tenant.update({ where: { id }, data: { planId: "premium", permissionPolicy: {} } });
      await withTenantTransaction(db, id, async repo => {
        const site = await repo.site.first(), home = await repo.page.first({ where: { slug: "", kind: "home" } });
        if (!site || !home) throw new Error("Lead inbox fixture requires global setup");
        const { buildDemo } = await import("../../../packages/db/prisma/seed-data.ts");
        const original = buildDemo("t15").collections.products[0];
        if (!await repo.product.first({ where: { slug: "lead-inbox-product" } })) await repo.product.create({ slug: "lead-inbox-product", title: { vi: "[DỮ LIỆU MẪU] Pin hộp thư" }, status: "published", data: json(original.data), price: 1000000 });
        const descriptors = ["hero", "lead-form", "dealer", "products"].map(type => ({ id: `inbox-${type}`, type, variant: "t15", enabled: true }));
        for (const section of descriptors) {
          const def = sectionRegistry.getType(section.type)!;
          const data = json({ ...def.defaults as object, ...(section.type === "products" ? { query: { collection: "products", limit: 8, filter: {} } } : {}) });
          const old = await repo.sectionContent.first({ where: { pageId: home.id, sectionId: section.id } });
          if (old) await repo.sectionContent.update(old.id, { data });
          else await repo.sectionContent.create({ siteId: site.id, pageId: home.id, sectionId: section.id, type: section.type, data });
        }
        await repo.page.update(home.id, { sections: descriptors, publishedAt: new Date() });
        const widgets = Object.fromEntries(["contact-dock", "consult-popup", "quote-cart"].map(type => [type, { enabled: true, variant: "t15", data: json({ ...widgetRegistry.getType(type)!.defaults as object, ...(type === "consult-popup" ? { autoOpen: false } : {}), ...(type === "quote-cart" ? { query: { collection: "products", limit: 48, filter: {} } } : {}) }) }]));
        await repo.site.update(site.id, { themeId: "t15", widgets });
        if (!await repo.leadIntegration.first()) await repo.leadIntegration.create({ kind: "telegram", name: "[DỮ LIỆU MẪU] Hộp thư", configEncrypted: "test", enabled: true });
        await enqueueInvalidate(repo, [`tenant:${id}`], [`admin-e11-leads.${platformDomain}`]);
      });
    } else if (action === "domains-deny") {
      await db.tenant.update({ where: { slug: "admin-e9" }, data: { permissionPolicy: { deny: ["domains.manage"] } } });
    } else if (action === "sender-domain") {
      const id = fixtures.find(f => f.slug === process.argv[3])!.id, status = process.argv[4], repo = forTenant(db, id);
      const row = await repo.sendingDomain.first();
      if (row) await repo.sendingDomain.delete(row.id);
      if (status === "pending" || status === "verified") await repo.sendingDomain.create({ hostname: "mail.congty-mau.vn", status, providerId: "e1106000-0000-4000-8000-000000000001", records: [
        { record: "DKIM", name: "resend._domainkey.mail", type: "TXT", value: `p=${"MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQ".repeat(8)}` },
        { record: "SPF", name: "send.mail", type: "MX", value: "feedback-smtp.ap-northeast-1.amazonses.com", priority: 10 },
        { record: "SPF", name: "send.mail", type: "TXT", value: "v=spf1 include:amazonses.com ~all" },
      ] });
    } else if (action === "landing-reset") {
      // E12-S07: admin-e7-b drops landing pages of earlier attempts; its home gets header + footer so hiding them shows.
      await withTenantTransaction(db, fixtures.find(f => f.slug === "admin-e7-b")!.id, async repo => {
        for (const page of await repo.page.list({ where: { OR: [{ slug: { startsWith: "e2e-landing" } }, { slug: "e2e-ab" }] } })) await repo.page.delete(page.id);
        const home =(await repo.page.first({ where: { slug: "", kind: "home" } }))!;
        const sections = [{ id: "site-header", type: "site-header", variant: "t15", enabled: true }, { id: "hero", type: "hero", variant: "t12", enabled: true },
          { id: "site-footer", type: "site-footer", variant: "t15", enabled: true }];
        await repo.page.update(home.id, { sections });
        for (const type of ["site-header", "site-footer"] as const) if (!await repo.sectionContent.first({ where: { pageId: home.id, sectionId: type } })) {
          await repo.sectionContent.create({ siteId: home.siteId, pageId: home.id, sectionId: type, type, data: sectionRegistry.types[type].defaults });
        }
      });
    } else if (action === "landing-limit") {
      // E12-S07: admin-e11-leads on pro (3 pages) with home + <count> landing pages; `restore` returns it to premium.
      const id = fixtures.find(f => f.slug === "admin-e11-leads")!.id, restore = process.argv[3] === "restore", count = restore ? 0 : Number(process.argv[3]);
      if (!Number.isInteger(count) || count < 0 || count > 2) throw new Error("Invalid landing count");
      await db.tenant.update({ where: { id }, data: { planId: restore ? "premium" : "pro" } });
      await withTenantTransaction(db, id, async repo => {
        const site = (await repo.site.first())!;
        // `e2e-ab` (E12-S08) would otherwise count towards the page limit asserted here.
        for (const page of await repo.page.list({ where: { OR: [{ slug: { startsWith: "e2e-landing" } }, { slug: "e2e-ab" }] } })) await repo.page.delete(page.id);
        for (let n = 1; n <= count; n++) await repo.page.create({ siteId: site.id, slug: `e2e-landing-${n}`, kind: "landing", title: { vi: `[DỮ LIỆU MẪU] Landing ${n}` }, sections: [] });
      });
    } else if (action === "revalidate") {
      // E12-S08: what the outbox worker would do after an admin change to a cached public page (no worker in this suite).
      const target = fixtures.find(f => f.slug === process.argv[3]), secret = process.env.REVALIDATE_SECRET;
      if (!target || !secret) throw new Error("revalidate needs a fixture slug and REVALIDATE_SECRET");
      const body = JSON.stringify({ tags: [`tenant:${target.id}`], nonce: randomUUID().replaceAll("-", ""), ts: Date.now() });
      const response = await fetch("http://localhost:3212/api/revalidate", { method: "POST", body,
        headers: { "Content-Type": "application/json", "x-signature": createHmac("sha256", secret).update(body).digest("hex") } });
      if (!response.ok) throw new Error(`revalidate failed: ${response.status}`);
    } else if (action === "ab-landing") {
      // E12-S08: <site> on <plan> gets a fresh published landing `e2e-ab` (hero + lead-form); `running` seeds a running A/B
      // test directly (bypassing admin) so the plan gate of the public render can be checked. Prints the page id.
      const target = fixtures.find(f => f.slug === process.argv[3]), planId = process.argv[4] ?? "premium";
      if (!target || !["premium", "pro"].includes(planId)) throw new Error("Invalid ab-landing arguments");
      await db.tenant.update({ where: { id: target.id }, data: { planId } });
      await withTenantTransaction(db, target.id, async repo => {
        const site = (await repo.site.first())!;
        for (const page of await repo.page.list({ where: { slug: "e2e-ab" } })) await repo.page.delete(page.id);
        const sections = ["hero", "lead-form"].map(type => ({ id: randomUUID(), type, variant: "t15", enabled: true }));
        const abTest = process.argv[5] === "running" ? { id: randomUUID(), status: "running", ctaLabel: { vi: "[DỮ LIỆU MẪU] Nút B" },
          title: { lead: { vi: "[DỮ LIỆU MẪU] Tiêu đề B" }, highlight: { vi: "nhấn B" }, sub: { vi: "" }, subHighlight: { vi: "" } } } : undefined;
        const page = await repo.page.create({ siteId: site.id, slug: "e2e-ab", kind: "landing", title: { vi: "[DỮ LIỆU MẪU] Landing A/B" },
          sections, draftSections: sections, publishedAt: new Date(), ...(abTest ? { abTest } : {}) });
        for (const section of sections) {
          const data = JSON.parse(JSON.stringify(sectionRegistry.getType(section.type)!.defaults));
          await repo.sectionContent.create({ siteId: site.id, pageId: page.id, sectionId: section.id, type: section.type, data, draftData: data });
        }
        await enqueueInvalidate(repo, [`tenant:${target.id}`], [`${target.slug}.${platformDomain}`]);
        console.log(page.id);
      });
    } else if (action === "lead-inbox-plan") {
      const planId = process.argv[3];
      if (!["premium", "pro", "basic"].includes(planId)) throw new Error("Invalid plan");
      await db.tenant.update({ where: { id: fixtures.find(f => f.slug === "admin-e11-leads")!.id }, data: { planId } });
    } else if (action === "lead-inbox-policy") {
      const deny = process.argv[3] === "view-only" ? ["leads.manage"] : [];
      await db.tenant.update({ where: { id: fixtures.find(f => f.slug === "admin-e11-leads")!.id }, data: { permissionPolicy: { deny } } });
    } else if (action === "lead-inbox-fail") {
      const repo = forTenant(db, fixtures.find(f => f.slug === "admin-e11-leads")!.id);
      const jobs = await repo.outbox.list({ where: { topic: "lead.deliver", payload: { path: ["leadId"], equals: process.argv[3] } } });
      if (!jobs.length) throw new Error("Expected delivery job");
      for (const job of jobs) await repo.outbox.update(job.id, { status: "failed", attempts: 3 });
    } else if (action === "media-scan") {
      const { createMediaRuntime } = await import("../../worker/src/mediaRuntime.ts");
      const id = process.argv[3], repo = forTenant(db, tenantId);
      const job = await repo.outbox.first({ where: { topic: "media.scan", idempotencyKey: `media.scan:${id}` } });
      if (!job) throw new Error("Media scan job missing");
      await createMediaRuntime(db).scan(job);
      const row = await repo.media.get(id);
      if (!row) throw new Error("Media fixture missing");
      process.stdout.write(row.status);
    } else if (action === "media-use") {
      const id = process.argv[3];
      const project = await withTenantTransaction(db, tenantId, async repo => {
        const site = await repo.site.first();
        if (!site || !await repo.media.get(id)) throw new Error("Media/site fixture missing");
        await repo.site.update(site.id, { profile: { ...site.profile as object, brand: { ...(site.profile as { brand?: object }).brand, favicon: id } } });
        return repo.project.create({ slug: `media-${randomUUID()}`, title: { vi: "[DỮ LIỆU MẪU] Dự án media" }, coverMediaId: id });
      });
      process.stdout.write(project.id);
    } else if (action === "company-query") {
      const repo = forTenant(db, tenantId), site = await repo.site.first();
      if (!site) throw new Error("Site fixture missing");
      await repo.site.update(site.id, { profile: { ...site.profile as object, megaMenu: { equipment: { enabled: true, groups: [
        { id: "panel", label: "[DỮ LIỆU MẪU] Tấm pin", category: "panel", filters: [{ label: "[DỮ LIỆU MẪU] Công suất", query: { minPower: "0.6" } }] },
      ] } } } });
    } else if (action === "settings-snapshot") {
      const repo = forTenant(db, tenantId);
      process.stdout.write(JSON.stringify({ pages: await repo.page.list({ orderBy: { id: "asc" } }), contents: await repo.sectionContent.list({ orderBy: { id: "asc" } }) }));
    } else if (action === "site-theme") {
      const site = await forTenant(db, tenantId).site.first();
      if (!site) throw new Error("Site fixture missing");
      process.stdout.write(site.themeId);
    } else if (action === "home-page") {
      const page = await forTenant(db, tenantId).page.first({ where: { slug: "", kind: "home" } });
      if (!page) throw new Error("Home page fixture missing");
      process.stdout.write(page.id);
    } else if (action === "totp") {
      const owner = await forTenant(db, tenantId).siteUser.first({ where: { email: "owner@demo.vn" }, omit: { totpSecret: false } });
      if (!owner?.totpSecret) throw new Error("Owner has no TOTP secret");
      process.stdout.write(totp(owner.totpSecret));
    } else if (action === "owner-reset") {
      // Tests that reset the admin-e7-a owner's password or enable TOTP must not lock that owner out of later tests.
      const repo = forTenant(db, tenantId), owner = await repo.siteUser.first({ where: { email: "owner@demo.vn" } });
      if (owner) await repo.siteUser.update(owner.id, { passwordHash: await hashPassword(`${password}-t15`), totpSecret: null, totpBackupCodes: [],
        totpLastStep: null, failedLogins: 0, lockedUntil: null, mustChangePassword: false });
    } else if (action === "mail") {
      const purpose = process.argv[3];
      const job = await forTenant(db, tenantId).outbox.first({ where: { topic: "mail.send", payload: { path: ["template"], equals: purpose } }, orderBy: { createdAt: "desc" } });
      if (!job) throw new Error("No auth email queued");
      process.stdout.write((job.payload as { url: string }).url);
    } else if (action === "storefront") {
      // Runtime sessions must be created with app_runtime, never app_platform credentials.
      const { createDb } = await import("@solar/db");
      const runtime = createDb({ pool: 1 });
      try {
        const realm = createRealm({ name: "site", secret: process.env.ADMIN_SESSION_SECRET!, secure: false, sessionTtl: 3600_000, idleTtl: 3600_000, store: siteStore(runtime, { audience: "storefront" }) });
        const logged = await realm.login({ identifier: "customer_client", password: `${password}-t15`, tenantId, ip: "e2e", userAgent: "Playwright" });
        if (!logged.ok) throw new Error("Storefront fixture login failed");
        process.stdout.write(logged.cookie.value);
      } finally { await runtime.$disconnect(); }
    } else if (action === "invite") {
      const { createDb } = await import("@solar/db");
      const { createLoginLimiter } = await import("@solar/auth");
      const { createStaff } = await import("../src/lib/staff.ts");
      const runtime = createDb({ pool: 1 });
      try {
        const limiter = createLoginLimiter();
        const realm = createRealm({ name: "site", secret: process.env.ADMIN_SESSION_SECRET!, secure: false, sessionTtl: 3600_000, idleTtl: 3600_000, store: siteStore(runtime, { audience: "admin" }), limiter });
        const owner = await realm.login({ identifier: "owner@demo.vn", password: `${password}-t15`, tenantId, ip: "fixture", userAgent: "Playwright", totp: process.argv[3] });
        if (!owner.ok) throw new Error("Owner fixture login failed");
        await createStaff({ db: runtime, limiter, idleTtl: 3600_000 }).invite(owner.session, tenantId, { identifier: "staff-e2e@demo.vn", name: "[DỮ LIỆU MẪU] Staff", role: "staff" }, `http://admin-e7-a.admin.${platformDomain}:3300`);
        const job = await forTenant(runtime, tenantId).outbox.first({ where: { topic: "mail.send", payload: { path: ["to"], equals: "staff-e2e@demo.vn" } }, orderBy: { createdAt: "desc" } });
        const raw = new URL((job!.payload as { url: string }).url).searchParams.get("token")!;
        process.stdout.write(raw);
      } finally { await runtime.$disconnect(); }
    } else if (action === "maintenance-on") {
      const value = { enabled: true, ...(process.argv[3] ? { message: process.argv[3] } : {}) };
      await db.platformSetting.upsert({ where: { key: "cms.maintenance" }, create: { key: "cms.maintenance", value }, update: { value } });
    } else if (action === "maintenance-off") {
      await db.platformSetting.deleteMany({ where: { key: "cms.maintenance" } });
    } else throw new Error("Unknown fixture action");
  } finally { await db.$disconnect(); }
}
void main();
