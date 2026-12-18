import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";

export default defineConfig({
  testDir: ".", testMatch: "console.spec.ts", workers: 1, timeout: 120_000,
  outputDir: "test-results/console", expect: { timeout: 15_000 },
  use: {
    baseURL: "http://console.solar.localhost:3002",
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.45" },
    viewport: { width: 1440, height: 900 }, locale: "vi-VN", contextOptions: { reducedMotion: "reduce" },
    launchOptions: { args: ["--host-resolver-rules=MAP console.solar.localhost 127.0.0.1"] },
  },
  webServer: {
    command: "pnpm --filter console dev", cwd: resolve(__dirname, "../.."),
    url: "http://127.0.0.1:3002/api/health", timeout: 120_000,
    env: {
      PLATFORM_DOMAIN: "solar.localhost", CONSOLE_SESSION_SECRET: randomBytes(32).toString("hex"),
      CONSOLE_ALLOWED_IPS: "192.0.2.0/24", DATABASE_URL: "", MIGRATION_DATABASE_URL: "",
      TEST_OWNER_DATABASE_URL: "", SEED_PASSWORD: "", ADMIN_SESSION_SECRET: "",
    },
  },
});
