import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { approveCandidate } from "./candidate-decision";
import {
  approveAndNextButton,
  openCandidate,
  openReviewStep,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  finishSourcingScanRun,
  readCandidacyFootprintByFullName,
  seedSourcingStrategy,
  settleLinkedInImport,
  settleSourcingScanPage,
  suppressLinkedInProfileForRole,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const imports = sourcing.linkedinImport;

/** One requirement, so a current Account Executive is an unambiguous Match and
 * anyone else is judged against it and found short. */
const checklistSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
    Object.freeze({
      companyIds: null,
      field: "past_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Sales Development Representative"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "title-held",
      label: "Currently an Account Executive",
      rule: Object.freeze({
        kind: "title_held" as const,
        scope: "current" as const,
        values: Object.freeze(["Account Executive"]),
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

function accountExecutive(
  fullName: string,
): Omit<SourcingRunResultFixtureRow, "linkedinUrl" | "providerRank"> {
  return {
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    employment: {
      current: [{ employerName: "Ramp", title: "Account Executive" }],
    },
    fullName,
    headline: "Account Executive at Ramp",
    profileSchemaVersion: 4,
  };
}

function searchRow(
  fullName: string,
  slug: string,
  providerRank: number,
): SourcingRunResultFixtureRow {
  return {
    ...accountExecutive(fullName),
    linkedinUrl: `https://www.linkedin.com/in/${slug}`,
    providerRank,
  };
}

const sophia = "Sophia Armitano";
const sophiaUrl = "https://www.linkedin.com/in/sophia-armitano";
const caseyUrl = "https://www.linkedin.com/in/casey-offtitle";
const blockedUrl = "https://www.linkedin.com/in/blocked-person";
const missingUrl = "https://www.linkedin.com/in/missing-person";

async function seedApprovedChecklistRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    checklistSpec,
    "Current title includes Account Executive",
    "Requirements: Currently an Account Executive",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestSearch(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
  expect((await actionResponse).ok()).toBe(true);
}

/** The run picker while an import run is in view: it names the run an import. */
function importRunPicker(page: Page): Locator {
  return page.getByRole("button", { name: /^Import \d+ · / });
}

function importButton(page: Page): Locator {
  return page.getByRole("button", { name: imports.action, exact: true });
}

function importDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: imports.dialog.title });
}

async function submitImport(page: Page, dialog: Locator): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await dialog.getByRole("button", { name: imports.dialog.submit }).click();
  expect((await actionResponse).ok()).toBe(true);
}

/** One import's section of the Imports card, newest first. */
function importSection(page: Page, index = 0): Locator {
  return page
    .getByRole("region", {
      name: new RegExp(`^${imports.card.sourceLabel}`, "u"),
    })
    .nth(index);
}

function importRow(section: Locator, text: string | RegExp): Locator {
  return section.getByRole("listitem").filter({ hasText: text });
}

test.describe("importing LinkedIn profiles into a Role's review queue", () => {
  test("reuses an approved person, records each URL's outcome and retries only the failed one", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(300_000);
    const memberId = syntheticSession.ids.memberId;
    const fixture = await createSourcingFixture(memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, memberId);

    // A search finds Sophia, and she is approved for the Role.
    await requestSearch(page);
    await settleSourcingScanPage(fixture.roleId, 1, [
      searchRow(sophia, "sophia-armitano", 1),
      searchRow("Riley Searchmate", "riley-searchmate", 2),
    ]);
    expect((await finishSourcingScanRun(fixture.roleId, 2)).stopReason).toBe(
      "pool_exhausted",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing?step=review`);
    await openCandidate(page, sophia);
    await approveCandidate(page, approveAndNextButton(page));
    const approved = await readCandidacyFootprintByFullName(
      fixture.roleId,
      sophia,
    );
    expect(approved).toMatchObject({ candidacies: 1, state: "cpl_approved" });

    await suppressLinkedInProfileForRole(
      fixture.roleId,
      memberId,
      "Blocked Person",
      "blocked-person",
    );

    // A line that is not a profile address refuses the whole paste, names the
    // line, keeps what was typed and stores nothing.
    await expect(importButton(page)).toBeEnabled();
    await importButton(page).click();
    const dialog = importDialog(page);
    await expect(dialog).toBeVisible();
    const field = dialog.getByLabel(imports.dialog.label);
    const refused = [sophiaUrl, "https://example.com/in/not-linkedin"].join(
      "\n",
    );
    await field.fill(refused);
    await dialog.getByRole("button", { name: imports.dialog.submit }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Line 2 is not a LinkedIn profile URL.",
    );
    await expect(field).toHaveValue(refused);
    await expect(dialog.getByText(imports.dialog.consequence)).toBeVisible();

    // Fixed, with a repeated address and a tracking suffix that normalize away.
    await field.fill(
      [
        sophiaUrl,
        "linkedin.com/in/Jordan-Importer/?utm_source=share",
        caseyUrl,
        blockedUrl,
        missingUrl,
        "https://www.linkedin.com/in/jordan-importer",
      ].join("\n"),
    );
    await submitImport(page, dialog);
    await expect(dialog).toBeHidden();

    // The request is stored and shown while the worker has done nothing yet:
    // every URL waits, and a second import cannot start.
    await expect(importSection(page).getByRole("status")).toHaveText(
      "0 of 5 processed",
    );
    await expect(
      importRow(importSection(page), "missing-person"),
    ).toContainText(imports.outcome.pending);
    await expect(importButton(page)).toBeDisabled();
    await expect(
      importSection(page).getByText(/^Imported by .+ on /u),
    ).toBeVisible();
    // Importing alone changes no decision.
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, sophia),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });

    // The worker settles each URL on its own step. Sophia is already on the
    // Role and the blocked person is suppressed, so neither is fetched.
    const settled = await settleLinkedInImport(fixture.roleId, [
      { kind: "stopped" },
      { kind: "imported", row: accountExecutive("Jordan Importer") },
      {
        kind: "imported",
        row: {
          currentCompanyName: "Pipes Inc",
          currentTitle: "Plumber",
          employment: {
            current: [{ employerName: "Pipes Inc", title: "Plumber" }],
          },
          fullName: "Casey Offtitle",
          headline: "Plumber at Pipes Inc",
          profileSchemaVersion: 4,
        },
      },
      { kind: "stopped" },
      { errorCode: "profile_not_found", kind: "failed" },
    ]);
    expect(settled.claims).toEqual([
      "duplicate",
      "row",
      "row",
      "suppressed",
      "row",
    ]);
    expect(settled.completion).toBe("completed");

    await page.goto(`/roles/${fixture.roleId}/sourcing?step=review`);
    const section = importSection(page);
    await expect(section.getByRole("status")).toHaveText(
      "2 imported · 1 already on this role · 1 suppressed · 1 failed",
    );
    await expect(importRow(section, sophia)).toContainText(
      imports.outcome.alreadyApproved,
    );
    await expect(importRow(section, "Jordan Importer")).toContainText(
      imports.outcome.readyToReview,
    );
    await expect(importRow(section, "Casey Offtitle")).toContainText(
      imports.outcome.readyToReview,
    );
    await expect(importRow(section, "blocked-person")).toContainText(
      imports.outcome.suppressed,
    );
    await expect(importRow(section, "missing-person")).toContainText(
      imports.failed.profileNotFound,
    );
    // Neither the approved person nor anyone else was duplicated or reset.
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, sophia),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Jordan Importer"),
    ).toMatchObject({ candidacies: 1, state: "surfaced" });
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Casey Offtitle"),
    ).toMatchObject({ candidacies: 1, state: "surfaced" });
    await expect(importButton(page)).toBeEnabled();

    // The imported people are in the ordinary Review queue, with their
    // evidence, undecided; the run is named for what it is.
    await importRow(section, "Jordan Importer")
      .getByRole("link", { name: /Review/u })
      .click();
    await expect(importRunPicker(page)).toHaveText(
      /^Import 2 · .+ · 2 undecided$/u,
    );
    await expect(
      page.getByText(
        /^Import 2 · Manual LinkedIn import by .+ on .+ · 1 matches · 1 near misses$/u,
      ),
    ).toBeVisible();
    const detail = await openCandidate(page, "Jordan Importer");
    await expect(
      detail.getByText("Currently an Account Executive"),
    ).toBeVisible();

    // Casey is judged short of the checklist, yet still reviewable: the
    // import floors a Hidden verdict at Near miss and keeps the evidence.
    await page.getByRole("tab", { name: /^Near misses/u }).click();
    await expect(
      page.getByRole("button", { name: /^Casey Offtitle/u }),
    ).toBeVisible();

    // Approving is the Member's separate decision, and reaches the normal path.
    await page.getByRole("tab", { name: /^Matches/u }).click();
    await openCandidate(page, "Jordan Importer");
    await approveCandidate(page, approveAndNextButton(page));
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Jordan Importer"),
    ).toMatchObject({ candidacies: 1, state: "cpl_approved" });
    expect(
      await readCandidacyFootprintByFullName(fixture.roleId, "Casey Offtitle"),
    ).toMatchObject({ state: "surfaced" });

    // Retry re-submits only the failed URL, as a new import.
    await page.goto(`/roles/${fixture.roleId}/sourcing?step=review`);
    await page
      .getByRole("button", { name: "Retry 1 failed URL", exact: true })
      .click();
    const retry = importDialog(page);
    await expect(retry.getByLabel(imports.dialog.label)).toHaveValue(
      missingUrl,
    );
    await expect(
      retry.getByText(imports.dialog.retryDescription),
    ).toBeVisible();
    await submitImport(page, retry);
    await expect(retry).toBeHidden();
    await expect(importSection(page, 0).getByRole("status")).toHaveText(
      "0 of 1 processed",
    );

    const retried = await settleLinkedInImport(fixture.roleId, [
      { kind: "imported", row: accountExecutive("Missing Person") },
    ]);
    expect(retried.claims).toEqual(["row"]);
    expect(retried.completion).toBe("completed");
    await page.goto(`/roles/${fixture.roleId}/sourcing?step=review`);

    // Newest first; the earlier import keeps its record, and no one who
    // succeeded the first time was fetched or created again.
    await expect(importSection(page, 0).getByRole("status")).toHaveText(
      "1 imported · 0 already on this role · 0 suppressed · 0 failed",
    );
    await expect(
      importRow(importSection(page, 0), "Missing Person"),
    ).toContainText(imports.outcome.readyToReview);
    await expect(importSection(page, 1).getByRole("status")).toHaveText(
      "2 imported · 1 already on this role · 1 suppressed · 1 failed",
    );
    for (const name of [sophia, "Jordan Importer", "Casey Offtitle"]) {
      expect(
        (await readCandidacyFootprintByFullName(fixture.roleId, name))
          .candidacies,
      ).toBe(1);
    }

    await page.setViewportSize({ width: 320, height: 800 });
    await expect(await sourcingWorkspace(page)).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-linkedin-import-mobile-axe-results",
      page,
      testInfo,
    });
    await openReviewStep(page);
  });
});
