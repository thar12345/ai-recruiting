import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const copy = englishMessages.V2.Candidates;
const chips = englishMessages.V2.Kit.focusChips;
const summaryAll = "10 approved · 9 enriched · 8 verified emails";

function nameButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function detailHeading(page: Page, name: string) {
  return page.getByRole("heading", { level: 2, name, exact: true });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 candidates on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 candidates lists ten approved candidates with the summary", async ({
    page,
  }) => {
    await page.goto("/v2/candidates");

    await expect(
      page.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    await expect(page.getByText(summaryAll)).toBeVisible();
    await expect(page.getByRole("row")).toHaveCount(11);
  });

  test("v2 candidates enriches Oliver Grant and shows the verified email", async ({
    page,
  }) => {
    await page.goto("/v2/candidates");

    await nameButton(page, "Oliver Grant").click();
    await expect(nameButton(page, "Oliver Grant")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(detailHeading(page, "Oliver Grant")).toBeFocused();

    await page.getByRole("button", { name: copy.detail.enrichNow }).click();
    const running = page.getByRole("button", { name: copy.detail.enriching });
    await expect(running).toBeDisabled();
    await expect(running).toHaveAttribute("aria-busy", "true");

    await expect(page.getByText("oliver.grant@example.com")).toBeVisible();
    await expect(
      page.getByRole("button", { name: copy.detail.rerun }),
    ).toBeEnabled();
    await expect(page.getByText(copy.checked.justNow).first()).toBeVisible();
    await expect(
      page.getByText("10 approved · 10 enriched · 9 verified emails"),
    ).toBeVisible();
  });

  test("v2 candidates reports a failed re-run for Ben Carter", async ({
    page,
  }) => {
    await page.goto("/v2/candidates");

    await nameButton(page, "Ben Carter").click();
    await page.getByRole("button", { name: copy.detail.rerun }).click();

    await expect(
      page.getByRole("alert").filter({ hasText: copy.detail.enrichFailed }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: copy.detail.rerun }),
    ).toBeEnabled();
    await expect(page.getByText(summaryAll)).toBeVisible();
  });

  test("v2 candidates offers no enrichment for an opted-out candidate", async ({
    page,
  }) => {
    await page.goto("/v2/candidates");

    await nameButton(page, "Marcus Hill").click();

    await expect(detailHeading(page, "Marcus Hill")).toBeVisible();
    await expect(
      page.getByRole("button", { name: copy.detail.rerun }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: copy.detail.enrichNow }),
    ).toHaveCount(0);
    await expect(
      page.getByText("On the do-not-contact list since Nov 24"),
    ).toBeVisible();
    await expect(page.getByText(copy.detail.blocked)).toBeVisible();
  });

  test("v2 candidates filters by company and shows the empty state for Harbor", async ({
    page,
  }) => {
    await page.goto("/v2/candidates");

    await page.getByRole("button", { name: "String", exact: true }).click();
    await expect(page.getByRole("row")).toHaveCount(6);
    await page.getByRole("button", { name: "Product Engineer" }).click();
    await expect(page.getByRole("row")).toHaveCount(2);

    await page.getByRole("button", { name: "Harbor", exact: true }).click();
    await expect(page.getByText(copy.empty.title)).toBeVisible();
    await expect(page.getByText(chips.noRoles)).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
  });

  test("v2 candidates opens on the company and role in the link", async ({
    page,
  }) => {
    await page.goto("/v2/candidates?company=string&role=pe");

    await expect(page.getByRole("row")).toHaveCount(2);
    await expect(nameButton(page, "Ravi Patel")).toBeVisible();
  });

  test("v2 candidates opens profile links in a new tab and never links mail or phone", async ({
    page,
  }) => {
    await page.goto("/v2/candidates");
    await nameButton(page, "Priya Raman").click();

    const links = page.getByRole("link", { name: /opens in a new tab/u });
    await expect(links).toHaveCount(2);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    await expect(
      page.locator('a[href^="mailto:"], a[href^="tel:"]'),
    ).toHaveCount(0);
  });
});

test.describe("v2 candidates on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 candidates scrolls the table inside its card", async ({ page }) => {
    await page.goto("/v2/candidates");

    const region = page.getByRole("region", { name: copy.table.title });
    await expect(region).toBeVisible();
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
    test.describe(`v2 candidates at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 candidates has no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/candidates");
        await nameButton(page, "Priya Raman").click();
        await expect(detailHeading(page, "Priya Raman")).toBeVisible();

        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-candidates-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-candidates-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      });
    });
  }
}
