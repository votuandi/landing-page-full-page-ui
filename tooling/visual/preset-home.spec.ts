import { expect, test } from "@playwright/test";

test("preset routes isolate chrome, validate ids/theme and expose all configured sections", async ({ page }) => {
  await page.goto("/lab/presets");
  await page.getByRole("link", { name: "Signature · Lumivolt Energy" }).click();
  await expect(page.locator("header")).toHaveCount(1);
  await expect(page.locator("footer")).toHaveCount(1);
  await expect(page.locator("[data-section-type]")).toHaveCount(26);
  await expect(page.locator("[data-section-fallback]")).toHaveCount(0);
  await page.goto("/lab/presets/t15?theme=t15");
  await expect(page.locator("[data-section-type=hero]")).toBeVisible();
  expect((await page.goto("/lab/presets/missing"))?.status()).toBe(404);
  expect((await page.goto("/lab/presets/t15?theme=missing"))?.status()).toBe(404);
});

test("home and subpages share widgets, dark mode, menu and quote cart", async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("t15-consult-shown", "1");
    if (location.pathname === "/") localStorage.setItem("t15-theme", "dark");
  });
  await page.goto("/");
  await expect(page.locator("header")).toHaveCount(1);
  await expect(page.locator("footer")).toHaveCount(1);
  await expect(page.locator('[data-widget="theme-switch"]')).toBeHidden();
  const themeButton = page.locator("[data-section-type=site-header] header").getByRole("button", { name: /giao diện/ });
  // SSR always offers dark mode. Only the hydrated switch reads the current dark theme.
  await expect(themeButton).toHaveAccessibleName("Chuyển sang giao diện sáng");
  await themeButton.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(themeButton).toHaveAccessibleName("Chuyển sang giao diện tối");
  await themeButton.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goto("/san-pham");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("[data-section-type=site-header]")).toHaveCount(1);
  await expect(page.locator("[data-section-type=site-footer]")).toHaveCount(1);
  await expect(themeButton).toHaveAccessibleName("Chuyển sang giao diện sáng");
  await themeButton.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("[data-section-type=site-header] header").getByRole("button", { name: "EN" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.locator("[data-section-type=site-header] header").getByRole("button", { name: "VI" }).click();
  await page.getByRole("button", { name: /Báo giá\s*:\s*thêm/ }).first().click();
  const headerCart = page.locator("[data-section-type=site-header] header [data-header-cart]");
  await expect(headerCart).toHaveAccessibleName(/Giỏ yêu cầu báo giá \(1\)/);
  await headerCart.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-widget="mobile-bottom-nav"]').getByRole("button", { name: "Danh mục" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("preset content, header/footer and commitments remain visible without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    expect((await page.goto("/"))?.status()).toBe(200);
    await expect(page.locator("header")).toHaveCount(1);
    await expect(page.locator("footer")).toHaveCount(1);
    await expect(page.locator("[data-section-type=hero] h1")).toBeVisible();
    await expect(page.locator("[data-section-type=faq] summary").first()).toBeVisible();
    await expect(page.locator('[data-widget="commitments-strip"]')).toContainText("Kỹ sư đến tận nơi đo mái, đọc hóa đơn");
  } finally { await context.close(); }
});

test("lab subpage requests preserve the homepage preset and its server HTML", async ({ request, browser, baseURL }) => {
  for (const subpage of ["giai-phap", "san-pham", "giai-phap"]) {
    expect((await request.get(`/lab/presets/t15?subpage=${subpage}`)).status()).toBe(200);
  }
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    for (const route of ["/lab/presets/t15", "/"]) {
      expect((await page.goto(route))?.status()).toBe(200);
      await expect(page.locator("[data-section-type]")).toHaveCount(26);
      await expect(page.locator("[data-section-type=hero] h1")).toBeVisible();
      await expect(page.locator("[data-section-fallback]")).toHaveCount(0);
    }
  } finally { await context.close(); }
});
