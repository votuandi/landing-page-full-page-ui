import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { totp } from "../../packages/auth/src/totp";

const id = randomUUID();
const email = `actor-${id}@example.test`;
const password = `E2e!${randomUUID()}`;

function fixture(action: "create" | "cleanup" | "expire" | "assertDenied" | "site" | "domains" | "cloudflare" | "dnsError" | "activate" | "sites" | "siteState" | "accounts" | "accountState" | "features" | "featureState" | "settings" | "settingState" | "settingsCleanup") {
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

test("console: phiên chờ, bắt buộc TOTP, chống phát lại và quản lý tài khoản", async ({ page, context }) => {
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
    for (const name of ["Tổng quan", "Customer", "Site", "Cấu hình nền tảng", "Thống kê", "Nhật ký", "Super admin"]) {
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    }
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

async function enter(page: Page) {
  await login(page, email, password);
  const secret = await page.getByLabel("Khóa thiết lập").inputValue();
  await page.getByLabel("Mã xác thực").fill(totp(secret));
  await page.getByRole("button", { name: "Xác nhận" }).press("Enter");
  await expect(page).toHaveURL(/:3002\/$/);
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" && /hydrat/i.test(message.text())) errors.push(message.text()); });
  return errors;
}

async function openDomains(page: Page, site: string) {
  await enter(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("link", { name: "Tên miền", exact: true }).click();
  await page.getByLabel("Chọn site").selectOption(site);
  await page.getByRole("button", { name: "Xem tên miền" }).click();
}

test("E9-S01 console thêm cặp, yêu cầu kiểm tra và chỉ chọn chính khi active", async ({ page }) => {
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
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await primary.click();
    await expect(page).toHaveURL(/ok=primary$/);
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

test("console: Gỡ cặp Cloudflare và xem chi phí", async ({ page }) => {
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
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await confirm.press("Enter");
    await expect(page).toHaveURL(/ok=remove$/);
    await page.reload();
    for (const name of [host, "www." + host]) {
      await expect(page.getByRole("article", { name, exact: true })).toContainText("Đã gỡ");
    }
  } finally { fixture("cleanup"); }
});

type SiteState = { slug: string; status: string; planId: string; planExpiresAt: string | null; customer: { name: string } | null;
  siteUsers: { username: string }[]; domains: { hostname: string; status: string; isPrimary: boolean; redirectUntil: string | null }[] };
const siteState = () => JSON.parse(fixture("siteState")) as SiteState;

// caret: "initial" — hiding the caret writes a style into inputs, which React reports when hydration is still running.
test("E15-S03 customer và site: gắn, đổi gói, tạm ngưng, đổi subdomain, nhật ký", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  const company = `[DỮ LIỆU MẪU] Công ty ${id}`, siteName = `[DỮ LIỆU MẪU] Site ${id}`;
  fixture("create");
  try {
    const siteId = fixture("sites");
    await enter(page);
    await page.getByRole("link", { name: "Customer", exact: true }).click();
    await expect(page).toHaveURL(/\/customer$/);

    await test.step("customer: dữ liệu sai bị từ chối, dữ liệu đúng được lưu", async () => {
      await page.goto("/customer/moi");
      await page.getByLabel("Tên công ty").fill(company);
      await page.getByLabel("Người liên hệ").fill("[DỮ LIỆU MẪU] Liên hệ");
      await page.getByLabel("Số điện thoại").fill("12");
      // The browser blocks this first; the server must reject it on its own.
      await page.getByRole("form", { name: "Thông tin customer" }).evaluate((form: HTMLFormElement) => { form.noValidate = true; });
      await page.getByRole("button", { name: "Lưu customer" }).click();
      await expect(page.locator('p[role="alert"]')).toBeVisible();
      await expect(page.getByLabel("Tên công ty")).toHaveValue(company);
      await expect(page.getByLabel("Người liên hệ")).toHaveValue("[DỮ LIỆU MẪU] Liên hệ");
      await page.getByLabel("Số điện thoại").fill("0900000153");
      await page.getByRole("button", { name: "Lưu customer" }).click();
      await expect(page).toHaveURL(/\/customer\/[0-9a-f-]{36}\?ok=/);
    });
    const customerUrl = page.url().split("?")[0]!;

    await test.step("site: tìm rồi mở chi tiết", async () => {
      await page.getByRole("navigation").getByRole("link", { name: "Site", exact: true }).click();
      await page.getByRole("search").getByLabel("Tìm kiếm").fill("e15-" + id);
      await page.getByRole("button", { name: "Lọc" }).click();
      const row = page.getByRole("article", { name: siteName, exact: true });
      await expect(row).toContainText("Cơ bản");
      await expect(row).toContainText(`e15-${id}.solar.localhost`);
      await expect(page.getByRole("article")).toHaveCount(1);
      await row.getByRole("link", { name: siteName }).click();
      await expect(page).toHaveURL(new RegExp("/site/" + id));
      await expect(page.getByRole("button", { name: "Ghost vào CMS" })).toBeDisabled();
      await expect(page.getByRole("link", { name: "Mở site" })).toHaveAttribute("href", new RegExp(`//e15-${id}\\.solar\\.localhost`));
      await expect(page.getByRole("link", { name: "Quản lý tên miền" })).toHaveAttribute("href", "/ten-mien?site=" + siteId);
    });

    await test.step("gắn customer, đổi gói và hạn", async () => {
      const owner = page.getByRole("form", { name: "Customer của site" });
      await owner.getByLabel("Customer", { exact: true }).selectOption({ label: company });
      await owner.getByRole("button", { name: "Lưu customer" }).click();
      await expect(page.getByRole("status")).toBeVisible();
      expect(siteState().customer?.name).toBe(company);
      const plan = page.getByRole("form", { name: "Gói dịch vụ" });
      await plan.getByLabel("Gói", { exact: true }).selectOption("pro");
      await plan.getByLabel("Ngày hết hạn").fill("2040-01-15");
      await plan.getByRole("button", { name: "Lưu gói" }).click();
      await expect.poll(() => siteState().planId).toBe("pro");
      expect(siteState().planExpiresAt).toBe("2040-01-15T16:59:59.999Z");
      await expect(plan.getByLabel("Ngày hết hạn")).toHaveValue("2040-01-15");
    });

    await test.step("tạm ngưng rồi kích hoạt lại", async () => {
      const status = page.getByRole("form", { name: "Trạng thái site" });
      await page.getByText("Tạm ngưng site", { exact: true }).click();
      await status.getByLabel("Lý do").fill("Kiểm thử");
      await status.getByRole("button", { name: "Xác nhận tạm ngưng" }).click();
      await expect.poll(() => siteState().status).toBe("suspended");
      await status.getByRole("button", { name: "Kích hoạt lại" }).click();
      await expect.poll(() => siteState().status).toBe("active");
    });

    await test.step("đổi subdomain: giữ host cũ 90 ngày, giữ username", async () => {
      const rename = page.getByRole("form", { name: "Đổi subdomain" });
      const submit = async (slug: string) => {
        await page.locator("summary").filter({ hasText: "Đổi subdomain" }).click();
        await rename.getByLabel("Subdomain mới").fill(slug);
        await rename.getByRole("button", { name: "Xác nhận đổi subdomain" }).click();
      };
      await submit(`e15-0-${id}`);
      await expect(page).toHaveURL(/loi=duplicate/);
      expect(siteState().slug).toBe("e15-" + id);
      await submit("moi-" + id);
      await expect(page.getByRole("link", { name: "Mở site" })).toHaveAttribute("href", new RegExp(`//moi-${id}\\.solar\\.localhost`));
      const state = siteState();
      expect(state.slug).toBe("moi-" + id);
      expect(state.siteUsers).toEqual([{ username: "e15_admin" }]);
      const [old, current] = state.domains;
      expect(current).toMatchObject({ hostname: `moi-${id}.solar.localhost`, status: "active", isPrimary: true, redirectUntil: null });
      expect(old).toMatchObject({ hostname: `e15-${id}.solar.localhost`, status: "active", isPrimary: false });
      expect((Date.parse(old!.redirectUntil!) - Date.now()) / 86_400_000).toBeCloseTo(90, 1);
      await page.getByRole("link", { name: "Quản lý tên miền" }).click();
      const alias = page.getByRole("article", { name: old!.hostname, exact: true });
      await expect(alias).toContainText("Chuyển hướng đến");
      await expect(alias.getByRole("button")).toHaveCount(0);
    });

    await test.step("nhật ký của site và toàn nền tảng", async () => {
      await page.goto("/site/" + id);
      await page.getByRole("navigation", { name: "Mục của site" }).getByRole("link", { name: "Nhật ký" }).click();
      await expect(page).toHaveURL(/tab=nhat-ky/);
      await expect(page.locator('[data-audit="site.subdomain.change"]')).toHaveCount(1);
      await expect(page.locator('[data-audit="tenant.plan.change"]')).toHaveCount(3);
      await expect(page.locator('[data-audit="site.view"]')).toHaveCount(0);
      await page.goto("/nhat-ky");
      await page.getByLabel("Hành động").fill("site.subdomain.change");
      await page.getByRole("button", { name: "Lọc" }).click();
      await expect(page.locator('[data-audit="site.subdomain.change"]').first()).toContainText("moi-" + id);
      await expect(page.locator('[data-audit]:not([data-audit="site.subdomain.change"])')).toHaveCount(0);
    });

    await test.step("xóa customer chỉ khi không còn site", async () => {
      const remove = async () => {
        await page.goto(customerUrl);
        await page.getByText("Xóa customer", { exact: true }).click();
        await page.getByRole("button", { name: "Xác nhận xóa" }).click();
      };
      await remove();
      await expect(page).toHaveURL(/loi=hasSites/);
      await page.goto("/site/" + id);
      const owner = page.getByRole("form", { name: "Customer của site" });
      await owner.getByLabel("Customer", { exact: true }).selectOption("");
      await owner.getByRole("button", { name: "Lưu customer" }).click();
      await expect(page).toHaveURL(/ok=assigned/);
      expect(siteState().customer).toBeNull();
      await remove();
      await expect(page).toHaveURL(/\/customer\?ok=/);
    });
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

test("E15-S03 danh sách site: phân trang giữ bộ lọc, 390px và khi tắt JavaScript", async ({ page, context, browser }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("sites");
    await enter(page);
    await page.goto("/site?q=" + id);
    await page.getByRole("search").getByLabel("Gói").selectOption("pro");
    await page.getByRole("search").getByLabel("Giao diện").selectOption("t12");
    await page.getByRole("button", { name: "Lọc" }).click();
    await expect(page.getByRole("article")).toHaveCount(25);
    await page.getByRole("navigation", { name: "Phân trang" }).getByRole("link").last().click();
    await expect(page.getByRole("article")).toHaveCount(5);
    await expect(page.getByRole("search").getByLabel("Gói")).toHaveValue("pro");
    // Client navigation back to the unfiltered list must not leave the old choice in the select.
    await page.getByRole("navigation", { name: "Quản trị" }).getByRole("link", { name: "Site", exact: true }).click();
    await expect(page).toHaveURL(/\/site$/);
    await expect(page.getByRole("search").getByLabel("Gói")).toHaveValue("");
    await page.goto("/site?page=abc&q=" + encodeURIComponent("%_" + id));
    await expect(page.getByRole("article")).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/site?q=" + id, "/site/" + id, `/site/${id}?tab=nhat-ky`, "/customer", "/customer/moi", "/nhat-ky"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("nextjs-portal").analyze();
      expect(violations.map(item => [item.id, item.nodes.map(node => node.target)]), path).toEqual([]);
    }
    expect((await page.goto("/site/khong-hop-le"))?.status()).toBe(404);

    const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await context.storageState(),
      baseURL: "http://console.solar.localhost:3002", extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.45" } });
    try {
      const tab = await plain.newPage();
      await tab.goto("/site");
      await tab.getByLabel("Tìm kiếm").fill("e15-" + id);
      await tab.getByRole("button", { name: "Lọc" }).click();
      await expect(tab.getByRole("article")).toHaveCount(1);
    } finally { await plain.close(); }
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

type AccountState = { name: string; role: string; status: string; mustChangePassword: boolean }[];
const account = (name: string) => (JSON.parse(fixture("accountState")) as AccountState).find(user => user.name === name);

test("E15-S04 tài khoản site: tạo, bàn giao, đặt lại, khóa và chuyển owner", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("accounts");
    await enter(page);
    await page.goto("/site/" + id);
    await expect(page.getByRole("navigation", { name: "Mục của site" }).getByRole("link", { name: "Tài khoản" })).toHaveAttribute("href", `/site/${id}/tai-khoan`);
    // Compiling a route for the first time makes `next dev` reload the page, which can swallow a click.
    await page.goto(`/site/${id}/tai-khoan`);
    const row = (name: string) => page.getByRole("article", { name, exact: true });
    const alert = page.getByRole("main").getByRole("alert"), status = page.getByRole("main").getByRole("status");
    const create = async (name: string, identifier: string) => {
      const form = page.getByRole("form", { name: "Tạo tài khoản" });
      await form.getByLabel("Họ và tên").fill(name);
      await form.getByLabel("Email hoặc số điện thoại").fill(identifier);
      await form.getByRole("button", { name: "Tạo và gửi lời mời" }).click();
    };
    const confirm = async (name: string, label: string) => {
      await row(name).locator("summary").filter({ hasText: label }).click();
      await row(name).getByRole("button", { name: `Xác nhận ${label[0]!.toLowerCase()}${label.slice(1)}` }).click();
    };

    await test.step("danh sách chỉ có nhân viên, client chỉ là số lượng", async () => {
      await expect(page.getByRole("article")).toHaveCount(2);
      await expect(page.getByText("Khách hàng của site: 2 tài khoản")).toBeVisible();
      await expect(page.getByText("Khách riêng tư")).toHaveCount(0);
      await expect(row("Trần Bình")).toContainText("2FA: đã bật");
    });

    await test.step("AC1: email đã có ở site A tạo được ở site B, trùng trong site bị báo và giữ dữ liệu đã nhập", async () => {
      await create("Chủ mới", "owner@demo.vn");
      await expect(status).toContainText("owner@demo.vn");
      await expect(row("Chủ mới")).toContainText("Chờ nhận lời mời");
      await create("Trùng tên", "Owner@Demo.vn");
      await expect(alert).toHaveText("Email hoặc số điện thoại này đã có tài khoản trong site.");
      await expect(page.getByLabel("Họ và tên")).toHaveValue("Trùng tên");
      await expect(page.getByRole("article")).toHaveCount(3);
    });

    await test.step("số điện thoại nhận link mời một lần, gửi lại tạo link khác", async () => {
      await create("Qua Zalo", "0901 234 567");
      const link = page.getByLabel("Link mời", { exact: true });
      await expect(link).toHaveValue(new RegExp(`^http://e15-${id}\\.admin\\.solar\\.localhost.*/moi\\?token=`));
      const first = await link.inputValue();
      await row("Qua Zalo").getByRole("button", { name: "Gửi lại lời mời" }).click();
      await expect(link).not.toHaveValue(first);
      await page.reload();
      await expect(link).toHaveCount(0);
    });

    await test.step("AC3: không khóa được owner cuối", async () => {
      await confirm("Bàn Giao", "Khóa tài khoản");
      await expect(alert).toContainText("ít nhất một chủ sở hữu đang hoạt động");
      expect(account("Bàn Giao")?.status).toBe("active");
    });

    await test.step("mật khẩu tạm hiện một lần kèm địa chỉ CMS và tên đăng nhập", async () => {
      await confirm("Bàn Giao", "Tạo mật khẩu tạm");
      await expect(page.getByLabel("Mật khẩu tạm", { exact: true })).toHaveValue(/^[a-z2-9]{16}$/);
      await expect(page.getByLabel("Tên đăng nhập", { exact: true })).toHaveValue("e15_admin");
      await expect(page.getByLabel("Địa chỉ CMS", { exact: true })).toHaveValue(new RegExp(`e15-${id}\\.admin`));
      await expect(row("Bàn Giao")).toContainText("Mật khẩu tạm hết hạn");
      expect(account("Bàn Giao")?.mustChangePassword).toBe(true);
      await page.reload();
      await expect(page.getByLabel("Mật khẩu tạm", { exact: true })).toHaveCount(0);
    });

    await test.step("gỡ 2FA, buộc đặt lại, khóa và mở khóa", async () => {
      await confirm("Trần Bình", "Gỡ 2FA");
      await expect(row("Trần Bình")).toContainText("2FA: chưa bật");
      await confirm("Trần Bình", "Buộc đặt lại mật khẩu");
      await expect(page.getByLabel("Link đặt lại mật khẩu", { exact: true })).toHaveValue(/dat-lai-mat-khau\?token=/);
      await confirm("Trần Bình", "Khóa tài khoản");
      await expect(row("Trần Bình")).toContainText("Đã khóa");
      await row("Trần Bình").getByRole("button", { name: "Mở khóa" }).click();
      await expect(row("Trần Bình")).toContainText("Đang hoạt động");
    });

    await test.step("chuyển quyền chủ sở hữu và nhật ký", async () => {
      await row("Bàn Giao").locator("summary").filter({ hasText: "Chuyển quyền" }).click();
      await row("Bàn Giao").getByLabel("Chủ sở hữu mới").selectOption({ label: "Trần Bình (binh@demo.vn)" });
      await row("Bàn Giao").getByRole("button", { name: "Xác nhận chuyển quyền chủ sở hữu" }).click();
      await expect(row("Trần Bình")).toContainText("Chủ sở hữu");
      expect([account("Trần Bình")?.role, account("Bàn Giao")?.role]).toEqual(["owner", "admin"]);
      await page.goto(`/site/${id}?tab=nhat-ky`);
      await expect(page.locator('[data-audit="staff.owner_transferred"]')).toHaveCount(1);
      await expect(page.locator('[data-audit="staff.invited"]')).toHaveCount(2);
      await expect(page.locator('[data-audit="siteUser.list"]')).toHaveCount(0);
    });
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

test("E15-S04 tài khoản site 390px và tắt JavaScript", async ({ page, context, browser }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("accounts");
    await enter(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const path = `/site/${id}/tai-khoan`;
    await page.goto(path);
    const row = page.getByRole("article", { name: "Bàn Giao", exact: true });
    await row.locator("summary").filter({ hasText: "Tạo mật khẩu tạm" }).click();
    await row.getByRole("button", { name: "Xác nhận tạo mật khẩu tạm" }).press("Enter");
    await expect(page.getByLabel("Mật khẩu tạm", { exact: true })).toBeVisible();
    await row.locator("summary").filter({ hasText: "Chuyển quyền" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("nextjs-portal").analyze();
    expect(violations.map(item => [item.id, item.nodes.map(node => node.target)])).toEqual([]);
    expect((await page.goto("/site/khong-hop-le/tai-khoan"))?.status()).toBe(404);

    const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await context.storageState(),
      baseURL: "http://console.solar.localhost:3002", extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.45" } });
    try {
      const tab = await plain.newPage();
      await tab.goto(path);
      await tab.getByLabel("Họ và tên").fill("Không JS");
      await tab.getByLabel("Email hoặc số điện thoại").fill("0907654321");
      await tab.getByRole("button", { name: "Tạo và gửi lời mời" }).click();
      await expect(tab.getByLabel("Link mời", { exact: true })).toHaveValue(/\/moi\?token=/);
      await expect(tab.getByRole("article", { name: "Không JS", exact: true })).toBeVisible();
    } finally { await plain.close(); }
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

const featureState = () => JSON.parse(fixture("featureState")) as {
  featureOverrides: Record<string, { on: boolean; until?: string; reason: string }>;
  limitOverrides: Record<string, { add: number; reason: string }>; permissionPolicy: { deny?: string[] } };
const cell = (page: Page, row: string, col: string) => page.locator(`${row} [data-col="${col}"]`);

test("E15-S05 tính năng, giới hạn và quyền", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("features");
    await enter(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/site/" + id);
    const path = `/site/${id}/tinh-nang`;
    await expect(page.getByRole("navigation", { name: "Mục của site" }).getByRole("link", { name: "Tính năng & quyền" })).toHaveAttribute("href", path);
    await page.goto(path);
    const status = page.getByRole("main").getByRole("status"), alert = page.getByRole("main").getByRole("alert");
    const edit = async (tab: Page, row: string) => {
      await tab.locator(row).locator("summary").filter({ hasText: "Chỉnh" }).click();
      return tab.locator(row).getByRole("form");
    };

    await test.step("ma trận: gói, tính năng thêm, override hết hạn, phụ thuộc", async () => {
      for (const [key, plan, override, effective] of [["calculator", "Có trong gói", "Mặc định", "Đang bật"], ["press", "Tính năng thêm", "Mặc định", "Đang bật"],
        ["shorts", "Không có", "Mặc định", "Đang tắt"], ["dealer", "Không có", "Bật", "Đang tắt"]] as const) {
        const row = `[data-feature="${key}"]`;
        await expect(cell(page, row, "plan")).toContainText(plan);
        await expect(cell(page, row, "override")).toContainText(override);
        await expect(cell(page, row, "effective")).toContainText(effective);
      }
      await expect(cell(page, '[data-feature="dealer"]', "until")).toContainText("Đã hết hạn 31/01/2026");
    });

    await test.step("bật shorts có hạn; lý do bắt buộc", async () => {
      const form = await edit(page, '[data-feature="shorts"]');
      await expect(form).toHaveAccessibleName("Tính năng Video Shorts");
      await form.getByLabel("Override").selectOption("on");
      await form.getByLabel("Hết hạn").fill("2099-01-31");
      await form.getByLabel("Lý do").fill("   ");
      await form.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(alert).toContainText("Kiểm tra lại lý do");
      expect(featureState().featureOverrides.shorts).toBeUndefined();
      const again = await edit(page, '[data-feature="shorts"]');
      await again.getByLabel("Override").selectOption("on");
      await again.getByLabel("Hết hạn").fill("2099-01-31");
      await again.getByLabel("Lý do").fill("Tặng dùng thử");
      await again.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(status).toHaveText("Đã lưu tính năng của site.");
      await expect(cell(page, '[data-feature="shorts"]', "effective")).toContainText("Đang bật");
      await expect(cell(page, '[data-feature="shorts"]', "until")).toContainText("31/01/2099");
      expect(featureState().featureOverrides.shorts).toEqual({ on: true, until: "2099-01-31T16:59:59.999Z", reason: "Tặng dùng thử" });
      // The old reason is shown, not prefilled: the next change must not be logged under it.
      const saved = await edit(page, '[data-feature="shorts"]');
      await expect(saved).toContainText("Lý do hiện tại: Tặng dùng thử");
      await expect(saved.getByLabel("Lý do", { exact: true })).toHaveValue("");
      await expect(saved.getByLabel("Hết hạn")).toHaveValue("2099-01-31");
      const expired = await edit(page, '[data-feature="dealer"]');
      await expect(expired.getByLabel("Hết hạn")).toHaveValue("");
    });

    await test.step("override hết hạn: chọn sẵn mức của gói, lưu lại không thành vô thời hạn", async () => {
      const users = await edit(page, '[data-limit="users"]');
      await expect(users.getByLabel("Cộng thêm")).toHaveValue("");
      await expect(users.getByLabel("Hết hạn")).toHaveValue("");
      const form = page.locator('[data-feature="dealer"]').getByRole("form");
      await expect(form.getByLabel("Override")).toHaveValue("default");
      await form.getByLabel("Lý do").fill("Lưu lại");
      await form.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(cell(page, '[data-feature="dealer"]', "override")).toContainText("Mặc định");
      expect(featureState().featureOverrides).not.toHaveProperty("dealer");
    });

    await test.step("bật giỏ báo giá khi thiếu danh mục sản phẩm báo rõ vì sao chưa chạy", async () => {
      const form = await edit(page, '[data-feature="quoteCart"]');
      await form.getByLabel("Override").selectOption("on");
      await form.getByLabel("Lý do").fill("Thử");
      await form.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(cell(page, '[data-feature="quoteCart"]', "effective")).toContainText("Cần bật Danh mục sản phẩm");
    });

    await test.step("hai tab: tab cũ không ghi đè", async () => {
      const old = await page.context().newPage();
      await old.goto(path);
      const form = await edit(page, '[data-feature="calculator"]');
      await form.getByLabel("Override").selectOption("off");
      await form.getByLabel("Lý do").fill("Khách yêu cầu");
      await form.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(cell(page, '[data-feature="calculator"]', "effective")).toContainText("Đang tắt");
      const stale = await edit(old, '[data-feature="shorts"]');
      await stale.getByLabel("Override").selectOption("default");
      await stale.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(old.getByRole("main").getByRole("alert")).toContainText("vừa được người khác thay đổi");
      await old.close();
      expect(featureState().featureOverrides).toMatchObject({ shorts: { on: true }, calculator: { on: false, reason: "Khách yêu cầu" } });
    });

    await test.step("trả về mặc định", async () => {
      const form = await edit(page, '[data-feature="calculator"]');
      await form.getByLabel("Override").selectOption("default");
      await form.getByRole("button", { name: "Lưu tính năng" }).click();
      await expect(cell(page, '[data-feature="calculator"]', "override")).toContainText("Mặc định");
      expect(featureState().featureOverrides).not.toHaveProperty("calculator");
    });

    await test.step("cộng thêm người dùng", async () => {
      const row = '[data-limit="users"]', before = Number((await cell(page, row, "effective").innerText()).match(/\d+/)![0]);
      const form = await edit(page, row);
      await form.getByLabel("Cộng thêm").fill("2");
      await form.getByLabel("Lý do").fill("Hợp đồng riêng");
      await form.getByRole("button", { name: "Lưu giới hạn" }).click();
      await expect(status).toHaveText("Đã lưu giới hạn của site.");
      await expect(cell(page, row, "effective")).toContainText(String(before + 2));
      expect(featureState().limitOverrides).toEqual({ users: { add: 2, reason: "Hợp đồng riêng" } });
    });

    await test.step("tắt quyền Quản lý tên miền, nhật ký giữ lý do", async () => {
      const form = page.getByRole("form", { name: "Quyền trong CMS" });
      await form.getByLabel("Quản lý tên miền", { exact: true }).check();
      await form.getByLabel("Lý do (tùy chọn)").fill("Đội vận hành quản lý");
      await form.getByRole("button", { name: "Lưu quyền" }).click();
      await expect(status).toHaveText("Đã lưu quyền của site.");
      await expect(form.getByLabel("Quản lý tên miền", { exact: true })).toBeChecked();
      expect(featureState().permissionPolicy).toEqual({ deny: ["domains.manage"] });
      await page.goto(`/site/${id}?tab=nhat-ky`);
      const log = page.locator('[data-audit="tenant.plan.change"]');
      await expect(log).toHaveCount(7);
      await log.first().locator("summary").click();
      await expect(log.first()).toContainText("Đội vận hành quản lý");
    });
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

test("E15-S05 390px và tắt JavaScript", async ({ page, context, browser }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("features");
    await enter(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const path = `/site/${id}/tinh-nang`;
    await page.goto(path);
    for (const row of ['[data-feature="shorts"]', '[data-limit="users"]']) await page.locator(row).locator("summary").first().press("Enter");
    await expect(page.locator('[data-feature="shorts"]').getByLabel("Lý do")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("nextjs-portal").analyze();
    expect(violations.map(item => [item.id, item.nodes.map(node => node.target)])).toEqual([]);
    expect((await page.goto("/site/khong-hop-le/tinh-nang"))?.status()).toBe(404);

    const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await context.storageState(),
      baseURL: "http://console.solar.localhost:3002", extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.45" } });
    try {
      const tab = await plain.newPage();
      await tab.goto(path);
      const form = tab.getByRole("form", { name: "Quyền trong CMS" });
      await form.getByLabel("Xem thư viện", { exact: true }).check();
      await form.getByRole("button", { name: "Lưu quyền" }).click();
      await expect(tab.getByRole("main").getByRole("status")).toHaveText("Đã lưu quyền của site.");
      expect(featureState().permissionPolicy).toEqual({ deny: ["media.view"] });
    } finally { await plain.close(); }
    expect(errors).toEqual([]);
  } finally { fixture("cleanup"); }
});

const settingState = () => JSON.parse(fixture("settingState")) as Record<string, any>;

test("E15-S06 cấu hình nền tảng", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("features");
    fixture("settings");
    await enter(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Cấu hình nền tảng", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Cấu hình nền tảng" })).toBeVisible();
    const group = (key: string, tab = page) => tab.locator(`[data-setting="${key}"]`);
    const save = (key: string, tab = page) => group(key, tab).getByRole("button", { name: "Lưu", exact: true }).click();
    const saved = (key: string) => expect(group(key).getByRole("status").filter({ hasText: "Đã lưu cấu hình." })).toBeVisible();
    const toggle = async (key: string, name: string) => {
      const control = group(key).getByRole("switch", { name, exact: true });
      // Fields stay disabled until React is ready, and `press` does not wait for that.
      await expect(control).toBeEnabled();
      const before = await control.isChecked();
      await control.press("Space");
      await expect(control).toBeChecked({ checked: !before });
    };
    /** Runs `work` and answers the confirm dialog it opens; returns the dialog text. */
    async function confirming(accept: boolean, work: () => Promise<void>) {
      const text = page.waitForEvent("dialog").then(async dialog => {
        const message = dialog.message();
        await (accept ? dialog.accept() : dialog.dismiss());
        return message;
      });
      await work();
      return text;
    }

    await test.step("kill switch: hủy xác nhận không lưu, đồng ý thì tắt trên mọi site", async () => {
      await toggle("features.disabled", "TikTok");
      expect(await confirming(false, () => save("features.disabled"))).toContain("TikTok");
      expect(settingState()).toEqual({});
      await confirming(true, () => save("features.disabled"));
      await saved("features.disabled");
      expect(settingState()["features.disabled"]).toEqual(["tiktok"]);
      const other = await page.context().newPage();
      await other.goto(`/site/${id}/tinh-nang`);
      await expect(cell(other, '[data-feature="tiktok"]', "effective")).toContainText("Tắt toàn nền tảng");
      await other.close();
    });

    await test.step("bật bảo trì không khóa console: vẫn lưu nhóm khác và tắt được", async () => {
      await toggle("cms.maintenance", "Bật chế độ bảo trì");
      await group("cms.maintenance").getByLabel("Thông báo cho người dùng").fill("Đang nâng cấp tới 22 giờ.");
      await confirming(true, () => save("cms.maintenance"));
      await saved("cms.maintenance");
      expect(settingState()["cms.maintenance"]).toEqual({ enabled: true, message: "Đang nâng cấp tới 22 giờ." });
      await group("site.defaults").getByLabel("Số ngày dùng thử").fill("30");
      await group("site.defaults").getByLabel("Gói mặc định").selectOption("pro");
      await save("site.defaults");
      await saved("site.defaults");
      expect(settingState()["site.defaults"]).toEqual({ trialDays: 30, planId: "pro" });
      await group("site.defaults").getByLabel("Số ngày dùng thử").fill("3");
      expect(await confirming(false, () => save("site.defaults"))).toContain("từ 30 xuống 3");
      expect(settingState()["site.defaults"].trialDays).toBe(30);
      await toggle("cms.maintenance", "Bật chế độ bảo trì");
      await save("cms.maintenance");
      await expect.poll(() => settingState()["cms.maintenance"].enabled).toBe(false);
    });

    await test.step("sai schema: báo lỗi ở đúng trường, không lưu", async () => {
      const trial = group("site.defaults").getByLabel("Số ngày dùng thử");
      await trial.fill("0");
      await expect(trial).toHaveAttribute("aria-invalid", "true");
      await expect(group("site.defaults").getByRole("button", { name: "Lưu", exact: true })).toBeDisabled();
      const link = group("email.offers").getByRole("group", { name: "Zoho Mail" }).getByLabel("Link đối tác");
      await link.fill("http://example.com/doi-tac");
      await expect(link).toHaveAttribute("aria-invalid", "true");
      await expect(group("email.offers").getByRole("button", { name: "Lưu", exact: true })).toBeDisabled();
      const state = settingState();
      expect(state["site.defaults"].trialDays).toBe(30);
      expect(state).not.toHaveProperty(["email.offers"]);
      await link.fill("https://example.com/doi-tac");
      await group("email.offers").getByRole("group", { name: "Zoho Mail" }).getByLabel("Giá tham khảo (đ/người/tháng)").fill("25000");
      await save("email.offers");
      await saved("email.offers");
      expect(settingState()["email.offers"]).toEqual({
        zoho: { monthlyPrice: 25000, affiliateUrl: "https://example.com/doi-tac" }, google: { monthlyPrice: null }, setupFee: null });
    });

    await test.step("hai tab: tab cũ không ghi đè", async () => {
      await page.goto("/cau-hinh");
      const old = await page.context().newPage();
      await old.goto("/cau-hinh");
      await group("ops.alerts").getByLabel("Telegram chat ID").fill("-1001234567890");
      await save("ops.alerts");
      await saved("ops.alerts");
      await group("ops.alerts", old).getByLabel("Telegram chat ID").fill("-100999999999");
      await save("ops.alerts", old);
      await expect(group("ops.alerts", old).getByRole("alert")).toContainText("vừa được người khác thay đổi");
      expect(settingState()["ops.alerts"]).toEqual({ emails: [], telegramChatId: "-1001234567890" });
      await old.close();
      // The saving tab holds the new version, so a second save there is not stale.
      await group("ops.alerts").getByLabel("Telegram chat ID").fill("-1001234567891");
      await save("ops.alerts");
      await expect.poll(() => settingState()["ops.alerts"].telegramChatId).toBe("-1001234567891");
    });

    await test.step("bật lại tính năng, tải lại vẫn đúng, nhật ký ghi lại", async () => {
      await page.reload();
      await expect(group("features.disabled").getByRole("switch", { name: "TikTok", exact: true })).toBeChecked();
      await toggle("features.disabled", "TikTok");
      await save("features.disabled");
      await saved("features.disabled");
      expect(settingState()["features.disabled"]).toEqual([]);
      await page.goto("/nhat-ky?action=platform.setting");
      await expect(page.locator('[data-audit="platform.setting.update"]').first()).toContainText("Sửa cấu hình nền tảng");
      await page.locator('[data-audit="platform.setting.update"]').first().locator("summary").click();
      await expect(page.locator('[data-audit="platform.setting.update"]').first()).toContainText("features.disabled");
    });
    expect(errors).toEqual([]);
  } finally { fixture("settingsCleanup"); fixture("cleanup"); }
});

test("E15-S06 390px, 1440px, bàn phím và axe", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  fixture("create");
  try {
    fixture("settings");
    await enter(page);
    await page.goto("/cau-hinh");
    const tiktok = page.getByRole("switch", { name: "TikTok", exact: true });
    await expect(tiktok).toBeEnabled();
    await tiktok.press("Space");
    await expect(tiktok).toBeChecked();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("nextjs-portal").analyze();
      expect(violations.map(item => [item.id, item.nodes.map(node => node.target)])).toEqual([]);
    }
    expect(errors).toEqual([]);
  } finally { fixture("settingsCleanup"); fixture("cleanup"); }
});
