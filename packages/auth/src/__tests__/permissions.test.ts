import assert from "node:assert/strict";
import test from "node:test";
import { deniedPermissions, denyPermissions, effectivePermissions, PERMISSIONS, PERMISSION_AREAS, PERMISSION_GROUPS, PERMISSION_LABELS, ROLE_PERMISSIONS } from "../permissions.ts";

test("khu vực CMS phân hoạch đủ mỗi quyền đúng một lần", () => {
  assert.deepEqual(PERMISSION_AREAS.flatMap(area => area.permissions).sort(), [...PERMISSIONS].sort());
  assert.deepEqual(PERMISSION_AREAS.find(area => area.label === "Bảo mật tài khoản")?.permissions, PERMISSION_GROUPS["account.security"]);
});

test("deny mọi vai trò kể cả ghost, chỉ trừ quyền đã chọn", () => {
  for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
    for (const kind of ["user", "ghost"] as const) {
      const input = { role, kind, audience: "admin" as const };
      const before = effectivePermissions(input);
      const policy = denyPermissions({ allow: ["users.manage"] }, ["media.view"]);
      assert.deepEqual([...effectivePermissions({ ...input, policy })], [...before].filter(p => p !== "media.view"));
    }
  }
});

test("round-trip: mở nhóm, giữ khóa và tên lạ, ghi deny theo thứ tự chuẩn", () => {
  const policy = { future: { flag: true }, deny: ["account.security", "future.read", "media.view", "media.view"] };
  const denied = deniedPermissions(policy);
  assert.deepEqual(denied, new Set([...PERMISSION_GROUPS["account.security"], "media.view"]));
  const saved = denyPermissions(policy, denied);
  assert.deepEqual(saved, { future: policy.future, deny: ["future.read", "media.view", ...PERMISSION_GROUPS["account.security"]] });
  const owner = { role: "owner", audience: "admin" } as const;
  assert.deepEqual(effectivePermissions({ ...owner, policy: saved }), effectivePermissions({ ...owner, policy }));
  assert.deepEqual(denyPermissions(policy, []), { future: policy.future, deny: ["future.read"] });
  // Nothing denied writes no key, so saving an untouched form is not a change.
  for (const empty of ["invalid", {}, { deny: ["media.view"] }]) assert.deepEqual(denyPermissions(empty, []), {});
});

test("site.backup is owner-only", () => {
  for (const role of ["owner", "admin", "editor", "staff", "viewer", "client"] as const) {
    assert.equal(effectivePermissions({ role, audience: "admin" }).has("site.backup"), role === "owner");
    assert.equal(effectivePermissions({ role, audience: "storefront" }).has("site.backup"), false);
  }
  assert.equal(effectivePermissions({ role: "viewer", kind: "ghost", audience: "admin" }).has("site.backup"), true);
  assert.equal(effectivePermissions({ role: "owner", audience: "admin", policy: { deny: ["site.backup"] } }).has("site.backup"), false);
});

test("roles are explicit, client has no admin permissions and storefront is isolated", () => {
  assert.equal(Object.keys(PERMISSION_LABELS).length, PERMISSIONS.length);
  assert.equal(effectivePermissions({ role: "client", audience: "admin" }).size, 0);
  assert.equal(ROLE_PERMISSIONS.admin.includes("users.transferOwner"), false);
  assert.equal(ROLE_PERMISSIONS.editor.includes("leads.manage"), false);
  for (const role of ["owner", "admin", "editor", "staff", "viewer", "client"] as const) {
    assert.deepEqual([...effectivePermissions({ role, audience: "storefront" })], ["storefront.account", "storefront.cart", "storefront.booking"]);
  }
});
test("ghost cannot change security; policy deny can only subtract, including groups", () => {
  const ghost = effectivePermissions({ role: "viewer", audience: "admin", kind: "ghost" });
  for (const permission of PERMISSION_GROUPS["account.security"]) assert.equal(ghost.has(permission), false);
  assert.equal(ghost.has("pages.edit"), true);
  const denied = effectivePermissions({ role: "owner", audience: "admin", policy: { deny: ["account.security", "pages.publish", "unknown"], allow: ["unknown"] } });
  assert.equal(denied.has("pages.publish"), false);
  assert.equal(denied.has("account.password"), false);
  assert.equal(denied.has("pages.edit"), true);
  assert.equal(effectivePermissions({ role: "viewer", audience: "admin", policy: { allow: ["users.manage"] } }).has("users.manage"), false);
});
