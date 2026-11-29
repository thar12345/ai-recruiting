import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";

const views = englishMessages.Product.Roles.table.views;

function roleList(page: Page, view: keyof typeof views) {
  return page.getByRole("list", { name: views[view].title });
}

async function expectRowNames(rows: Locator, names: readonly string[]) {
  await expect
    .poll(() =>
      rows.evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-label")),
      ),
    )
    .toEqual(names);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 clients role list on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 clients role list shows each tab as rows of role, company and stage", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await expect(
      page.getByRole("button", { name: "Active 4" }),
    ).toHaveAttribute("aria-pressed", "true");
    const active = roleList(page, "active").getByRole("button");
    await expect(active).toHaveCount(4);
    await expectRowNames(active, [
      "Founding Engineer, String, Round 3 · sourcing",
      "Product Engineer, String, Paused",
      "Senior Account Executive, Northwind, Round 1 · outreach",
      "Head of Design, Lumen, Interviewing",
    ]);
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await expect(page.getByRole("columnheader")).toHaveCount(0);
    await expect(page.getByText(/contacted|overdue/iu)).toHaveCount(0);

    await page.getByRole("button", { name: "Draft 1" }).click();
    await expectRowNames(roleList(page, "draft").getByRole("button"), [
      "Growth Marketer, Northwind, Role Brain building",
    ]);

    await page.getByRole("button", { name: "Archived 2" }).click();
    await expectRowNames(roleList(page, "archived").getByRole("button"), [
      "Staff Engineer, Lumen, Hired · 12 Oct",
      "Brand Designer, String, Cancelled · 28 Sep",
    ]);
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
    const list = roleList(page, "active");
    await expect(list.getByRole("button")).toHaveCount(1);
    await expect(list.getByText("Head of Design")).toBeVisible();
    await expect(list.getByText("Founding Engineer")).toHaveCount(0);
  });

  test("v2 clients role list names the company in an empty tab", async ({
    page,
  }) => {
    await page.goto("/v2/clients?company=harbor&view=archived");

    await expect(page.getByText("No archived roles at Harbor.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Archived 0" }),
    ).toBeVisible();
  });

  test("v2 clients role list opens a role with a click and Back returns to the list", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await roleList(page, "active")
      .getByRole("button", { name: /^Founding Engineer, / })
      .click();

    await expect(page).toHaveURL(/\/v2\/clients\?.*role=fe/u);
    await expect(
      page.getByRole("region", { name: "Founding Engineer" }),
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL("/v2/clients");
    await expect(roleList(page, "active").getByRole("button")).toHaveCount(4);
  });

  test("v2 clients role list opens a row from the keyboard with a visible focus ring", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    const row = roleList(page, "active").getByRole("button", {
      name: /^Head of Design, /,
    });
    await row.focus();
    await expect(row).toBeFocused();
    await expect(row).toHaveCSS("outline-style", "solid");
    await expect(row).toHaveCSS("outline-width", "2px");

    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/role=hod/u);
    await expect(
      page.getByRole("region", { name: "Head of Design" }),
    ).toBeVisible();
  });

  test("v2 clients role list opens an archived role", async ({ page }) => {
    await page.goto("/v2/clients?view=archived");

    await roleList(page, "archived")
      .getByRole("button", { name: /^Staff Engineer, / })
      .click();

    await expect(page).toHaveURL(/role=archived-staff-engineer/u);
    await expect(
      page.getByRole("region", { name: "Staff Engineer" }),
    ).toContainText("12 Oct 2026");
  });
});

test.describe("v2 clients role list on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 clients role list keeps every tag in view and does not scroll sideways", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    await expect(roleList(page, "active").getByRole("button")).toHaveCount(4);
    await expect(
      page.getByRole("region", { name: views.active.title }),
    ).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    const tags = roleList(page, "active").locator('[data-slot="v2-tag"]');
    await expect(tags).toHaveCount(4);
    for (const index of [0, 1, 2, 3]) {
      const box = await tags.nth(index).boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
      expect(box?.x).toBeGreaterThanOrEqual(0);
    }

    await page.getByRole("button", { name: "Archived 2" }).click();
    await expect(roleList(page, "archived").getByRole("button")).toHaveCount(2);
    await expectNoHorizontalOverflow(page);
  });
});
