import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import { get } from "node:https";
import { lookup } from "node:dns/promises";

const { address } = await lookup("edge");
const ca = ["root", "platform"].map(file => readFileSync(`/test/${file}.pem`));
const request = (host, path = "/api/health") => new Promise((resolve, reject) => {
  get({ host: address, servername: host, path, headers: { host }, ca }, res => {
    console.log(host, path, res.statusCode);
    res.resume();
    resolve([res.statusCode, res.headers["x-app"]]);
  }).on("error", reject);
});
if (process.argv[2] === "removed") {
  assert.deepEqual(await request("verified.example.net", "/api/health"), [200, "web"]);
  assert.deepEqual(await request("demo.platform.test", "/"), [200, "web"]);
  assert.deepEqual(await request("verified.example.net", "/"), [404, "web"]);
  process.exit(0);
}
for (const host of ["pending.example.net", "unknown.example.net"]) {
  await assert.rejects(request(host), /alert internal error|handshake failure/i);
  console.log(host, "TLS denied");
}
for (const host of ["verified.example.net", "demo.platform.test"]) {
  const path = "/san-pham?x=1";
  const response = await new Promise((resolve, reject) => {
    httpGet({ host: address, path, headers: { host } }, resolve).on("error", reject);
  });
  response.resume();
  assert.equal(response.statusCode, 308);
  assert.equal(response.headers.location, "https://" + host + path);
}
const start = Date.now();
assert.deepEqual(await request("verified.example.net"), [200, "web"]);
console.log("first TLS (ms)", Date.now() - start);
assert(Date.now() - start <= 30_000);
for (const [host, app] of Object.entries({console: "console", "demo.admin": "admin", "demo.preview": "web", demo: "web"})) {
  assert.deepEqual(await request(host + ".platform.test"), [200, app]);
}
for (const path of ["/domains/allow?domain=verified.example.net", "/api/internal/test", "/sites/test"]) {
  assert.deepEqual(await request("verified.example.net", path), [404, undefined]);
}
const direct = await fetch(`http://${address}/domains/allow?domain=verified.example.net`, { redirect: "manual" });
assert([404, 308].includes(direct.status));
for (const ip of [address, process.argv[2]]) {
  assert(ip);
  await assert.rejects(fetch(`http://${ip}:4000/domains/allow?domain=verified.example.net`, { signal: AbortSignal.timeout(2000) }));
  console.log(ip, "worker:4000 unreachable");
}
await assert.rejects(lookup("worker"));
