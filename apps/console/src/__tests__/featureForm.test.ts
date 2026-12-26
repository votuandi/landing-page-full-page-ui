import assert from "node:assert/strict";
import test from "node:test";
import { limit } from "@solar/plans";
import { deniedInput, effective, featureChange, limitChange, liveEntry } from "../lib/featureForm.ts";

const now = new Date("2027-01-30T18:00:00Z");
const site = { planId: "pro", addons: ["quoteCart"], status: "active", createdAt: now };
const reason = "Hợp đồng riêng";
function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
const feature = { key: "shorts", mode: "on", reason };
const extra = { key: "users", add: "2", reason };

test("từ chối lý do trống, quá dài, khóa lạ, mode lạ và quyền ngoài danh sách", () => {
  for (const invalid of [{ reason: "  " }, { reason: "x".repeat(501) }, { key: "unknown" }, { key: "__proto__" }, { key: "constructor" }]) {
    assert.equal(featureChange(form({ ...feature, ...invalid }), {}, now), null);
    assert.equal(limitChange(form({ ...extra, ...invalid }), {}, now), null);
  }
  assert.equal(featureChange(form({ ...feature, mode: "enable" }), {}, now), null);
  assert.equal(featureChange(form({ key: "shorts", mode: "off" }), {}, now), null);
  assert.equal(featureChange(form({ ...feature, reason: "x".repeat(500) }), {}, now)?.reason?.length, 500);
  assert.deepEqual(deniedInput(form({})), []);
  const data = form({ deny: "domains.manage" });
  data.append("deny", "media.view");
  assert.deepEqual(deniedInput(data), ["domains.manage", "media.view"]);
  data.append("deny", "account.security");
  assert.equal(deniedInput(data), null);
});

test("gộp override: bật, tắt, mặc định chỉ xóa khóa chọn, giữ mục hợp lệ, bỏ mục hỏng", () => {
  const calculator = { on: false, reason }, raw = { calculator, blog: { on: false } };
  const on = featureChange(form(feature), raw, now);
  assert.deepEqual(on, { featureOverrides: { calculator, shorts: { on: true, reason } }, reason });
  const off = featureChange(form({ ...feature, mode: "off" }), on?.featureOverrides, now);
  assert.deepEqual(off?.featureOverrides.shorts, { on: false, reason });
  assert.deepEqual(featureChange(form({ key: "shorts", mode: "default" }), off?.featureOverrides, now)?.featureOverrides, { calculator });
});

test("xóa override hết hạn không cần lý do, nếu có vẫn kiểm và ghi lý do vào nhật ký", () => {
  const until = "2026-01-01T00:00:00Z";
  const reset = (reason: string) => featureChange(form({ key: "shorts", mode: "default", until: "2026-01-01", reason }),
    { shorts: { on: true, until, reason: "cũ" } }, now);
  const clear = (reason: string) => limitChange(form({ key: "users", add: "0", until: "2026-01-01", reason }),
    { users: { add: 1, until, reason: "cũ" } }, now);
  for (const change of [reset, clear]) {
    assert.ok(change(""));
    assert.equal(change("  Hết hợp đồng  ")?.reason, "Hết hợp đồng");
    assert.equal(change("x".repeat(501)), null);
  }
});

test("mục còn hiệu lực: không hạn, còn hạn; đúng lúc hết hạn và đã qua thì không", () => {
  const at = (ms: number) => ({ until: new Date(now.getTime() + ms).toISOString() });
  assert.equal(liveEntry(undefined, now), undefined);
  for (const entry of [{}, at(1)]) assert.equal(liveEntry(entry, now), entry);
  for (const entry of [at(0), at(-1)]) assert.equal(liveEntry(entry, now), undefined);
});

test("hạn theo ngày Việt Nam: hôm qua, ngày không tồn tại, hôm nay và giữ giờ cũ", () => {
  for (const until of ["2027-01-30", "2027-02-30", "abc"]) {
    assert.equal(featureChange(form({ ...feature, until }), {}, now), null);
    assert.equal(limitChange(form({ ...extra, until }), {}, now), null);
  }
  const until = "2027-01-31", end = "2027-01-31T16:59:59.999Z";
  assert.equal(featureChange(form({ ...feature, until }), {}, now)?.featureOverrides.shorts?.until, end);
  assert.equal(limitChange(form({ ...extra, until }), {}, now)?.limitOverrides.users?.until, end);
  const old = "2027-01-30T23:00:00Z", raw = { shorts: { on: false, until: old, reason } };
  assert.equal(featureChange(form({ ...feature, until }), raw, now)?.featureOverrides.shorts?.until, old);
  assert.equal(featureChange(form({ ...feature, until }), raw, new Date(old)), null);
});

test("giới hạn: cộng số nguyên 1–9999, xóa khi trống hoặc 0", () => {
  for (const add of ["-1", "1.5", "abc", "10000", "1e2"]) assert.equal(limitChange(form({ ...extra, add }), {}, now), null);
  const pages = { add: 1, reason };
  const change = limitChange(form(extra), { pages, domains: {} }, now);
  assert.deepEqual(change, { limitOverrides: { pages, users: { add: 2, reason } }, reason });
  assert.equal(limit({ ...site, ...change }, "users", { now }), 5);
  for (const add of ["", "0"]) assert.deepEqual(limitChange(form({ key: "users", add }), change?.limitOverrides, now)?.limitOverrides, { pages });
  assert.equal(limitChange(form({ ...extra, add: "9999" }), {}, now)?.limitOverrides.users?.add, 9999);
});

test("hiệu lực: tạm ngưng, tắt toàn nền tảng, phụ thuộc và override hết hạn", () => {
  assert.deepEqual(effective(site, "calculator", { now }), { on: true });
  // A missing prerequisite only matters once the feature itself is on.
  assert.deepEqual(effective({ ...site, addons: [] }, "quoteCart", { now }), { on: false });
  assert.deepEqual(effective(site, "quoteCart", { now }), { on: false, note: "Cần bật Danh mục sản phẩm" });
  const cart = (on: boolean, until?: string) => ({ ...site, addons: [], featureOverrides: { quoteCart: { on, reason, ...(until && { until }) } } });
  assert.deepEqual(effective(cart(true), "quoteCart", { now }), { on: false, note: "Cần bật Danh mục sản phẩm" });
  for (const off of [cart(false), cart(true, now.toISOString())]) assert.deepEqual(effective(off, "quoteCart", { now }), { on: false });
  assert.deepEqual(effective(site, "quoteCart", { disabled: ["quoteCart"], now }), { on: false, note: "Tắt toàn nền tảng" });
  assert.deepEqual(effective({ ...site, status: "suspended" }, "quoteCart", { disabled: ["quoteCart"], now }), { on: false, note: "Site tạm ngưng" });
  const featureOverrides = { shorts: { on: true, reason, until: now.toISOString() } };
  assert.deepEqual(effective({ ...site, featureOverrides }, "shorts", { now }), { on: false });
});
