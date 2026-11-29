import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";

const roles = englishMessages.V2.Roles;
const productRoles = englishMessages.Product.Roles;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 clients role list on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 clients role list shows the three tabs with their counts and each tab's table", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await expect(
      page.getByRole("button", { name: "Active 4" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("columnheader", { name: roles.columns.readyPool }),
    ).toBeVisible();
    await expect(page.getByText("Overdue · 4 business days")).toBeVisible();

    await page.getByRole("button", { name: "Draft 1" }).click();
    await expect(
      page.getByRole("columnheader", { name: roles.columns.missing }),
    ).toBeVisible();
    await expect(page.getByText("Salary band · Hiring manager")).toBeVisible();

    await page.getByRole("button", { name: "Archived 2" }).click();
    await expect(
      page.getByRole("columnheader", { name: roles.columns.closed }),
    ).toBeVisible();
    await expect(page.getByText("12 Oct 2026")).toBeVisible();
  });

  test("v2 clients role list opens on the tab named in the address and ignores an unknown one", async ({
    page,
  }) => {
    await page.goto("/v2/clients?view=archived");
    await expect(
      page.getByRole("button", { name: "Archived 2" }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.goto("/v2/clients?view=nonsense");
    await expect(
      page.getByRole("button", { name: "Active 4" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("v2 clients role list counts only the focused company's roles", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=lumen");

    await expect(page.getByRole("button", { name: "Active 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Draft 0" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Archived 1" }),
    ).toBeVisible();
    const table = page.getByRole("table");
    await expect(table.getByText("Head of Design")).toBeVisible();
    await expect(table.getByText("Founding Engineer")).toHaveCount(0);
  });
});

test.describe("v2 clients role list on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 clients role list scrolls the table inside its card and not the page", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    const region = page.getByRole("region", {
      name: productRoles.table.views.active.title,
    });
    await expect(region).toBeVisible();
    const sizes = await region.evaluate((element) => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(sizes.scroll).toBeGreaterThan(sizes.client);
    await expectNoHorizontalOverflow(page);
  });
});
