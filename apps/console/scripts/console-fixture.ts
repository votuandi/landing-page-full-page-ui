import { createPlatformDb, forPlatform, forTenant } from "@solar/db";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRealm, memoryStore, hashPassword } from "@solar/auth";

async function main() {
  const [action, id] = process.argv.slice(2);
  if (!/^[a-f0-9-]{36}$/.test(id) || !process.env.FIXTURE_PASSWORD) throw new Error("Invalid fixture");
  const db = createPlatformDb({ pool: 1 });
  try {
    const { platformAdmin, platformSession } = forPlatform(db);
    const email = `actor-${id}@example.test`;
    const blocked = `blocked-${id}@example.test`;
    if (action === "site") {
      const store = memoryStore({ realm: "site", audience: "admin", accounts: [{
        id, tenantId: id, name: "Site", email, role: "owner", status: "active",
        passwordHash: await hashPassword(process.env.FIXTURE_PASSWORD), totpSecret: null, totpBackupCodes: [],
        totpLastStep: null, mustChangePassword: false, tempPasswordExpiresAt: null,
      }] });
      const site = createRealm({ name: "site", secret: randomBytes(32).toString("hex"), store,
        sessionTtl: 600_000, idleTtl: 600_000, secure: false });
      const result = await site.login({ tenantId: id, identifier: email, password: process.env.FIXTURE_PASSWORD,
        ip: "192.0.2.45", userAgent: "console-e2e" });
      assert.ok(result.ok);
      process.stdout.write(result.cookie.value);
    } else if (action === "domains" || action === "cloudflare") {
      const slug = "e9-" + id;
      const name = "[DỮ LIỆU MẪU] Tên miền";
      await db.tenant.create({ data: { id, slug, name, planId: "basic", status: "active" } });
      const repo = forTenant(db, id);
      const site = await repo.site.create({ name, themeId: "t15", profile: { name } });
      await repo.domain.create({ siteId: site.id, hostname: slug + ".solar.localhost", status: "active", isPrimary: true, verificationToken: id });
      if (action === "cloudflare") {
        for (const prefix of ["", "www."]) {
          await repo.domain.create({ siteId: site.id, hostname: prefix + id + ".test", status: "active",
            sslProvider: "cloudflare", cfHostnameId: randomBytes(16).toString("hex"), verificationToken: id });
        }
      }
      process.stdout.write(site.id);
    } else if (action === "sites") {
      // One complete site plus 30 empty ones: list columns, pagination and the subdomain change need no seed data.
      const slug = "e15-" + id, name = `[DỮ LIỆU MẪU] Site ${id}`;
      await db.tenant.create({ data: { id, slug, name, planId: "basic", status: "active" } });
      const repo = forTenant(db, id);
      const site = await repo.site.create({ name, themeId: "t15", profile: { name } });
      await repo.domain.create({ siteId: site.id, hostname: slug + ".solar.localhost", status: "active", isPrimary: true, verificationToken: id });
      await repo.siteUser.create({ name, username: "e15_admin", role: "owner", status: "active", passwordHash: "unused" });
      await repo.lead.create({ siteId: site.id, source: "e2e", phone: "0900000000", data: {} });
      const many = Array.from({ length: 30 }, (_, index) => ({
        id: randomUUID(), slug: `e15-${index}-${id}`, name: `[DỮ LIỆU MẪU] Trang ${index} ${id}`, planId: "pro" }));
      await db.tenant.createMany({ data: many });
      for (const tenant of many) await forTenant(db, tenant.id).site.create({ name: tenant.name, themeId: "t12", profile: { name: tenant.name } });
      process.stdout.write(site.id);
    } else if (action === "accounts") {
      // Site B with an owner, an admin using 2FA and two end customers; site A already uses owner@demo.vn.
      const name = `[DỮ LIỆU MẪU] Site ${id}`, otherId = randomUUID();
      await db.tenant.createMany({ data: [{ id, slug: "e15-" + id, name, planId: "premium", status: "active" },
        { id: otherId, slug: "e15-a-" + id, name: `[DỮ LIỆU MẪU] Site A ${id}`, planId: "basic", status: "active" }] });
      for (const tenantId of [id, otherId]) await forTenant(db, tenantId).site.create({ name, themeId: "t15", profile: { name } });
      await forTenant(db, otherId).siteUser.create({ name: "Chủ site A", email: "owner@demo.vn", role: "owner", status: "active" });
      const users = forTenant(db, id).siteUser;
      await users.create({ name: "Bàn Giao", username: "e15_admin", role: "owner", status: "active", passwordHash: "unused" });
      await users.create({ name: "Trần Bình", email: "binh@demo.vn", role: "admin", status: "active", passwordHash: "unused", totpSecret: "unused" });
      for (const phone of ["0900000001", "0900000002"]) await users.create({ name: "Khách riêng tư", phone, role: "client", status: "active" });
    } else if (action === "features") {
      const name = `[DỮ LIỆU MẪU] Site ${id}`;
      await db.tenant.create({ data: { id, slug: "e15-" + id, name, planId: "pro", status: "active", addons: ["press"],
        featureOverrides: { dealer: { on: true, reason: "[DỮ LIỆU MẪU] Đã hết hạn", until: "2026-01-31T16:59:59.999Z" } },
        limitOverrides: { users: { add: 3, reason: "[DỮ LIỆU MẪU] Đã hết hạn", until: "2026-01-31T16:59:59.999Z" } } } });
      await forTenant(db, id).site.create({ name, themeId: "t15", profile: { name } });
    } else if (action === "settings") {
      // Platform settings are global: start from defaults, plus a key this code does not know.
      await db.platformSetting.deleteMany();
      await db.platformSetting.create({ data: { key: "e2e.unknown", value: { any: 1 } } });
    } else if (action === "settingState") {
      const rows = await db.platformSetting.findMany({ where: { key: { not: "e2e.unknown" } } });
      process.stdout.write(JSON.stringify(Object.fromEntries(rows.map(row => [row.key, row.value]))));
    } else if (action === "settingsCleanup") {
      await db.platformSetting.deleteMany();
    } else if (action === "featureState") {
      process.stdout.write(JSON.stringify(await db.tenant.findUniqueOrThrow({ where: { id },
        select: { featureOverrides: true, limitOverrides: true, permissionPolicy: true } })));
    } else if (action === "accountState") {
      process.stdout.write(JSON.stringify(await forTenant(db, id).siteUser.list({ where: { role: { not: "client" } }, orderBy: { createdAt: "asc" },
        select: { name: true, role: true, status: true, mustChangePassword: true } })));
    } else if (action === "siteState") {
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id }, select: { slug: true, status: true, planId: true, planExpiresAt: true,
        customer: { select: { name: true } }, siteUsers: { select: { username: true } },
        domains: { select: { hostname: true, status: true, isPrimary: true, redirectUntil: true }, orderBy: { createdAt: "asc" } } } });
      process.stdout.write(JSON.stringify(tenant));
    } else if (action === "dnsError") {
      const repo = forTenant(db, id);
      for (const hostname of [id + ".test", "www." + id + ".test"]) {
        const row = await repo.domain.first({ where: { hostname, status: "pending" } });
        assert.ok(row);
        await repo.domain.update(row.id, { status: "error", lastCheckedAt: new Date() });
      }
    } else if (action === "activate") {
      const repo = forTenant(db, id);
      const row = await repo.domain.first({ where: { hostname: id + ".test" } });
      assert.ok(row?.checkRequestedAt && row.lastCheckedAt && row.checkRequestedAt > row.lastCheckedAt);
      await repo.domain.update(row.id, { status: "active", lastCheckedAt: new Date() });
    } else if (action === "expire") {
      const expired = await platformSession.updateMany({
        where: { platformAdmin: { email } }, data: { expiresAt: new Date(0) },
      });
      assert.equal(expired.count, 1);
    } else if (action === "assertDenied") {
      assert.equal(await platformAdmin.count({ where: { email: blocked } }), 0);
    } else if (action === "create") {
      await platformAdmin.create({ data: {
        email, name: "[DỮ LIỆU MẪU] Điều hành", passwordHash: await hashPassword(process.env.FIXTURE_PASSWORD),
      } });
    } else if (action === "cleanup") {
      await db.tenant.deleteMany({ where: { id, slug: "e9-" + id } });
      // The subdomain test renames its tenant, so match the generated name instead of the slug.
      await db.tenant.deleteMany({ where: { name: { startsWith: "[DỮ LIỆU MẪU]", endsWith: id } } });
      await forPlatform(db).customer.deleteMany({ where: { name: { startsWith: "[DỮ LIỆU MẪU]", endsWith: id } } });
      await platformAdmin.deleteMany({ where: { email: { in: [email, blocked, `target-${id}@example.test`] } } });
    }
  } finally { await db.$disconnect(); }
}

void main();
