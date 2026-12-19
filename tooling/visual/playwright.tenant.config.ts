import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import { appServer } from "./appServer";

// Shared by the dev server and the fixture script (it signs /api/revalidate after editing the DB).
process.env.REVALIDATE_SECRET ??= "tenant-e2e-revalidate-secret-0123456789";
process.env.STORAGE_DRIVER ??= "local";
process.env.STORAGE_LOCAL_ROOT ??= resolve(__dirname, "test-results/tenant/media");
process.env.MEDIA_PUBLIC_BASE ??= "http://localhost:3212/media";

export default defineConfig({
  // Only this read-only test can run concurrently against the shared review fixture.
  ...(process.env.TENANT_EN_REPEAT === "1" && {
    globalSetup: "./tenant.global-setup.ts",
    grep: /home section, quick view, packages and actual cart keep EN prices/,
  }),
  // One CI retry for `next dev` timing on loaded runners; Playwright still reports such tests as "flaky".
  testDir: ".", testMatch: "tenant.spec.ts", workers: 1, retries: process.env.CI ? 1 : 0, timeout: 120_000,
  reporter: "list", outputDir: "test-results/tenant",
  use: { browserName: "chromium", viewport: { width: 1440, height: 900 }, locale: "vi-VN", navigationTimeout: 30_000, contextOptions: { reducedMotion: "reduce" }, trace: "retain-on-failure", screenshot: "only-on-failure",
    launchOptions: { args: ["--host-resolver-rules=MAP *.localhost 127.0.0.1"] } },
  expect: { timeout: 20_000 },
  webServer: [{
    command: appServer("web", 3211), cwd: resolve(__dirname, "../.."),
    url: "http://localhost:3211/favicon.svg", reuseExistingServer: !process.env.CI, timeout: 120_000,
    env: { MULTI_TENANT: "1", TENANT_PUBLIC_PORT: "3211", REVALIDATE_SECRET: process.env.REVALIDATE_SECRET, PLATFORM_DATABASE_URL: "", MIGRATION_DATABASE_URL: "", TEST_OWNER_DATABASE_URL: "", SEED_PASSWORD: "" },
  }, {
    command: "node tooling/visual/media-server.mjs", cwd: resolve(__dirname, "../.."),
    url: "http://127.0.0.1:3212/media/tenants/health", reuseExistingServer: !process.env.CI, timeout: 30_000,
    env: { STORAGE_LOCAL_ROOT: process.env.STORAGE_LOCAL_ROOT },
  }],
});
