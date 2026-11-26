import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingExclusionsFixture,
  readAutonomousSourcingExclusionEvidence,
  type AutonomousSourcingExclusionsFixture,
} from "./autonomous-sourcing-cycle-fixture";
import type { AutonomousSourcingRole } from "./autonomous-sourcing-fixture";
import {
  createAutonomousSourcingReviewFixture,
  type AutonomousSourcingReviewFixture,
  type AutonomousSourcingReviewRole,
} from "./autonomous-sourcing-review-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const autonomous = englishMessages.Product.AutonomousSourcing;
const role = autonomous.role;
const companies = role.companies;
const exclusions = companies.exclusions;
const review = role.review;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingExclusionsFixture;
  reviewFixture: AutonomousSourcingReviewFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingExclusionsFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
  reviewFixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingReviewFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

const companiesLink = (page: Page): Locator =>
  page
    .getByRole("navigation", { name: role.nav.label })
    .getByRole("link", { exact: true, name: role.nav.companies });

const list = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: companies.tableLabel });

/** The rows of the company list, after its header row. */
const rows = (page: Page): Locator =>
  list(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });

const rowOf = (page: Page, name: string): Locator =>
  rows(page).filter({ has: page.getByText(name, { exact: true }) });

const trigger = (page: Page, name: string): Locator =>
  page.getByRole("button", {
    exact: true,
    name: companies.menu.label.replace("{company}", name),
  });

const says = (page: Page, sentence: string): Locator =>
  page.getByRole("status").filter({ hasText: sentence });

const section = (page: Page): Locator =>
  page.getByRole("region", {
    exact: true,
    name: exclusions.section.title,
  });

/** The exclusions the section lists, one item each. */
const exclusionRows = (page: Page): Locator =>
  section(page)
    .getByRole("list", { exact: true, name: exclusions.section.listLabel })
    .getByRole("listitem");

const exclusionRowOf = (page: Page, name: string): Locator =>
  exclusionRows(page).filter({ has: page.getByText(name, { exact: true }) });

const stopExcluding = (page: Page, name: string): Locator =>
  page.getByRole("button", {
    exact: true,
    name: exclusions.section.liftLabel.replace("{company}", name),
  });

const excludedBadge = (row: Locator): Locator =>
  row.getByText(companies.badges.excluded, { exact: true });

const field = (page: Page, name: string): Locator =>
  section(page).getByRole("textbox", { exact: true, name });

async function openCompanies(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${listRoute}/${target.roleId}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(companiesLink(page));
}

async function expectOrder(page: Page, names: readonly string[]) {
  await expect(rows(page)).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    await expect(rows(page).nth(index).getByRole("cell").nth(1)).toContainText(
      name,
    );
  }
}

/**
 * Opens a company's menu from the keyboard and chooses an item with the arrow
 * keys and Enter. Whichever item the menu focuses first, the arrows reach the
 * one asked for.
 */
async function chooseByKeyboard(page: Page, name: string, item: string) {
  // A menu that was just closed can still be leaving the page.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await trigger(page, name).focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const choice = menu.getByRole("menuitem", { exact: true, name: item });
  for (let step = 0; step < 4; step += 1) {
    const focused = await choice.evaluate(
      (element) => element === document.activeElement,
    );
    if (focused) break;
    await page.keyboard.press("ArrowDown");
  }
  await expect(choice).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** Excludes a listed company through its menu and the dialog, by keyboard. */
async function excludeByKeyboard(page: Page, name: string, reason?: string) {
  await chooseByKeyboard(page, name, companies.menu.exclude);
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", {
      name: exclusions.dialog.title.replace("{company}", name),
    }),
  ).toBeVisible();
  const reasonBox = dialog.getByRole("textbox", {
    exact: true,
    name: exclusions.dialog.reason,
  });
  await reasonBox.focus();
  if (reason !== undefined) await page.keyboard.type(reason);
  await dialog
    .getByRole("button", { exact: true, name: exclusions.dialog.confirm })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const reviewRegion = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: review.title });

async function openReview(page: Page, target: AutonomousSourcingReviewRole) {
  await page.goto(`${listRoute}/${target.roleId}/review`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  return waitForLandmark(reviewRegion(page));
}

test.describe("the Role exclusion list", () => {
  test("writes the client company's exclusion when the engine is switched on, with no lookup", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(listRoute);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: autonomous.title }),
    );
    const control = page.getByRole("switch", {
      name: autonomous.switchLabel.replace(
        "{role}",
        fixture.switchRole.roleTitle,
      ),
    });
    await expectHydrated(control);
    const written = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === "POST" &&
        new URL(candidate.url()).pathname === listRoute,
    );
    await control.click();
    expect((await written).ok()).toBe(true);
    await expect(control).toBeChecked();

    await openCompanies(page, fixture.switchRole);
    const client = exclusionRowOf(page, fixture.companyName);
    await expect(client).toBeVisible();
    await expect(
      client.getByText(fixture.companyDomain, { exact: true }),
    ).toBeVisible();
    await expect(
      client.getByText(exclusions.section.source.client_self, { exact: true }),
    ).toBeVisible();
    await expect(
      client.getByText(exclusions.section.always, { exact: true }),
    ).toBeVisible();
    await expect(client.getByRole("button")).toHaveCount(0);

    const evidence = await readAutonomousSourcingExclusionEvidence(
      fixture.switchRole.roleId,
    );
    expect(evidence.exclusions).toEqual([
      {
        displayName: fixture.companyName,
        domain: fixture.companyDomain,
        kind: "client_self",
        lifted: false,
        linkedToCompany: false,
        note: null,
        origin: "system",
      },
    ]);
    expect(evidence.lookups).toBe(0);
  });

  test("excludes a listed company by keyboard, cancels its planned search and leaves paid work alone", async ({
    fixture,
    page,
  }) => {
    const { dispatched, planned, unsearched } = fixture.searchNames;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.searchRole);
    await expectOrder(page, [planned, dispatched, unsearched]);

    await excludeByKeyboard(page, planned, "Shared board member");

    await expect(
      says(
        page,
        `${planned} is excluded. 1 listed company matches. Its planned search was cancelled.`,
      ),
    ).toBeVisible();
    // It stays listed, last, marked in a word, with its reason in a sentence.
    await expectOrder(page, [dispatched, unsearched, planned]);
    const row = rowOf(page, planned);
    await expect(excludedBadge(row)).toBeVisible();
    await expect(row).toContainText("Reason: Shared board member");
    await expect(excludedBadge(rowOf(page, dispatched))).toHaveCount(0);
    await expect(
      exclusionRowOf(page, planned).getByText(/^Added by .+, .+$/u),
    ).toBeVisible();

    // Exclude is not offered again; Pin and Remove stay, and Remove is its own rule.
    await trigger(page, planned).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem")).toHaveText([
      companies.menu.pin,
      companies.menu.remove,
    ]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // The planned search was settled as not sent, at no cost; the dispatched one
    // was not touched; and no company was marked removed.
    const evidence = await readAutonomousSourcingExclusionEvidence(
      fixture.searchRole.roleId,
    );
    expect(evidence.searches.get(planned)).toEqual([
      {
        costMicroUsd: 0,
        failureReason: "company_excluded",
        status: "not_sent",
      },
    ]);
    expect(evidence.searches.get(dispatched)?.map((s) => s.status)).toEqual([
      "dispatched",
    ]);
    expect(evidence.removedCompanies).toEqual([]);
    expect(evidence.exclusions).toEqual([
      expect.objectContaining({
        displayName: planned,
        kind: "member_added",
        lifted: false,
        linkedToCompany: true,
        note: "Shared board member",
        origin: "member",
      }),
    ]);

    // The exclusion is the database's: the order survives a reload.
    await page.reload();
    await expectHydrated(companiesLink(page));
    await expectOrder(page, [dispatched, unsearched, planned]);
  });

  test("excludes a typed name that covers a listed company, and stopping brings it back", async ({
    fixture,
    page,
  }) => {
    const [covered, jasper, kestrel] = fixture.typedNames;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.typedRole);
    await expectOrder(page, [covered, jasper, kestrel]);
    await expect(
      section(page).getByText(exclusions.section.none),
    ).toBeVisible();

    await field(page, exclusions.form.name).fill(fixture.typed.name);
    await field(page, exclusions.form.website).fill(
      `https://www.${fixture.typed.website}/careers`,
    );
    await field(page, exclusions.form.reason).fill("Shared clients");
    await field(page, exclusions.form.name).press("Enter");

    await expect(
      says(
        page,
        `${fixture.typed.name} is excluded. 1 listed company matches.`,
      ),
    ).toBeVisible();
    const added = exclusionRowOf(page, fixture.typed.name);
    await expect(added).toBeVisible();
    await expect(
      added.getByText(fixture.typed.website, { exact: true }),
    ).toBeVisible();
    await expect(added.getByText(/^Added by .+, .+$/u)).toBeVisible();
    await expect(added.getByText("Reason: Shared clients")).toBeVisible();
    await expect(field(page, exclusions.form.name)).toHaveValue("");

    // The listed company whose name starts with it is excluded, and sorts last.
    await expectOrder(page, [jasper, kestrel, covered]);
    const row = rowOf(page, covered);
    await expect(excludedBadge(row)).toBeVisible();
    await expect(row).toContainText("Reason: Shared clients");
    await expect(excludedBadge(rowOf(page, jasper))).toHaveCount(0);
    expect(
      (await readAutonomousSourcingExclusionEvidence(fixture.typedRole.roleId))
        .exclusions,
    ).toEqual([
      expect.objectContaining({
        displayName: fixture.typed.name,
        domain: fixture.typed.website,
        kind: "member_added",
        lifted: false,
        linkedToCompany: false,
      }),
    ]);

    // Stopping to exclude lets the company back in.
    await stopExcluding(page, fixture.typed.name).focus();
    await page.keyboard.press("Enter");
    await expect(
      says(page, `${fixture.typed.name} is no longer excluded.`),
    ).toBeVisible();
    await expect(exclusionRows(page)).toHaveCount(0);
    await expect(excludedBadge(rowOf(page, covered))).toHaveCount(0);
    await expect(rowOf(page, covered)).toContainText(
      companies.status.notSearched,
    );
    await expectOrder(page, [covered, jasper, kestrel]);
    const lifted = await readAutonomousSourcingExclusionEvidence(
      fixture.typedRole.roleId,
    );
    expect(lifted.exclusions).toEqual([
      expect.objectContaining({
        displayName: fixture.typed.name,
        lifted: true,
      }),
    ]);
    expect(lifted.removedCompanies).toEqual([]);
  });

  test("refuses a name with nothing to match and a website that is not one, and stores nothing", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.typedRole);

    await field(page, exclusions.form.name).fill("!!");
    await field(page, exclusions.form.name).press("Enter");
    await expect(says(page, companies.edits.errors.name_invalid)).toBeVisible();
    await expect(field(page, exclusions.form.name)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(field(page, exclusions.form.name)).toHaveValue("!!");

    await field(page, exclusions.form.name).fill("Valid Name");
    await field(page, exclusions.form.website).fill("not a host");
    await field(page, exclusions.form.website).press("Enter");
    await expect(
      says(page, companies.edits.errors.website_invalid),
    ).toBeVisible();
    await expect(field(page, exclusions.form.website)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(field(page, exclusions.form.name)).toHaveAttribute(
      "aria-invalid",
      "false",
    );

    expect(
      (await readAutonomousSourcingExclusionEvidence(fixture.typedRole.roleId))
        .exclusions,
    ).toEqual([]);
  });

  test("hides an excluded company's undecided candidates from Review and brings them back", async ({
    page,
    reviewFixture,
  }) => {
    const target = reviewFixture.excludeRole;
    const [person] = target.people;
    if (person === undefined) throw new Error("The fixture holds one person");
    await page.setViewportSize({ width: 1280, height: 900 });
    const before = await openReview(page, target);
    await expect(
      before.getByRole("heading", { level: 3, name: person.fullName }),
    ).toBeVisible();

    await openCompanies(page, target);
    await excludeByKeyboard(page, target.companyName);
    await expect(
      says(
        page,
        `${target.companyName} is excluded. 1 listed company matches.`,
      ),
    ).toBeVisible();

    const hidden = await openReview(page, target);
    await expect(
      hidden.getByRole("heading", { name: review.empty.title }),
    ).toBeVisible();
    await expect(hidden.getByText(person.fullName)).toHaveCount(0);

    await openCompanies(page, target);
    await stopExcluding(page, target.companyName).focus();
    await page.keyboard.press("Enter");
    await expect(
      says(page, `${target.companyName} is no longer excluded.`),
    ).toBeVisible();

    const back = await openReview(page, target);
    await expect(
      back.getByRole("heading", { level: 3, name: person.fullName }),
    ).toBeVisible();
  });

  for (const width of [320, 390] as const) {
    test(`works at ${width}px with the dialog and the form, and has no accessibility violations`, async ({
      fixture,
      page,
    }, testInfo) => {
      const [lupine, marigold, nutmeg] = fixture.phoneNames;
      await page.setViewportSize({ width, height: 700 });
      await openCompanies(page, fixture.phoneRole);
      await expectOrder(page, [lupine, marigold, nutmeg]);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-exclusions-closed-${width}`,
        page,
        testInfo,
      });

      // The dialog, open.
      await trigger(page, nutmeg).click();
      await page
        .getByRole("menuitem", { exact: true, name: companies.menu.exclude })
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-exclusions-dialog-${width}`,
        page,
        testInfo,
      });
      await page
        .getByRole("dialog")
        .getByRole("button", { exact: true, name: exclusions.dialog.confirm })
        .click();
      await expect(
        says(page, `${nutmeg} is excluded. 1 listed company matches.`),
      ).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // The section with a Member's exclusion, and the form with an error.
      await expect(exclusionRowOf(page, nutmeg)).toBeVisible();
      await field(page, exclusions.form.name).fill("!!");
      await field(page, exclusions.form.name).press("Enter");
      await expect(
        says(page, companies.edits.errors.name_invalid),
      ).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-exclusions-after-${width}`,
        page,
        testInfo,
      });
    });
  }

  test("has no accessibility violations at desktop width with the dialog open", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.phoneRole);
    await trigger(page, fixture.phoneNames[0]).click();
    await page
      .getByRole("menuitem", { exact: true, name: companies.menu.exclude })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-exclusions-desktop",
      page,
      testInfo,
    });
  });
});
