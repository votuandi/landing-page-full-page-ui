import assert from "node:assert/strict";
import test from "node:test";
import { startDomainServer } from "../domainServer.ts";
import { dnsMatches, due, probeOptions, startDomainChecks } from "../domains.ts";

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

const config = { platform: "solar.vn", ip: "192.0.2.1" };
const now = new Date();
const row = { id: "id", siteId: "site", tenantId: "tenant", hostname: "example.org", status: "pending" as const, verificationToken: "token",
    sslProvider: "caddy" as const, lastCheckedAt: null, checkRequestedAt: null, redirectUntil: null, createdAt: now, updatedAt: now, statusSince: now,
    cfHostnameId: null, verifiedAt: null, isPrimary: false };
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("DNS change during a 5s handshake returns to pending and retries at second 60", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: now.getTime() });
  const states: string[] = [];
  const checks: number[] = [];
  let lastCheckedAt: Date | null = null;
  const cron = startDomainChecks({
    scan: async () => ({ after: undefined, rows: [{ ...row, lastCheckedAt }] }),
    transition: async (snapshot, status, checkedAt = new Date()) => {
      states.push(status);
      lastCheckedAt = checkedAt;
      return { ...snapshot, status, lastCheckedAt };
    },
  }, config, () => {}, async () => {
    checks.push(Date.now() - now.getTime());
    return checks.length === 1;
  }, async () => {
    await new Promise(resolve => setTimeout(resolve, 5000));
    return true;
  });
  try {
    await flush();
    t.mock.timers.tick(5000); await flush();
    assert.deepEqual(states, ["verified", "pending"]);
    t.mock.timers.tick(55000); await flush();
    assert.deepEqual(checks, [0, 5000, 60000]);
  } finally { await cron.stop(); }
});

test("slow probes do not delay pending DNS checks, scans never overlap and stop clears queued probes", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: now.getTime() });
  const probes = Array.from({ length: 10 }, (_, i) => ({ ...row, id: String(i), hostname: i + ".example.org" }));
  let scans = 0, checks = 0, started = 0, release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  let lastCheckedAt: Date | null = null;
  const cron = startDomainChecks({
    scan: async () => {
      scans++;
      if (scans === 1) await new Promise(resolve => setTimeout(resolve, 1000));
      if (scans === 3) await slow;
      return { after: undefined, rows: [{ ...row, lastCheckedAt }, ...(scans === 1 ? probes : [])] };
    },
    transition: async (snapshot, status, checkedAt = new Date()) => {
      if (snapshot.id === row.id) lastCheckedAt = checkedAt;
      return { ...snapshot, status };
    },
  }, config, () => {}, async ({ hostname }) => {
    if (hostname === row.hostname) { checks++; return false; }
    return true;
  }, async () => { started++; await slow; return false; });
  try {
    await flush();
    t.mock.timers.tick(1000); await flush();
    assert.equal(checks, 1);
    assert.equal(started, 5);
    t.mock.timers.tick(59000); await flush();
    assert.equal(scans, 2);
    assert.equal(checks, 2);
    t.mock.timers.tick(60000); await flush();
    t.mock.timers.tick(60000); await flush();
    assert.equal(scans, 3);
  } finally {
    const stopping = cron.stop();
    release();
    await stopping;
  }
  assert.equal(started, 5);
});

test("ask clears a cached denial as soon as DNS verifies, even with all TLS slots busy", async t => {
  const busy = Array.from({ length: 5 }, (_, i) => ({ ...row, id: String(i), hostname: i + ".example.org" }));
  let verified = false;
  const server = await startDomainServer(async host => host === row.hostname && verified, config.platform, 0, () => 0);
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const ask = async () => (await fetch(`http://127.0.0.1:${address.port}/domains/allow?domain=${row.hostname}`)).status;
  assert.equal(await ask(), 404);
  const probing: string[] = [];
  const cron = startDomainChecks({
    scan: async () => ({ rows: [...busy, row], after: undefined }),
    transition: async (snapshot, status) => {
      if (snapshot.id === row.id) verified = status === "verified";
      return { ...snapshot, status };
    },
  }, config, server.invalidate, async () => true, async (host, _, signal) => {
    probing.push(host);
    return new Promise<boolean>(resolve => signal.addEventListener("abort", () => resolve(false)));
  });
  try {
    await flush();
    assert.equal(verified, true);
    assert.deepEqual(probing, busy.map(item => item.hostname));
    assert.equal(await ask(), 200);
  } finally { await cron.stop(); }
});

test("queued probes use freed slots and stop aborts and waits for in-flight probes", async () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ ...row, id: String(i), hostname: i + ".example.org" }));
  let started = 0, aborted = 0, release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  const cron = startDomainChecks({
    scan: async () => ({ after: undefined, rows }),
    transition: async (snapshot, status) => ({ ...snapshot, status }),
  }, config, () => {}, async () => true, async (_, __, signal) => {
    if (++started <= 2) return false;
    signal.addEventListener("abort", () => { aborted++; });
    await slow;
    return false;
  });
  await flush();
  let stopped = false;
  const stopping = cron.stop().then(() => { stopped = true; });
  await flush();
  assert.equal(started, 7);
  assert.equal(aborted, 5);
  assert.equal(stopped, false);
  release();
  await stopping;
});

test("worker invalidates a miss before probing and only activates after TLS success", async () => {
  for (const outcome of ["stale", "timeout", "success"]) {
    const events: string[] = [];
    const cron = startDomainChecks({
      scan: async () => ({ after: undefined, rows: [row, { ...row, hostname: "a.solar.vn" }, { ...row, hostname: "a.localhost" }] }),
      transition: async (snapshot, status) => {
        events.push(status);
        return outcome === "stale" ? null : { ...snapshot, status };
      },
    }, config, host => events.push("invalidate " + host), async () => true, async (host, ip) => {
      events.push(host + " " + ip);
      return outcome === "success";
    });
    await flush();
    await cron.stop();
    const verified = ["verified", "invalidate example.org", "example.org 192.0.2.1"];
    assert.deepEqual(events, outcome === "stale" ? ["verified"] : outcome === "timeout" ? verified : [...verified, "active"]);
  }
});
