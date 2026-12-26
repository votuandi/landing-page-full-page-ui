import { expect, test } from "@playwright/test";
import { routes } from "./routes";

for (const route of routes) {
  test(route, async ({ page, colorScheme }) => {
    const theme = colorScheme === "dark" ? "dark" : "light";
    await page.addInitScript((value) => {
      localStorage.setItem("t15-theme", value);
      localStorage.setItem("t15-lang", "vi");
      // Scrolling must not open the timed consultation dialog.
      sessionStorage.setItem("t15-consult-shown", "1");
    }, theme);

    // Cache Components (E5-S06): the router leaves prefetch streams of same-route sibling links (e.g. /chinh-sach/*)
    // unread, so `networkidle` never fires. Navigation is not under test here.
    await page.route(/[?&]_rsc=/, (route) => route.abort());
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const response = await page.goto(route, { waitUntil: "networkidle" });
    expect(response?.status(), `Route ${route} must exist`).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    // Featured projects render all panels during SSR. Wait for the interactive layout before scrolling.
    if (route === "/") await page.locator('[data-section-type="projects"] [role="tabpanel"][hidden]').first().waitFor({ state: "attached" });

    // Scroll through the page: lazy images and islands mount on the way, and their errors must surface.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 600) {
        window.scrollTo({ top: y, behavior: "instant" });
        await new Promise((done) => setTimeout(done, 50));
      }
    });
    await page.waitForLoadState("networkidle");
    expect(errors, "No browser runtime errors").toEqual([]);
  });
}
