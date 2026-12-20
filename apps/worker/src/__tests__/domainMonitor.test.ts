import assert from "node:assert/strict";
import test from "node:test";
import { checkRoute, inspect, registrationExpiry, monitorDomains, interval } from "../domainMonitor.ts";

const caddy = { provider: "caddy" as const, platform: "solar.test", ip: "192.0.2.1" };
const cf = { provider: "cloudflare" as const, platform: caddy.platform };
const records = { resolve4: async () => [caddy.ip], resolveCname: async () => ["SITES.SOLAR.TEST."] };
const host = "example.com";
const www = "www." + host;
const failure = (code: string) => async (): Promise<string[]> => { throw Object.assign(Error(), { code }); };

test("Caddy rejects a mixed A set and a missing or foreign www CNAME, tolerates transient failure", async () => {
  assert.equal(await checkRoute(host, caddy, records), caddy.ip);
  assert.equal(await checkRoute(host, caddy, { ...records, resolve4: async () => [caddy.ip, "192.0.2.2"] }), false);
  assert.equal(await checkRoute(www, caddy, records), caddy.ip);
  assert.equal(await checkRoute(www, caddy, { ...records, resolveCname: async () => ["evil.test"] }), false);
  for (const code of ["ENOTFOUND", "ENODATA", "ETIMEOUT", "ESERVFAIL"]) {
    assert.equal(await checkRoute(www, caddy, { ...records, resolveCname: failure(code) }),
      ["ENOTFOUND", "ENODATA"].includes(code) ? false : undefined);
  }
});

test("Cloudflare uses trusted platform IP for TLS and checks flattened addresses", async () => {
  assert.equal(await checkRoute(www, cf, records), caddy.ip);
  const flat = { ...records, resolveCname: failure("ENODATA") };
  assert.equal(await checkRoute(host, cf, flat), caddy.ip);
  assert.equal(await checkRoute(host, cf, { ...flat, resolve4: async name => name === host ? ["10.0.0.1"] : [caddy.ip] }), false);
});

const day = 86400000;
test("certificate and registration thresholds are inclusive and independent", async () => {
  for (const offset of [-day * 40, 0, 1]) {
    const result = await inspect(www, caddy, 0, async () => caddy.ip, async (name, ip) => {
      assert.deepEqual([name, ip], [www, caddy.ip]);
      return 14 * day + offset;
    }, async apex => {
      assert.equal(apex, host);
      return 30 * day + offset;
    });
    assert.equal(result.reasons.length, offset <= 0 ? 2 : 0);
    assert.equal(result.dnsWrong, false);
  }
  const broken = await inspect(www, caddy, 0, async () => caddy.ip, async () => { throw Error(); }, async () => undefined);
  assert.equal(broken.reasons.length, 1);
  assert.equal(broken.dnsWrong, false);
});

test("RDAP uses a fixed registry without redirects and skips unavailable or unsupported records", async () => {
  assert.equal(await registrationExpiry(host, async (url, options) => {
    assert.equal(String(url), "https://rdap.verisign.com/com/v1/domain/example.com");
    assert.equal(options?.redirect, "error");
    return Response.json({ events: [{ eventAction: "expiration", eventDate: new Date(day).toISOString() }] });
  }), day);
  assert.equal(await registrationExpiry(host, async () => { throw Error(); }), undefined);
  assert.equal(await registrationExpiry(host, async () => Response.json({})), undefined);
  let calls = 0;
  await registrationExpiry("example.test", async () => { calls++; return Response.json({}); });
  assert.equal(calls, 0);
});

test("DNS drift reaches persistence by the next half-day scan, including after filtered pages", async () => {
  assert.equal(interval, day / 2);
  const rows = [{ id: "id", hostname: host }];
  let recorded = false;
  await monitorDomains({
    scan: async (_, __, cursor) => cursor ? { rows } : { rows: [], after: "page" },
    record: async (row, result, now) => {
      assert.equal(row.hostname, host);
      assert.equal(result.dnsWrong, true);
      assert.match(result.reasons.join(" "), /DNS/);
      assert.equal(now.getTime(), interval);
      recorded = true;
    },
  }, caddy, interval, async name => inspect(name, caddy, interval, async () => false, async () => assert.fail()));
  assert.ok(recorded);
});

test("Apex Proxying accepts only dedicated IPv4 for this host and recovers after DNS correction", async () => {
  const config = { ...cf, apexIps: "example.com=192.0.2.10, example.com=192.0.2.11, other.test=192.0.2.20" };
  let ips = ["192.0.2.20"];
  const dns = { resolveCname: failure("ENODATA"), resolve4: async (name: string) => name === "sites.solar.test" ? [caddy.ip] : ips };
  const route = () => checkRoute(host, config, dns);
  assert.equal(await route(), false);
  ips = ["192.0.2.10", "192.0.2.30"];
  assert.equal(await route(), false);
  ips = ["192.0.2.11", "192.0.2.10"];
  assert.equal(await route(), ips[0]);
  assert.equal(await checkRoute(www, config, dns), false);
  assert.equal(await checkRoute("another.test", config, dns), false);
  const result = await inspect(host, config, 0, route, async (_, ip) => {
    assert.equal(ip, "192.0.2.11");
    return 99 * day;
  }, async () => undefined);
  assert.deepEqual(result, { reasons: [], dnsWrong: false });
});
