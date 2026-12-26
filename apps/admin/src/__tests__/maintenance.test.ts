import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { effectivePermissions, type Session } from "@solar/auth";
import { createAction, createRoute, type ActionContext } from "../lib/action.ts";

const owner: Session = { id: "s", tenantId: "a", realm: "site", audience: "admin", role: "owner", kind: "user", mustChangePassword: false,
  expiresAt: new Date(), permissions: effectivePermissions({ role: "owner", audience: "admin" }) };
const maintenance = "Đang nâng cấp tới 22 giờ.";
const load = (patch: Partial<ActionContext> = {}) => async () => ({ tenantId: "a", slug: "a", session: owner, maintenance, ...patch });
const empty = z.object({});

test("AC2: action ghi trả 503 kèm thông báo tiếng Việt và không chạy handler; tắt bảo trì thì chạy lại", async () => {
  let ran = 0;
  const handler = async () => { ran++; return { ok: true }; };
  for (const permission of ["content.edit", "session", "account.password", "public"] as const) {
    assert.deepEqual(await createAction(load())(permission, empty, handler)({}, new FormData()), { ok: false, status: 503, error: maintenance }, permission);
  }
  // A super admin's support session is not exempt either.
  assert.equal((await createAction(load({ session: { ...owner, kind: "ghost" } }))("content.edit", empty, handler)({}, new FormData())).status, 503);
  assert.equal(ran, 0);
  assert.deepEqual(await createAction(load({ maintenance: undefined }))("content.edit", empty, handler)({}, new FormData()), { ok: true });
  assert.equal(ran, 1);
});

test("bảo trì không che lỗi đăng nhập và quyền: 401, 403 trước 503", async () => {
  const run = (patch: Partial<ActionContext>) => createAction(load(patch))("content.edit", empty, async () => assert.fail("không được chạy"))({}, new FormData());
  assert.equal((await run({ session: null })).status, 401);
  assert.equal((await run({ session: { ...owner, permissions: new Set() } })).status, 403);
  assert.equal((await run({ session: { ...owner, tenantId: "b" } })).status, 401);
});

test("action được miễn trừ vẫn chạy và vẫn kiểm quyền", async () => {
  const make = (patch: Partial<ActionContext> = {}) => createAction(load(patch))("pages.view", empty, async () => ({ ok: true }), { duringMaintenance: true });
  assert.equal(make().duringMaintenance, true);
  assert.equal(createAction(load())("pages.view", empty, async () => ({ ok: true })).duringMaintenance, false);
  assert.deepEqual(await make()({}, new FormData()), { ok: true });
  assert.equal((await make({ session: null })({}, new FormData())).status, 401);
});

test("AC2: route ghi trả HTTP 503, route đọc vẫn 200, khác origin vẫn 403", async () => {
  let ran = 0;
  const route = createRoute(load())("media.manage", async () => { ran++; return Response.json({ ok: true }); });
  const call = (method: string, origin = "http://a.admin.solar.localhost") => route(new Request("http://a.admin.solar.localhost/api/x", { method,
    headers: { host: "a.admin.solar.localhost", origin } }));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const response = await call(method);
    assert.equal(response.status, 503, method);
    assert.deepEqual(await response.json(), { error: maintenance });
    assert.equal((await call(method, "http://evil.test")).status, 403);
  }
  assert.equal(ran, 0);
  for (const method of ["GET", "HEAD"]) assert.equal((await call(method)).status, 200);
  assert.equal(ran, 2);
});
