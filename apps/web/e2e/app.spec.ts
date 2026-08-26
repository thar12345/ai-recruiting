import { expect, test } from "@playwright/test";

import { expectNoAccessibilityViolations } from "./accessibility";

test.describe("application shell", () => {
  test("renders an accessible localized home page", async ({
    page,
  }, testInfo) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Provena OS");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByRole("heading", { level: 1, name: "Provena OS" }),
    ).toBeVisible();
    await expect(page.getByText("Foundation ready")).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "home-light-axe-results",
      page,
      testInfo,
    });
  });

  test("applies an accessible persisted dark theme", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("theme", "dark");
    });

    await page.goto("/");

    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window
            .getComputedStyle(document.documentElement)
            .getPropertyValue("color-scheme"),
        ),
      )
      .toBe("dark");
    await expectNoAccessibilityViolations({
      attachmentName: "home-dark-axe-results",
      page,
      testInfo,
    });
  });
});
