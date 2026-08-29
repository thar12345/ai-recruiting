import { expect, test } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";

test.describe("application shell", () => {
  test("redirects home into the accessible roles workspace", async ({
    page,
  }, testInfo) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL("/roles");
    await expect(page).toHaveTitle(englishMessages.App.name);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Roles.title,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", {
        name: englishMessages.Product.Shell.navigationLabel,
      }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "roles-light-axe-results",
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
    await expect(page).toHaveURL("/roles");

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
