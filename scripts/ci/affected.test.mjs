import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workflows = join(root, ".github", "workflows");

function workspacePackages() {
  return ["apps", "packages", "tooling"].flatMap((dir) =>
    existsSync(join(root, dir))
      ? readdirSync(join(root, dir))
          .map((name) => join(root, dir, name, "package.json"))
          .filter(existsSync)
          .map((file) => JSON.parse(readFileSync(file, "utf8")))
      : [],
  );
}

test("PR chỉ sửa packages/core không build package không phụ thuộc core (vd. apps/admin)", () => {
  const pkgs = workspacePackages();
  const deps = (pkg) => Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  // Tập dependents của @solar/core: cùng tập mà `--filter=...[origin/<base>]` chọn khi chỉ packages/core đổi.
  const dependents = new Set(["@solar/core"]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const pkg of pkgs) {
      if (dependents.has(pkg.name) || !deps(pkg).some((d) => dependents.has(d))) continue;
      dependents.add(pkg.name);
      grew = true;
    }
  }
  const unrelated = pkgs.map((p) => p.name).filter((n) => !dependents.has(n) && n !== "@solar/config");
  assert.ok(unrelated.length > 0, "cần ít nhất một package không phụ thuộc core để kiểm");

  const turbo = createRequire(join(root, "package.json")).resolve("turbo/bin/turbo");
  const result = spawnSync(process.execPath, [turbo, "run", "build", "--filter=...@solar/core", "--dry=json"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  const built = new Set(JSON.parse(result.stdout).packages);

  for (const name of dependents) assert.ok(built.has(name), `${name} phải build`);
  for (const name of unrelated) assert.ok(!built.has(name), `${name} không được build`);
});

test("workspace.yml: PR chạy theo package bị ảnh hưởng, có cache Turborepo", () => {
  const yml = readFileSync(join(workflows, "workspace.yml"), "utf8");
  assert.match(yml, /fetch-depth: 0/);
  assert.match(yml, /--filter=\.\.\.\[origin\/\{0\}\]', github\.base_ref/);
  assert.match(yml, /path: \.turbo\/cache/);
  assert.match(yml, /TURBO_TOKEN: \$\{\{ secrets\.TURBO_TOKEN \}\}/);
  assert.match(yml, /TURBO_TEAM: \$\{\{ vars\.TURBO_TEAM \}\}/);
});

test("không còn workflow trigger theo branch template cũ", () => {
  for (const file of readdirSync(workflows)) {
    assert.doesNotMatch(readFileSync(join(workflows, file), "utf8"), /template-\d+|\bminwy\b|yarn/, file);
  }
});

test("workspace.yml: admin chia theo test khi chạy toàn bộ hoặc trọn file, PR lọc theo tên test giữ một job", () => {
  const yml = readFileSync(join(workflows, "workspace.yml"), "utf8");
  const admin = yml.split("\n  admin:\n")[1].split("\n  journey:\n")[0];
  assert.match(admin, /fail-fast: false/);
  assert.ok(admin.includes(`(needs.changes.outputs.full == 'true' || needs.changes.outputs.admin_e2e == 'true' && needs.changes.outputs.admin_grep == '') && '["1/8","2/8","3/8","4/8","5/8","6/8","7/8","8/8"]' || '[""]'`));
  assert.ok(admin.includes('SHARD: ${{ matrix.shard }}'));
  assert.ok(admin.includes('--project=chromium ${SHARD:+--fully-parallel --workers=1 --shard="$SHARD"} $FILES ${GREP:+--grep "$GREP"}'));
  assert.ok(admin.includes('name: admin-browser-evidence-${{ strategy.job-index }}'));
});

test("ngân sách CI: job tối đa 20 phút, push mới trên PR hủy lượt cũ, commit tài liệu không chạy lại CI", () => {
  for (const file of ["workspace", "visual", "images"]) {
    const yml = readFileSync(join(workflows, file + ".yml"), "utf8");
    for (const [, minutes] of yml.matchAll(/timeout-minutes: (\d+)/g)) assert.ok(Number(minutes) <= 20, `${file}: ${minutes} phút`);
    // Nhóm rơi về run_id: push lên base và regression không hủy lẫn nhau.
    assert.ok(yml.includes(`group: ${file}-\${{ github.event.pull_request.number || github.run_id }}\n  cancel-in-progress: true`), file);
  }
  for (const file of ["workspace", "images"]) {
    assert.match(readFileSync(join(workflows, file + ".yml"), "utf8"), /push:\n(?: .*\n)*? +paths-ignore: \['roadmap\/epics\/\*\*'/, file);
  }
});

test("regression sau merge gọi đủ workflow tại cùng commit và chạy cả pages", () => {
  const job = readFileSync(join(workflows, "regression.yml"), "utf8");
  assert.match(job, /roadmap\/story-history.json/);
  for (const file of ["workspace", "visual"]) {
    assert.ok(job.includes(`uses: ./.github/workflows/${file}.yml`));
    const workflow = readFileSync(join(workflows, file + ".yml"), "utf8");
    assert.match(workflow, /workflow_call:/);
    assert.match(workflow, /FULL: .*inputs.periodic/);
    // Không so ảnh màn hình (quyết định người dùng 26/12/2026).
    if (file === "visual") assert.doesNotMatch(workflow, /baseline|--update-snapshots/);
    if (file === "visual") assert.match(workflow, /\n  pages:\n/);
  }
});

test("chỉ chạy khi có mốc mới, kể cả push nhiều story", async () => {
  const { newRegression } = await import("./regression.mjs");
  const old = [{ id: "A", regression: true }];
  const normal = { id: "B", regression: false };
  assert.equal(newRegression(old, [...old, normal]), false);
  assert.equal(newRegression(old, old), false);
  assert.equal(newRegression(old, [...old, { id: "C", regression: true }, normal]), true);
  assert.equal(newRegression([], old), true);
  assert.throws(() => newRegression(old, []));
});
