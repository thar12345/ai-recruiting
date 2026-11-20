import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingCompaniesFixture,
  type AutonomousSourcingCompaniesFixture,
} from "./autonomous-sourcing-cycle-fixture";
import type { AutonomousSourcingRole } from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const companies = role.companies;
const notFoundCopy = englishMessages.AppState.notFound;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingCompaniesFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingCompaniesFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

const rolePath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}`;

const companiesLink = (page: Page): Locator =>
  page
    .getByRole("navigation", { name: role.nav.label })
    .getByRole("link", { exact: true, name: role.nav.companies });

const list = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: companies.tableLabel });

/** The rows of the list, after its header row. */
const rows = (page: Page): Locator =>
  list(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });

async function openCompanies(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${rolePath(target)}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(companiesLink(page));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("the Companies section of a Role", () => {
  test("lists every company in the planner's order with its group, reason and status as text", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.listRole);

    await expect(companiesLink(page)).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByText(companies.description, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(companies.engineOff.title, { exact: true }),
    ).toHaveCount(0);
    await expect(
      list(page).getByRole("columnheader").allTextContents(),
    ).resolves.toEqual([
      companies.columns.position,
      companies.columns.company,
      companies.columns.group,
      companies.columns.reason,
      companies.columns.status,
      companies.columns.actions,
    ]);
    const names = fixture.listedNames;
    await expect(rows(page)).toHaveCount(6);
    const order = [
      names.pinned,
      names.searched,
      names.notSearched,
      names.notIdentified,
      names.waiting,
      names.excluded,
    ];
    for (const [index, name] of order.entries()) {
      const row = rows(page).nth(index);
      await expect(row.getByRole("cell").nth(0)).toHaveText(String(index + 1));
      await expect(row.getByRole("cell").nth(1)).toContainText(name);
    }

    // The pinned company leads, and says so in a word.
    const pinned = rows(page).nth(0);
    await expect(pinned).toContainText(companies.badges.pinned);
    await expect(pinned).toContainText(companies.groups.mentioned);
    await expect(pinned).toContainText(names.pinned);
    await expect(pinned).toContainText(companies.status.notSearched);

    // A search that finished says which cycle and how many profiles it found.
    await expect(rows(page).nth(1)).toContainText(
      companies.status.searched
        .replace("{cycle, number, integer}", "1")
        .replace(
          "{profiles, plural, =0 {no profiles found} one {# profile found} other {# profiles found}}",
          "12 profiles found",
        ),
    );

    // Two groups listed one company: both show, each with its own reason.
    const twoGroups = rows(page).nth(2);
    await expect(twoGroups).toContainText(companies.groups.mentioned);
    await expect(twoGroups).toContainText(companies.groups.recommended);
    await expect(twoGroups).toContainText(
      `${companies.groups.mentioned}: ${names.notSearched}`,
    );
    await expect(twoGroups).toContainText(
      `${companies.groups.recommended}: Recommended for payments depth`,
    );

    await expect(rows(page).nth(3)).toContainText(
      `${companies.status.notIdentified.replace(" {reason}", "")} ${companies.reasons.no_match}`,
    );
    await expect(rows(page).nth(4)).toContainText(
      companies.status.awaitingLookup,
    );
    await expect(rows(page).nth(5)).toContainText(companies.badges.removed);
    await expect(rows(page).nth(5)).toContainText(companies.status.removed);
  });

  test("shows the engine-off note above the list when autonomous sourcing is off", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.offRole);

    await expect(
      page
        .getByRole("alert")
        .getByText(companies.engineOff.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("alert")
        .getByText(companies.engineOff.description, { exact: true }),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    const note = await page
      .getByRole("alert")
      .getByText(companies.engineOff.title, { exact: true })
      .boundingBox();
    const table = await list(page).boundingBox();
    expect(note).not.toBeNull();
    expect(table).not.toBeNull();
    expect(note!.y).toBeLessThan(table!.y);
  });

  test("says no companies yet for a switched-on Role that never ran a cycle", async ({
    fixture,
    page,
  }) => {
    await openCompanies(page, fixture.noCycleRole);

    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(companies.empty.description, { exact: true }),
    ).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });

  test("says autonomous sourcing is off, with no list, for a switched-off Role that never ran", async ({
    fixture,
    page,
  }) => {
    await openCompanies(page, fixture.offEmptyRole);

    await expect(
      page.getByText(companies.engineOff.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(companies.engineOff.description, { exact: true }),
    ).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toHaveCount(0);
  });

  for (const [label, roleId] of [
    ["a Role that does not exist", () => randomUUID()],
    ["an id that is not a Role id", () => "not-a-role-id"],
  ] as const) {
    test(`reads ${label} as not found`, async ({ page }) => {
      await page.goto(`${listRoute}/${roleId()}/companies`);

      await expect(page).toHaveTitle(notFoundCopy.documentTitle);
      await expect(
        page.getByRole("heading", { level: 1, name: notFoundCopy.title }),
      ).toBeVisible();
    });
  }

  for (const width of [320, 390] as const) {
    test(`fits a ${width}px phone and has no accessibility violations`, async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 700 });
      await openCompanies(page, fixture.listRole);
      await expect(rows(page)).toHaveCount(6);

      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-companies-phone-${width}`,
        page,
        testInfo,
      });
    });
  }

  test("has no accessibility violations at desktop width", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.listRole);
    await expect(rows(page)).toHaveCount(6);

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-companies-desktop",
      page,
      testInfo,
    });
  });

  test("has no accessibility violations on the engine-off states at phone width", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openCompanies(page, fixture.offRole);
    await expect(
      page
        .getByRole("alert")
        .getByText(companies.engineOff.title, { exact: true }),
    ).toBeVisible();
    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-companies-off-phone",
      page,
      testInfo,
    });
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    test("has no accessibility violations", async ({
      fixture,
      page,
    }, testInfo) => {
      await openCompanies(page, fixture.offRole);
      await expect(rows(page)).toHaveCount(2);

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-companies-dark",
        page,
        testInfo,
      });
    });
  });
});
