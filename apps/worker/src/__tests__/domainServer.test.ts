import assert from "node:assert/strict";
import test from "node:test";
import { startDomainServer } from "../domainServer.ts";

test("ask rejects invalid input, bounds negative cache and never grants stale access", async t => {
  let calls = 0, allow = false, now = 0;
  const server = await startDomainServer(async host => {
    calls++;
    if (host !== "example.org") throw new Error("DB unavailable");
    return allow;
  }, "solar.vn", 0, () => now);
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const ask = async (domain = "example.org", method = "GET") =>
    (await fetch(`http://127.0.0.1:${address.port}/domains/allow?domain=${domain}`, { method })).status;
  for (const host of ["", "127.0.0.1", "*.vn", "solar.vn", "a.solar.vn", "www.localhost", "a.vn:80", "a.vn&domain=b.vn", "bad..vn", "demo.vn%00"]) {
    assert.equal(await ask(host), 404);
  }
  assert.equal(await ask(undefined, "POST"), 404);
  assert.equal(calls, 0);
  assert.equal(await ask("db.vn"), 404);
  assert.equal(await ask(), 404);
  allow = true;
  now = 59999;
  assert.equal(await ask(), 404);
  assert.equal(calls, 2);
  now++;
  assert.equal(await ask(), 200);
  allow = false;
  assert.equal(await ask(), 404);
  allow = true;
  server.invalidate("example.org");
  assert.equal(await ask(), 200);
});
