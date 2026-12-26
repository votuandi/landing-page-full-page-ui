import assert from "node:assert/strict";
import test from "node:test";
import { bytes, dayRange, expiryDate, pageHref, planChanges, publicUrl, text, vnDay } from "../lib/siteForm.ts";

const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) for (const item of [value].flat()) data.append(key, item);
  return data;
};
const tenant = { planId: "basic", addons: ["shorts"], planExpiresAt: new Date("2040-01-15T03:00:00Z") };

test("form gói round-trip: không đổi gì thì không có thay đổi, kể cả giờ của ngày hết hạn", () => {
  const same = { planId: "basic", addons: ["shorts"], planExpiresAt: vnDay(tenant.planExpiresAt) };
  assert.deepEqual(planChanges(form(same), tenant), { addons: ["shorts"] });
  assert.deepEqual(planChanges(form({ ...same, planExpiresAt: "" }), { ...tenant, planExpiresAt: null }), { addons: ["shorts"] });
  assert.deepEqual(planChanges(form({ ...same, planExpiresAt: "" }), tenant), { addons: ["shorts"], planExpiresAt: null });
  assert.deepEqual(planChanges(form({ planId: "pro", planExpiresAt: "2041-02-28" }), tenant),
    { planId: "pro", addons: [], planExpiresAt: new Date("2041-02-28T16:59:59.999Z") });
});

test("form gói từ chối gói, addon và ngày không hợp lệ", () => {
  const cases: Record<string, string>[] = [{ planId: "gold" }, { addons: "toString" }, { planExpiresAt: "2041-02-30" }, { planExpiresAt: "x" }, { planExpiresAt: "99999-01-01" }];
  for (const wrong of cases) {
    assert.equal(planChanges(form({ planId: "basic", planExpiresAt: "", ...wrong }), tenant), null, JSON.stringify(wrong));
  }
});

test("ngày theo giờ Việt Nam", () => {
  assert.equal(vnDay(new Date("2026-12-31T17:00:00Z")), "2027-01-01");
  assert.equal(vnDay(null), "");
  assert.equal(vnDay(expiryDate("2028-02-29")!), "2028-02-29");
  assert.deepEqual(dayRange("2026-12-01", "2026-12-01"), { from: new Date("2026-11-30T17:00:00Z"), before: new Date("2026-12-01T17:00:00Z") });
  assert.deepEqual(dayRange("sai", undefined), { from: undefined, before: undefined });
});

test("query: chỉ nhận chuỗi, cắt dài; link trang giữ bộ lọc", () => {
  assert.equal(text(["a", "b"]), "");
  assert.equal(text(undefined), "");
  assert.equal(text(" a ".padEnd(500, "x")).length, 200);
  assert.equal(pageHref("/site", { q: "a&b", plan: "pro", status: "" }, { page: 2 }), "/site?q=a%26b&plan=pro&page=2");
  assert.equal(pageHref("/site", {}, {}), "/site");
});

test("publicUrl và dung lượng", () => {
  assert.equal(publicUrl("a.vn", { production: true, port: "3000" }), "https://a.vn");
  assert.equal(publicUrl("a.localhost", { production: false, port: "3000" }), "http://a.localhost:3000");
  assert.equal(publicUrl("a.localhost", { production: false }), "http://a.localhost");
  assert.deepEqual([bytes(0), bytes(15_000), bytes(4_000_000_000)], ["0 MB", "0,01 MB", "3,73 GB"]);
});
