import { expect, type Page } from "@playwright/test";

import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

function contrastRatio(foreground: string, background: string) {
  const luminance = (value: string) => {
    const channels = value
      .match(/[\d.]+/g)
      ?.slice(0, 3)
      .map(Number);

    if (!channels || channels.length !== 3) {
      throw new Error(`Unable to parse computed colour: ${value}`);
    }

    const [red, green, blue] = channels.map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];

    return red * 0.2126 + green * 0.7152 + blue * 0.0722;
  };
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));

  return (lighter + 0.05) / (darker + 0.05);
}

async function primaryButtonContrast(page: Page) {
  const button = page.getByRole("button", { name: "Default", exact: true });
  const colours = await button.evaluate((element) => {
    const styles = window.getComputedStyle(element);

    return {
      background: styles.backgroundColor,
      foreground: styles.color,
    };
  });

  return contrastRatio(colours.foreground, colours.background);
}

async function computedBackground(page: Page, label: string) {
  return page
    .getByText(label, { exact: true })
    .locator("..")
    .evaluate((element) => window.getComputedStyle(element).backgroundColor);
}

async function computedWarningBackground(page: Page) {
  return page
    .locator("p")
    .filter({ hasText: /^Warning$/ })
    .locator("..")
    .evaluate((element) => window.getComputedStyle(element).backgroundColor);
}

async function computedButtonBackground(page: Page) {
  return page
    .getByRole("button", { name: "Default", exact: true })
    .evaluate((element) => window.getComputedStyle(element).backgroundColor);
}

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
  await expect(page.locator('[data-typography="hero-title"]')).toHaveCSS(
    "font-size",
    "44px",
  );
  await expect(page.locator('[data-typography="reading"]')).toHaveCSS(
    "font-size",
    "16px",
  );
  await expect(page.locator('[data-typography="display-title"]')).toHaveCSS(
    "font-size",
    "30px",
  );
  await expect(page.locator('[data-typography="display-title"]')).toHaveCSS(
    "font-family",
    /fraunces/i,
  );
  await expect(page.locator('[data-typography="display-title"]')).toHaveCSS(
    "font-weight",
    "400",
  );
  await expect(page.locator('[data-typography="brand-title"]')).toHaveCSS(
    "font-size",
    "20px",
  );
  await expect(page.locator('[data-typography="overlay-title"]')).toHaveCSS(
    "font-size",
    "16px",
  );
  await expect(page.locator('[data-typography="page-title"]')).toHaveCSS(
    "font-family",
    /fraunces/i,
  );
  await expect(page.locator('[data-typography="page-title"]')).toHaveCSS(
    "font-size",
    "24px",
  );
  await expect(page.locator('[data-typography="page-title"]')).toHaveCSS(
    "font-weight",
    "400",
  );
  await expect(page.locator('[data-typography="page-title"]')).toHaveCSS(
    "line-height",
    "28.8px",
  );
  await expect(page.locator('[data-typography="section-title"]')).toHaveCSS(
    "font-size",
    "14px",
  );
  await expect(page.locator('[data-typography="section-title"]')).toHaveCSS(
    "font-weight",
    "600",
  );
  await expect(page.locator('[data-typography="body"]')).toHaveCSS(
    "font-size",
    "13px",
  );
  await expect(page.locator('[data-typography="body"]')).toHaveCSS(
    "line-height",
    "18.85px",
  );
  await expect(page.locator('[data-typography="card-title"]')).toHaveCSS(
    "font-size",
    "12.5px",
  );
  await expect(page.locator('[data-typography="card-title"]')).toHaveCSS(
    "font-weight",
    "600",
  );
  await expect(page.locator('[data-typography="label"]')).toHaveCSS(
    "font-size",
    "11.5px",
  );
  await expect(page.locator('[data-typography="label"]')).toHaveCSS(
    "font-weight",
    "600",
  );
  await expect(page.locator('[data-typography="caption"]')).toHaveCSS(
    "font-size",
    "11px",
  );
  await expect(page.locator('[data-typography="table-heading"]')).toHaveCSS(
    "font-size",
    "10.5px",
  );
  await expect(page.locator('[data-typography="table-heading"]')).toHaveCSS(
    "font-weight",
    "600",
  );
  await expect(page.locator('[data-typography="table-heading"]')).toHaveCSS(
    "letter-spacing",
    "0.63px",
  );
  await expect(
    page.locator('[data-typography-control="small-button"]'),
  ).toHaveCSS("font-size", "12.5px");
  await expect(
    page.locator('[data-typography-control="small-button"]'),
  ).toHaveCSS("font-weight", "600");
  await expect(page.locator('[data-typography-control="select"]')).toHaveCSS(
    "font-size",
    "12.5px",
  );
  await expect(page.locator('[data-typography-control="select"]')).toHaveCSS(
    "font-weight",
    "600",
  );

  for (const [role, size] of [
    ["v2-page-title", "40px"],
    ["v2-section-title", "22px"],
    ["v2-figure", "44px"],
    ["v2-figure-compact", "34px"],
    ["v2-wordmark", "24px"],
    ["v2-body", "14px"],
    ["v2-small", "13px"],
    ["v2-label", "12px"],
    ["v2-mono", "12.5px"],
  ] as const) {
    await expect(page.locator(`[data-typography="${role}"]`)).toHaveCSS(
      "font-size",
      size,
    );
  }
  for (const role of [
    "v2-page-title",
    "v2-section-title",
    "v2-figure",
    "v2-figure-compact",
    "v2-wordmark",
  ]) {
    await expect(page.locator(`[data-typography="${role}"]`)).toHaveCSS(
      "font-family",
      /Fraunces/i,
    );
  }
  await expect(page.locator('[data-typography="v2-page-title"]')).toHaveCSS(
    "font-weight",
    "350",
  );
  await expect(page.locator('[data-typography="v2-body"]')).toHaveCSS(
    "font-family",
    /Figtree/i,
  );
  // The refresh accent is green in every environment; this suite runs local.
  expect(await computedBackground(page, "UI refresh accent")).toBe(
    "rgb(42, 59, 38)",
  );

  const primaryButton = page.getByRole("button", {
    name: "Default",
    exact: true,
  });
  const primaryBackground = await computedBackground(page, "Primary");
  const primaryHoverBackground = await computedBackground(
    page,
    "Primary hover",
  );

  // One accent in every environment, so these hold wherever the suite runs.
  expect(primaryBackground).toBe("rgb(49, 89, 112)");
  expect(await computedWarningBackground(page)).toBe("rgb(138, 75, 0)");
  expect(primaryHoverBackground).not.toBe(primaryBackground);
  await primaryButton.hover();
  await expect
    .poll(() => computedButtonBackground(page))
    .toBe(primaryHoverBackground);
  await expect
    .poll(() => primaryButtonContrast(page))
    .toBeGreaterThanOrEqual(4.5);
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
  const darkPrimaryBackground = await computedBackground(page, "Primary");
  const darkPrimaryHoverBackground = await computedBackground(
    page,
    "Primary hover",
  );

  expect(darkPrimaryBackground).toBe("rgb(181, 212, 228)");
  expect(await computedBackground(page, "UI refresh accent")).toBe(
    "rgb(169, 199, 156)",
  );
  expect(await computedWarningBackground(page)).toBe("rgb(232, 180, 101)");
  expect(darkPrimaryHoverBackground).not.toBe(darkPrimaryBackground);
  await primaryButton.hover();
  await expect
    .poll(() => computedButtonBackground(page))
    .toBe(darkPrimaryHoverBackground);
  await expect
    .poll(() => primaryButtonContrast(page))
    .toBeGreaterThanOrEqual(4.5);
  await expectNoAccessibilityViolations({
    attachmentName: "colour-book-dark-axe-results",
    include: "main",
    page,
    testInfo,
  });
});
