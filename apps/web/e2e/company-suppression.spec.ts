import { type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { createCompanySuppressionFixture } from "./company-suppression-fixture";
import { workspaceMain } from "./landmarks";

const suppression = englishMessages.Product.Company.suppression;

/**
 * Every identifier typed here is synthetic. Playwright writes DOM snapshots,
 * screenshots and traces, and the suppression list renders identifiers by
 * design, so a realistic address would be a real person's contact details
 * sitting in a CI artifact. `example.com` is reserved by RFC 2606.
 */
const syntheticEmail = "chris.delgado@example.com";
const syntheticEmailVariant = "  Chris.Delgado+Warp@Example.COM  ";
const syntheticProfileUrl =
  "https://www.linkedin.com/in/chris-delgado/?trk=nav";

/**
 * `Card` titles are divs across this app, so the card is located by its text
 * rather than by a heading role. Button names are matched exactly because
 * "Suppress" and "Add to suppression" are both substrings of the dialog's
 * "Close add to suppression list" label.
 */
// The card title is briefly present twice while the server-rendered node and
// its hydrated replacement overlap, which fails strict mode on a loaded runner.
// These cases assert the card is reachable, not how many copies exist mid-
// hydration, so they match the first.
function cardTitle(page: Page) {
  return page.getByText(suppression.title, { exact: true }).first();
}

function nameField(page: Page) {
  return page.getByRole("textbox", { name: suppression.form.name });
}

function emailField(page: Page) {
  return page.getByRole("textbox", { name: suppression.form.email });
}

function linkedInField(page: Page) {
  return page.getByRole("textbox", { name: suppression.form.linkedInUrl });
}

async function openDialog(page: Page) {
  await page
    .getByRole("button", { name: suppression.add, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: suppression.dialog.title, exact: true }),
  ).toBeVisible();
}

async function suppress(page: Page) {
  await page
    .getByRole("button", { name: suppression.dialog.confirm, exact: true })
    .click();
}

test.describe("company suppression list", () => {
  test("adds a person from the modal and keeps the list searchable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanySuppressionFixture(
      syntheticSession.ids.memberId,
    );
    await page.goto(`/companies/${fixture.slug}`);

    await expect(cardTitle(page)).toBeVisible();
    await expect(page.getByText("Marcus Lee", { exact: true })).toBeVisible();
    await expect(
      page.getByText("marcus@example.com", { exact: true }),
    ).toBeVisible();

    await openDialog(page);
    await expect(
      page.getByText(suppression.dialog.consequence, { exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "company-suppression-dialog-axe-results",
      page,
      testInfo,
    });

    // Neither identifier: refused, and the modal stays open.
    await nameField(page).fill("Chris Delgado");
    await suppress(page);
    await expect(
      page.getByText(suppression.errors.identifierRequired, { exact: true }),
    ).toBeVisible();
    await expect(emailField(page)).toBeFocused();

    // A malformed profile URL is refused rather than silently dropped.
    await emailField(page).fill(syntheticEmail);
    await linkedInField(page).fill("linkedin.com/company/warp");
    await suppress(page);
    await expect(
      page.getByText(suppression.errors.linkedInUrl, { exact: true }),
    ).toBeVisible();
    await expect(linkedInField(page)).toBeFocused();

    await linkedInField(page).fill(syntheticProfileUrl);
    await suppress(page);

    await expect(
      page.getByRole("heading", {
        name: suppression.dialog.title,
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Chris Delgado", { exact: true }),
    ).toBeVisible();
    await expect(workspaceMain(page).getByRole("status")).toContainText(
      "Chris Delgado",
    );
    await expect(
      page.getByText("3 people suppressed", { exact: true }),
    ).toBeVisible();

    // Search matches the normalized value, not only what was typed.
    const search = page.getByRole("searchbox", {
      name: suppression.searchLabel,
    });
    await search.fill("linkedin.com/in/chris-delgado");
    await expect(
      page.getByText("Chris Delgado", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Marcus Lee", { exact: true })).toHaveCount(0);

    await search.fill("nobody at all");
    await expect(
      page.getByText(suppression.noResults.title, { exact: true }),
    ).toBeVisible();

    await search.fill("");
    await expect(page.getByText("Marcus Lee", { exact: true })).toBeVisible();
  });

  test("treats a repeat add as already suppressed", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanySuppressionFixture(
      syntheticSession.ids.memberId,
    );
    await page.goto(`/companies/${fixture.slug}`);

    await openDialog(page);
    await nameField(page).fill("Marcus Lee");
    await emailField(page).fill(" MARCUS+warp@Example.com ");
    await suppress(page);

    await expect(workspaceMain(page).getByRole("status")).toContainText(
      "was already suppressed",
    );
    await expect(page.getByText("Marcus Lee", { exact: true })).toHaveCount(1);
  });

  test("stays operable at a narrow viewport", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanySuppressionFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/companies/${fixture.slug}`);

    await expect(cardTitle(page)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);

    await openDialog(page);
    await nameField(page).fill("Chris Delgado");
    await emailField(page).fill(syntheticEmailVariant);
    await suppress(page);

    await expect(
      page.getByText("Chris Delgado", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await expect(page).toHaveTitle(englishMessages.App.name);
    await expectNoAccessibilityViolations({
      attachmentName: "company-suppression-mobile-axe-results",
      page,
      testInfo,
    });
  });

  test("closes the modal on escape without adding anyone", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanySuppressionFixture(
      syntheticSession.ids.memberId,
    );
    await page.goto(`/companies/${fixture.slug}`);

    await openDialog(page);
    await nameField(page).fill("Chris Delgado");
    await emailField(page).fill(syntheticEmail);
    await page.keyboard.press("Escape");

    await expect(
      page.getByRole("heading", {
        name: suppression.dialog.title,
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(page.getByText("Chris Delgado", { exact: true })).toHaveCount(
      0,
    );

    // Reopening starts clean rather than restoring a half-finished entry.
    await openDialog(page);
    await expect(nameField(page)).toHaveValue("");
  });
});
