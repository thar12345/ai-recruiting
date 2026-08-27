import { expect, test } from "@playwright/test";

import englishMessages from "../messages/en.json";
import spanishMessages from "../messages/es.json";
import { localeCookieName } from "../src/i18n/config";
import { expectNoAccessibilityViolations } from "./accessibility";

test.describe("application shell", () => {
  test("renders an accessible localized home page", async ({
    page,
  }, testInfo) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(englishMessages.App.name);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(
      page.getByRole("heading", { level: 1, name: englishMessages.App.name }),
    ).toBeVisible();
    await expect(page.getByText(englishMessages.HomePage.status)).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "home-light-axe-results",
      page,
      testInfo,
    });
  });

  test("renders Spanish from the locale preference cookie", async ({
    context,
    page,
  }, testInfo) => {
    await context.addCookies([
      {
        name: localeCookieName,
        value: "es",
        url: testInfo.project.use.baseURL,
      },
    ]);

    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByText(spanishMessages.HomePage.status)).toBeVisible();
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      spanishMessages.App.description,
    );
  });

  test("falls back to English for an invalid locale cookie", async ({
    context,
    page,
  }, testInfo) => {
    await context.addCookies([
      {
        name: localeCookieName,
        value: "unsupported",
        url: testInfo.project.use.baseURL,
      },
    ]);

    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByText(englishMessages.HomePage.status)).toBeVisible();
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
