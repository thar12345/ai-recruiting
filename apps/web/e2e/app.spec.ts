import { expect, test } from "@playwright/test";

import englishMessages from "../messages/en.json";
import spanishMessages from "../messages/es.json";
import { localeCookieMaxAge, localeCookieName } from "../src/i18n/config";
import { expectNoAccessibilityViolations } from "./accessibility";
import { requireProjectBaseUrl } from "./project";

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
        url: requireProjectBaseUrl(testInfo),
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
        url: requireProjectBaseUrl(testInfo),
      },
    ]);

    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByText(englishMessages.HomePage.status)).toBeVisible();
  });

  test("changes and persists the locale without changing the URL", async ({
    context,
    page,
  }, testInfo) => {
    await page.goto("/");

    await page
      .getByRole("button", {
        name: englishMessages.LocaleSwitcher.options.es,
      })
      .click();

    await expect(page).toHaveURL("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByText(spanishMessages.HomePage.status)).toBeVisible();
    await expect(page).toHaveTitle(spanishMessages.App.name);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      spanishMessages.App.description,
    );
    await expect(
      page.getByRole("button", {
        name: spanishMessages.LocaleSwitcher.options.es,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expectNoAccessibilityViolations({
      attachmentName: "home-spanish-axe-results",
      page,
      testInfo,
    });

    const localeCookie = (await context.cookies()).find(
      (cookie) => cookie.name === localeCookieName,
    );

    expect(localeCookie).toMatchObject({
      httpOnly: false,
      path: "/",
      sameSite: "Lax",
      secure: true,
      value: "es",
    });
    expect(localeCookie?.expires).toBeGreaterThan(
      Date.now() / 1000 + localeCookieMaxAge - 60,
    );

    await page.reload();

    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByText(spanishMessages.HomePage.status)).toBeVisible();

    await page
      .getByRole("button", {
        name: spanishMessages.LocaleSwitcher.options.en,
      })
      .click();

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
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
