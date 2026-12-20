import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const sha = "a".repeat(40);
function deploy(t, fail = "", tag = sha, settings = "LOCAL_TLS=1\nADMIN_SESSION_SECRET=a\nCONSOLE_SESSION_SECRET=b") {
  const dir = mkdtempSync(join(tmpdir(), "vps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(join(import.meta.dirname, "deploy.sh"), join(dir, "deploy.sh"));
  writeFileSync(join(dir, "docker"), `#!/bin/bash
echo "$*" >> "$LOG"
if [[ -n $FAIL && $* == *"$FAIL"* ]]; then exit 1; fi
case "$*" in
  'compose config --environment') echo LOCAL_IMAGES=0; echo "$SETTINGS" ;;
  'compose ps -q '*) echo "container" ;;
  'inspect '*) echo healthy ;;
esac`, { mode: 0o700 });
  const log = join(dir, "log");
  writeFileSync(log, "");
  const result = spawnSync("bash", ["deploy.sh", tag], {
    cwd: dir, env: { SETTINGS: settings, PATH: dir + ":" + process.env.PATH, LOG: log, FAIL: fail },
  });
  return { code: result.status, trace: readFileSync(log, "utf8") };
}

test("SHA sai bị từ chối trước Docker", t => {
  const { code, trace } = deploy(t, "", "latest");
  assert.notEqual(code, 0);
  assert.equal(trace, "");
});
test("kéo trước migrate, rút từng web và chờ web mới trước lần rút kế", t => {
  const { code, trace } = deploy(t);
  assert.equal(code, 0);
  assert.match(trace, /pull .*run --rm --no-deps migrate.*WEB_UPSTREAMS=web2:3000 .*--wait .*web1\n.*WEB_UPSTREAMS=web1:3000 .*--wait .*web2\n.*WEB_UPSTREAMS=web1:3000 web2:3000 /s);
  assert.doesNotMatch(trace, /up .*caddy|up .*web1 web2/);
});
for (const fail of ["config -q", "pull ", "run --rm --no-deps migrate", "exec -T -e WEB_UPSTREAMS=web2:3000", "--wait-timeout 120 web1"]) {
  test("dừng khi lỗi " + fail, t => {
    const { code, trace } = deploy(t, fail);
    assert.notEqual(code, 0);
    assert.ok(trace.includes(fail));
    assert.doesNotMatch(trace, /up .*web2/);
    if (!fail.includes("web1")) assert.doesNotMatch(trace, /up .*web1/);
  });
}
test("không dùng secret mẫu, token DNS trống hoặc chung secret hai realm", t => {
  for (const settings of [
    "LOCAL_TLS=1\nOWNER_PASSWORD=GENERATE",
    "LOCAL_TLS=0\nADMIN_SESSION_SECRET=a\nCONSOLE_SESSION_SECRET=b\nCLOUDFLARE_API_TOKEN=",
    "LOCAL_TLS=1\nADMIN_SESSION_SECRET=test\nCONSOLE_SESSION_SECRET=test",
  ]) {
    const { code, trace } = deploy(t, "", sha, settings);
    assert.notEqual(code, 0);
    assert.doesNotMatch(trace, /pull |up /);
  }
});
test("khóa trước khi deploy chồng", t => {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(join(import.meta.dirname, "deploy.sh"), join(dir, "deploy.sh"));
  const result = spawnSync("flock", [".", "bash", "deploy.sh", sha], { cwd: dir, encoding: "utf8" });
  assert.match(result.stderr, /Deploy đang chạy/);
});
