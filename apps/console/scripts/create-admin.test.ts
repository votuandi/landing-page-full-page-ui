import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("bootstrap rejects password in argv and weak stdin without exposing either", () => {
  const secret = "private";
  for (const args of [[secret], []]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/create-admin.ts", "a@demo.vn", "Ops", ...args],
      { encoding: "utf8", input: secret + "\n", env: { ...process.env, PLATFORM_DATABASE_URL: "" } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, args.length ? /Cách dùng/ : /ít nhất 10/);
    assert.ok(!(result.stderr + result.stdout).includes(secret));
  }
});
