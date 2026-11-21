import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingAddCompanyFixture,
  driveMemberConfirmation,
  readAutonomousSourcingMemberCompanyEvidence,
  type AutonomousSourcingAddCompanyFixture,
} from "./autonomous-sourcing-cycle-fixture";
import {
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const autonomous = englishMessages.Product.AutonomousSourcing;
const role = autonomous.role;
const companies = role.companies;
const add = companies.add;
const listRoute = "/beta/autonomous-sourcing";

/** The row of a refreshed list waits for the page's own five second refresh. */
const refreshed = { timeout: 20_000 } as const;

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingAddCompanyFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      createAutonomousSourcingAddCompanyFixture(syntheticSession.ids.memberId),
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

const addButton = (page: Page): Locator =>
  page.getByRole("button", { exact: true, name: add.trigger });

const dialogOf = (page: Page): Locator => page.getByRole("dialog");

const nameField = (page: Page): Locator =>
  dialogOf(page).getByRole("textbox", { exact: true, name: add.name });

const websiteField = (page: Page): Locator =>
  dialogOf(page).getByRole("textbox", { exact: true, name: add.website });

/** The one status sentence of the dialog. */
const dialogSays = (page: Page, sentence: string): Locator =>
  dialogOf(page).getByRole("status").filter({ hasText: sentence });

async function openCompanies(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${listRoute}/${target.roleId}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(companiesLink(page));
  await expectHydrated(addButton(page));
}

/** Opens the dialog from the keyboard, types the fields and submits with Enter. */
async function addByKeyboard(page: Page, name: string, website?: string) {
  await addButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(
    dialogOf(page).getByRole("heading", { name: add.title }),
  ).toBeVisible();
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Tab");
  await expect(websiteField(page)).toBeFocused();
  if (website !== undefined) await page.keyboard.type(website);
  await page.keyboard.press("Enter");
}

/** Closes the dialog with its Done button, from the keyboard. */
async function closeByKeyboard(page: Page) {
  await dialogOf(page)
    .getByRole("button", { exact: true, name: add.done })
    .focus();
  await page.keyboard.press("Enter");
  await expect(dialogOf(page)).toHaveCount(0);
}

/**
 * Waits until the document's head has stopped changing. An add's answer
 * re-renders the page, and a re-render swaps the title node a moment after the
 * answer shows, so a scan that starts on the answer can find no title.
 */
async function expectHeadSettled(page: Page) {
  await expect(page).toHaveTitle(/\S/u);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const quietMs = 300;
        let timer = setTimeout(done, quietMs);
        const observer = new MutationObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(done, quietMs);
        });
        function done() {
          observer.disconnect();
          resolve();
        }
        observer.observe(document.head, {
          characterData: true,
          childList: true,
          subtree: true,
        });
      }),
  );
  await expect(page).toHaveTitle(/\S/u);
}

async function expectOrder(page: Page, names: readonly string[]) {
  await expect(rows(page)).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    await expect(rows(page).nth(index).getByRole("cell").nth(1)).toContainText(
      name,
    );
  }
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const envelopeKeys = [
  "candidacyId",
  "causationId",
  "companyId",
  "correlationId",
  "outboxEventId",
  "recordId",
  "roleId",
  "schemaVersion",
];

test.describe("adding a company to a Role", () => {
  test("adds a company by keyboard, shows it pending, then confirmed after the Role Brain's companies", async ({
    fixture,
    page,
  }) => {
    const typed = "Zircon Added Synthetic";
    const website = "zircon-added.example.test";
    const canonical = `${typed}, Inc.`;
    await page.setViewportSize({ width: 1280, height: 900 });
    const confirm = await fixture.confirm();
    await openCompanies(page, confirm.role);
    await expectOrder(page, confirm.names);

    await addByKeyboard(page, typed, `https://www.${website}/about`);

    await expect(
      dialogSays(
        page,
        `Checking ${typed} with Exa… It can't be searched until it's confirmed.`,
      ),
    ).toBeVisible();
    await expect(dialogOf(page)).toBeVisible();

    // The company is written pending, with its job and its event, and nothing has
    // been sent to Exa: it waits for the worker.
    const pending = await readAutonomousSourcingMemberCompanyEvidence(
      confirm.role.roleId,
    );
    expect(pending.companies).toEqual([
      expect.objectContaining({
        domain: website,
        name: typed,
        sourceReason: `${typed} (${website})`,
        status: "pending_lookup",
        statusReason: null,
      }),
    ]);
    expect(pending.jobs).toEqual([
      {
        errorCode: null,
        lane: "interactive",
        status: "pending",
        type: "confirm-autonomous-sourcing-target-company-v1",
      },
    ]);
    expect(pending.eventKeys).toEqual([envelopeKeys]);
    expect(pending.auditActions).toEqual([
      "autonomous_sourcing.target_company_added",
    ]);
    expect(pending.lookups).toEqual([]);
    expect(pending.idempotencyRecords).toBe(1);

    // The worker's real doors settle it as confirmed; the dialog follows.
    const added = pending.companies[0]!;
    await driveMemberConfirmation(added.id, {
      domain: website,
      kind: "resolved",
      name: canonical,
    });
    await expect(
      dialogSays(
        page,
        `Confirmed as ${canonical} (${website}). It will be searched in the next cycle.`,
      ),
    ).toBeVisible(refreshed);

    await closeByKeyboard(page);
    await expect(addButton(page)).toBeFocused();
    await expectOrder(page, [...confirm.names, canonical]);
    const row = rowOf(page, canonical);
    await expect(
      row.getByText(companies.groups.member, { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText(`Added as ${typed} (${website})`, { exact: true }),
    ).toBeVisible();
    await expect(row.getByText(companies.status.notSearched)).toBeVisible();

    const settled = await readAutonomousSourcingMemberCompanyEvidence(
      confirm.role.roleId,
    );
    expect(settled.companies).toEqual([
      expect.objectContaining({
        domain: website,
        name: canonical,
        status: "queued",
      }),
    ]);
    expect(settled.jobs.map((job) => job.status)).toEqual(["succeeded"]);
    expect(settled.lookups).toEqual([
      { costMicroUsd: 7_000, hasCycle: false, status: "resolved" },
    ]);
    expect(settled.auditActions).toEqual([
      "autonomous_sourcing.target_company_added",
      "autonomous_sourcing.target_company_checked",
    ]);
  });

  test("says a company Exa does not recognise is not found and will not be searched", async ({
    fixture,
    page,
  }) => {
    const typed = "Nonesuch Synthetic";
    await page.setViewportSize({ width: 1280, height: 900 });
    const notFoundRole = await fixture.notFound();
    await openCompanies(page, notFoundRole);

    await addByKeyboard(page, typed);
    await expect(dialogSays(page, `Checking ${typed} with Exa…`)).toBeVisible();
    const pending = await readAutonomousSourcingMemberCompanyEvidence(
      notFoundRole.roleId,
    );
    await driveMemberConfirmation(pending.companies[0]!.id, {
      kind: "unresolved",
    });

    await expect(
      dialogSays(page, `Exa doesn't recognise ${typed}. It won't be searched.`),
    ).toBeVisible(refreshed);
    await closeByKeyboard(page);
    const row = rowOf(page, typed);
    await expect(
      row.getByText(
        `Not identified. It won't be searched. ${companies.memberReasons.no_match}`,
        { exact: true },
      ),
    ).toBeVisible();

    const evidence = await readAutonomousSourcingMemberCompanyEvidence(
      notFoundRole.roleId,
    );
    expect(evidence.companies).toEqual([
      expect.objectContaining({
        status: "not_found",
        statusReason: "no_match",
      }),
    ]);
    expect(evidence.lookups).toEqual([
      { costMicroUsd: 7_000, hasCycle: false, status: "unresolved" },
    ]);
  });

  test("says an interrupted check is uncertain, was charged once and is never sent again", async ({
    fixture,
    page,
  }) => {
    const typed = "Ambiguous Synthetic";
    await page.setViewportSize({ width: 1280, height: 900 });
    const uncertainRole = await fixture.uncertain();
    await openCompanies(page, uncertainRole);

    await addByKeyboard(page, typed, "ambiguous.example.test");
    await expect(dialogSays(page, `Checking ${typed} with Exa…`)).toBeVisible();
    const pending = await readAutonomousSourcingMemberCompanyEvidence(
      uncertainRole.roleId,
    );
    await driveMemberConfirmation(pending.companies[0]!.id, {
      kind: "interrupted",
    });

    await expect(
      dialogSays(
        page,
        `The check was interrupted, so it won't be repeated. ${typed} won't be searched.`,
      ),
    ).toBeVisible(refreshed);

    const evidence = await readAutonomousSourcingMemberCompanyEvidence(
      uncertainRole.roleId,
    );
    expect(evidence.companies).toEqual([
      expect.objectContaining({
        status: "not_found",
        statusReason: "lookup_interrupted",
      }),
    ]);
    // One lookup, charged the standard price, with no cycle to carry it.
    expect(evidence.lookups).toEqual([
      { costMicroUsd: 7_000, hasCycle: false, status: "interrupted" },
    ]);
    expect(evidence.jobs.map((job) => job.status)).toEqual(["succeeded"]);
  });

  test("refuses a listed, removed or excluded company, a bad name or website and a Role at its cap, and writes nothing", async ({
    fixture,
    page,
  }) => {
    const refusal = await fixture.refusal();
    const { excluded, listed, removed } = refusal.names;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, refusal.role);

    const refuse = async (name: string, sentence: string, website?: string) => {
      await addButton(page).focus();
      await page.keyboard.press("Enter");
      await expect(nameField(page)).toBeFocused();
      await nameField(page).fill(name);
      await websiteField(page).fill(website ?? "");
      await websiteField(page).press("Enter");
      await expect(dialogSays(page, sentence)).toBeVisible();
      // The Member's words stay, so the dialog can be corrected.
      await expect(nameField(page)).toHaveValue(name);
      // The dialog ignores Escape while the add is still pending.
      await expect(
        dialogOf(page).getByRole("button", { exact: true, name: add.submit }),
      ).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(dialogOf(page)).toHaveCount(0);
    };

    await refuse(listed, add.errors.already_listed);
    await refuse(removed, add.errors.target_removed);
    await refuse(excluded, add.errors.company_excluded);
    await refuse("X", add.errors.name_invalid);
    await refuse("Female Founders Synthetic", add.errors.name_refused);
    await refuse(
      "Wheat Synthetic",
      add.errors.website_invalid,
      "https://www.linkedin.com/company/wheat",
    );

    // A cap one lookup cannot fit refuses the next new company, last.
    await withMigrator(async (owner) => {
      await owner.query(
        `update app.autonomous_sourcing_settings
            set monthly_cap_micro_usd = 1
          where role_id = $1::uuid`,
        [refusal.role.roleId],
      );
    });
    await refuse("Wheat Synthetic", add.errors.monthly_cap_reached);

    const evidence = await readAutonomousSourcingMemberCompanyEvidence(
      refusal.role.roleId,
    );
    expect(evidence).toEqual({
      auditActions: [],
      companies: [],
      eventKeys: [],
      idempotencyRecords: 0,
      jobs: [],
      lookups: [],
    });
  });

  test("lists a company added to a Role that has never run a cycle", async ({
    fixture,
    page,
  }) => {
    const typed = "Quincunx Synthetic";
    await page.setViewportSize({ width: 1280, height: 900 });
    const noCycleRole = await fixture.noCycle();
    await openCompanies(page, noCycleRole);
    await expect(rows(page)).toHaveCount(0);
    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toBeVisible();

    await addByKeyboard(page, typed);
    await expect(dialogSays(page, `Checking ${typed} with Exa…`)).toBeVisible();
    await closeByKeyboard(page);

    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toHaveCount(0);
    await expectOrder(page, [typed]);
    const row = rowOf(page, typed);
    await expect(
      row.getByText(companies.groups.member, { exact: true }),
    ).toBeVisible();
    await expect(row.getByText(companies.status.checking)).toBeVisible();
    // The page follows the check on its own, with no cycle to wait for.
    const pending = await readAutonomousSourcingMemberCompanyEvidence(
      noCycleRole.roleId,
    );
    await driveMemberConfirmation(pending.companies[0]!.id, {
      kind: "unresolved",
    });
    await expect(
      row.getByText(
        `Not identified. It won't be searched. ${companies.memberReasons.no_match}`,
        { exact: true },
      ),
    ).toBeVisible(refreshed);
  });

  for (const width of [320, 390] as const) {
    test(`works at ${width}px with the dialog open and closed, and has no accessibility violations`, async ({
      fixture,
      page,
    }, testInfo) => {
      const typed = `Marl Synthetic ${width}`;
      await page.setViewportSize({ width, height: 700 });
      const phone = await fixture.phone();
      await openCompanies(page, phone.role);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-add-company-closed-${width}`,
        page,
        testInfo,
      });

      await addButton(page).click();
      await expect(dialogOf(page)).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-add-company-dialog-${width}`,
        page,
        testInfo,
      });

      await nameField(page).fill(typed);
      await websiteField(page).fill("marl.example.test");
      await dialogOf(page)
        .getByRole("button", { exact: true, name: add.submit })
        .click();
      await expect(
        dialogSays(page, `Checking ${typed} with Exa…`),
      ).toBeVisible();
      // The dialog says it is checking before the page has refreshed. The modal
      // hides the list from the accessibility tree, so the refreshed row is
      // found by its element.
      await expect(page.locator("tr").filter({ hasText: typed })).toBeAttached(
        refreshed,
      );
      await expectHeadSettled(page);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-add-company-pending-${width}`,
        page,
        testInfo,
      });

      await dialogOf(page)
        .getByRole("button", { exact: true, name: add.done })
        .click();
      await expect(dialogOf(page)).toHaveCount(0);
      await expect(rowOf(page, typed)).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-add-company-after-${width}`,
        page,
        testInfo,
      });
    });
  }

  test("has no accessibility violations at desktop width with the dialog open, and its refusal said", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const phone = await fixture.phone();
    await openCompanies(page, phone.role);
    await addButton(page).click();
    await expect(dialogOf(page)).toBeVisible();
    await nameField(page).fill(phone.name);
    await nameField(page).press("Enter");
    await expect(dialogSays(page, add.errors.already_listed)).toBeVisible();
    await expectHeadSettled(page);

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-add-company-desktop",
      page,
      testInfo,
    });
  });
});
