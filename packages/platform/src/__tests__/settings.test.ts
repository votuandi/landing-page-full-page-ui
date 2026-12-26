import assert from "node:assert/strict";
import test from "node:test";
import { isSettingKey, parseSetting, readSettings, SETTINGS, SETTING_KEYS, type SettingKey } from "../index.ts";

const errorsOf = (key: SettingKey, raw: unknown) => {
  const result = parseSetting(key, raw);
  assert.equal(result.ok, false, `${key}: ${JSON.stringify(raw)}`);
  return result.ok ? {} : result.errors;
};

test("mặc định: DB trống giữ nguyên hành vi cũ và mọi mặc định đúng schema", () => {
  assert.deepEqual(readSettings([]), {
    "features.disabled": [], "cms.maintenance": { enabled: false }, "site.defaults": { trialDays: 14, planId: "basic" },
    "email.offers": { zoho: { monthlyPrice: null }, google: { monthlyPrice: null }, setupFee: null }, "ops.alerts": { emails: [] },
  });
  for (const key of SETTING_KEYS) assert.deepEqual(parseSetting(key, SETTINGS[key].default), { ok: true, value: SETTINGS[key].default });
  // Callers may change what they got without touching the shared default.
  readSettings([])["features.disabled"].push("tiktok");
  assert.deepEqual(readSettings([])["features.disabled"], []);
});

test("sai schema: lỗi tiếng Việt theo đúng đường dẫn trường", () => {
  const offers = (zoho: object) => ({ zoho: { monthlyPrice: null, ...zoho }, google: { monthlyPrice: null }, setupFee: null });
  for (const [key, raw, path] of [
    ["site.defaults", { trialDays: 0, planId: "basic" }, "trialDays"], ["site.defaults", { trialDays: 91, planId: "basic" }, "trialDays"],
    ["site.defaults", { trialDays: 1.5, planId: "basic" }, "trialDays"], ["site.defaults", { trialDays: 14, planId: "free" }, "planId"],
    ["site.defaults", { trialDays: "14", planId: "basic" }, "trialDays"], ["site.defaults", null, ""],
    ["features.disabled", ["tiktok", "nope"], "1"], ["features.disabled", "tiktok", ""],
    ["cms.maintenance", { enabled: "yes" }, "enabled"], ["cms.maintenance", { enabled: true, message: "   " }, "message"],
    ["cms.maintenance", { enabled: true, message: "x".repeat(301) }, "message"],
    ["email.offers", offers({ affiliateUrl: "http://example.com" }), "zoho.affiliateUrl"],
    ["email.offers", offers({ affiliateUrl: "javascript:alert(1)" }), "zoho.affiliateUrl"],
    ["email.offers", offers({ monthlyPrice: -1 }), "zoho.monthlyPrice"],
    ["ops.alerts", { emails: ["ops@example.com", "sai"] }, "emails.1"], ["ops.alerts", { emails: [], telegramChatId: "abc" }, "telegramChatId"],
  ] as const) {
    const errors = errorsOf(key, raw);
    assert.deepEqual(Object.keys(errors), [path], `${key}: ${JSON.stringify(raw)}`);
    assert.doesNotMatch(errors[path], /expected|invalid|too (small|big)/i);
  }
  assert.deepEqual(Object.keys(errorsOf("site.defaults", { trialDays: 0, planId: "x" })), ["trialDays", "planId"]);
  errorsOf("cms.maintenance", { enabled: true, extra: 1 });
});

test("giá trị hợp lệ được chuẩn hóa: khử trùng, sắp xếp, cắt khoảng trắng", () => {
  assert.deepEqual(parseSetting("features.disabled", ["tiktok", "abTest", "tiktok"]), { ok: true, value: ["abTest", "tiktok"] });
  assert.deepEqual(parseSetting("ops.alerts", { emails: [" Ops@Example.com "], telegramChatId: "-1001234567890" }),
    { ok: true, value: { emails: ["ops@example.com"], telegramChatId: "-1001234567890" } });
  assert.deepEqual(parseSetting("cms.maintenance", { enabled: true, message: " Tới 22 giờ " }), { ok: true, value: { enabled: true, message: "Tới 22 giờ" } });
  assert.deepEqual(parseSetting("email.offers", { zoho: { monthlyPrice: 0, affiliateUrl: "https://example.com/?a=1" }, google: { monthlyPrice: null }, setupFee: 500000 }),
    { ok: true, value: { zoho: { monthlyPrice: 0, affiliateUrl: "https://example.com/?a=1" }, google: { monthlyPrice: null }, setupFee: 500000 } });
});

test("key lạ và key của prototype không phải cấu hình", () => {
  for (const key of ["foo.bar", "__proto__", "constructor", "toString", "", undefined, 1, ["site.defaults"]]) assert.equal(isSettingKey(key), false);
  assert.ok(isSettingKey("site.defaults"));
});

test("đọc khoan dung: bỏ key lạ có ghi log, giá trị hỏng dùng mặc định, tên tính năng cũ không làm mất kill switch", t => {
  const warn = t.mock.method(console, "warn", () => {}), error = t.mock.method(console, "error", () => {});
  const settings = readSettings([
    { key: "foo.bar", value: 1 }, { key: "__proto__", value: { polluted: true } },
    { key: "features.disabled", value: ["removedFeature", "tiktok", 5] },
    { key: "site.defaults", value: { trialDays: "bí mật", planId: "pro" } }, { key: "ops.alerts", value: { emails: ["a@b.vn"] } },
  ]);
  assert.deepEqual(settings["features.disabled"], ["tiktok"]);
  assert.deepEqual(settings["site.defaults"], { trialDays: 14, planId: "basic" });
  assert.deepEqual(settings["ops.alerts"], { emails: ["a@b.vn"] });
  assert.deepEqual(Object.keys(settings).sort(), [...SETTING_KEYS].sort());
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(JSON.stringify(warn.mock.calls[0].arguments), /foo\.bar/);
  assert.equal(error.mock.callCount(), 1);
  // Stored values can hold contact details, so logs name the key only.
  assert.doesNotMatch(JSON.stringify(error.mock.calls[0].arguments), /bí mật/);
});
