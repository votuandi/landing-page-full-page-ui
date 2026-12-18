import assert from "node:assert/strict";
import test from "node:test";
import { allowed, clientIp, validHost } from "../lib/access.ts";
import { healthResponse } from "../lib/health.ts";

test("host console only, CIDR IPv4 + IPv6 fail closed including malformed ranges", () => {
  assert.ok(validHost("console.localhost:3002", "localhost"));
  assert.ok(!validHost("a.console.localhost", "localhost"));
  const ranges = "192.0.2.0/24, 2001:db8::/32";
  assert.ok(allowed("192.0.2.255", ranges));
  assert.ok(allowed("2001:db8::1", ranges));
  assert.ok(allowed("", undefined));
  assert.ok(!allowed("", ranges));
  assert.ok(!allowed(clientIp(new Headers({"x-forwarded-for":"192.0.2.1,192.0.3.0"})), ranges));
  for (const bad of ["invalid", "a/2", "10.1.1.1/33", "192.0.2.1/0x1", "::/129", "127.0.0.1/"]) {
    assert.ok(!allowed("192.0.2.1", ranges + "," + bad));
  }
});
test("health reports only resource status", async () => {
  const ok = async () => 1;
  const fail = async () => { throw Error("secret"); };
  for (const checks of [{ db: fail, redis: ok }, { db: ok, redis: fail }]) {
    const response = await healthResponse(checks);
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /secret/);
  }
});

test("only the container's loopback host can probe health", async () => {
  const { GET } = await import("../app/api/health/route.ts");
  const response = await GET(new Request("https://console.example.org/api/health", { headers: { host: "console.example.org" } }));
  assert.equal(response.status, 403);
});
