import assert from "node:assert/strict";
import test from "node:test";
import { reconcile } from "../cloudflare.ts";

const env = { DOMAIN_PROVIDER: "cloudflare" as const, CLOUDFLARE_ZONE_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "private" };
const row = { postPending: false, beginPost: async () => {}, rejectPost: async () => {}, id: "local", hostname: "www.example.vn", verificationToken: "token", status: "pending" as const, cfHostnameId: null };
const remote = { id: "remote", hostname: row.hostname, status: "active", ssl: { status: "active" } };
const dns = async () => [["to", "ken"]];
const ok = (result: unknown) => Response.json({ success: true, result });

test("Caddy, wrong TXT, disabled apex do not provision", async () => {
  const fail = async (): Promise<Response> => assert.fail("unexpected API");
  await reconcile({ DOMAIN_PROVIDER: "caddy" }, row, fail, dns);
  await reconcile(env, row, fail, async () => [["wrong"]]);
  await reconcile(env, { ...row, hostname: "example.vn" }, fail, dns);
});

test("HTTP DCV, both statuses required, remote deletion stops serving", async () => {
  const calls: string[] = [];
  const created = await reconcile(env, row, async (url, init) => {
    assert.ok(String(url).includes("/custom_hostnames"));
    calls.push(init?.method ?? "GET");
    if (init?.method !== "POST") return ok([]);
    assert.deepEqual(JSON.parse(String(init.body)).ssl, { method: "http", type: "dv" });
    return ok({ ...remote, ssl: { status: "pending_validation" } });
  }, dns);
  assert.deepEqual(calls, ["GET", "POST"]);
  assert.deepEqual(created, { status: "pending", cfHostnameId: remote.id });
  const saved = { ...row, cfHostnameId: remote.id };
  for (const result of [remote, { ...remote, status: "pending" }]) {
    assert.equal((await reconcile(env, saved, async () => ok([result]), dns))?.status, result === remote ? "active" : "pending");
  }
  assert.deepEqual(await reconcile(env, saved, async () => ok([]), dns), { status: "error", cfHostnameId: null });
  await reconcile(env, { ...row, status: "error" }, async () => assert.fail(), dns);
  const removed = await reconcile(env, { ...saved, status: "removed" }, async (url, init) => {
    if (init?.method !== "DELETE") return ok([remote]);
    assert.ok(String(url).endsWith("/remote"));
    return ok({ id: remote.id });
  }, dns);
  assert.equal(removed?.status, "removed");
});

test("API failure, bad response and foreign IDs fail closed, metadata recovers lost POST", async () => {
  for (const run of [async () => new Response(null, { status: 429 }), async () => new Response("bad"),
    async () => { throw new Error(env.CLOUDFLARE_API_TOKEN); }, async () => ok([remote]),
    async () => ok([{ ...remote, hostname: "other.vn" }])]) {
    await assert.rejects(reconcile(env, row, run, dns), (err: Error) => !err.message.includes("private"));
  }
  const recovered = await reconcile(env, row, async () => ok([{ ...remote, custom_metadata: { solar_domain: row.id } }]), dns);
  assert.equal(recovered?.cfHostnameId, remote.id);
});

test("replaced hostname cannot keep serving or delete a foreign ID", async () => {
  const saved = { ...row, cfHostnameId: "old", status: "active" };
  const foreign = async () => ok([remote]);
  assert.deepEqual(await reconcile(env, saved, foreign, dns), { status: "error", cfHostnameId: null });
  await assert.rejects(reconcile(env, { ...saved, status: "removed" }, foreign, dns));
});

test("explicit apex opt-in and local metadata on POST", async () => {
  const hostname = "example.vn";
  const result = await reconcile({ ...env, CLOUDFLARE_APEX_HOSTS: hostname, CLOUDFLARE_METADATA: "true" },
    { ...row, hostname }, async (_, init) => {
      if (init?.method === "GET") return ok([]);
      assert.equal(JSON.parse(String(init?.body)).custom_metadata.solar_domain, row.id);
      return ok({ ...remote, hostname });
    }, dns);
  assert.equal(result?.status, "active");
});

test("timeout → remove → empty list → late metadata → DELETE", async () => {
  let postPending = false;
  const current = { ...row, beginPost: async () => { postPending = true; } };
  await assert.rejects(reconcile(env, current, async (_, init) => {
    if (init?.method === "GET") return ok([]);
    throw new Error("timeout");
  }, dns));
  assert.equal(postPending, true);
  const removed = { ...current, status: "removed", postPending };
  assert.equal(await reconcile(env, removed, async () => ok([]), dns), undefined);
  await assert.rejects(reconcile(env, removed, async () => ok([remote]), dns));
  const calls: string[] = [];
  const result = await reconcile(env, removed, async (_, init) => {
    calls.push(init!.method!);
    return init?.method === "GET" ? ok([{ ...remote, custom_metadata: { solar_domain: row.id } }]) : ok({ id: remote.id });
  }, dns);
  assert.deepEqual(calls, ["GET", "DELETE"]);
  assert.equal(result?.status, "removed");
});

test("Cloudflare cannot clear DNS error before both routing and SSL recover", async () => {
  const failed = { ...row, status: "error", cfHostnameId: remote.id };
  for (const valid of [false, true]) {
    const result = await reconcile(env, failed, async () => ok([remote]), dns, valid);
    assert.equal(result?.status, valid ? "active" : "error");
  }
  const pending = await reconcile(env, failed, async () => ok([{ ...remote, ssl: {} }]), dns, true);
  assert.equal(pending?.status, "error");
});
