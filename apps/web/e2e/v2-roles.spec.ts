import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const roles = englishMessages.V2.Roles;
const productRoles = englishMessages.Product.Roles;
const create = productRoles.create;
const common = englishMessages.Product.Common;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

function newRoleButton(page: Page) {
  return page.getByRole("button", { name: create.trigger });
}

test.describe("v2 roles on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 roles shows the three tabs with their counts and each tab's table", async ({
    page,
  }) => {
    const response = await page.goto("/v2/roles");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(roles.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: roles.title }),
    ).toBeVisible();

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

  test("v2 roles opens on the tab named in the address and ignores an unknown one", async ({
    page,
  }) => {
    await page.goto("/v2/roles?view=archived");
    await expect(
      page.getByRole("button", { name: "Archived 2" }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.goto("/v2/roles?view=nonsense");
    await expect(
      page.getByRole("button", { name: "Active 4" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("v2 roles links a role to its Sourcing queue", async ({ page }) => {
    await page.goto("/v2/roles");

    await page.getByRole("link", { name: "Founding Engineer" }).click();

    await expect(page).toHaveURL("/v2/sourcing?company=string&role=fe");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.V2.Sourcing.title,
      }),
    ).toBeVisible();
  });

  test("v2 roles filters by role or company", async ({ page }) => {
    await page.goto("/v2/roles");

    await page
      .getByRole("searchbox", { name: roles.search.label })
      .fill("lumen");

    await expect(page.getByText("Head of Design")).toBeVisible();
    await expect(page.getByText("Founding Engineer")).toHaveCount(0);

    await page
      .getByRole("searchbox", { name: roles.search.label })
      .fill("no such role");
    await expect(
      page.getByText("No roles match “no such role”."),
    ).toBeVisible();
  });

  test("v2 roles creates a Draft end to end and returns focus to New role", async ({
    page,
  }) => {
    await page.goto("/v2/roles");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: create.title });
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: create.submit }).click();
    await expect(dialog.getByText(create.company.required)).toBeVisible();
    await expect(dialog.getByText(create.roleTitle.required)).toBeVisible();

    await dialog.getByRole("button", { name: create.company.add }).click();
    await dialog.getByLabel(create.company.newName.label).fill("Acme Labs");
    await dialog.getByLabel(create.roleTitle.label).fill("Growth Lead");
    await dialog.getByRole("button", { name: create.submit }).click();

    await expect(
      dialog.getByRole("button", { name: create.submitting }),
    ).toBeDisabled();
    await expect(dialog).toBeHidden();

    await expect(
      page
        .getByRole("status")
        .getByText("Growth Lead at Acme Labs was created as a Draft."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Draft 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("row", { name: /Growth Lead/u })).toContainText(
      roles.draft.setup.awaitingJobDescription,
    );
    await expect(newRoleButton(page)).toBeFocused();
  });

  test("v2 roles keeps the entries and shows the error when the simulated request fails", async ({
    page,
  }) => {
    await page.goto("/v2/roles");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: create.title });

    await dialog.getByRole("button", { name: "Northwind" }).click();
    await dialog.getByLabel(create.roleTitle.label).fill("Growth Lead");
    await dialog
      .getByLabel(create.managerEmail.label)
      .fill("unavailable@example.com");
    await dialog.getByRole("button", { name: create.submit }).click();

    await expect(dialog.getByText(create.feedback.unavailable)).toBeVisible();
    await expect(dialog.getByLabel(create.roleTitle.label)).toHaveValue(
      "Growth Lead",
    );
    await expect(
      dialog.getByRole("button", { name: create.submit }),
    ).toBeEnabled();
  });

  test("v2 roles asks before discarding a dirty form", async ({ page }) => {
    await page.goto("/v2/roles");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: create.title });
    await dialog.getByLabel(create.roleTitle.label).fill("Growth Lead");

    await page.keyboard.press("Escape");
    const discard = page.getByRole("dialog", { name: create.discard.title });
    await expect(discard).toBeVisible();
    await discard
      .getByRole("button", { name: create.discard.keepEditing })
      .click();
    await expect(discard).toBeHidden();
    await expect(dialog.getByLabel(create.roleTitle.label)).toHaveValue(
      "Growth Lead",
    );

    await dialog.getByRole("button", { name: common.cancel }).click();
    await page
      .getByRole("dialog", { name: create.discard.title })
      .getByRole("button", { name: create.discard.confirm })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(newRoleButton(page)).toBeFocused();
  });

  test("v2 roles shows the empty and unavailable preview states", async ({
    page,
  }) => {
    await page.goto("/v2/roles?state=empty");
    await expect(page.getByText(productRoles.empty.active.title)).toBeVisible();
    await page.getByRole("button", { name: "Draft 0" }).click();
    await expect(page.getByText(productRoles.empty.draft.title)).toBeVisible();

    await page.goto("/v2/roles?state=unavailable");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: productRoles.unavailable.title }),
    ).toBeVisible();
    await expect(newRoleButton(page)).toBeDisabled();
    await page.getByRole("link", { name: roles.retry }).click();
    await expect(page).toHaveURL("/v2/roles");
    await expect(page.getByRole("button", { name: "Active 4" })).toBeVisible();
  });
});

test.describe("v2 roles on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 roles scrolls the table inside its card and not the page", async ({
    page,
  }) => {
    await page.goto("/v2/roles");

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

  test("v2 roles fits the New role modal to the screen", async ({ page }) => {
    await page.goto("/v2/roles");
    await newRoleButton(page).click();
    const dialog = page.getByRole("dialog", { name: create.title });
    await expect(dialog).toBeVisible();

    const box = await dialog.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(box?.height).toBeLessThanOrEqual(844);
    await expect(
      dialog.getByRole("button", { name: create.submit }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 roles at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 roles has no axe violations with the modal closed or open at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2/roles");
        await expect(
          page.getByRole("heading", { level: 1, name: roles.title }),
        ).toBeVisible();
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-roles-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-roles-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        await newRoleButton(page).click();
        await page.getByRole("button", { name: create.company.add }).click();
        await expect(
          page.getByRole("dialog", { name: create.title }),
        ).toBeVisible();
        await page.getByRole("button", { name: create.submit }).click();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-roles-modal-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-roles-modal-${viewport.label}-${scheme}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
      });
    });
  }
}
