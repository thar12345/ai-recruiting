import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { approveCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  candidateRow,
  expectReviewProgress,
  openAllowanceEditor,
  openReviewStep,
  openSetupStep,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  finishSourcingScanRun,
  seedSourcingStrategy,
  settleSourcingRescore,
  settleSourcingScanPage,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;

/**
 * S5a (PRO-303). One recall-safe pool filter and one numeric requirement
 * (`role_tenure_months`) with a real inline allowance stepper -- everything
 * both the Find N more and the checklist tuning journeys below need. Every
 * fixture row's current role starts 18 months ago (`monthsAgo(18)`), safely
 * inside the requirement's `[12, 24]` window regardless of the allowance
 * tolerance an edit widens it by, so an allowance edit never flips a row's
 * band -- it proves "still match", not a new one.
 */
const lineageChecklistSpec = Object.freeze({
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
  ]),
  // One ranking criterion gives each Match/Near-miss row a score, so the
  // weight Select and the Score column have something to show.
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal" as const,
      max: null,
      min: null,
      signal: "tenure_stability" as const,
      text: null,
      values: null,
      weight: "medium" as const,
    }),
  ]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "tenure-in-role",
      label: "12-24 months in current role",
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: 12,
        max: 24,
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

/** Day-precision date `months` months before today, mirroring
 * `sourcing-checklist.spec.ts`'s own helper -- browser-fixture dates are
 * always computed relative to the real clock the test runs under. */
function monthsAgo(months: number): Readonly<{
  precision: "day";
  value: string;
}> {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

function matchRow(rank: number): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName: `Match Person ${rank}`,
    linkedinUrl: `https://www.linkedin.com/in/match-person-${rank}`,
    providerRank: rank,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          title: "Account Executive",
          startDate: monthsAgo(18),
        }),
      ]),
    }),
  });
}

async function seedApprovedChecklistRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    lineageChecklistSpec,
    "Current title includes Account Executive",
    "Requirements: 12-24 months in current role; Preferences: tenure stability (medium)",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
  expect((await actionResponse).ok()).toBe(true);
}

async function clickFindMore(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page
    .getByRole("button", { name: sourcing.run.findMore.action })
    .click();
  expect((await actionResponse).ok()).toBe(true);
}

test.describe("Find N more continues a checklist scan's stored cursor (S5a, PRO-303)", () => {
  test("continues into a child run with combined results and keeps an earlier decision off the queue", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    // Page 1: exactly one hundred matches -- the fixed checklist page size --
    // so `provider_cursor_json` reads more_available on the parent's own
    // last persisted page, and the default 50 "Matches to find" is already
    // exceeded, stopping the very next page claim target_reached.
    await requestRun(page);
    const parentRows = Array.from({ length: 100 }, (_, index) =>
      matchRow(index + 1),
    );
    await settleSourcingScanPage(
      fixture.roleId,
      1,
      parentRows,
      3_000,
      "parent-page-1-cursor",
    );
    const parentFinish = await finishSourcingScanRun(fixture.roleId, 2);
    expect(parentFinish.stopReason).toBe("target_reached");
    await page.reload();
    await openReviewStep(page);

    await expectReviewProgress(page, { undecided: 100, ready: 0 });

    // Approve the very first candidate before continuing the search --
    // owner decision 1 (carry forward) means this decision must survive
    // into the child run without the candidate ever showing as undecided
    // again.
    const actionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await approveCandidate(
      page,
      candidateRow(page, "Match Person 1").getByRole("button", {
        name: decision.approve,
      }),
    );
    expect((await actionResponse).ok()).toBe(true);
    await expect(
      candidateRow(page, "Match Person 1").getByText(decision.approved, {
        exact: true,
      }),
    ).toBeVisible();

    // With 99 candidates still to decide, a bare visit opens Review; Find
    // more is on Set up.
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openSetupStep(page);
    await expect(
      page.getByRole("button", { name: sourcing.run.findMore.action }),
    ).toBeVisible();

    // Requesting 200 more exceeds the 100 already carried forward, so the
    // continuation actually scans a fresh page instead of stopping outright
    // on its own carried total.
    await page
      .getByRole("combobox", { name: sourcing.run.findMore.matchesToFindLabel })
      .click();
    await page.getByRole("option", { name: "200", exact: true }).click();
    await clickFindMore(page);

    const childRows = Array.from({ length: 60 }, (_, index) =>
      matchRow(100 + index + 1),
    );
    await settleSourcingScanPage(fixture.roleId, 1, childRows, 1_800);
    const childFinish = await finishSourcingScanRun(fixture.roleId, 2);
    expect(childFinish.stopReason).toBe("pool_exhausted");
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Found 60 more people scanned · 160 matches and 0 near-misses in all · stopped: the provider's pool was exhausted",
        { exact: true },
      ),
    ).toBeVisible();

    // Combined results: 100 carried + 60 newly scanned = 160, all Match.
    await openReviewStep(page);
    await expect(
      page.getByRole("tab", { name: "Matches (160)" }),
    ).toBeVisible();

    // The lineage tip counts the person already decided on the parent as
    // approved, not undecided -- 159 undecided, not 160 -- and its row reads
    // the carried decision with no control to decide it twice.
    await expectReviewProgress(page, { undecided: 159 });
    // Match Person 1 is not on the first page of 160 equal scores; the
    // Decision filter brings the carried decision to it.
    await page
      .getByRole("combobox", {
        name: sourcing.results.filters.decision,
        exact: true,
      })
      .click();
    await page
      .getByRole("option", {
        name: sourcing.results.filters.decisionApproved,
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/resultsReview=approved/u);
    const carried = candidateRow(page, "Match Person 1");
    await expect(
      carried.getByText(decision.approved, { exact: true }),
    ).toBeVisible();
    await expect(
      carried.getByRole("button", { name: decision.approve }),
    ).toHaveCount(0);
  });
});

test.describe("A checklist tuning edit re-checks scanned people at zero cost (S5a, PRO-303)", () => {
  test('widening an allowance shows "still match" at zero credits', async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    const rows = Array.from({ length: 5 }, (_, index) => matchRow(index + 1));
    await settleSourcingScanPage(fixture.roleId, 1, rows, 300);
    const finished = await finishSourcingScanRun(fixture.roleId, 2);
    expect(finished.stopReason).toBe("pool_exhausted");
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Scanned 5 · 5 matches, 0 near misses",
        {
          exact: false,
        },
      ),
    ).toBeVisible();

    const label = "12-24 months in current role";
    const editor = await openAllowanceEditor(page, label);
    const saveButton = editor.getByRole("button", {
      name: `Save allowance: ${label}`,
    });
    await expect(saveButton).toBeDisabled();
    await editor.getByRole("button", { name: "Increase" }).first().click();
    await expect(saveButton).toBeEnabled();

    const saveResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await saveButton.click();
    expect((await saveResponse).ok()).toBe(true);
    await expect(editor).toBeHidden();
    await expect(
      page.getByRole("button", { name: `Edit allowance: ${label}` }),
    ).toBeFocused();
    await expect(
      page.getByText("Version 2 saved · re-checking scanned people.", {
        exact: true,
      }),
    ).toBeVisible();

    const settled = await settleSourcingRescore(fixture.roleId);
    expect(settled.matchCount).toBe(5);
    expect(settled.notRecheckedCount).toBe(0);
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Re-checked 5 people: 5 still match, 0 near-misses · 0 credits",
        { exact: true },
      ),
    ).toBeVisible();
  });
});

test.describe("The Sourcing tab's lineage controls at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the rescore status without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    const rows = Array.from({ length: 3 }, (_, index) => matchRow(index + 1));
    await settleSourcingScanPage(fixture.roleId, 1, rows, 200);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();

    const editor = await openAllowanceEditor(
      page,
      "12-24 months in current role",
    );
    await editor.getByRole("button", { name: "Increase" }).first().click();
    await editor
      .getByRole("button", {
        name: "Save allowance: 12-24 months in current role",
      })
      .click();
    await expect(page.getByText(/re-checking scanned people/u)).toBeVisible();

    await settleSourcingRescore(fixture.roleId);
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(/^Re-checked 3 people/u),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-lineage-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("The Sourcing tab's lineage controls in dark mode", () => {
  test("renders Find N more and the rescore status without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    const rows = Array.from({ length: 100 }, (_, index) => matchRow(index + 1));
    await settleSourcingScanPage(
      fixture.roleId,
      1,
      rows,
      3_000,
      "dark-mode-page-1-cursor",
    );
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      page.getByRole("button", { name: sourcing.run.findMore.action }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-lineage-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});
