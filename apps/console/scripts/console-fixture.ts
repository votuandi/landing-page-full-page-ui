import { createPlatformDb, forPlatform, forTenant } from "@solar/db";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
      await platformAdmin.deleteMany({ where: { email: { in: [email, blocked, `target-${id}@example.test`] } } });
    }
  } finally { await db.$disconnect(); }
}

void main();
