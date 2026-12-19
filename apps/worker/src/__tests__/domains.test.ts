import assert from "node:assert/strict";
import test from "node:test";
import { dnsMatches, due, probeOptions, scanDomains } from "../domains.ts";

test("automatic windows and manual request", () => {
  const hour = 3600000;
  const row = { status: "pending", createdAt: new Date(0), lastCheckedAt: new Date(0), checkRequestedAt: null };
  assert.equal(due(row, 59000), false);
  assert.equal(due(row, 60000), true);
  assert.equal(due({ ...row, lastCheckedAt: new Date(hour - 60000) }, hour), false);
  assert.equal(due({ ...row, lastCheckedAt: new Date(hour) }, 1.5 * hour), true);
  assert.equal(due(row, 73 * hour), false);
  assert.equal(due({ ...row, checkRequestedAt: new Date(1) }, 73 * hour), true);
  assert.equal(due({ ...row, status: "active" }, 60000), false);
});

test("TXT chunks, old tokens and mixed targets", async () => {
  const config = { platform: "solar.vn", ip: "192.0.2.1" };
  const dns = {
    resolveTxt: async (name: string) => { assert.equal(name, "_solar-verify.example.org"); return [["to", "ken"]]; },
    resolve4: async () => [config.ip],
    resolveCname: async () => ["Sites.solar.vn."],
  };
  const row = { hostname: "example.org", verificationToken: "token" };
  assert.ok(await dnsMatches(row, config, dns));
  assert.ok(await dnsMatches({ ...row, hostname: "www.example.org" }, config, dns));
  assert.equal(await dnsMatches({ ...row, verificationToken: "old" }, config, dns), false);
  assert.equal(await dnsMatches(row, config, { ...dns, resolve4: async () => [config.ip, "10.0.0.1"] }), false);
  assert.equal(await dnsMatches(row, config, { ...dns, resolve4: async () => { throw Error("NXDOMAIN"); } }), false);
  assert.equal(await dnsMatches({ ...row, hostname: "www.example.org" }, config, { ...dns, resolveCname: async () => ["sites.solar.vn.evil"] }), false);
  const opts = probeOptions(row.hostname, config.ip);
  assert.equal(opts.hostname, config.ip);
  assert.equal(opts.servername, row.hostname);
  assert.equal(opts.headers.Host, row.hostname);
  assert.equal(opts.rejectUnauthorized, true);
});

test("worker invalidates a miss before probing and only activates after TLS success", async () => {
  const config = { platform: "solar.vn", ip: "192.0.2.1" };
  const now = new Date();
  const row = { id: "id", siteId: "site", tenantId: "tenant", hostname: "example.org", status: "pending" as const, verificationToken: "token",
    sslProvider: "caddy" as const, lastCheckedAt: null, checkRequestedAt: null, createdAt: now, updatedAt: now,
    cfHostnameId: null, verifiedAt: null, isPrimary: false };
  for (const outcome of ["stale", "timeout", "success"]) {
    const events: string[] = [];
    await scanDomains({
      scan: async () => ({ after: undefined, rows: [row, { ...row, hostname: "a.solar.vn" }, { ...row, hostname: "a.localhost" }] }),
      transition: async (snapshot, status) => {
        events.push(status);
        return outcome === "stale" ? null : { ...snapshot, status };
      },
    }, config, host => events.push("invalidate " + host), async () => true, async (host, ip) => {
      events.push(host + " " + ip);
      return outcome === "success";
    });
    const verified = ["verified", "invalidate example.org", "example.org 192.0.2.1"];
    assert.deepEqual(events, outcome === "stale" ? ["verified"] : outcome === "timeout" ? verified : [...verified, "active"]);
  }
});
