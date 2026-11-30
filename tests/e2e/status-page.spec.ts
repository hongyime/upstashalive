import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("visual regression + a11y: static root status page", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== "http://127.0.0.1:8787") external.push(request.url());
  });

  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: "upstashalive" })).toBeVisible();
  await expect(page.getByText("Daily schedule: 08:17 UTC. Manual probes require the /ping secret.")).toBeVisible();

  // Visual regression: screenshot diff. First run creates baseline; review before committing.
  await expect(page).toHaveScreenshot("status-page.png", { fullPage: true });

  const horizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(horizontalOverflow).toBe(false);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  expect(external).toEqual([]);
});
