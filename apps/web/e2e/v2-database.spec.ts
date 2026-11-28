import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const database = englishMessages.V2.Database;

function tables(page: Page): Locator {
  return page.getByRole("navigation", { name: database.tables.label });
}

function refreshButton(page: Page): Locator {
  return page.getByRole("button", {
    name: new RegExp(
      `^(?:${database.refresh.button}|${database.refresh.running})$`,
      "u",
    ),
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 database on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 database opens on Companies and switches between the four tables", async ({
    page,
  }) => {
    const response = await page.goto("/v2/database");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(database.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: database.title }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: database.title }),
    ).toHaveCSS("font-family", /Fraunces/iu);

    await expect(
      tables(page).getByRole("button", { name: /^Companies/u }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("9 rows")).toBeVisible();

    await tables(page)
      .getByRole("button", { name: /^Signals/u })
      .click();
    await expect(page.getByText("8 rows")).toBeVisible();
    await expect(
      page.getByText(
        "SELECT * FROM market_signals WHERE is_live ORDER BY occurred_on DESC;",
      ),
    ).toBeVisible();

    await tables(page)
      .getByRole("button", { name: /^People/u })
      .click();
    await expect(page.getByText(database.people.noSignalsTag)).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "Openness" }),
    ).toHaveCount(0);

    await tables(page)
      .getByRole("button", { name: /^Refresh runs/u })
      .click();
    await expect(page.getByText("5 rows")).toBeVisible();
    await expect(page.getByText("Stopped at the daily cap")).toBeVisible();
  });

  test("v2 database opens a company detail and returns focus on Close", async ({
    page,
  }) => {
    await page.goto("/v2/database");

    await page.getByRole("button", { name: "Quillpay" }).click();
    const detail = page.getByRole("region", { name: "Quillpay" });
    await expect(detail).toBeVisible();
    await expect(
      detail.getByRole("heading", { level: 2, name: "Quillpay" }),
    ).toBeFocused();
    await expect(detail.getByText("Headcount, last 12 months")).toBeVisible();
    await expect(detail.getByText("489 → 420")).toBeVisible();
    await expect(
      detail.getByRole("heading", { level: 3, name: /Live signals/u }),
    ).toBeVisible();

    await detail.getByRole("button", { name: database.detail.close }).click();
    await expect(detail).toBeHidden();
    await expect(page.getByRole("button", { name: "Quillpay" })).toBeFocused();

    await page.getByRole("button", { name: "Mosaic Data" }).click();
    await expect(page.getByText(database.detail.noSignals)).toBeVisible();
  });

  test("v2 database runs a simulated refresh and adds the run", async ({
    page,
  }) => {
    await page.goto("/v2/database");
    await expect(
      page.getByText("Uses today's $50 spend cap. $18.60 left."),
    ).toBeVisible();

    await refreshButton(page).click();
    await expect(refreshButton(page)).toBeDisabled();
    await expect(refreshButton(page)).toHaveText(database.refresh.running);

    await expect(
      page.getByText("Refresh finished. $14.40 of today's cap left."),
    ).toBeVisible();
    await expect(refreshButton(page)).toBeEnabled();
    await expect(page.getByText(database.updates.fromManual)).toBeVisible();

    await tables(page)
      .getByRole("button", { name: /^Refresh runs/u })
      .click();
    await expect(page.getByText("6 rows")).toBeVisible();
    await expect(page.getByText(/· just now$/u)).toBeVisible();
  });

  test("v2 database opens on the table named in the address and ignores an unknown one", async ({
    page,
  }) => {
    await page.goto("/v2/database?view=people");
    await expect(page.getByText(database.people.noSignalsTag)).toBeVisible();
    await expect(
      tables(page).getByRole("button", { name: /^People/u }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.goto("/v2/database?view=nonsense");
    await expect(
      tables(page).getByRole("button", { name: /^Companies/u }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("v2 database reaches the failed and scheduled-run states from ?state=", async ({
    page,
  }) => {
    await page.goto("/v2/database?state=refresh-running");
    await expect(refreshButton(page)).toBeDisabled();
    await expect(
      page.getByText(database.refresh.statusScheduledRunning),
    ).toBeVisible();

    await page.goto("/v2/database?state=refresh-fails");
    await refreshButton(page).click();
    await expect(page.getByText(database.refresh.statusFailed)).toBeVisible();
    await expect(refreshButton(page)).toBeEnabled();
  });
});

test.describe("v2 database on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 database stacks the tables above the viewer and scrolls the table inside its card", async ({
    page,
  }) => {
    await page.goto("/v2/database");

    const list = await tables(page).boundingBox();
    const region = page.getByRole("region", { name: "Companies" });
    await expect(region).toBeVisible();
    const viewer = await region.boundingBox();
    expect(list?.y).toBeLessThan(viewer?.y ?? 0);
    expect((list?.y ?? 0) + (list?.height ?? 0)).toBeLessThanOrEqual(
      viewer?.y ?? 0,
    );

    const sizes = await region.evaluate((element) => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(sizes.scroll).toBeGreaterThan(sizes.client);
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 database at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 database has no axe violations with a company open at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/database");
        await expect(
          page.getByRole("heading", { level: 1, name: database.title }),
        ).toBeVisible();
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-database-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-database-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        await page.getByRole("button", { name: "Quillpay" }).click();
        await expect(
          page.getByRole("region", { name: "Quillpay" }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-database-detail-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-database-detail-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
