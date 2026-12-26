import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const source = fileURLToPath(new URL("./", import.meta.url));
/** Chép script agent (và bảng checks-map run.mjs import) vào repo giả. */
function copyScripts(root) {
  const scripts = join(root, "scripts", "agents"), ci = join(root, "scripts", "ci");
  for (const dir of [scripts, ci]) mkdirSync(dir, { recursive: true });
  for (const file of ["run.mjs", "story.mjs"]) copyFileSync(join(source, file), join(scripts, file));
  copyFileSync(join(source, "..", "ci", "checks-map.mjs"), join(ci, "checks-map.mjs"));
}
for (const [policy, reviewPolicy, author, reviewer, conflict] of [
  ["swap", "codex", "codex", "claude", false],
  ["allow", "codex", "codex", "codex", true],
  ["swap", "codex", "claude", "codex", false],
  ["swap", "claude", "codex", "claude", false],
  ["allow", "claude", "claude", "claude", true],
  ["swap", "claude", "claude", "codex", false],
]) {
  test(`${reviewPolicy}/${policy}: ${author} → ${reviewer}, title/body CLI`, () => {
    const root = mkdtempSync(join(tmpdir(), "solar-workflow-"));
    try {
      const scripts = join(root, "scripts", "agents");
      const epics = join(root, "roadmap", "epics");
      const runDir = join(root, ".agent-runs", "E0-S05");
      for (const dir of [scripts, epics, runDir]) mkdirSync(dir, { recursive: true });
      copyScripts(root);
      const routing = JSON.parse(readFileSync(join(source, "routing.json"), "utf8"));
      routing.selfReview = policy;
      routing.reviewPolicy = reviewPolicy;
      routing.authorOverride = { "E0-S05": author };
      writeFileSync(join(scripts, "routing.json"), JSON.stringify(routing));
      writeFileSync(join(epics, "E00-fixture.md"), `### E0-S05 · ${"Tiêu đề `dài` ".repeat(30)}\n- [ ] AC\n- Agent: Claude · Cỡ: S\n`);
      writeFileSync(join(runDir, "codex-report.md"), "## AC → bằng chứng\n\nBằng chứng fixture\n\n## Lệch so với plan\n\nKhông\n");
      const env = { ...process.env };
      delete env.ROUTING_FILE;
      const cli = (file, ...args) => {
        const result = spawnSync(process.execPath, [join(scripts, file), ...args], { cwd: root, env, encoding: "utf8" });
        assert.equal(result.status, 0, result.stderr);
        return JSON.parse(result.stdout);
      };
      const info = cli("story.mjs", "info", "E0-S05");
      assert.equal(info.author, author);
      assert.equal(info.reviewer, reviewer);
      assert.equal(info.selfReviewConflict, conflict);
      const result = cli("run.mjs", "pr-body", "E0-S05");
      assert.equal(result.title.length, 90);
      assert.match(result.title, /^chore: \[E0-S05\]/);
      assert.equal(result.title.includes("`"), false);
      const body = readFileSync(join(root, result.bodyFile), "utf8");
      assert.ok(body.includes(`Người viết: ${author} · Reviewer: ${reviewer}`));
      assert.equal(body.includes("Reviewer cùng loại agent"), conflict);
      for (const text of ["Bằng chứng fixture", "Mọi AC đạt", "typecheck · lint · test", "regression", "lint:tokens", "e2e", "SHA cuối", "P0/P1", "Tài liệu/roadmap", "tenantId", "Dependency"]) assert.ok(body.includes(text), text);
      assert.equal(body.includes("- [x]"), false, "Chưa verify/review: không tick DoD");
      // Verify xanh vẫn không chứng minh reviewer đã thực hiện review.
      writeFileSync(join(runDir, "verify.json"), JSON.stringify({ ok: true, checks: [], ac: "1/1", commits: 1, changedFiles: 2 }));
      cli("run.mjs", "pr-body", "E0-S05");
      assert.match(readFileSync(join(root, result.bodyFile), "utf8"), /- \[ \] Review theo policy/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("skills: S.skills theo loại story, run.mjs skills đối chiếu log Codex với report", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-skills-"));
  try {
    const scripts = join(root, "scripts", "agents");
    const epics = join(root, "roadmap", "epics");
    const runDir = join(root, ".agent-runs", "E0-S05");
    for (const dir of [scripts, epics, runDir]) mkdirSync(dir, { recursive: true });
    copyScripts(root);
    const routing = JSON.parse(readFileSync(join(source, "routing.json"), "utf8"));
    routing.authorOverride = {};
    routing.split = ["E0-S05"];
    routing.claudeFull = [];
    writeFileSync(join(scripts, "routing.json"), JSON.stringify(routing));
    writeFileSync(join(epics, "E00-fixture.md"), "### E0-S05 · Fixture\n- [ ] AC\n- Agent: Codex · Cỡ: S\n");
    const cli = (file, ...args) => {
      const result = spawnSync(process.execPath, [join(scripts, file), ...args], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const info = cli("story.mjs", "info", "E0-S05");
    assert.equal(info.kind, "ui");
    for (const skill of ["ponytail", "verification-before-completion", "codegraph", "vercel-react-best-practices"]) {
      assert.ok(info.skills.exec.includes(skill), skill);
    }
    assert.ok(info.skills.selfReview.includes("ponytail-review"));
    assert.ok(info.skills.fix.includes("receiving-code-review"));
    assert.ok(info.skills.review.includes("web-design-guidelines"));
    assert.equal(typeof info.skills.whenRelevant["playwright-cli"], "string");

    writeFileSync(join(runDir, "codex-report.md"), "## Skill đã dùng\n\nponytail, codegraph, graphify\n");
    // Chỉ dòng lệnh (ngay sau dòng "exec") được tính; chữ trong tài liệu Codex in ra thì không.
    // Đường dẫn Windows và POSIX đều nhận; codegraph là CLI nên đếm khi lệnh được chạy.
    writeFileSync(join(runDir, "codex-exec.log"), [
      "exec", "pwsh -Command 'Get-Content .agents/skills/ponytail/SKILL.md'",
      "exec", "Get-Content .agents\\skills\\test-driven-development\\SKILL.md",
      "exec", "cat .agents/skills/verification-before-completion/SKILL.md",
      "- `codegraph impact <symbol>` và .agents/skills/vercel-react-best-practices/SKILL.md (chữ trong tài liệu)",
      "exec", "codegraph impact validateSiteStructure",
    ].join("\n"));
    // Lượt "Tiếp tục" ghi log riêng; vẫn được tính.
    writeFileSync(join(runDir, "codex-exec-r2.log"), "exec\ncat .agents/skills/vercel-composition-patterns/SKILL.md\n");
    // codex.sh giữ log lượt trước dưới tên <name>.<n>.log (E6-S04: resume ghi đè làm báo thiếu skill sai).
    writeFileSync(join(runDir, "codex-exec.1.log"), "exec\ncat .agents/skills/vercel-react-best-practices/SKILL.md\n");
    const report = cli("run.mjs", "skills", "E0-S05");
    assert.deepEqual(report.missing, ["ponytail-review"]);
    assert.deepEqual(report.claimedNotOpened, ["graphify"]);
    assert.ok(report.opened.includes("codegraph"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("progress: % theo bước /run-story và % epic theo điểm cỡ", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-progress-"));
  try {
    const scripts = join(root, "scripts", "agents");
    const epics = join(root, "roadmap", "epics");
    const runDir = join(root, ".agent-runs", "E0-S02");
    for (const dir of [scripts, epics, runDir]) mkdirSync(dir, { recursive: true });
    for (const file of ["story.mjs", "routing.json"]) copyFileSync(join(source, file), join(scripts, file));
    writeFileSync(join(epics, "E00-fixture.md"), "### E0-S01 · Xong ✅\n- [x] AC\n- Cỡ: S\n\n### E0-S02 · Đang làm\n- [ ] AC\n- Cỡ: S\n\n### E0-S03 · Chưa\n- [ ] AC\n- Cỡ: M\n");
    writeFileSync(join(runDir, "pr.json"), JSON.stringify({ number: 1, url: "https://example.test/pr/1" }));
    writeFileSync(join(runDir, "review-r1.md"), "VERDICT: CHANGES_REQUESTED\n");
    const env = { ...process.env };
    delete env.ROUTING_FILE;
    const run = (...args) => {
      const result = spawnSync(process.execPath, [join(scripts, "story.mjs"), "progress", ...args], { cwd: root, env, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const { story, epic } = run("E0-S02");
    assert.equal(story.percent, 75);
    assert.equal(story.facts.reviewRounds, 1);
    assert.equal(epic.percent, 44); // (1×100 + 1×75 + 2×0) / 4 điểm
    assert.equal(epic.storiesDone, 1);
    writeFileSync(join(runDir, "review-r2.md"), "VERDICT: APPROVE\n");
    assert.equal(run("E0-S02").story.percent, 95);
    assert.equal(run("E0").story, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("commit --dry-run: đường dẫn có chú thích \"(mới)\" vẫn thuộc commit đề xuất (E6-S04 làm rơi 9 file mới)", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-commit-"));
  try {
    copyScripts(root);
    const report = join(root, "report.md");
    writeFileSync(report, "## Commit đề xuất\n\n1. `feat(x): a [E0-S05]`\n   - `packages/a/old.ts`\n   - `packages/a/New.tsx` (mới)\n   - apps/admin/src/app/(admin)/x.ts — mới\n\n## Việc còn lại\n");
    const result = spawnSync(process.execPath, [join(root, "scripts", "agents", "run.mjs"), "commit", report, "--dry-run"], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    for (const file of ["packages/a/old.ts", "packages/a/New.tsx", "apps/admin/src/app/(admin)/x.ts"]) assert.ok(result.stdout.includes(file), file);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("stale: chữ bị xóa khỏi source mà spec vẫn tìm → báo; chữ chỉ đổi chỗ hoặc class → không (E7-S07)", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-stale-"));
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: root, encoding: "utf8" }).status, 0, args.join(" "));
  try {
    copyScripts(root);
    for (const dir of ["apps/admin/src", "tooling/visual"]) mkdirSync(join(root, dir), { recursive: true });
    const ui = join(root, "apps/admin/src/Form.tsx");
    writeFileSync(ui, '<p className="text-sm text-fg">Đang dùng theme này</p>;\nconst a = "Giữ nguyên chữ";\n');
    writeFileSync(join(root, "tooling/visual/admin.spec.ts"), 'getByText("Đang dùng theme này"); getByText("Giữ nguyên chữ");\n');
    git("init", "-q", "-b", "base"); git("add", "."); git("-c", "user.email=a@b", "-c", "user.name=t", "commit", "-qm", "base");
    git("switch", "-qc", "story");
    writeFileSync(ui, '<p className="text-xs">Đã lưu</p>;\nexport const moved = "Giữ nguyên chữ";\n');
    git("-c", "user.email=a@b", "-c", "user.name=t", "commit", "-qam", "design pass");
    const result = spawnSync(process.execPath, [join(root, "scripts/agents/run.mjs"), "stale", "base"], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /"Đang dùng theme này" → tooling\/visual\/admin\.spec\.ts/);
    assert.doesNotMatch(result.stdout, /Giữ nguyên chữ|text-sm/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("regression: đếm story-history.json từ dòng regression gần nhất; story đến hạn vẫn kiểm theo diff; `done` ghi lịch sử", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-regression-"));
  try {
    const scripts = join(root, "scripts", "agents"), epics = join(root, "roadmap", "epics");
    for (const dir of [scripts, epics]) mkdirSync(dir, { recursive: true });
    copyScripts(root);
    const routing = JSON.parse(readFileSync(join(source, "routing.json"), "utf8"));
    writeFileSync(join(scripts, "routing.json"), JSON.stringify({ ...routing, regressionEvery: 3 }));
    writeFileSync(join(epics, "E00-fixture.md"), [1, 2, 3, 4].map((n) => `### E0-S0${n} · Fixture ${n}\n- [ ] AC\n- Agent: Codex · Cỡ: S\n`).join("\n"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");
    assert.equal(spawnSync("git", ["init", "-q", "-b", routing.base], { cwd: root }).status, 0);
    const history = join(root, "roadmap", "story-history.json");
    const story = (...args) => spawnSync(process.execPath, [join(scripts, "story.mjs"), ...args], { cwd: root, encoding: "utf8" });
    const due = (id) => { const S = JSON.parse(story("info", id).stdout); return { due: S.regression.due, since: S.regression.since, checks: S.checks }; };
    const filtered = ["pnpm audit --prod --audit-level high", `pnpm turbo run typecheck lint test --filter=...[${routing.base}]`];

    // Chưa có lịch sử: không story nào bị gán sẵn là regression trước khi đủ nhịp.
    assert.deepEqual(due("E0-S01"), { due: false, since: 0, checks: filtered });
    writeFileSync(history, JSON.stringify({ stories: [{ id: "E0-S00", pr: 1, mergedAt: "2026-11-01", regression: true }] }));
    assert.equal(story("done", "E0-S01", "--pr", "2").status, 0);
    assert.deepEqual(due("E0-S02"), { due: false, since: 1, checks: filtered });
    assert.equal(story("done", "E0-S02", "--pr", "3").status, 0);
    assert.deepEqual(due("E0-S03"), { due: true, since: 2, checks: filtered }, "story thứ 3 = regression");
    // `done` của story thứ 3 tự ghi regression: true → bộ đếm về 0.
    assert.equal(story("done", "E0-S03", "--pr", "4").status, 0);
    const entries = JSON.parse(readFileSync(history, "utf8")).stories;
    assert.deepEqual(entries.map((s) => [s.id, s.pr, s.regression]), [["E0-S00", 1, true], ["E0-S01", 2, false], ["E0-S02", 3, false], ["E0-S03", 4, true]]);
    assert.match(entries[3].mergedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(due("E0-S04"), { due: false, since: 0, checks: filtered });
    // Ghi trùng, story không tồn tại hoặc thiếu --pr → lỗi, lịch sử giữ nguyên.
    for (const args of [["E0-S03", "--pr", "5"], ["E9-S99", "--pr", "5"], ["E0-S04"]]) assert.notEqual(story("done", ...args).status, 0, args.join(" "));
    assert.equal(JSON.parse(readFileSync(history, "utf8")).stories.length, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("doctor run: lệnh không ra output quá --idle phút bị dừng (exit 124), lệnh xong bình thường giữ exit code", () => {
  const doctor = join(source, "doctor.mjs");
  const started = Date.now();
  const hung = spawnSync(process.execPath, [doctor, "run", "--idle", "0.03", "--", process.execPath, "-e", "setTimeout(() => {}, 60000)"], { encoding: "utf8" });
  assert.equal(hung.status, 124, hung.stdout + hung.stderr);
  assert.match(hung.stderr, /TREO/);
  assert.ok(Date.now() - started < 20000, "phải dừng sớm, không chờ lệnh 60 s");
  const ok = spawnSync(process.execPath, [doctor, "run", "--idle", "1", "--", process.execPath, "-e", "console.log('xong'); process.exit(3)"], { encoding: "utf8" });
  assert.equal(ok.status, 3);
  assert.match(ok.stdout, /xong/);
});

test("verify: chặn ngay khi audit lỗi, mốc regression không kéo e2e vào PR tài liệu", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-audit-"));
  try {
    copyScripts(root);
    const scripts = join(root, "scripts", "agents"), epics = join(root, "roadmap", "epics");
    mkdirSync(epics, { recursive: true });
    const routing = JSON.parse(readFileSync(join(source, "routing.json"), "utf8"));
    writeFileSync(join(scripts, "routing.json"), JSON.stringify({ ...routing, regressionEvery: 1 }));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");
    writeFileSync(join(epics, "E00-fixture.md"), "### E0-S05 · Fixture\n- [x] AC\n");
    const git = (...args) => {
      const result = spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", ...args], { cwd: root });
      assert.equal(result.status, 0, result.stderr.toString());
    };
    git("init", "-q", "-b", routing.base);
    git("add", ".");
    git("commit", "-qm", "base");
    git("switch", "-qc", "chore/E0-S05-fixture");
    writeFileSync(join(root, "README.md"), "docs\n");
    git("add", "README.md");
    git("commit", "-qm", "docs: fixture [E0-S05]");
    const win = process.platform === "win32";
    writeFileSync(join(root, ".git/info/exclude"), "\npnpm\npnpm.cmd\n", { flag: "a" });
    writeFileSync(join(root, win ? "pnpm.cmd" : "pnpm"), win ? "@exit /b 1\r\n" : "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const result = spawnSync(process.execPath, [join(scripts, "run.mjs"), "verify", "E0-S05"], {
      cwd: root, env: { ...process.env, PATH: root + (win ? ";" : ":") + process.env.PATH }, encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(readFileSync(join(root, ".agent-runs/E0-S05/verify.json"), "utf8"));
    assert.equal(report.ok, false);
    assert.deepEqual(report.problems, []);
    assert.deepEqual(report.requiredChecks, []);
    assert.deepEqual(report.checks.map(c => [c.cmd, c.ok]), [["pnpm audit --prod --audit-level high", false]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("backlogPhases: story.mjs next và list --todo ưu tiên local → vps → aws", () => {
  const root = mkdtempSync(join(tmpdir(), "solar-backlog-"));
  try {
    copyScripts(root);
    const scripts = join(root, "scripts", "agents"), epics = join(root, "roadmap", "epics");
    mkdirSync(epics, { recursive: true });
    const routing = JSON.parse(readFileSync(join(source, "routing.json"), "utf8"));
    routing.backlogPhases = {
      local: ["E15-S03"],
      vps: ["E10-S06"],
      aws: ["E10-S04"],
    };
    writeFileSync(join(scripts, "routing.json"), JSON.stringify(routing));
    writeFileSync(join(epics, "E10-fixture.md"), [
      "### E10-S04 · Môi trường AWS",
      "- [ ] AC",
      "- Agent: Codex · Cỡ: L",
      "",
      "### E10-S06 · Sao lưu VPS",
      "- [ ] AC",
      "- Agent: Codex · Cỡ: M",
    ].join("\n"));
    writeFileSync(join(epics, "E15-fixture.md"), [
      "### E15-S03 · Quản lý site",
      "- [ ] AC",
      "- Agent: Codex · Cỡ: M",
    ].join("\n"));
    const env = { ...process.env };
    delete env.ROUTING_FILE;
    const nextRes = spawnSync(process.execPath, [join(scripts, "story.mjs"), "next"], { cwd: root, env, encoding: "utf8" });
    assert.equal(nextRes.status, 0, nextRes.stderr);
    const next = JSON.parse(nextRes.stdout);
    assert.equal(next.id, "E15-S03");
    assert.equal(next.phase, "local");

    const listRes = spawnSync(process.execPath, [join(scripts, "story.mjs"), "list", "--todo"], { cwd: root, env, encoding: "utf8" });
    assert.equal(listRes.status, 0, listRes.stderr);
    const ids = listRes.stdout.trim().split("\n").map((line) => line.split(/\s+/)[0]);
    assert.deepEqual(ids, ["E15-S03", "E10-S06", "E10-S04"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
