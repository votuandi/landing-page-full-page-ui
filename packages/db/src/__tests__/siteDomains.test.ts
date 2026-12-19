import assert from "node:assert/strict";
import test from "node:test";
import { normalizeApex, SiteDomainError } from "../siteDomains.ts";

test("normalizes an IDN and rejects invalid or platform hostnames", () => {
  const platform = "solar.vn";
  assert.equal(normalizeApex(" HTTP://WWW.Bücher.de/ ", platform), "xn--bcher-kva.de");
  assert.equal(normalizeApex("https://mysolar.vn.", platform), "mysolar.vn");
  for (const raw of ["", "a", "a.b/c", "a.b:443", "x@a.b", "a.b?c", "a.b#x", "a.b\\x", "%41.b", "a..b", "a-.b", "a\nb.com", "a".repeat(64)+".vn",
    "127.0.0.1", "www.127.0.0.1", "127.1", "[::1]", "a.localhost", "Solar.vn", "www.a.solar.vn", "www.www.a.vn"]) {
    assert.throws(() => normalizeApex(raw, platform), SiteDomainError, raw);
  }
});

test("leaves room for the verification TXT name after normalization", () => {
  const apex = ("a".repeat(63) + ".").repeat(3) + "b".repeat(47);
  assert.equal(("_solar-verify." + apex).length, 253);
  assert.equal(normalizeApex("www." + apex, "solar.vn"), apex);
  assert.throws(() => normalizeApex(apex + "b", "solar.vn"), SiteDomainError);
});
