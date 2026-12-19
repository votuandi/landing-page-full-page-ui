import assert from "node:assert/strict";
import test from "node:test";
import { memoryStore, totp, hashPassword, createLoginLimiter } from "@solar/auth";
import { consoleAuth } from "../lib/consoleAuth.ts";

test("pending cookie cannot be promoted, expires and is revoked on enrollment", async () => {
  const input = { identifier: "admin@example.org", password: "Test-pass1234", ip: "::1", userAgent: "test" };
  const store = memoryStore({ realm: "platform", accounts: [{ id: "1", name: "Admin", email: input.identifier,
    passwordHash: await hashPassword(input.password), status: "active", totpSecret: null, totpBackupCodes: [],
    totpLastStep: null, mustChangePassword: false, tempPasswordExpiresAt: null }] });
  let now = Date.now();
  const auth = consoleAuth(store, "s".repeat(32), createLoginLimiter(), () => now);
  assert.equal(await auth.login({ ...input, totp: "123456" }), null);
  const first = await auth.login(input);
  assert.ok(first?.pending);
  assert.equal(await auth.requireSession(first.cookie.value, false), null);
  const beforeExpiry = await auth.requireSession(first.cookie.value, true);
  assert.ok(beforeExpiry);
  now += 10 * 60_000;
  await assert.rejects(auth.enroll(beforeExpiry, totp(auth.setupKey(beforeExpiry), now)));
  assert.equal((await store.getAccount("1"))?.totpSecret, null);
  assert.equal(await auth.requireSession(first.cookie.value, true), null);
  const a = await auth.login(input), b = await auth.login(input);
  assert.ok(a?.pending && b?.pending);
  assert.equal(await auth.requireSession(a.cookie.value + "." + "a".repeat(43), false), null);
  const pending = await auth.requireSession(a.cookie.value, true);
  assert.ok(pending);
  const key = auth.setupKey(pending);
  await assert.rejects(auth.enroll(pending, "invalid"));
  const code = totp(key, now);
  const full = await auth.enroll(pending, code);
  assert.equal(await auth.requireSession(a.cookie.value, true), null);
  assert.equal(await auth.requireSession(b.cookie.value, true), null);
  assert.equal((await auth.requireSession(full.value, false))?.accountId, "1");
  assert.equal(await auth.login(input), null);
  assert.equal(await auth.login({ ...input, totp: code }), null);
  now += 30_000;
  const login = await auth.login({ ...input, totp: totp(key, now) });
  assert.ok(login && !login.pending);
  await auth.logout(login.cookie.value);
  assert.equal(await auth.requireSession(login.cookie.value, false), null);
});
