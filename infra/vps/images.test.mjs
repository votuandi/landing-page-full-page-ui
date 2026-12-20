import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL(".", import.meta.url));
test("migration requires owner and platform credentials before touching DB", () => {
  for (const key of ["PLATFORM_DATABASE_URL", "MIGRATION_DATABASE_URL"]) {
    const result = spawnSync("sh", ["worker.sh", "migrate"], { cwd, env: { [key]: "secret-do-not-print" }, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(key === "PLATFORM_DATABASE_URL" ? "MIGRATION_DATABASE_URL" : "PLATFORM_DATABASE_URL"));
    assert.doesNotMatch(result.stderr, /secret-do-not-print/);
  }
});

test("demo refuses missing domain or invalid scale before connecting", () => {
  for (const [domain, count] of [["", "1"], ["bad/path", "1"], ["solar.test", "0"], ["solar.test", "201"], ["solar.test", "1.5"]]) {
    const result = spawnSync(process.execPath, ["demo.mjs"], { cwd, env: { PLATFORM_DOMAIN: domain, DEMO_COUNT: count }, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /PLATFORM_DOMAIN|DEMO_COUNT/);
  }
});

test("Images workflow builds VPS images and publishes by SHA only on base", async () => {
  const { readFileSync } = await import("node:fs");
  const workflow = readFileSync(new URL("../../.github/workflows/images.yml", import.meta.url), "utf8");
  for (const app of ["worker", "caddy"]) {
    assert.ok(workflow.includes(`infra/vps/Dockerfile.${app}`));
  }
  assert.match(workflow, /Push GHCR commit SHA\s+if: github.event_name != 'pull_request' && github.ref == 'refs\/heads\/mono-repo-multi-tenent'/);
  assert.ok(workflow.includes('docker push "ghcr.io/$IMAGE_NAME:$GITHUB_SHA"'));
});
