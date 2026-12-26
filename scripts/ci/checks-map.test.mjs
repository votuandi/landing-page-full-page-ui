import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { affectedChecks, browserMatrix, e2eScope, CHECKS, workspaceLinks } from "./checks-map.mjs";

test("E14-S02: journey là smoke chạy cả file cho mọi thay đổi luồng chuyển đổi", () => {
  assert.equal(CHECKS["e2e:journey"]?.cmd, "bash scripts/local-ci.sh e2e journey");
  assert.deepEqual(CHECKS["e2e:journey"]?.specs, ["tooling/visual/journey.spec.ts"]);
  for (const spec of CHECKS["e2e:journey"].specs) assert.ok(existsSync(new URL(`../../${spec}`, import.meta.url)), spec);
  for (const file of ["packages/sections/src/calculator/t15.tsx", "packages/core/src/solarCalculator.ts",
    "packages/leads/src/index.ts", "apps/web/src/lib/tenant/leadIntake.ts", "apps/web/next.config.ts",
    "packages/db/prisma/seed-data.ts", "packages/db/prisma/seed-demo.ts", "apps/admin/scripts/journey-fixture.ts",
    "apps/admin/src/app/(admin)/lead/page.tsx", "tooling/visual/journey.global-setup.ts",
    "tooling/visual/playwright.journey.config.ts", "pnpm-lock.yaml"]) {
    assert.ok(affectedChecks([file]).includes("e2e:journey"), file);
    assert.deepEqual(e2eScope([file], "").find(s => s.name === "e2e:journey"), { name: "e2e:journey", mode: "full" }, file);
  }
});

test("E14-S02: journey bỏ qua lab, tài liệu và unit test", () => {
  for (const file of ["apps/web/src/app/(site)/lab/x.tsx", "packages/sections/README.md",
    "apps/web/README.md", "packages/core/src/__tests__/solar.test.ts", "packages/leads/src/x.test.ts"]) {
    assert.ok(!affectedChecks([file]).includes("e2e:journey"), file);
    assert.ok(!e2eScope([file], "").some(s => s.name === "e2e:journey"), file);
  }
});

test("E14-S02: sửa một test journey vẫn chạy full, regression luôn gồm journey", () => {
  const spec = "tooling/visual/journey.spec.ts";
  const diff = `diff --git a/${spec} b/${spec}\n@@ -10 +10 @@ test("t08: báo giá", async () => {\n-  await old();\n+  await updated();`;
  const full = { name: "e2e:journey", mode: "full" };
  assert.deepEqual(e2eScope([spec], diff).find(s => s.name === "e2e:journey"), full);
  assert.deepEqual(e2eScope(["README.md"], "", { full: true }).find(s => s.name === "e2e:journey"), full);
});

test("E12-S07: page templates/settings do not change existing lab pixels", () => {
  for (const file of ["packages/presets/src/pageTemplates.ts", "packages/presets/src/pageSettings.ts", "packages/presets/src/index.ts"]) {
    const checks = affectedChecks([file]);
    assert.ok(checks.includes("db") && checks.includes("e2e:tenant"));
    for (const name of ["matrix", "visual", "thumbnails"]) assert.ok(!checks.includes(name), `${file}: ${name}`);
  }
  for (const name of ["matrix", "visual", "thumbnails"]) assert.ok(affectedChecks(["packages/presets/src/pages.ts"]).includes(name));
});

test("thumbnails chạy khi đầu vào lab đổi", () => {
  for (const file of ["packages/sections/src/hero/t15.tsx", "packages/themes/t15/theme.ts", "apps/web/src/app/(site)/lab/sections/[type]/page.tsx",
    "tooling/visual/thumbnails.mts", "apps/admin/public/section-thumbs/t15/hero--t15.webp", "packages/cms-ui/src/sections/thumbnails.generated.ts", ".github/workflows/thumbnails.yml"]) {
    assert.ok(affectedChecks([file]).includes("thumbnails"), file);
  }
  for (const file of ["apps/web/src/components/preview/BuilderCanvas.tsx", "apps/admin/src/app/(admin)/trang/[pageId]/builder/SectionLibrary.tsx",
    "packages/presets/src/structure.ts", "tooling/visual/README.md", "scripts/ci/checks-map.mjs", "packages/sections/src/__tests__/hero.test.ts"]) {
    assert.ok(!affectedChecks([file]).includes("thumbnails"), file);
  }
  for (const file of ["tooling/visual/thumbnails.mts", "apps/admin/public/section-thumbs/t15/hero--t15.webp", "packages/cms-ui/src/sections/thumbnails.generated.ts", ".github/workflows/thumbnails.yml"]) {
    assert.ok(!affectedChecks([file]).includes("matrix"), file);
  }
  assert.ok(!affectedChecks(["apps/web/package.json"], { links: { "apps/web/package.json": ["packages/storage/"] } }).includes("thumbnails"));
});

test("E12-S02: preview builder chọn admin/preview, không kéo matrix/visual", () => {
  for (const file of ["apps/web/src/components/preview/BuilderCanvas.tsx", "apps/web/src/components/preview/PreviewBridge.tsx", "apps/web/src/components/preview/builderMode.ts"]) {
    const checks = affectedChecks([file]);
    assert.ok(checks.includes("e2e:admin"), file); assert.ok(checks.includes("e2e:preview"), file);
    assert.ok(!checks.includes("matrix") && !checks.includes("visual"), file);
  }
  const spec = "tooling/visual/builder.spec.ts";
  assert.ok(affectedChecks([spec]).includes("e2e:admin"));
  assert.ok(CHECKS["e2e:admin"].specs.includes(spec));
  const diff = `diff --git a/${spec} b/${spec}\n@@ -0,0 +1 @@\n+test("builder: chọn section", async () => {});`;
  assert.deepEqual(e2eScope([spec], diff).find(s => s.name === "e2e:admin"), { name: "e2e:admin", mode: "grep", grep: "builder: chọn section" });
});

test("E11-S02: adapter lead không đổi pixel; Turnstile chọn bộ riêng và đúng scope", () => {
  for (const file of ["apps/web/src/lib/leads/index.ts", "apps/web/src/lib/leads/parse.ts", "packages/leads/src/index.ts"]) {
    const checks = affectedChecks([file]);
    assert.ok(!checks.includes("matrix") && !checks.includes("visual"));
  }
  assert.equal(CHECKS["e2e:turnstile"]?.cmd, "bash scripts/local-ci.sh e2e turnstile");
  assert.ok(affectedChecks(["tooling/visual/turnstile.spec.ts"]).includes("e2e:turnstile"));
  assert.ok(affectedChecks(["packages/leads/src/index.ts"]).includes("db"));
  const diff = 'diff --git a/tooling/visual/turnstile.spec.ts b/tooling/visual/turnstile.spec.ts\n@@ -0,0 +1 @@\n+test("Turnstile: section", async () => {});';
  const scope = e2eScope(["tooling/visual/turnstile.spec.ts"], diff);
  assert.deepEqual(scope.find(s => s.name === "e2e:turnstile"), { name: "e2e:turnstile", mode: "grep", grep: "Turnstile: section" });
});

test("E8-S01: storage selects its contract suite and does not select unrelated suites", () => {
  assert.equal(CHECKS.storage?.cmd, "bash scripts/local-ci.sh storage");
  for (const file of ["packages/storage/src/index.ts", "packages/storage/package.json", "scripts/local-ci.sh", ".github/workflows/workspace.yml"]) {
    assert.deepEqual(affectedChecks([file]), ["storage"]);
  }
  assert.ok(affectedChecks(["pnpm-lock.yaml"]).includes("storage"));
  assert.ok(affectedChecks(["scripts/ci/checks-map.mjs"]).includes("storage"));
  assert.deepEqual(affectedChecks(["packages/storage/README.md", "packages/storage/src/__tests__/storage.test.ts"]), []);
});

test("sửa bảng checks-map không kéo matrix/visual (ảnh chụp không phụ thuộc bảng; logic bảng do file test này kiểm)", () => {
  const checks = affectedChecks(["scripts/ci/checks-map.mjs"]);
  assert.ok(!checks.includes("matrix") && !checks.includes("visual"));
  assert.ok(checks.includes("db") && checks.includes("e2e:tenant"));
});

// File thật của PR #52 (E6-S04): CI đỏ ở tenant.spec vì plan không chọn e2e tenant.
const e6s04 = ["pnpm-lock.yaml", "packages/cms-ui/package.json","apps/admin/src/lib/appearance.ts", "apps/admin/src/components/AppearanceForm.tsx",
  "apps/web/src/app/(site)/lab/cms-sections/CmsSectionsLab.tsx", "apps/web/src/lib/tenant/siteData.ts",
  "apps/web/src/lib/tenant/previewTheme.ts", "packages/cms-ui/src/sections/SectionListEditor.tsx", "packages/db/prisma/seed-data.ts",
  "packages/presets/src/structure.ts", "tooling/visual/admin.spec.ts", "tooling/visual/cms-sections.spec.ts", "tooling/visual/README.md"];

test("E6-S04: đòi e2e tenant/preview/admin/sections + db, không chạy matrix", () => {
  const checks = affectedChecks(e6s04);
  for (const name of ["db", "e2e:tenant", "e2e:preview", "e2e:admin", "e2e:sections"]) assert.ok(checks.includes(name), name);
  assert.ok(!checks.includes("matrix"));
});

test("đổi section/theme/token → matrix; trang tenant không kéo matrix", () => {
  assert.ok(affectedChecks(["packages/sections/src/hero/t12.tsx"]).includes("matrix"));
  assert.ok(affectedChecks(["packages/themes/t05/theme.ts"]).includes("matrix"));
  assert.ok(affectedChecks(["apps/web/src/components/SiteShell.tsx"]).includes("matrix"));
  assert.ok(!affectedChecks(["apps/web/src/components/tenant/cached.tsx"]).includes("matrix"));
  assert.ok(!affectedChecks(["apps/admin/src/lib/upgrade.ts"]).includes("matrix"));
});

test("chỉ tài liệu → không bộ kiểm nào; đường dẫn Windows được chuẩn hóa", () => {
  assert.deepEqual(affectedChecks(["tooling/visual/README.md", "roadmap/plans/E6-S04.md"]), []);
  assert.ok(affectedChecks(["apps\\admin\\src\\lib\\upgrade.ts"]).includes("e2e:admin"));
});

// Diff -U0 thật của E7-S14 (admin.spec.ts): import mới + một test mới, rồi sửa trong thân test đó.
const e7s14 = `diff --git a/tooling/visual/admin.spec.ts b/tooling/visual/admin.spec.ts
@@ -4,0 +5,2 @@ import { resolve } from "node:path";
+import { readFile } from "node:fs/promises";
+import { parseCsv, toCsv } from "../../packages/db/src/csv";
@@ -36,0 +39,3 @@ test.afterAll(() => fixture("cleanup"));
+
+test("products: CSV export, preview error, import", async ({ page }, info) => {
+  await login(page);
@@ -91 +92 @@ test("products: CSV export, preview error, import", async ({ page }, info) => {
-  await expect(a).toBeVisible();
+  await expect(b).toBeVisible();
`;
const scope = (files, diff, options) => Object.fromEntries(e2eScope(files, diff, options).map((s) => [s.name, s]));

test("e2e theo phạm vi: chỉ test mới/sửa của story (E7-S14 → grep đúng một test admin)", () => {
  const s = scope(["packages/db/src/productCsv.ts", "apps/admin/src/components/ProductCsv.tsx", "tooling/visual/admin.spec.ts"], e7s14);
  assert.equal(s["e2e:admin"].mode, "grep");
  assert.equal(s["e2e:admin"].grep, "products: CSV export, preview error, import");
  // packages/db/src kéo tenant/preview nhưng story không đổi spec của chúng → không chạy e2e, chỉ cảnh báo.
  assert.equal(s["e2e:tenant"].mode, "none");
  assert.equal(s["e2e:preview"].mode, "none");
  assert.equal(s.db, undefined, "db là unit/int, không thuộc e2e");
});

test("e2e theo phạm vi: sửa ngoài thân test (hook, helper) → chạy cả file spec; ký tự regex được escape", () => {
  const hook = `diff --git a/tooling/visual/admin.spec.ts b/tooling/visual/admin.spec.ts
@@ -30 +30 @@ test.beforeAll(async ({ request }) => {
-  fixture("setup");
+  fixture("setup", "x");
`;
  assert.deepEqual(scope(["tooling/visual/admin.spec.ts"], hook)["e2e:admin"], { name: "e2e:admin", mode: "files", files: ["tooling/visual/admin.spec.ts"] });
  const special = `diff --git a/tooling/visual/tenant.spec.ts b/tooling/visual/tenant.spec.ts
@@ -10,0 +11 @@ test("a", () => {});
+test("robots (EN) + sitemap?", async () => {});
`;
  assert.equal(scope(["tooling/visual/tenant.spec.ts"], special)["e2e:tenant"].grep, String.raw`robots \(EN\) \+ sitemap\?`);
});

test("e2e theo phạm vi: story đến lượt regression → mọi bộ e2e chạy toàn bộ", () => {
  const s = scope(["README.md"], "", { full: true });
  for (const name of ["e2e:tenant", "e2e:preview", "e2e:admin", "e2e:sections", "e2e:production"]) assert.equal(s[name].mode, "full", name);
});

test("e2e theo phạm vi: dòng cấp file sau một test (const, test.describe) → cả file; chỉ đổi import → cả file, không grep rỗng", () => {
  const helperAfterTest = `diff --git a/tooling/visual/admin.spec.ts b/tooling/visual/admin.spec.ts
@@ -50,0 +51 @@ test("A", async () => {
+const pick = (rows) => rows[0];
`;
  assert.equal(scope(["tooling/visual/admin.spec.ts"], helperAfterTest)["e2e:admin"].mode, "files");
  const nested = `diff --git a/tooling/visual/admin.spec.ts b/tooling/visual/admin.spec.ts
@@ -50,0 +51,4 @@ test("A", async () => {
+test("B", async () => {});
+test.describe("nhóm", () => {
+  test("C", async () => {});
+});
`;
  assert.equal(scope(["tooling/visual/admin.spec.ts"], nested)["e2e:admin"].mode, "files");
  const importOnly = `diff --git a/tooling/visual/admin.spec.ts b/tooling/visual/admin.spec.ts
@@ -1,0 +2 @@ import AxeBuilder from "@axe-core/playwright";
+import { readFile } from "node:fs/promises";
`;
  assert.equal(scope(["tooling/visual/admin.spec.ts"], importOnly)["e2e:admin"].mode, "files");
});

test("e2e theo phạm vi: đổi chữ ký của test (dòng test( bị thay) vẫn chỉ grep test đó", () => {
  const signature = `diff --git a/tooling/visual/admin.spec.ts b/tooling/visual/admin.spec.ts
@@ -38 +38 @@ test.afterAll(() => fixture("cleanup"));
-test("products: CSV", async ({ page }) => {
+test("products: CSV", async ({ page }, info) => {
`;
  assert.equal(scope(["tooling/visual/admin.spec.ts"], signature)["e2e:admin"].grep, "products: CSV");
});

// PR #59 (E7-S10): apps/web/package.json chỉ thêm devDependency `@solar/storage: workspace:*` cho fixture e2e → 32 shard
// matrix + visual compare chạy vô ích. Link workspace tới package ngoài đầu vào của bộ ảnh chụp không đổi pixel nào.
const dirs = { "@solar/storage": "packages/storage/", "@solar/sections": "packages/sections/" };
const web = (dev) => JSON.stringify({ name: "web", dependencies: { next: "15.5.4" }, devDependencies: { tailwindcss: "3.4.17", ...dev } });

test("workspaceLinks: chỉ thêm/bớt/đổi link workspace → thư mục package; đổi khác → null", () => {
  assert.deepEqual(workspaceLinks(web({}), web({ "@solar/storage": "workspace:*" }), dirs), ["packages/storage/"]);
  assert.deepEqual(workspaceLinks(web({ "@solar/storage": "workspace:*" }), web({}), dirs), ["packages/storage/"]);
  assert.equal(workspaceLinks(web({}), web({ tailwindcss: "3.4.18" }).replace("3.4.17", "3.4.18"), dirs), null, "tailwind đổi pixel");
  assert.equal(workspaceLinks(web({}), web({ "@solar/storage": "workspace:*", "left-pad": "1.0.0" }), dirs), null);
  assert.equal(workspaceLinks(web({}), web({ "@solar/khac": "workspace:*" }), dirs), null, "package không rõ thư mục");
  const withScripts = (deps, scripts) => JSON.stringify({ ...JSON.parse(web(deps)), scripts });
  assert.equal(workspaceLinks(withScripts({}, { dev: "next dev" }), withScripts({}, { dev: "next dev --turbo" }), dirs), null, "sửa script cũ");
  assert.equal(workspaceLinks(withScripts({}, { dev: "next dev" }), withScripts({}, {}), dirs), null, "xóa script cũ");
  assert.equal(workspaceLinks(withScripts({}, { dev: "next dev" }), withScripts({ left: "1.0.0" }, { dev: "next dev", x: "y" }), dirs), null,
    "script mới kèm dependency ngoài");
  assert.equal(workspaceLinks(undefined, web({}), dirs), null, "file mới");
  assert.equal(workspaceLinks("{", web({}), dirs), null, "JSON hỏng");
});

// PR #65 (E8-S06): package.json gốc chỉ thêm script `storage:migrate`, `media:orphans` → 32 shard matrix + visual compare
// chạy vô ích. Script mới không đổi lệnh có sẵn (build, visual:test…) nên không đổi pixel.
test("workspaceLinks: chỉ thêm script mới (có hoặc không kèm link workspace) → không kéo bộ ảnh chụp", () => {
  const root = (scripts, deps = {}) => JSON.stringify({ name: "root", scripts, devDependencies: { turbo: "2.11.7", ...deps } });
  const before = root({ build: "turbo run build" }), after = root({ "storage:migrate": "pnpm --filter @solar/db storage:migrate", build: "turbo run build" });
  assert.deepEqual(workspaceLinks(before, after, dirs), []);
  assert.deepEqual(workspaceLinks(root(undefined), root({ dev: "turbo run dev" }), dirs), [], "trước đó chưa có scripts");
  assert.deepEqual(workspaceLinks(before, root({ x: "y", build: "turbo run build" }, { "@solar/storage": "workspace:*" }), dirs), ["packages/storage/"]);
  assert.equal(workspaceLinks(before, before.replace("\"name\"", " \"name\""), dirs), null, "không đổi gì đáng kể → giữ hành vi cũ");
  const checks = affectedChecks(["package.json", "packages/db/src/storageMigrate.ts"], { links: { "package.json": workspaceLinks(before, after, dirs) } });
  assert.ok(!checks.includes("matrix") && !checks.includes("visual"), checks.join());
  assert.ok(checks.includes("db"), checks.join());
});

const e7s10 = ["apps/web/package.json", "apps/web/scripts/tenant-browser-fixture.ts", "pnpm-lock.yaml", "packages/storage/src/types.ts",
  "packages/db/src/tenantBackup.ts", "apps/admin/src/app/api/sao-luu/route.ts", "tooling/visual/tenant.spec.ts"];

test("E7-S10: link workspace ngoài matrix/visual không kéo bộ ảnh chụp; e2e và bộ khác giữ nguyên", () => {
  const checks = affectedChecks(e7s10, { links: { "apps/web/package.json": ["packages/storage/"] } });
  assert.ok(!checks.includes("matrix") && !checks.includes("visual"), checks.join());
  for (const name of ["db", "storage", "e2e:tenant", "e2e:admin"]) assert.ok(checks.includes(name), name);
  assert.ok(affectedChecks(e7s10).includes("matrix"), "không có thông tin link → giữ hành vi cũ");
  assert.ok(affectedChecks(["apps/web/package.json"], { links: { "apps/web/package.json": ["packages/sections/"] } }).includes("matrix"),
    "link tới package thuộc matrix vẫn chạy");
});

test("E14-S06: specs của e2e:sections khớp testMatch của playwright.sections.config.ts", async () => {
  const { readFileSync } = await import("node:fs");
  const config = readFileSync("tooling/visual/playwright.sections.config.ts", "utf8");
  const testMatch = [.../testMatch:\s*\[([^\]]*)\]/.exec(config)[1].matchAll(/"([^"]+)"/g)].map((m) => `tooling/visual/${m[1]}`);
  assert.deepEqual([...CHECKS["e2e:sections"].specs].sort(), testMatch.sort());
  const spec = "tooling/visual/a11y.spec.ts";
  const diff = `diff --git a/${spec} b/${spec}\n+const fixture = 1;`;
  assert.deepEqual(scope([spec], diff)["e2e:sections"], { name: "e2e:sections", mode: "files", files: [spec] });
});

test("E15-S02: console kiểm tra truy cập trên ứng dụng riêng, không kéo ảnh website", () => {
  const spec = "tooling/visual/console.spec.ts";
  for (const file of ["apps/console/src/proxy.ts", "tooling/visual/playwright.console.config.ts", spec]) {
    assert.deepEqual(affectedChecks([file]), ["e2e:console"]);
  }
  const diff = `diff --git a/${spec} b/${spec}
+const fixture = 1;`;
  assert.deepEqual(scope([spec], diff)["e2e:console"], { name: "e2e:console", mode: "files", files: [spec] });
  assert.ok(affectedChecks(["packages/auth/src/realm.ts"]).includes("e2e:console"));
});

// PR #108 (E15-S05): git cắt dòng hunk ở 80 byte, tên test tiếng Việt dài mất nháy đóng → sửa một test mà chạy cả 37 test admin.
test("e2eScope: tên test bị git cắt trong dòng hunk vẫn chỉ chạy test đó", () => {
  const spec = "tooling/visual/admin.spec.ts";
  const at = (context, body = "+  await expect(menu).toHaveCount(1);") => scope([spec], `diff --git a/${spec} b/${spec}\n@@ -9,0 +10 @@ ${context}\n${body}`)["e2e:admin"];
  // Như git: cắt theo byte; cắt giữa ký tự UTF-8 thì giải mã ra U+FFFD.
  const cut = (line, bytes) => Buffer.from(line).subarray(0, bytes).toString("utf8");
  const title = "E9-S01 owner thêm tên miền và chỉ xem khi bị thu quyền quản lý", line = `test("${title}", async ({ page }) => {`;
  const cuts = Array.from({ length: 16 }, (_, i) => 65 + i);
  for (const bytes of cuts) {
    const context = cut(line, bytes), result = at(context);
    assert.equal(result.mode, "grep", context);
    assert.ok(!result.grep.includes("\uFFFD") && title.includes(result.grep) && result.grep.length > 40, result.grep);
  }
  assert.ok(cuts.some((bytes) => cut(line, bytes).endsWith("\uFFFD")), "phải có ca cắt giữa ký tự");
  // Ký tự regex trong phần bị cắt được escape; dấu \ lẻ ở cuối bị bỏ.
  assert.equal(at('test("lead channels (E11-S02) gửi thử \\').grep, "lead channels \\(E11-S02\\) gửi thử ");
  // Quá ngắn để nhận ra test, hoặc không phải test: vẫn chạy cả file.
  assert.equal(at('test("lead').mode, "files");
  assert.equal(at('test.describe("nhóm test có tên rất dài mà git đã cắt mất').mode, "files");
  // Đổi helper cấp file ngay sau một test tên dài vẫn chạy cả file.
  assert.equal(at(cut(line, 80), "+const helper = 1;").mode, "files");
});

test("browserMatrix: mỗi bộ e2e một job, tenant chia shard khi chạy trọn, lọc tên test giữ một job", () => {
  const full = browserMatrix(e2eScope([], "", { full: true }));
  assert.deepEqual(full.map(({ suite, shard }) => suite + shard).sort(),
    ["console", "preview", "production", "tenant1/4", "tenant2/4", "tenant3/4", "tenant4/4", "turnstile"]);
  assert.deepEqual(browserMatrix([{ name: "e2e:tenant", mode: "grep", grep: "a|b" }, { name: "e2e:console", mode: "files", files: ["x.spec.ts"] },
    { name: "e2e:preview", mode: "none" }, { name: "e2e:admin", mode: "full" }, { name: "e2e:admin", mode: "grep", grep: "x" }]),
  [{ suite: "tenant", shard: "", grep: "a|b", files: "" }, { suite: "console", shard: "", grep: "", files: "x.spec.ts" }]);
  // Bộ e2e mới phải có job: khai báo trong BROWSER_SHARDS hoặc thêm vào danh sách có job riêng ở đây.
  const own = ["e2e:admin", "e2e:journey", "e2e:sections"], covered = new Set([...own, ...full.map(({ suite }) => "e2e:" + suite)]);
  assert.deepEqual(Object.keys(CHECKS).filter(name => name.startsWith("e2e:") && !covered.has(name)), []);
});
