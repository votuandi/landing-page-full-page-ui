import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { createDb, createPlatformDb, forPlatform, forTenant } from "@solar/db";
import { createLoginLimiter, createRealm, generateBackupCodes, generateTotpSecret, hashPassword } from "@solar/auth";
import { siteStore } from "@solar/auth/db";
import { createAccounts } from "../lib/accounts.ts";

/** What the console issues (E15-S04) has to work in the CMS login flow. */
describe("console accounts in the CMS", { skip: !process.env.DATABASE_URL || !process.env.PLATFORM_DATABASE_URL ? "requires migrated DB" : false }, () => {
  let db: ReturnType<typeof createDb>, ops: ReturnType<typeof createPlatformDb>;
  const tenants: string[] = [], password = "Solar!Old-password", next = "Solar!Next-password";
  before(() => { db = createDb({ pool: 4 }); ops = createPlatformDb({ pool: 2 }); });
  after(async () => {
    try { await ops.tenant.deleteMany({ where: { id: { in: tenants } } }); }
    finally { await Promise.all([db.$disconnect(), ops.$disconnect()]); }
  });
  async function setup() {
    const tenantId = randomUUID(); tenants.push(tenantId);
    await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name: "[DỮ LIỆU MẪU]", planId: "premium", status: "active" } });
    const repo = forTenant(db, tenantId);
    await repo.site.create({ name: "[DỮ LIỆU MẪU]", themeId: "t15" });
    const owner = await repo.siteUser.create({ role: "owner", status: "active", username: "chu_site", name: "[DỮ LIỆU MẪU]", passwordHash: await hashPassword(password) });
    let time = Date.now();
    const now = () => time, limiter = createLoginLimiter({ ipLimit: 1000, maxFailures: 100 });
    const realm = createRealm({ name: "site", secret: "s".repeat(32), store: siteStore(db, { audience: "admin" }), limiter, sessionTtl: 30 * 86400_000, idleTtl: 30 * 86400_000, now });
    const accounts = createAccounts({ db, realm, limiter, now });
    const login = (pass: string, identifier = "chu_site") => realm.login({ identifier, password: pass, tenantId, ip: "test", userAgent: "node:test" });
    async function cookie(pass = password) { const result = await login(pass); assert.ok(result.ok); return result.cookie.value; }
    const session = (value: string) => realm.getSession(value, { tenantOfHost: tenantId });
    const token = (url: string) => new URL(url).searchParams.get("token")!;
    const target = { actorId: randomUUID(), tenantId, userId: owner.id, cmsOrigin: (slug: string) => `https://${slug}.admin.solar.test` };
    return { tenantId, repo, owner, realm, accounts, login, cookie, session, token, target, siteUsers: forPlatform(ops).siteUsers, advance: (ms: number) => { time += ms; } };
  }

  test("link mời cho số điện thoại đặt được mật khẩu đúng một lần", async () => {
    const s = await setup();
    const { url } = await s.siteUsers.invite({ ...s.target, loginId: { kind: "phone", value: "0901234567" }, name: "[DỮ LIỆU MẪU]", role: "owner" });
    await s.accounts.setPassword(s.tenantId, s.token(url!), next, "invite");
    await assert.rejects(s.accounts.setPassword(s.tenantId, s.token(url!), next, "invite"));
    const result = await s.login(next, "0901 234 567");
    assert.ok(result.ok && result.session.role === "owner");
  });

  test("AC2 buộc đặt lại mật khẩu: phiên đang mở hết hiệu lực ở request kế tiếp", async () => {
    const s = await setup(), open = await s.cookie();
    assert.ok(await s.session(open));
    const { url } = await s.siteUsers.resetPassword(s.target);
    assert.equal(await s.session(open), null);
    assert.equal((await s.login(password)).ok, false);
    await s.accounts.setPassword(s.tenantId, s.token(url!), next, "reset_password");
    const result = await s.login(next);
    assert.ok(result.ok && !result.session.mustChangePassword);
  });

  test("mật khẩu tạm buộc đổi ở lần đăng nhập đầu, hết hạn thì bị từ chối và vẫn đặt lại được", async () => {
    const s = await setup(), open = await s.cookie(), temporary = "k7m2p9q4r8t3w6x5";
    await s.siteUsers.setTemporaryPassword({ ...s.target, passwordHash: await hashPassword(temporary) });
    assert.equal(await s.session(open), null);
    const first = await s.login(temporary);
    assert.ok(first.ok && first.session.mustChangePassword);
    await assert.rejects(s.realm.requireSession(first.cookie.value, { tenantOfHost: s.tenantId }), { name: "Error", message: /đổi mật khẩu/ });
    s.advance(7 * 86_400_000 + 60_000);
    assert.deepEqual({ ...await s.login(temporary), message: "" }, { ok: false, reason: "temp_password_expired", message: "" });
    assert.equal(await s.session(first.cookie.value), null);
    s.advance(-(7 * 86_400_000 + 60_000));
    await s.repo.siteUser.update(s.owner.id, { tempPasswordExpiresAt: new Date(0) });
    const { url } = await s.siteUsers.resetPassword(s.target);
    await s.accounts.setPassword(s.tenantId, s.token(url!), next, "reset_password");
    assert.ok((await s.login(next)).ok);
  });

  test("gỡ 2FA: phiên cũ hết hiệu lực, đăng nhập lại không cần mã", async () => {
    const s = await setup(), open = await s.cookie();
    await s.repo.siteUser.update(s.owner.id, { totpSecret: generateTotpSecret(), totpLastStep: 1, totpBackupCodes: generateBackupCodes().hashes });
    const blocked = await s.login(password);
    assert.ok(!blocked.ok && blocked.reason === "totp_required");
    await s.siteUsers.removeTotp(s.target);
    assert.equal(await s.session(open), null);
    assert.ok((await s.login(password)).ok);
    const row = await s.repo.siteUser.first({ where: { id: s.owner.id }, omit: { totpSecret: false, totpBackupCodes: false } });
    assert.deepEqual([row?.totpSecret, row?.totpLastStep, row?.totpBackupCodes], [null, null, []]);
  });
});
