import { expect, test } from "@playwright/test";

import { expectNoAccessibilityViolations } from "./accessibility";

test("colour book supports accessible light and dark themes", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("theme", "light");
  });

  const response = await page.goto("/dev/design-system");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Colour book – Provena OS");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("heading", { level: 1, name: "Colour book" }),
  ).toBeVisible();

  const themeButton = page.getByRole("button", { name: "Use dark theme" });

  await expect(themeButton).toBeEnabled();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expectNoAccessibilityViolations({
    attachmentName: "colour-book-light-axe-results",
    include: "main",
    page,
    testInfo,
  });

  await themeButton.click();

  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(
    page.getByRole("button", { name: "Use light theme" }),
  ).toBeEnabled();
  await expectNoAccessibilityViolations({
    attachmentName: "colour-book-dark-axe-results",
    include: "main",
    page,
    testInfo,
  });
});
