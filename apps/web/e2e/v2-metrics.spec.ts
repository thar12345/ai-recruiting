import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const v2 = englishMessages.V2.Metrics;

function keyRates(page: Page): Locator {
  return page.getByRole("region", { name: v2.keyRates.label });
}

function card(page: Page, label: string): Locator {
  return keyRates(page).getByText(label, { exact: true }).locator("..");
}

function chart(page: Page, title: string): Locator {
  return page.locator("figure").filter({
    has: page.getByRole("heading", { level: 3, name: title }),
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 metrics on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 metrics opens on 90 days and switches the window", async ({
    page,
  }) => {
    const response = await page.goto("/v2/metrics");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(v2.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: v2.title }),
    ).toBeVisible();

    const ninety = page.getByRole("button", { name: v2.window.d90 });
    await expect(ninety).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: v2.window.d30 }).click();
    await expect(
      page.getByRole("button", { name: v2.window.d30 }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(ninety).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText(v2.trend.weekly30)).toBeVisible();
  });

  test("v2 metrics shows the count and the 10 needed for client approval", async ({
    page,
  }) => {
    await page.goto("/v2/metrics");

    const client = card(page, v2.keyRates.clientApproval.label);
    await expect(client).toContainText("6 of 9");
    await expect(client).toContainText("10 sent to the client");
    await expect(client).not.toContainText("%");
  });

  test("v2 metrics keeps the tooltip inside the chart at both ends", async ({
    page,
  }) => {
    await page.goto("/v2/metrics");

    const rates = chart(page, v2.charts.rates.title);
    const periods = rates.getByRole("group", { name: v2.charts.rates.title });
    const plot = await periods.boundingBox();
    const buttons = periods.getByRole("button");

    await buttons.first().focus();
    const first = await rates
      .locator('[data-slot="metrics-tooltip"]')
      .boundingBox();
    await page.keyboard.press("End");
    await expect(buttons.last()).toBeFocused();
    const last = await rates
      .locator('[data-slot="metrics-tooltip"]')
      .boundingBox();

    for (const box of [first, last]) {
      expect(box).not.toBeNull();
      expect(plot).not.toBeNull();
      expect(box?.x ?? 0).toBeGreaterThanOrEqual((plot?.x ?? 0) - 1);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
        (plot?.x ?? 0) + (plot?.width ?? 0) + 1,
      );
    }
  });

  test("v2 metrics gives each chart a table view with Too few for a gap", async ({
    page,
  }) => {
    await page.goto("/v2/metrics");

    const rates = chart(page, v2.charts.rates.title);
    await rates.getByText(v2.trend.viewAsTable).click();
    await expect(
      rates.getByRole("columnheader", { name: v2.trend.weekOf }),
    ).toBeVisible();
    await expect(
      rates.getByRole("cell", { name: v2.trend.tooFew }).first(),
    ).toBeVisible();
  });

  test("v2 metrics shows months for 1 year", async ({ page }) => {
    await page.goto("/v2/metrics");

    await page.getByRole("button", { name: v2.window.d365 }).click();
    const rates = chart(page, v2.charts.rates.title);
    await rates.getByText(v2.trend.viewAsTable).click();
    await expect(
      rates.getByRole("columnheader", { name: v2.trend.month }),
    ).toBeVisible();
  });

  test("v2 metrics shows the empty state for Harbor", async ({ page }) => {
    await page.goto("/v2/metrics");

    await page.getByRole("button", { name: "Harbor" }).click();
    await expect(page.getByText(v2.empty)).toBeVisible();
    await expect(keyRates(page)).toHaveCount(0);
  });

  test("v2 metrics adds By cycle and hides By role for one role", async ({
    page,
  }) => {
    await page.goto("/v2/metrics");
    await expect(
      page.getByRole("heading", { level: 2, name: v2.byRole.title }),
    ).toBeVisible();

    await page.getByRole("button", { name: "String", exact: true }).click();
    await page.getByRole("button", { name: "Product Engineer" }).click();

    await expect(
      page.getByRole("heading", {
        level: 2,
        name: v2.breakdowns.cycle.title,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: v2.byRole.title }),
    ).toHaveCount(0);
    expect(page.url()).toContain("company=string");
    expect(page.url()).toContain("role=pe");
  });

  test("v2 metrics reads the outcome figures as Unavailable", async ({
    page,
  }) => {
    await page.goto("/v2/metrics?state=outcome-unavailable");

    const cost = card(page, v2.keyRates.cost.label);
    await expect(cost).toContainText(v2.unavailable.value);
    await expect(cost).not.toContainText("$");
    await expect(card(page, v2.keyRates.approval.label)).toContainText("%");
  });

  test("v2 metrics reads the review figures as Unavailable", async ({
    page,
  }) => {
    await page.goto("/v2/metrics?state=review-unavailable");

    await expect(card(page, v2.keyRates.approval.label)).toContainText(
      v2.unavailable.value,
    );
    await expect(card(page, v2.keyRates.cost.label)).toContainText("$");
  });
});

for (const viewport of [
  { height: 900, label: "desktop", width: 1_440 },
  { height: 844, label: "phone", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 metrics at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 metrics has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/metrics");
        await expect(keyRates(page)).toBeVisible();
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        await expectNoAccessibilityViolations({
          attachmentName: `v2-metrics-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-metrics-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        await page.goto("/v2/metrics?state=outcome-unavailable");
        await expect(keyRates(page)).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-metrics-unavailable-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
      });
    });
  }
}

test.describe("v2 metrics on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 metrics has no horizontal overflow and stacks the charts", async ({
    page,
  }) => {
    await page.goto("/v2/metrics");
    await expect(keyRates(page)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const xs = await Promise.all(
      [
        v2.charts.rates.title,
        v2.charts.approved.title,
        v2.charts.cost.title,
      ].map(async (title) => (await chart(page, title).boundingBox())?.x),
    );
    expect(new Set(xs).size).toBe(1);

    await page.getByRole("button", { name: v2.window.d365 }).click();
    await expectNoHorizontalOverflow(page);
  });
});
