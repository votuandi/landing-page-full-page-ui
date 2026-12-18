import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { totp } from "../../packages/auth/src/totp";

const id = randomUUID();
const email = `actor-${id}@example.test`;
const password = `E2e!${randomUUID()}`;

function fixture(action: "create" | "cleanup") {
  execFileSync("pnpm", ["--filter", "console", "exec", "tsx", "scripts/console-fixture.ts", action, id], {
    cwd: __dirname, env: { ...process.env, FIXTURE_PASSWORD: password },
  });
}

async function login(page: Page, user: string, pass: string, code = "") {
  await page.goto("/dang-nhap");
  await page.getByLabel("Email").fill(user);
  await page.getByLabel("Mật khẩu").fill(pass);
  await page.getByLabel("Mã xác thực").fill(code);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

test("console: CIDR, noindex, nonce và mật khẩu SiteUser bị từ chối", async ({ page, context }) => {
  const denied = await page.request.get("http://127.0.0.1:3002/dang-nhap", {
    headers: { host: "console.solar.localhost:3002", "X-Forwarded-For": "192.0.2.45, 198.51.100.1" },
  });
  expect(denied.status()).toBe(403);
  const response = await page.goto("/dang-nhap");
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  expect(response?.headers()["content-security-policy"]).toMatch(/'nonce-[^']+'/);
  if (!process.env.SEED_PASSWORD) throw new Error("Missing SEED_PASSWORD");
  await login(page, "owner@demo.vn", process.env.SEED_PASSWORD);
  await expect(page.getByRole("alert")).toBeVisible();
  expect((await context.cookies()).some(c => c.name.startsWith("platform_"))).toBe(false);
  await login(page, "owner@demo.vn", process.env.SEED_PASSWORD + "-platform");
  await expect(page).toHaveURL(/\/2fa$/);
  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL(/\/dang-nhap$/);
});

test("console: phiên chờ, bắt buộc TOTP, chống phát lại và quản lý tài khoản", async ({ page, context }, info) => {
  fixture("create");
  try {
    await login(page, email, password);
    await expect(page).toHaveURL(/\/2fa$/);
    const pending = (await context.cookies()).find(c => c.name === "platform_pending");
    expect(pending).toBeDefined();
    await context.addCookies([{ ...pending!, name: "platform_sid" }]);
    for (const path of ["/", "/super-admin"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/2fa$/);
    }
    const secret = await page.getByLabel("Khóa thiết lập").inputValue();
    const first = totp(secret);
    await page.getByLabel("Mã xác thực").fill(first);
    await page.getByRole("button", { name: "Xác nhận" }).press("Enter");
    await expect(page).toHaveURL(/:3002\/$/);
    for (const name of ["Tổng quan", "Customer", "Site", "Tài khoản site", "Tính năng & quyền", "Cấu hình nền tảng", "Thống kê", "Nhật ký", "Super admin"]) {
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    }
    await page.screenshot({ path: info.outputPath("overview.png") });
    await page.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page).toHaveURL(/\/dang-nhap$/);
    await login(page, email, password, first);
    await expect(page.getByRole("alert")).toBeVisible();
    await login(page, email, password, totp(secret, Date.now() + 30_000));
    await expect(page).toHaveURL(/:3002\/$/);
    await page.goto("/super-admin");
    const target = `target-${id}@example.test`;
    await page.getByLabel("Họ tên").fill("[DỮ LIỆU MẪU] Mới");
    await page.getByLabel("Email").fill(target);
    await page.getByLabel("Mật khẩu").fill(password);
    await page.getByRole("button", { name: "Thêm super admin" }).click();
    const row = page.getByRole("row").filter({ hasText: target });
    await expect(row).toBeVisible();
    for (const name of ["Đặt lại 2FA", "Khóa"]) {
      await row.getByText(name, { exact: true }).click();
      await row.getByRole("button", { name: "Xác nhận" }).click();
      await expect(page).toHaveURL(name === "Khóa" ? /ok=lock$/ : /ok=resetTotp$/);
    }
    await expect(row).toContainText(/đã khóa/i);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("mobile.png"), fullPage: true });
  } finally { fixture("cleanup"); }
});
