import assert from "node:assert/strict";
import test from "node:test";
import { fieldName } from "../app/cau-hinh/copy.ts";

test("E15-S06: lỗi từ server nêu đúng tên trường", () => {
  assert.equal(fieldName("site.defaults", "trialDays"), "Số ngày dùng thử");
  assert.equal(fieldName("email.offers", "zoho.affiliateUrl"), "Zoho Mail, Link đối tác");
  assert.equal(fieldName("ops.alerts", "emails.1"), "Email nhận cảnh báo, mục 2");
  assert.equal(fieldName("features.disabled", ""), "");
});
