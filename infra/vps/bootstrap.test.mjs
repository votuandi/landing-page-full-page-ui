import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("bootstrap generates independent private secrets once, without printing them", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "bootstrap-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  copyFileSync(new URL("bootstrap.sh", import.meta.url), join(cwd, "bootstrap.sh"));
  writeFileSync(join(cwd, ".env.example"), "A=GENERATE\nB=GENERATE\nD=GENERATE_BASE64\nC=fixed\n");
  const run = () => execFileSync("bash", ["bootstrap.sh", "--env-only"], { cwd, encoding: "utf8" });
  const file = join(cwd, ".env");
  const output = run();
  const contents = readFileSync(file, "utf8");
  const [, a, b, d] = contents.match(/^A=([a-f0-9]{64})\nB=([a-f0-9]{64})\nD=(.+)\nC=fixed\n$/);
  assert.notEqual(a, b);
  assert.equal(Buffer.from(d, "base64").length, 32);
  assert.ok(!output.includes(a) && !output.includes(b));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  run();
  assert.equal(readFileSync(file, "utf8"), contents);
});
