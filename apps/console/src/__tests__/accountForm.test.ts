import assert from "node:assert/strict";
import test from "node:test";
import { checkPasswordPolicy } from "@solar/auth";
import { accountInput, cmsOrigin, temporaryPassword } from "../lib/accountForm.ts";

const form = (data: Record<string, string>) => { const value = new FormData(); for (const key in data) value.set(key, data[key]!); return value; };
const valid = { name: "  Nguyễn An ", identifier: " Owner@Demo.VN ", role: "owner" };

test("kiểm form tạo tài khoản: chuẩn hóa email và số điện thoại", () => {
  assert.deepEqual(accountInput(form(valid)), { name: "Nguyễn An", role: "owner", loginId: { kind: "email", value: "owner@demo.vn" } });
  assert.deepEqual(accountInput(form({ ...valid, identifier: "+84 901 234 567", role: "admin" }))?.loginId, { kind: "phone", value: "0901234567" });
  assert.ok(accountInput(form({ ...valid, name: "a".repeat(100) })));
});

test("kiểm form tạo tài khoản: từ chối dữ liệu sai", () => {
  for (const change of [{ name: " " }, { name: "a".repeat(101) }, { identifier: "" }, { identifier: "a@b" }, { identifier: "chu_site" }, { identifier: "0123" },
    { identifier: "a".repeat(300) + "@demo.vn" }, { role: "editor" }, { role: "client" }, { role: "" }]) assert.equal(accountInput(form({ ...valid, ...change })), null, JSON.stringify(change));
  assert.equal(accountInput(new FormData()), null);
});

test("mật khẩu tạm 16 ký tự ngẫu nhiên, không có ký tự dễ nhầm, đạt chính sách", () => {
  const all = new Set(Array.from({ length: 200 }, temporaryPassword));
  assert.equal(all.size, 200);
  for (const value of all) { assert.match(value, /^[a-km-np-z2-9]{16}$/); assert.ok(checkPasswordPolicy(value).ok); }
  assert.equal(new Set([...all].join("")).size, 32);
});

test("địa chỉ CMS: production dùng HTTPS không cổng, dev dùng cổng của admin", () => {
  assert.equal(cmsOrigin("solar.vn", { production: true, port: "3001" })("abc"), "https://abc.admin.solar.vn");
  assert.equal(cmsOrigin("solar.localhost", { production: false, port: "3001" })("abc"), "http://abc.admin.solar.localhost:3001");
  assert.equal(cmsOrigin("solar.localhost", { production: false, port: "" })("abc"), "http://abc.admin.solar.localhost");
});
