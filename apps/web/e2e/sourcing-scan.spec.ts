import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  candidateItem,
  footerStatus,
  openReviewStep,
  openSetupStep,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  finishSourcingScanRun,
  seedSourcingChatTurn,
  seedSourcingStrategy,
  settleSourcingChatTurn,
  settleSourcingScanPage,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const candidatesTable = englishMessages.Product.Role.candidates.table;

/**
 * S2 (PRO-301). One `title_held` requirement is enough to make every
 * generated row an unambiguous Match: unlike a duration/count predicate, a
 * membership rule's closeness is only ever `1`, `0` or unverified, so a row
 * whose current employment carries the matched title always passes outright.
 * A second, unrelated `past_title` pool filter exists only so the pool stays
 * non-empty after the "hides on a different version" case removes one filter
 * chip -- checklist pool filters may never end up empty.
 */
const scanChecklistSpec = Object.freeze({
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
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal" as const,
      max: null,
      min: null,
      signal: "tenure_stability" as const,
      text: null,
      values: null,
      weight: "high" as const,
    }),
  ]),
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

/** A legacy (non-checklist) spec, following `sourcing-strategy.spec.ts`'s
 * own minimal shape, for the "still shows the batch-size select" case. */
const legacySpec = Object.freeze({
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
  ranking: Object.freeze([]),
  sort: "stable",
});

function matchRow(rank: number): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName: `Match Person ${rank}`,
    linkedinUrl: `https://www.linkedin.com/in/match-person-${rank}`,
    providerRank: rank,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({ employerName: "Ramp", title: "Account Executive" }),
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
    scanChecklistSpec,
    "Current title includes Account Executive",
    "Requirements: Currently an Account Executive; Preferences: tenure stability (high)",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function selectMatchesToFind(page: Page, value: string): Promise<void> {
  await page
    .getByRole("combobox", { name: sourcing.run.matchesToFindLabel })
    .click();
  await page.getByRole("option", { name: value, exact: true }).click();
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

// S4 (PRO-304). matchCount 50 / sampleSize 100 -> a 50% rate; projected for
// the default 50 "Matches to find": pages = ceil(50 / 50) = 1, well under
// the 250-credit cap.
const underCapEstimate = Object.freeze({
  companyCreditsMilli: 0,
  companyFacts: Object.freeze({
    cached: 0,
    fetched: 0,
    needed: 0,
    unfetched: 0,
  }),
  matchCount: 50,
  nearMissCount: 20,
  peopleCreditsMilli: 3_000,
  projection: null,
  requirementPassCounts: Object.freeze([]),
  sampleSize: 100,
  scannedCount: 100,
  totalCount: 18_500,
  totalCountRelation: null,
});

// matchCount 1 / sampleSize 100 -> a 1% rate; projected for 50 matches:
// pages = ceil(50 / 1) = 50, capped at the page cap of 40 -> creditsMilli
// = 40 * (3,000 + 3,300) = 252,000 (252 credits), over the fixed 250-credit
// cap.
const overCapEstimate = Object.freeze({
  ...underCapEstimate,
  companyCreditsMilli: 3_300,
  matchCount: 1,
  nearMissCount: 1,
});

/**
 * S4 (PRO-304). Settles a real chat turn carrying both the checklist spec
 * and an `estimate_checklist` sample for it, so `load_sourcing_workspace`'s
 * `latest_estimate_json` finds it against the version this same turn saved --
 * then approves that version through the real button, exactly like
 * `seedApprovedChecklistRole`.
 */
async function seedApprovedChecklistRoleWithEstimate(
  page: Page,
  roleId: string,
  companyId: string,
  memberId: string,
  estimate: unknown,
): Promise<void> {
  const turn = await seedSourcingChatTurn(
    roleId,
    companyId,
    memberId,
    "Find account executives",
  );
  await settleSourcingChatTurn(
    turn.jobId,
    scanChecklistSpec,
    "Current title includes Account Executive",
    "Requirements: Currently an Account Executive; Preferences: tenure stability (high)",
    "Here's an estimate before we run the full search.",
    [],
    null,
    [],
    null,
    estimate,
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

test.describe("the Sourcing tab's action footer selector", () => {
  test("shows Matches to find for a checklist version, defaulting to 50", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      scanChecklistSpec,
      "Current title includes Account Executive",
      "Requirements: Currently an Account Executive; Preferences: tenure stability (high)",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    // The label is on screen, and names the select it labels.
    await expect(
      page.getByText(sourcing.run.matchesToFindLabel, { exact: true }),
    ).toBeVisible();
    const select = page.getByRole("combobox", {
      name: sourcing.run.matchesToFindLabel,
      exact: true,
    });
    await expect(select).toBeVisible();
    await expect(select).toContainText("50");
    await expect(
      page.getByRole("combobox", { name: sourcing.run.batchSizeLabel }),
    ).toHaveCount(0);

    await select.click();
    for (const count of ["25", "50", "100", "200"]) {
      await expect(
        page.getByRole("option", { name: count, exact: true }),
      ).toBeVisible();
    }
  });

  test("shows Candidates to fetch for a legacy version", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      legacySpec,
      "Current title includes Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByRole("combobox", { name: sourcing.run.batchSizeLabel }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: sourcing.run.matchesToFindLabel }),
    ).toHaveCount(0);
  });
});

test.describe("the Sourcing tab's scan progress and stop reasons", () => {
  test("reports scan progress while running, then pool_exhausted with unknown credits, and hides the pass count once the version changes", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(
      fixture.roleId,
      1,
      [matchRow(1), matchRow(2)],
      null,
    );
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Scanning… scanned 2 · 2 matches",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("2 scanned so far passed", { exact: true }),
    ).toBeVisible();

    const finished = await finishSourcingScanRun(fixture.roleId, 2);
    expect(finished.stopReason).toBe("pool_exhausted");
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Scanned 2 · 2 matches, 0 near misses · credits unknown · stopped: the provider's pool was exhausted",
        { exact: true },
      ),
    ).toBeVisible();
    // Nothing more can be found, so Find more is not offered at all: no
    // button, no select, and no caption saying why not.
    await expect(
      page.getByRole("button", { name: sourcing.run.findMore.action }),
    ).toHaveCount(0);
    await expect(
      page.getByText(sourcing.run.findMore.matchesToFindLabel),
    ).toHaveCount(0);
    await expect(
      page.getByText("2 scanned so far passed", { exact: true }),
    ).toBeVisible();

    // Removing the unrelated second pool filter appends a version; the
    // completed run still names the version it scanned, so its pass count
    // no longer applies to the (now different) current version.
    await page
      .getByRole("button", { name: "Remove Sales Development Representative" })
      .click();
    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Currently an Account Executive",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText(/scanned so far passed/u)).toHaveCount(0);
  });

  test("reports target_reached with known credits once the requested match count is met", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await selectMatchesToFind(page, "25");
    await requestRun(page);
    const rows = Array.from({ length: 25 }, (_, index) => matchRow(index + 1));
    await settleSourcingScanPage(fixture.roleId, 1, rows, 15_000);

    const finished = await finishSourcingScanRun(fixture.roleId, 2);
    expect(finished.stopReason).toBe("target_reached");
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Scanned 25 · 25 matches, 0 near misses · 15.0 credits · stopped: reached the requested match count",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("25 scanned so far passed", { exact: true }),
    ).toBeVisible();
  });

  test("lists a person a second run finds again as already a candidacy", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(fixture.roleId, 1, [matchRow(1)], 1_500);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();
    await openSetupStep(page);

    const actionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.run.runAgain }).click();
    expect((await actionResponse).ok()).toBe(true);
    // The account-wide Crust gate spaces search admissions two seconds
    // apart, so this second run's page can be refused as `waiting`; the
    // fixture rolls a refused claim back, and the worker would retry it too.
    await expect(async () => {
      await settleSourcingScanPage(
        fixture.roleId,
        1,
        [matchRow(1), matchRow(2)],
        1_500,
      );
    }).toPass({ intervals: [1_000] });
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();
    await openReviewStep(page);

    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.results.unavailableTitle,
        { exact: true },
      ),
    ).toHaveCount(0);
    const repeated = candidateItem(page, "Match Person 1");
    await expect(repeated).toBeVisible();
    // A later run of the same chat re-finding a person reads the run that
    // found them first, with the Candidacy's decision (PRO-327).
    await expect(repeated).toContainText("Also in Run 1 · Pending");
    await expect(candidateItem(page, "Match Person 2")).toBeVisible();
  });
});

test.describe("the Sourcing tab's Stop search (PRO-454)", () => {
  test("stops a first search as if it never ran, and a new search can start", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(
      fixture.roleId,
      1,
      [matchRow(1), matchRow(2)],
      null,
    );
    await page.reload();

    const workspace = await sourcingWorkspace(page);
    await expect(
      workspace.getByText("Scanning… scanned 2 · 2 matches", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
    ).toBeDisabled();

    const stopResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.run.stop }).click();
    expect((await stopResponse).ok()).toBe(true);

    await expect(page.getByText(sourcing.run.stopped)).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.stop }),
    ).toHaveCount(0);
    await expect(workspace.getByText(/Scanning…/u)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeEnabled();

    await page.reload();
    await openReviewStep(page);
    await expect(candidateItem(page, "Match Person 1")).toHaveCount(0);
    await expect(candidateItem(page, "Match Person 2")).toHaveCount(0);

    await openSetupStep(page);
    await requestRun(page);
    await expect(
      (await sourcingWorkspace(page)).getByText("Queued…", { exact: true }),
    ).toBeVisible();
  });

  test("returns to the previous search and keeps its candidates when a later search is stopped", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(fixture.roleId, 1, [matchRow(1)], null);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();
    await openSetupStep(page);

    const rerun = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.run.runAgain }).click();
    expect((await rerun).ok()).toBe(true);
    // The account-wide Crust gate spaces search admissions two seconds apart,
    // so the second run's page can be refused as `waiting`; the fixture rolls
    // a refused claim back, and the worker would retry it too.
    await expect(async () => {
      await settleSourcingScanPage(fixture.roleId, 1, [matchRow(2)], null);
    }).toPass({ intervals: [1_000] });
    await page.reload();

    const workspace = await sourcingWorkspace(page);
    await expect(
      workspace.getByText("Scanning… scanned 1 · 1 matches", { exact: true }),
    ).toBeVisible();

    const stopResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.run.stop }).click();
    expect((await stopResponse).ok()).toBe(true);
    await expect(page.getByText(sourcing.run.stopped)).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        /^Scanned 1 · 1 matches, 0 near misses/u,
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
    ).toBeEnabled();

    await openReviewStep(page);
    await expect(candidateItem(page, "Match Person 1")).toBeVisible();
    await expect(candidateItem(page, "Match Person 2")).toHaveCount(0);
  });

  test("reviews a person a stopped search surfaced in the next search, not as a duplicate", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(
      fixture.roleId,
      1,
      [matchRow(1), matchRow(2)],
      null,
    );
    await page.reload();
    const stopResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.run.stop }).click();
    expect((await stopResponse).ok()).toBe(true);
    await expect(page.getByText(sourcing.run.stopped)).toBeVisible();

    // The people the stopped search surfaced are not on the Role's pipeline.
    await page.goto(`/roles/${fixture.roleId}/candidates`);
    await waitForLandmark(
      page.getByRole("region", { exact: true, name: candidatesTable.title }),
    );
    await expect(page.getByText("Match Person 1")).toHaveCount(0);

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openSetupStep(page);
    await requestRun(page);
    // The account-wide Crust gate spaces search admissions two seconds apart,
    // so the new search's page can be refused as `waiting`; the fixture rolls
    // a refused claim back, and the worker would retry it too.
    await expect(async () => {
      await settleSourcingScanPage(
        fixture.roleId,
        1,
        [matchRow(1), matchRow(3)],
        null,
      );
    }).toPass({ intervals: [1_000] });
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();
    await openReviewStep(page);

    const taken = candidateItem(page, "Match Person 1");
    await expect(taken).toBeVisible();
    await expect(taken).not.toContainText("Also in Run");
    await expect(candidateItem(page, "Match Person 3")).toBeVisible();
    await expect(candidateItem(page, "Match Person 2")).toHaveCount(0);

    await page.goto(`/roles/${fixture.roleId}/candidates`);
    await waitForLandmark(
      page.getByRole("region", { exact: true, name: candidatesTable.title }),
    );
    await expect(page.getByText("Match Person 1")).toBeVisible();
  });
});

test.describe("the Sourcing tab's action footer estimate and credit-cap confirmation (S4, PRO-304)", () => {
  test("shows the action footer's estimate line, re-projected for the selected count", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRoleWithEstimate(
      page,
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      underCapEstimate,
    );

    await expect(
      page.getByText(
        "~18,500 in pool · 50% of a 100-person sample passed · about 3 credits for 50 matches",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("starts a 200-match run at a 5% rate without the confirmation", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    // matchCount 5 / sampleSize 100 -> a 5% rate; for 200 matches pages =
    // ceil(200 / 5) = 40, exactly the page cap -> 40 * 3,000 = 120,000 (120
    // credits), under the 250-credit cap.
    await seedApprovedChecklistRoleWithEstimate(
      page,
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      {
        ...underCapEstimate,
        matchCount: 5,
        nearMissCount: 2,
      },
    );

    await selectMatchesToFind(page, "200");
    await expect(
      page.getByText(
        "~18,500 in pool · 5% of a 100-person sample passed · about 120 credits for 200 matches",
        { exact: true },
      ),
    ).toBeVisible();

    await requestRun(page);
    await expect(
      page.getByText(sourcing.run.creditCapDialog.title, { exact: true }),
    ).toHaveCount(0);
    await expect(footerStatus(page)).toHaveText(sourcing.run.queued);
  });

  test("opens the credit-cap confirmation instead of submitting, and Run proceeds once confirmed", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRoleWithEstimate(
      page,
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      overCapEstimate,
    );

    await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
    await expect(
      page.getByText(sourcing.run.creditCapDialog.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Based on the last estimate, finding 50 matches would use about 252 credits — more than the 250-credit cap. The search will likely stop early once it reaches the cap.",
        { exact: true },
      ),
    ).toBeVisible();

    const actionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page
      .getByRole("button", { name: sourcing.run.creditCapDialog.confirm })
      .click();
    expect((await actionResponse).ok()).toBe(true);
    await expect(footerStatus(page)).toHaveText(sourcing.run.queued);
  });

  test("Cancel closes the confirmation without submitting and returns focus to Run", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRoleWithEstimate(
      page,
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      overCapEstimate,
    );

    const runButton = page.getByRole("button", {
      name: sourcing.footer.runSearch,
    });
    await runButton.click();
    await expect(
      page.getByText(sourcing.run.creditCapDialog.title, { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: sourcing.run.creditCapDialog.cancel })
      .first()
      .click();
    await expect(
      page.getByText(sourcing.run.creditCapDialog.title, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toHaveCount(0);
    await expect(runButton).toBeFocused();
  });
});

test.describe("the Sourcing tab's scan progress at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the completed scan status without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(fixture.roleId, 1, [matchRow(1)], 1_500);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(/^Scanned 1 · 1 matches/u),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-scan-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's scan progress in dark mode", () => {
  test("renders the action footer and pass counts without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleSourcingScanPage(fixture.roleId, 1, [matchRow(1)], 1_500);
    await finishSourcingScanRun(fixture.roleId, 2);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(/^Scanned 1 · 1 matches/u),
    ).toBeVisible();
    await expect(
      page.getByText("1 scanned so far passed", { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-scan-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});
