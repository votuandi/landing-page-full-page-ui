import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { createDb, createPlatformDb, forPlatform, loadRuntimeSettings, platformErrorCode, Prisma } from "../index.ts";

const skip = !(process.env.DATABASE_URL && process.env.PLATFORM_DATABASE_URL) && "requires migrated PostgreSQL 16";
// Settings are global and other files run at the same time: tests use values that change nothing there (rare features,
// a trial no longer than the default), then restore every row.
const offers = (price: number | null) => ({ zoho: { monthlyPrice: price }, google: { monthlyPrice: null }, setupFee: null });

async function setup(t: test.TestContext) {
  // rls.int.test.ts also writes `features.disabled`; both hold this lock while they do.
  const lock = new pg.Client({ connectionString: process.env.PLATFORM_DATABASE_URL });
  await lock.connect();
  await lock.query("SELECT pg_advisory_lock(1506)");
  const ops = createPlatformDb({ pool: 3 }), db = createDb({ pool: 1 }), { settings, domainMonitor } = forPlatform(ops);
  const before = await ops.platformSetting.findMany();
  const admin = await ops.platformAdmin.create({ data: { email: `settings-${randomUUID()}@example.test`, name: "[DỮ LIỆU MẪU]", passwordHash: "unused" } });
  const actorId = admin.id;
  t.after(async () => {
    try {
      await ops.platformSetting.deleteMany();
      await ops.platformSetting.createMany({ data: before.map(row => ({ ...row, value: row.value as Prisma.InputJsonValue })) });
      await ops.platformAdmin.delete({ where: { id: actorId } });
    } finally { await Promise.all([ops.$disconnect(), db.$disconnect(), lock.end()]); }
  });
  await ops.platformSetting.deleteMany();
  const since = new Date();
  return { ops, db, settings, domainMonitor, actorId,
    audits: () => ops.auditLog.findMany({ where: { actorId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    jobs: async () => (await ops.outbox.findMany({ where: { tenantId: null, topic: "invalidate", createdAt: { gte: since } }, orderBy: { id: "asc" } }))
      .map(job => (job.payload as { tags: string[] }).tags).filter(tags => tags.includes("platform:settings")),
    save: (key: string, value: unknown, expectedVersion: string | null) => settings.save({ actorId, key, value, expectedVersion }) };
}

test("E15-S06 Postgres: audit trước/sau, tag invalidate, không đổi thì không ghi", { skip }, async t => {
  const { settings, save, audits, jobs, actorId, ops } = await setup(t);
  assert.deepEqual((await settings.load()).versions["email.offers"], null);
  const first = await save("email.offers", offers(25000), null);
  assert.ok(first.ok && first.changed && first.version);
  const second = await save("email.offers", offers(30000), first.version);
  assert.ok(second.ok && second.version && second.version > first.version);
  const loaded = await settings.load();
  assert.deepEqual(loaded.values["email.offers"], offers(30000));
  assert.equal(loaded.versions["email.offers"], second.version);
  assert.equal((await ops.platformSetting.findUniqueOrThrow({ where: { key: "email.offers" } })).updatedById, actorId);
  const rows = await audits();
  assert.deepEqual(rows.map(row => [row.action, row.actorType, row.tenantId, row.entity, row.entityId]),
    Array(2).fill(["platform.setting.update", "platform_admin", null, "PlatformSetting", "email.offers"]));
  assert.deepEqual(rows.map(row => row.data), [{ key: "email.offers", before: offers(null), after: offers(25000) }, { key: "email.offers", before: offers(25000), after: offers(30000) }]);
  assert.deepEqual(await jobs(), [["platform:settings"], ["platform:settings"]]);
  assert.deepEqual(await save("email.offers", offers(30000), second.version), { ok: true, changed: false, version: second.version });

  // Only what changes entitlements reaches every tenant page.
  const switches = await save("features.disabled", ["investmentModels", "energyMonitoring", "investmentModels"], null);
  assert.ok(switches.ok && switches.changed);
  assert.deepEqual((await settings.load()).values["features.disabled"], ["energyMonitoring", "investmentModels"]);
  assert.deepEqual(await save("features.disabled", ["investmentModels", "energyMonitoring"], switches.version), { ok: true, changed: false, version: switches.version });
  const plan = await save("site.defaults", { trialDays: 14, planId: "pro" }, null);
  assert.ok(plan.ok);
  assert.ok((await save("site.defaults", { trialDays: 13, planId: "pro" }, plan.version)).ok);
  assert.deepEqual((await jobs()).slice(2), [["platform:settings", "platform:entitlements"], ["platform:settings"], ["platform:settings", "platform:entitlements"]]);
  assert.equal((await audits()).length, 5);
});

test("E15-S06 Postgres: sai schema, key lạ không ghi gì", { skip }, async t => {
  const { save, audits, jobs, ops } = await setup(t);
  for (const [key, value, path] of [["email.offers", offers(-1), "zoho.monthlyPrice"], ["site.defaults", { trialDays: 0, planId: "basic" }, "trialDays"], ["ops.alerts", { emails: ["sai"] }, "emails.0"]] as const) {
    const result = await save(key, value, null);
    assert.equal(result.ok, false);
    assert.deepEqual(Object.keys((result as { errors: object }).errors), [path]);
  }
  for (const key of ["foo.bar", "__proto__", "constructor"]) await assert.rejects(save(key, {}, null), error => platformErrorCode(error) === "missing");
  assert.equal(await ops.platformSetting.count(), 0);
  assert.deepEqual([await audits(), await jobs()], [[], []]);
});

test("E15-S06 Postgres: hai người lưu đồng thời, kể cả lần đầu, chỉ một người thắng", { skip }, async t => {
  const { save, settings, audits } = await setup(t);
  let version: string | null = null;
  for (const [a, b] of [[1000, 2000], [3000, 4000]]) {
    const results: PromiseSettledResult<unknown>[] = await Promise.allSettled([save("email.offers", offers(a), version), save("email.offers", offers(b), version)]);
    const won = results.findIndex(result => result.status === "fulfilled"), lost = results[1 - won];
    assert.ok(lost.status === "rejected" && platformErrorCode(lost.reason) === "stale");
    const loaded = await settings.load();
    assert.deepEqual(loaded.values["email.offers"], offers([a, b][won]));
    version = loaded.versions["email.offers"];
  }
  await assert.rejects(save("email.offers", offers(9), null), error => platformErrorCode(error) === "stale");
  assert.equal((await audits()).length, 2);
});

test("E15-S06 Postgres: lỗi Outbox rollback cả cấu hình và audit", { skip: skip || !process.env.TEST_OWNER_DATABASE_URL && "TEST_OWNER_DATABASE_URL missing" }, async t => {
  const { save, audits, ops, actorId } = await setup(t);
  const owner = new pg.Pool({ connectionString: process.env.TEST_OWNER_DATABASE_URL, max: 1 });
  const fn = `test_fail_setting_${actorId.replaceAll("-", "")}`;
  await owner.query(`CREATE FUNCTION public.${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected outbox failure'; END $$`);
  await owner.query(`CREATE TRIGGER ${fn} BEFORE INSERT ON public."Outbox" FOR EACH ROW WHEN (NEW.payload->'tags' ? 'platform:settings') EXECUTE FUNCTION public.${fn}()`);
  try { await assert.rejects(save("email.offers", offers(1), null), /injected outbox failure/); }
  finally {
    await owner.query(`DROP TRIGGER ${fn} ON public."Outbox"`);
    await owner.query(`DROP FUNCTION public.${fn}()`);
    await owner.end();
  }
  assert.equal(await ops.platformSetting.count(), 0);
  assert.deepEqual(await audits(), []);
});

test("E15-S06 Postgres: app_runtime chỉ đọc được phần cần dùng, email vận hành không lộ", { skip }, async t => {
  const { save, db } = await setup(t);
  assert.deepEqual(await loadRuntimeSettings(db), { disabled: [], trialDays: 14, maintenance: { enabled: false } });
  await save("ops.alerts", { emails: ["ops@example.test"] }, null);
  await save("site.defaults", { trialDays: 13, planId: "basic" }, null);
  await save("cms.maintenance", { enabled: false, message: "Tới 22 giờ" }, null);
  await save("features.disabled", ["energyMonitoring"], null);
  assert.deepEqual(await loadRuntimeSettings(db), { disabled: ["energyMonitoring"], trialDays: 13, maintenance: { enabled: false, message: "Tới 22 giờ" } });
  const runtime = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await runtime.connect();
  try {
    await assert.rejects(runtime.query('SELECT * FROM public."PlatformSetting"'), /permission denied/);
    const { rows } = await runtime.query("SELECT public.platform_runtime_settings() AS settings");
    assert.deepEqual(Object.keys(rows[0].settings).sort(), ["cms.maintenance", "features.disabled", "site.defaults"]);
  } finally { await runtime.end(); }
});

test("E15-S06 Postgres: kênh cảnh báo thay super admin khi có email vận hành", { skip }, async t => {
  const { save, domainMonitor, ops, actorId } = await setup(t);
  const tenantId = randomUUID();
  await ops.tenant.create({ data: { id: tenantId, slug: tenantId, name: "[DỮ LIỆU MẪU] Cảnh báo", planId: "basic", status: "active" } });
  try {
    assert.ok((await domainMonitor.admins(tenantId)).some(admin => admin.id === actorId));
    const long = `${"a".repeat(60)}@${"b".repeat(60)}.${"c".repeat(60)}.example.test`;
    await save("ops.alerts", { emails: ["ops@example.test", long] }, null);
    const tenant = { name: "[DỮ LIỆU MẪU] Cảnh báo" };
    const admins = await domainMonitor.admins(tenantId);
    assert.deepEqual(admins.map(({ email, tenant }) => ({ email, tenant })), ["ops@example.test", long].map(email => ({ email, tenant })));
    assert.equal(new Set(admins.map(admin => admin.id)).size, 2);
    assert.ok(admins.every(admin => admin.id.length <= 64), "id nằm trong khóa idempotency tối đa 256 ký tự");
  } finally { await ops.tenant.delete({ where: { id: tenantId } }); }
});
