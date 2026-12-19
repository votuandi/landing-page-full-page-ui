import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { totp } from "../../packages/auth/src/totp";

const id = randomUUID();
const email = `actor-${id}@example.test`;
const password = `E2e!${randomUUID()}`;

function fixture(action: "create" | "cleanup" | "expire" | "assertDenied" | "site" | "domains" | "cloudflare" | "dnsError" | "activate") {
  return execFileSync("pnpm", ["--filter", "console", "exec", "tsx", "scripts/console-fixture.ts", action, id], {
    cwd: __dirname, env: { ...process.env, FIXTURE_PASSWORD: password },
  }).toString().trim();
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
    for (const path of ["/", "/super-admin", "/ten-mien"]) {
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

test("console: form mở sẵn không thể thêm admin khi phiên không còn đủ quyền", async ({ page, context, browser }) => {
  fixture("create");
  const other = await browser.newPage();
  async function setup(tab: Page, account: string) {
    await login(tab, account, password);
    await expect(tab).toHaveURL(/\/2fa$/);
  }
  async function complete(tab: Page) {
    const key = await tab.getByLabel("Khóa thiết lập").inputValue();
    await tab.getByLabel("Mã xác thực").fill(totp(key));
    await tab.getByRole("button", { name: "Xác nhận" }).click();
    await expect(tab).toHaveURL(/:3002\/$/);
    await tab.goto("/super-admin");
  }
  async function submit(tab: Page, account: string) {
    await tab.getByLabel("Họ tên").fill("[DỮ LIỆU MẪU] Kiểm tra phiên");
    await tab.getByLabel("Email").fill(account);
    await tab.getByLabel("Mật khẩu").fill(password);
    await tab.getByRole("button", { name: "Thêm super admin" }).click();
  }
  async function denied(tab: Page, reason: string) {
    await test.step(reason, async () => {
      await submit(tab, `blocked-${id}@example.test`);
      await expect(tab).toHaveURL(reason === "pending" ? /\/2fa$/ : /\/dang-nhap$/);
      fixture("assertDenied");
    });
  }
  try {
    await setup(page, email);
    await complete(page);
    const target = `target-${id}@example.test`;
    await submit(page, target);
    const row = page.getByRole("row").filter({ hasText: target });
    await expect(row).toBeVisible();
    const verified = await context.cookies();
    await setup(other, target);
    const site = { name: "site_sid", value: fixture("site"), url: page.url() };
    for (const reason of ["missing", "site", "pending"]) {
      // The form is rendered with a verified session. Change the cookie before submitting.
      await context.clearCookies();
      if (reason === "pending") await context.addCookies(await other.context().cookies());
      if (reason === "site") await context.addCookies([site, { ...site, name: "platform_sid" }]);
      await denied(page, reason);
      await context.clearCookies();
      await context.addCookies(verified);
      await page.goto("/super-admin");
    }
    await complete(other);
    await row.getByText("Đặt lại 2FA", { exact: true }).click();
    await row.getByRole("button", { name: "Xác nhận" }).click();
    await expect(page).toHaveURL(/ok=resetTotp$/);
    await denied(other, "reset");
    fixture("expire");
    await denied(page, "expired");
  } finally {
    await other.close();
    fixture("cleanup");
  }
});

async function openDomains(page: Page, site: string) {
  await login(page, email, password);
  const secret = await page.getByLabel("Khóa thiết lập").inputValue();
  await page.getByLabel("Mã xác thực").fill(totp(secret));
  await page.getByRole("button", { name: "Xác nhận" }).press("Enter");
  await expect(page).toHaveURL(/:3002\/$/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("link", { name: "Tên miền", exact: true }).click();
  await page.getByLabel("Chọn site").selectOption(site);
  await page.getByRole("button", { name: "Xem tên miền" }).click();
}

test("E9-S01 console thêm cặp, yêu cầu kiểm tra và chỉ chọn chính khi active", async ({ page }, info) => {
  const errors: Error[] = [];
  page.on("pageerror", error => errors.push(error));
  page.on("console", message => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) errors.push(new Error(message.text()));
  });
  test.setTimeout(120000);
  fixture("create");
  try {
    const site = fixture("domains");
    await openDomains(page, site);
    const host = id + ".test";
    await page.locator('input[name="hostname"]').fill("https://www." + host + "/");
    await page.getByRole("button", { name: "Thêm tên miền" }).click();
    const apex = page.getByRole("article", { name: host, exact: true });
    await expect(apex).toContainText("Chờ xác minh");
    const www = page.getByRole("article", { name: "www." + host, exact: true });
    await expect(www).toContainText("Chờ xác minh");
    const primary = apex.getByRole("button", { name: "Đặt làm tên miền chính" });
    await expect(primary).toBeDisabled();
    // Neither host can keep polling alive through a pending or verified status.
    fixture("dnsError");
    await page.reload();
    await expect(apex).toContainText("Lỗi");
    await expect(www).toContainText("Lỗi");
    await expect(primary).toBeDisabled();
    await apex.getByRole("button", { name: "Kiểm tra ngay" }).click();
    await expect(page).toHaveURL(/ok=check$/);
    await expect(apex).toContainText("Lỗi");
    await expect(www).toContainText("Lỗi");
    fixture("activate");
    await expect(primary).toBeEnabled({ timeout: 35000 });
    await expect(apex).toContainText("Đang hoạt động");
    await expect(www).toContainText("Lỗi");
    await apex.locator("summary").click();
    await expect(apex.getByText("Tenten", { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("domains.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("domains-mobile.png"), fullPage: true });
    await primary.click();
    await expect(page).toHaveURL(/ok=primary$/);
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

test("console: Gỡ cặp Cloudflare và xem chi phí", async ({ page }, info) => {
  fixture("create");
  try {
    const site = fixture("cloudflare");
    await openDomains(page, site);
    await expect(page.getByText(/Cloudflare toàn nền tảng/)).toContainText(/\d+ tên miền.*USD\/tháng/);
    const host = id + ".test";
    const apex = page.getByRole("article", { name: host, exact: true });
    await apex.getByText("Gỡ cặp tên miền", { exact: true }).press("Enter");
    await expect(apex).toContainText("www." + host);
    const confirm = apex.getByRole("button", { name: "Xác nhận gỡ" });
    await expect(confirm).toBeVisible();
    await page.screenshot({ path: info.outputPath("cloudflare.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("cloudflare-mobile.png"), fullPage: true });
    await confirm.press("Enter");
    await expect(page).toHaveURL(/ok=remove$/);
    await page.reload();
    for (const name of [host, "www." + host]) {
      await expect(page.getByRole("article", { name, exact: true })).toContainText("Đã gỡ");
    }
  } finally { fixture("cleanup"); }
});
