import { expect, test } from "@playwright/test";
import { matrixTypes, matrixThemes, matrixVariants } from "./matrix";

test("lab index matches the registry", async ({ page }) => {
  expect((await page.goto("/lab/sections/matrix"))?.status()).toBe(200);
  const manifest = await page.evaluate(() => ({
    types: Object.fromEntries([...document.querySelectorAll("[data-lab-type]")].map((node) => [
      node.getAttribute("data-lab-type")!,
      node.parentElement!.querySelector("p")!.textContent!.replace(/^Variant:\s*/, "").split(",").map((id) => id.trim()),
    ])),
    themes: [...document.querySelectorAll("main > p")].find((node) => node.textContent?.startsWith("Theme:"))!
      .textContent!.replace(/^Theme:\s*/, "").split(",").map((id) => id.trim()),
  }));
  expect(Object.keys(manifest.types).sort()).toEqual([...matrixTypes].sort());
  expect(manifest.themes.sort()).toEqual([...matrixThemes].sort());
  for (const type of matrixTypes) expect(manifest.types[type].sort()).toEqual([...matrixVariants[type]].sort());
});
