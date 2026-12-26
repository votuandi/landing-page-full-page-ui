import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Prisma } from "../../generated/client.ts";
import { createDb, createPlatformDb } from "../client.ts";
import { PlatformError } from "../platformError.ts";
import { forPlatform } from "../repository.ts";

const skip = !process.env.PLATFORM_DATABASE_URL && "requires Postgres";
const code = (expected: string) => (error: unknown) => error instanceof PlatformError && error.code === expected;
const cmsOrigin = (slug: string) => `https://${slug}.admin.solar.test`;
const email = (value: string) => ({ kind: "email" as const, value }), phone = (value: string) => ({ kind: "phone" as const, value });
const secrets = { totpSecret: "TOTP-SECRET", totpLastStep: 5, totpBackupCodes: ["BACKUP"], passwordHash: "HASH-OLD" };

function setup(t: test.TestContext) {
  const db = createPlatformDb({ pool: 6 }), { siteUsers } = forPlatform(db), actorId = randomUUID(), ids: string[] = [];
  t.after(async () => {
    try { await db.tenant.deleteMany({ where: { id: { in: ids } } }); } finally { await db.$disconnect(); }
  });
  async function site(planId = "premium", owner = true) {
    const tenantId = randomUUID(), slug = "tk-" + tenantId, base = { actorId, tenantId };
    ids.push(tenantId);
    await db.tenant.create({ data: { id: tenantId, slug, name: "[DỮ LIỆU MẪU]", planId, status: "active" } });
    await db.site.create({ data: { tenantId, name: "[DỮ LIỆU MẪU]", themeId: "t15" } });
    const user = (data: Partial<Prisma.SiteUserUncheckedCreateInput> = {}) => db.siteUser.create({ data: {
      tenantId, name: "[DỮ LIỆU MẪU]", email: `${randomUUID()}@demo.vn`, role: "admin", status: "active", passwordHash: "HASH-OLD", ...data } });
    /** One admin session, one storefront session and one unused token. */
    async function access(siteUserId: string) {
      const expiresAt = new Date(Date.now() + 3600_000);
      for (const audience of ["admin", "storefront"] as const) await db.siteSession.create({ data: { tenantId, siteUserId, audience, tokenHash: randomUUID(), expiresAt } });
      await db.siteToken.create({ data: { tenantId, siteUserId, purpose: "magic_link", tokenHash: randomUUID(), expiresAt } });
    }
    const left = async (siteUserId: string) => [await db.siteSession.count({ where: { siteUserId } }), await db.siteToken.count({ where: { siteUserId, usedAt: null } })];
    const row = (id: string) => db.siteUser.findUniqueOrThrow({ where: { id }, omit: { passwordHash: false, totpSecret: false, totpBackupCodes: false } });
    const audits = async () => (await db.auditLog.findMany({ where: { tenantId, NOT: { action: "siteUser.list" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map(a => a.action);
    const mails = async () => (await db.outbox.findMany({ where: { tenantId, topic: "mail.send" }, orderBy: { id: "asc" } })).map(job => job.payload as { to: string; template: string; url: string });
    const invite = (loginId: ReturnType<typeof email> | ReturnType<typeof phone>, role: "owner" | "admin" = "owner") =>
      siteUsers.invite({ ...base, loginId, name: "[DỮ LIỆU MẪU]", role, cmsOrigin });
    return { tenantId, slug, base, user, access, left, row, audits, mails, invite, owner: owner ? await user({ role: "owner" }) : null! };
  }
  return { db, siteUsers, actorId, site };
}

test("danh sách nhân viên không lộ bí mật, client chỉ có số lượng", { skip }, async t => {
  const { db, siteUsers, actorId, site } = setup(t), s = await site("pro"), other = await site();
  const at = new Date("2026-12-01T00:00:00Z");
  await db.siteUser.update({ where: { id: s.owner.id }, data: { ...secrets, lastLoginAt: at } });
  for (let i = 0; i < 3; i++) await s.user({ role: "client", name: "Khách riêng tư" });
  await s.user({ status: "disabled" });
  const result = (await siteUsers.list({ actorId, tenantId: s.tenantId }))!;
  assert.deepEqual([result.users.length, result.clients, result.used, result.max], [2, 3, 1, 3]);
  const owner = result.users.find(row => row.id === s.owner.id)!;
  assert.deepEqual([owner.role, owner.status, owner.hasTotp, owner.lastLoginAt], ["owner", "active", true, at]);
  assert.doesNotMatch(JSON.stringify(result), /TOTP-SECRET|BACKUP|HASH-OLD|Khách riêng tư/);
  assert.ok(!result.users.some(row => row.id === other.owner.id));
  assert.equal(await db.auditLog.count({ where: { tenantId: s.tenantId, action: "siteUser.list", actorType: "platform_admin", actorId } }), 1);
  assert.equal(await siteUsers.list({ actorId, tenantId: "khong-hop-le" }), null);
  assert.equal(await siteUsers.list({ actorId, tenantId: randomUUID() }), null);
});

test("mời bằng email gửi thư, bằng số điện thoại trả link 72 giờ", { skip }, async t => {
  const { db, site } = setup(t), s = await site();
  const mailed = await s.invite(email("moi@demo.vn"));
  assert.equal(mailed.sentTo, "moi@demo.vn");
  assert.equal(mailed.url, undefined);
  const [mail] = await s.mails();
  assert.deepEqual([mail!.to, mail!.template], ["moi@demo.vn", "invite"]);
  assert.match(mail!.url, new RegExp(`^https://${s.slug}\\.admin\\.solar\\.test/moi\\?token=[\\w-]{43}$`));
  const linked = await s.invite(phone("0901234567"), "admin");
  assert.equal(linked.sentTo, undefined);
  assert.match(linked.url!, /\/moi\?token=[\w-]{43}$/);
  assert.ok(Math.abs(linked.expiresAt.getTime() - Date.now() - 72 * 3600_000) < 60_000);
  assert.equal((await s.mails()).length, 1);
  const user = await db.siteUser.findFirstOrThrow({ where: { tenantId: s.tenantId, phone: "0901234567" }, omit: { passwordHash: false } });
  assert.deepEqual([user.role, user.status, user.passwordHash, user.source], ["admin", "invited", null, "console"]);
});

test("AC1 trùng tên đăng nhập chỉ xét trong một site, kể cả mời song song", { skip }, async t => {
  const { db, site } = setup(t), a = await site(), b = await site();
  await a.invite(email("owner@demo.vn"));
  await b.invite(email("owner@demo.vn"));
  await assert.rejects(b.invite(email("owner@demo.vn")), code("accountDuplicate"));
  await b.user({ role: "client", email: null, phone: "0907654321" });
  await assert.rejects(b.invite(phone("0907654321")), code("accountClient"));
  const race = await Promise.allSettled([1, 2].map(() => a.invite(email("dua@demo.vn"))));
  assert.deepEqual(race.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.ok(code("accountDuplicate")((race.find(r => r.status === "rejected") as PromiseRejectedResult).reason));
  assert.equal(await db.siteUser.count({ where: { tenantId: a.tenantId, email: "dua@demo.vn" } }), 1);
  assert.equal((await b.mails()).length, 1);
});

test("giới hạn gói áp dụng cả super admin, hai lời mời tranh suất cuối", { skip }, async t => {
  const { db, site } = setup(t), basic = await site("basic"), pro = await site("pro");
  await assert.rejects(basic.invite(email("a@demo.vn")), code("accountLimit"));
  assert.deepEqual([await db.siteUser.count({ where: { tenantId: basic.tenantId } }), await basic.mails(), await basic.audits()], [1, [], []]);
  await pro.user();
  const race = await Promise.allSettled(["b@demo.vn", "c@demo.vn"].map(value => pro.invite(email(value))));
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(await db.siteUser.count({ where: { tenantId: pro.tenantId } }), 3);
});

test("gửi lại lời mời hủy link cũ", { skip }, async t => {
  const { db, siteUsers, site } = setup(t), s = await site();
  const first = await s.invite(phone("0901234567"));
  const user = await db.siteUser.findFirstOrThrow({ where: { tenantId: s.tenantId, phone: "0901234567" } });
  const next = await siteUsers.resendInvite({ ...s.base, userId: user.id, cmsOrigin });
  assert.notEqual(next.url, first.url);
  assert.equal(await db.siteToken.count({ where: { siteUserId: user.id } }), 1);
  assert.deepEqual(await s.audits(), ["staff.invited", "staff.invite_resent"]);
});

test("khóa thu hồi phiên và link, mở khóa trả về hoạt động", { skip }, async t => {
  const { siteUsers, site } = setup(t), s = await site(), user = await s.user();
  await s.access(user.id); await s.access(s.owner.id);
  await siteUsers.setLocked({ ...s.base, userId: user.id, locked: true });
  assert.equal((await s.row(user.id)).status, "locked");
  assert.deepEqual([await s.left(user.id), await s.left(s.owner.id)], [[0, 0], [2, 1]]);
  await siteUsers.setLocked({ ...s.base, userId: user.id, locked: false });
  assert.equal((await s.row(user.id)).status, "active");
  assert.deepEqual(await s.audits(), ["staff.locked", "staff.unlocked"]);
});

test("AC3 không khóa được owner cuối đang hoạt động, kể cả khi hai lệnh khóa chạy song song", { skip }, async t => {
  const { db, siteUsers, site } = setup(t), s = await site();
  await s.user({ role: "owner", status: "locked" }); await s.user({ role: "owner", status: "invited" });
  await assert.rejects(siteUsers.setLocked({ ...s.base, userId: s.owner.id, locked: true }), code("lastOwner"));
  assert.equal((await s.row(s.owner.id)).status, "active");
  for (let round = 0; round < 5; round++) {
    const p = await site(), second = await p.user({ role: "owner" });
    const race = await Promise.allSettled([p.owner.id, second.id].map(userId => siteUsers.setLocked({ ...p.base, userId, locked: true })));
    assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(await db.siteUser.count({ where: { tenantId: p.tenantId, role: "owner", status: "active" } }), 1);
  }
});

test("đặt lại mật khẩu xóa mật khẩu, phiên, link cũ; chỉ gửi thư tới email đã xác minh", { skip }, async t => {
  const { siteUsers, site } = setup(t), s = await site();
  const verified = await s.user({ email: "dung@demo.vn", emailVerifiedAt: new Date(), tempPasswordExpiresAt: new Date(0) });
  const unverified = await s.user({ email: "go-sai@demo.vn" });
  await s.access(verified.id);
  const mailed = await siteUsers.resetPassword({ ...s.base, userId: verified.id, cmsOrigin });
  assert.deepEqual([mailed.sentTo, mailed.url], ["dung@demo.vn", undefined]);
  assert.ok(Math.abs(mailed.expiresAt.getTime() - Date.now() - 3600_000) < 60_000);
  assert.deepEqual(await s.left(verified.id), [0, 1]);
  const row = await s.row(verified.id);
  assert.deepEqual([row.status, row.passwordHash, row.mustChangePassword, row.tempPasswordExpiresAt], ["active", null, true, null]);
  const linked = await siteUsers.resetPassword({ ...s.base, userId: unverified.id, cmsOrigin });
  assert.equal(linked.sentTo, undefined);
  assert.match(linked.url!, /\/dat-lai-mat-khau\?token=[\w-]{43}$/);
  assert.ok(Math.abs(linked.expiresAt.getTime() - Date.now() - 24 * 3600_000) < 60_000);
  assert.deepEqual((await s.mails()).map(mail => [mail.to, mail.template]), [["dung@demo.vn", "reset_password"]]);
});

test("mật khẩu tạm dùng được cho tài khoản đang mời, hết hạn sau 7 ngày", { skip }, async t => {
  const { db, siteUsers, site } = setup(t), s = await site();
  await s.invite(phone("0901234567"));
  const invited = await db.siteUser.findFirstOrThrow({ where: { tenantId: s.tenantId, phone: "0901234567" } });
  const handover = await s.user({ email: null, username: "ban_giao", role: "owner" });
  await s.access(handover.id);
  for (const [user, login] of [[invited, "0901234567"], [handover, "ban_giao"]] as const) {
    const result = await siteUsers.setTemporaryPassword({ ...s.base, userId: user.id, passwordHash: "HASH-NEW", cmsOrigin });
    assert.deepEqual([result.login, result.cmsUrl], [login, cmsOrigin(s.slug)]);
    assert.ok(Math.abs(result.expiresAt.getTime() - Date.now() - 7 * 86_400_000) < 60_000);
    const row = await s.row(user.id);
    assert.deepEqual([row.status, row.passwordHash, row.mustChangePassword, row.tempPasswordExpiresAt], ["active", "HASH-NEW", true, result.expiresAt]);
    assert.deepEqual(await s.left(user.id), [0, 0]);
  }
});

test("chuyển owner đổi vai trò và thu hồi phiên hai bên, owner bị khóa vẫn chuyển được", { skip }, async t => {
  const { siteUsers, site } = setup(t), s = await site(), next = await s.user({ role: "editor" });
  await s.access(s.owner.id); await s.access(next.id);
  const others = { invited: await s.user({ status: "invited" }), locked: await s.user({ status: "locked" }), owner: await s.user({ role: "owner", status: "locked" }) };
  const transfer = (userId: string, toId: string) => siteUsers.transferOwner({ ...s.base, userId, toId });
  for (const toId of [s.owner.id, others.invited.id, others.locked.id, others.owner.id]) await assert.rejects(transfer(s.owner.id, toId), code("accountState"));
  await assert.rejects(transfer(next.id, others.invited.id), code("accountState"));
  await transfer(s.owner.id, next.id);
  assert.deepEqual([(await s.row(s.owner.id)).role, (await s.row(next.id)).role], ["admin", "owner"]);
  assert.deepEqual([(await s.left(s.owner.id))[0], (await s.left(next.id))[0]], [0, 0]);
  await transfer(others.owner.id, s.owner.id);
  assert.deepEqual([(await s.row(others.owner.id)).role, (await s.row(s.owner.id)).role], ["admin", "owner"]);
  assert.deepEqual(await s.audits(), ["staff.owner_transferred", "staff.owner_transferred"]);
});

test("từ chối tài khoản của tenant khác, của client và mã không hợp lệ", { skip }, async t => {
  const { siteUsers, site } = setup(t), s = await site(), other = await site(), foreign = await other.user(secrets), client = await s.user({ role: "client" });
  for (const userId of [foreign.id, client.id, randomUUID(), "khong-hop-le"]) {
    const target = { ...s.base, userId, cmsOrigin };
    for (const work of [() => siteUsers.resendInvite(target), () => siteUsers.resetPassword(target), () => siteUsers.setTemporaryPassword({ ...target, passwordHash: "x" }),
      () => siteUsers.setLocked({ ...target, locked: true }), () => siteUsers.removeTotp(target), () => siteUsers.transferOwner({ ...target, toId: s.owner.id }),
      () => siteUsers.transferOwner({ ...s.base, userId: s.owner.id, toId: userId })]) await assert.rejects(work, code("missing"));
  }
  await assert.rejects(siteUsers.setLocked({ actorId: s.base.actorId, tenantId: "khong-hop-le", userId: s.owner.id, locked: true }), code("missing"));
  assert.deepEqual([await s.audits(), await other.audits(), (await s.row(foreign.id)).passwordHash], [[], [], "HASH-OLD"]);
});

test("sai trạng thái thì từ chối, không đổi dữ liệu", { skip }, async t => {
  const { siteUsers, site } = setup(t), s = await site();
  const active = await s.user(), locked = await s.user({ status: "locked" }), invited = await s.user({ status: "invited" }), disabled = await s.user({ status: "disabled" });
  const at = (userId: string) => ({ ...s.base, userId, cmsOrigin });
  for (const work of [() => siteUsers.resendInvite(at(active.id)), () => siteUsers.resetPassword(at(locked.id)), () => siteUsers.resetPassword(at(invited.id)),
    () => siteUsers.setTemporaryPassword({ ...at(locked.id), passwordHash: "x" }), () => siteUsers.setTemporaryPassword({ ...at(disabled.id), passwordHash: "x" }),
    () => siteUsers.setLocked({ ...at(active.id), locked: false }), () => siteUsers.setLocked({ ...at(invited.id), locked: true }), () => siteUsers.removeTotp(at(active.id))]) {
    await assert.rejects(work, code("accountState"));
  }
  assert.deepEqual([await s.audits(), await s.mails()], [[], []]);
});

test("site tạm ngưng: không cấp link hay mật khẩu, vẫn khóa được", { skip }, async t => {
  const { db, siteUsers, site } = setup(t), s = await site(), user = await s.user(), invited = await s.user({ status: "invited" });
  await db.tenant.update({ where: { id: s.tenantId }, data: { status: "suspended" } });
  await assert.rejects(s.invite(email("moi@demo.vn")), code("siteInactive"));
  await assert.rejects(siteUsers.resendInvite({ ...s.base, userId: invited.id, cmsOrigin }), code("siteInactive"));
  await assert.rejects(siteUsers.resetPassword({ ...s.base, userId: user.id, cmsOrigin }), code("siteInactive"));
  await assert.rejects(siteUsers.setTemporaryPassword({ ...s.base, userId: user.id, passwordHash: "x", cmsOrigin }), code("siteInactive"));
  assert.equal((await s.row(user.id)).passwordHash, "HASH-OLD");
  await siteUsers.setLocked({ ...s.base, userId: user.id, locked: true });
});

test("mỗi thao tác ghi đúng một audit của super admin, không chứa bí mật hay thông tin liên hệ", { skip }, async t => {
  const { db, siteUsers, actorId, site } = setup(t), s = await site(), user = await s.user({ ...secrets, email: "rieng-tu@demo.vn" });
  const target = { ...s.base, userId: user.id, cmsOrigin };
  await s.invite(phone("0901234567"));
  await siteUsers.removeTotp(target);
  const { url } = await siteUsers.resetPassword(target);
  await siteUsers.setTemporaryPassword({ ...target, passwordHash: "HASH-NEW" });
  await siteUsers.transferOwner({ ...s.base, userId: s.owner.id, toId: user.id });
  const rows = await db.auditLog.findMany({ where: { tenantId: s.tenantId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  assert.deepEqual(rows.map(row => row.action), ["staff.invited", "staff.totp_removed", "staff.password_reset", "staff.temp_password", "staff.owner_transferred"]);
  assert.ok(rows.every(row => row.actorType === "platform_admin" && row.actorId === actorId && row.entity === "SiteUser" && row.entityId));
  const log = JSON.stringify(rows);
  assert.doesNotMatch(log, /HASH|TOTP-SECRET|BACKUP|token|0901234567|rieng-tu/);
  assert.ok(!log.includes(new URL(url!).searchParams.get("token")!));
});

test("chỉ role platform có siteUsers", { skip: !process.env.DATABASE_URL && "requires Postgres" }, async t => {
  const db = createDb({ pool: 1 });
  t.after(() => db.$disconnect());
  assert.equal("siteUsers" in forPlatform(db), false);
});
