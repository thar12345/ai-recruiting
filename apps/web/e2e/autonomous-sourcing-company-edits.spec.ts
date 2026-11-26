import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingCompanyEditsFixture,
  readAutonomousSourcingCompanyEvidence,
  type AutonomousSourcingCompanyEditsFixture,
} from "./autonomous-sourcing-cycle-fixture";
import type { AutonomousSourcingRole } from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const companies = role.companies;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingCompanyEditsFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingCompanyEditsFixture(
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

/** The rows of the list, after its header row. */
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
    const row = rows(page).nth(index);
    await expect(row.getByRole("cell").nth(0)).toHaveText(String(index + 1));
    await expect(row.getByRole("cell").nth(1)).toContainText(name);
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
  for (let step = 0; step < 3; step += 1) {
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

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const pinned = (row: Locator): Locator =>
  row.getByText(companies.badges.pinned, { exact: true });
const removedBadge = (row: Locator): Locator =>
  row.getByText(companies.badges.removed, { exact: true });

test.describe("editing the companies of a Role", () => {
  test("pins and unpins by keyboard, ranking the pins by when they were pinned", async ({
    fixture,
    page,
  }) => {
    const [larch, maple, nettle, olive] = fixture.pinNames;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.pinRole);
    await expectOrder(page, [larch, maple, nettle, olive]);

    await chooseByKeyboard(page, olive, companies.menu.pin);
    await expect(
      says(page, companies.edits.pinned.replace("{company}", olive)),
    ).toBeVisible();
    await expectOrder(page, [olive, larch, maple, nettle]);
    await expect(pinned(rowOf(page, olive))).toBeVisible();

    // A second pin goes below the first, not above it.
    await chooseByKeyboard(page, nettle, companies.menu.pin);
    await expect(
      says(page, companies.edits.pinned.replace("{company}", nettle)),
    ).toBeVisible();
    await expectOrder(page, [olive, nettle, larch, maple]);
    await expect(pinned(rowOf(page, nettle))).toBeVisible();
    await expect(pinned(rowOf(page, larch))).toHaveCount(0);

    // The menu of a pinned company offers Unpin, and unpinning puts it back.
    await trigger(page, olive).focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("menuitem", { exact: true, name: companies.menu.unpin }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { exact: true, name: companies.menu.pin }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await chooseByKeyboard(page, olive, companies.menu.unpin);
    await expect(
      says(page, companies.edits.unpinned.replace("{company}", olive)),
    ).toBeVisible();
    await expectOrder(page, [nettle, larch, maple, olive]);
    await expect(pinned(rowOf(page, olive))).toHaveCount(0);

    // The order is the database's: it survives a reload.
    await page.reload();
    await expectHydrated(companiesLink(page));
    await expectOrder(page, [nettle, larch, maple, olive]);
    const evidence = await readAutonomousSourcingCompanyEvidence(
      fixture.pinRole.roleId,
    );
    expect([...evidence].map(([name, state]) => [name, state.pinned])).toEqual(
      expect.arrayContaining([
        [nettle, true],
        [olive, false],
        [larch, false],
        [maple, false],
      ]),
    );
  });

  test("removes a company by keyboard, cancels its planned search, and restores it", async ({
    fixture,
    page,
  }) => {
    const { dispatched, planned, unsearched } = fixture.searchNames;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.searchRole);
    await expectOrder(page, [planned, dispatched, unsearched]);

    await chooseByKeyboard(page, planned, companies.menu.remove);
    await expect(
      says(
        page,
        companies.edits.removedCancelled.replace("{company}", planned),
      ),
    ).toBeVisible();

    // It stays listed, last, marked in a word, and offers only Restore.
    await expectOrder(page, [dispatched, unsearched, planned]);
    const row = rowOf(page, planned);
    await expect(removedBadge(row)).toBeVisible();
    await expect(row).toContainText(companies.status.removed);
    await trigger(page, planned).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem")).toHaveText([
      companies.menu.restore,
    ]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // The planned search was settled as not sent, at no cost. The one already
    // dispatched was not touched.
    const removed = await readAutonomousSourcingCompanyEvidence(
      fixture.searchRole.roleId,
    );
    expect(removed.get(planned)).toMatchObject({
      removed: true,
      searches: [
        {
          costMicroUsd: 0,
          failureReason: "target_removed",
          status: "not_sent",
        },
      ],
    });
    expect(removed.get(dispatched)?.searches.map((s) => s.status)).toEqual([
      "dispatched",
    ]);

    await chooseByKeyboard(page, planned, companies.menu.restore);
    await expect(
      says(page, companies.edits.restored.replace("{company}", planned)),
    ).toBeVisible();
    await expectOrder(page, [planned, dispatched, unsearched]);
    await expect(removedBadge(rowOf(page, planned))).toHaveCount(0);
    const restored = await readAutonomousSourcingCompanyEvidence(
      fixture.searchRole.roleId,
    );
    expect(restored.get(planned)).toMatchObject({
      removed: false,
      searches: [{ failureReason: "target_removed", status: "not_sent" }],
    });
  });

  test("leaves a search that was already sent when its company is removed", async ({
    fixture,
    page,
  }) => {
    const { dispatched, planned } = fixture.searchNames;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.searchRole);

    await chooseByKeyboard(page, dispatched, companies.menu.remove);

    await expect(
      says(page, companies.edits.removed.replace("{company}", dispatched)),
    ).toBeVisible();
    await expect(page.getByRole("status").getByText(/cancelled/u)).toHaveCount(
      0,
    );
    await expect(removedBadge(rowOf(page, dispatched))).toBeVisible();
    const evidence = await readAutonomousSourcingCompanyEvidence(
      fixture.searchRole.roleId,
    );
    expect(evidence.get(dispatched)).toMatchObject({
      removed: true,
      searches: [{ failureReason: null, status: "dispatched" }],
    });
    expect(evidence.get(planned)?.searches.map((s) => s.status)).toEqual([
      "planned",
    ]);
  });

  test("tells the second Member the list changed instead of overwriting the first", async ({
    fixture,
    page,
  }) => {
    const [tamarack, umber] = fixture.conflictNames;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.conflictRole);
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(other, fixture.conflictRole);

    await chooseByKeyboard(page, tamarack, companies.menu.pin);
    await expect(
      says(page, companies.edits.pinned.replace("{company}", tamarack)),
    ).toBeVisible();

    // The other tab still shows the company as it was before the pin.
    await chooseByKeyboard(other, tamarack, companies.menu.remove);

    await expect(says(other, companies.edits.errors.conflict)).toBeVisible();
    await expect(says(other, "Removed")).toHaveCount(0);
    const evidence = await readAutonomousSourcingCompanyEvidence(
      fixture.conflictRole.roleId,
    );
    expect(evidence.get(tamarack)).toMatchObject({
      pinned: true,
      removed: false,
    });
    expect(evidence.get(umber)).toMatchObject({
      pinned: false,
      removed: false,
    });

    // The refused tab refreshed itself and shows the first change.
    await expect(pinned(rowOf(other, tamarack))).toBeVisible();
    await expect(removedBadge(rowOf(other, tamarack))).toHaveCount(0);
    await other.close();
  });

  for (const width of [320, 390] as const) {
    test(`works at ${width}px with the menu open or closed and has no accessibility violations`, async ({
      fixture,
      page,
    }, testInfo) => {
      const [vetch, willow, yarrow] = fixture.phoneNames;
      await page.setViewportSize({ width, height: 700 });
      await openCompanies(page, fixture.phoneRole);
      await expectOrder(page, [vetch, willow, yarrow]);

      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-company-edits-closed-${width}`,
        page,
        testInfo,
      });

      await trigger(page, yarrow).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-company-edits-open-${width}`,
        page,
        testInfo,
      });

      await page
        .getByRole("menuitem", { exact: true, name: companies.menu.pin })
        .click();
      await expect(
        says(page, companies.edits.pinned.replace("{company}", yarrow)),
      ).toBeVisible();
      await expectOrder(page, [yarrow, vetch, willow]);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-company-edits-after-${width}`,
        page,
        testInfo,
      });
    });
  }

  test("has no accessibility violations at desktop width with a menu open", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.phoneRole);
    await trigger(page, fixture.phoneNames[0]).click();
    await expect(page.getByRole("menu")).toBeVisible();

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-company-edits-desktop",
      page,
      testInfo,
    });
  });
});
