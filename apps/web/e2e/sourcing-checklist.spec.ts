import { expect, type Page } from "@playwright/test";
import type { CompanyFactsView } from "@provena/application";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  createSourcingFixture,
  readCandidacyExistsByFullName,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

/**
 * S1 (PRO-300). "Worked at Ramp (current or past), 12-24 months in the
 * current role, at least 5 years of experience" -- a recall-safe pool plus
 * two code-checked requirements. `worked-at-ramp` stays out of the three
 * fixture rows below on purpose: with no `collectionEvidence.employmentTruncated`
 * on a browser-fixture profile, the employer predicate can only ever read
 * "pass" or "unverified" (never a confident "fail"), so the Hidden row below
 * is built from two purely numeric requirements failing at once instead --
 * the same band arithmetic, without depending on a fact this fixture cannot
 * assert.
 */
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
    Object.freeze({
      id: "years-experience",
      label: "At least 5 years of experience",
      rule: Object.freeze({
        kind: "years_of_experience" as const,
        min: 5,
        max: null,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "assumed" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze(["Assumed 5 years of experience is required."]),
    answers: Object.freeze([]),
  }),
});

/** Day-precision date `months` months before today, in the normalizer's
 * persisted shape -- browser-fixture dates are always computed relative to
 * the real clock the test runs under. */
function monthsAgo(months: number): Readonly<{
  precision: "day";
  value: string;
}> {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

/**
 * S4 (PRO-304). The safe-narrowing chip's own "Mon YYYY" text, computed
 * against the real clock the test runs under -- mirroring
 * `describeSafeNarrowingChipText`'s exact month math (day normalized to the
 * 1st before subtracting, so the result never overflows into the wrong
 * month) rather than a fixed acceptance-example date.
 */
function monthsAgoMonthYear(months: number): string {
  const date = new Date();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  return new Intl.DateTimeFormat("en", {
    month: "short",
    year: "numeric",
  }).format(date);
}

/**
 * S4 (PRO-304). A pool chip the agent stamped `origin: "chosen"` on, plus a
 * `deriveSafeNarrowing`-shaped `current_role_tenure_months` chip widened from
 * the `recent-promotion` requirement's own 48-month max by the default
 * 12-month allowance -- exactly the "S4 SF example" golden vector's shape,
 * hand-authored here since this settles the spec directly rather than
 * through a chat turn.
 */
const originAndNarrowingSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      origin: "chosen" as const,
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
    Object.freeze({
      companyIds: null,
      derived: Object.freeze({
        fromRequirementIds: Object.freeze(["recent-promotion"]),
      }),
      field: "current_role_tenure_months",
      max: 60,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: null,
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "recent-promotion",
      label: "Promoted into current role within the last 4 years",
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: null,
        max: 48,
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

const matchRow: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Ramp",
  currentTitle: "Account Executive",
  fullName: "Morgan Match",
  linkedinUrl: "https://www.linkedin.com/in/morgan-match",
  providerRank: 1,
  employment: Object.freeze({
    current: Object.freeze([
      Object.freeze({
        employerName: "Ramp",
        title: "Account Executive",
        startDate: monthsAgo(18),
      }),
    ]),
    past: Object.freeze([
      Object.freeze({
        employerName: "Earlier Co",
        title: "Account Executive",
        startDate: monthsAgo(96),
        endDate: monthsAgo(19),
      }),
    ]),
  }),
});

// Tenure is 27 months, 3 months past the 24-month ceiling with a 12-month
// tolerance: closeness = 1 - 3/12 = 0.75, comfortably inside "near" ([0.5,1)).
const nearMissRow: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Ramp",
  currentTitle: "Account Executive",
  fullName: "Nia Nearmiss",
  linkedinUrl: "https://www.linkedin.com/in/nia-nearmiss",
  providerRank: 2,
  employment: Object.freeze({
    current: Object.freeze([
      Object.freeze({
        employerName: "Ramp",
        title: "Account Executive",
        startDate: monthsAgo(27),
      }),
    ]),
    past: Object.freeze([
      Object.freeze({
        employerName: "Earlier Co",
        title: "Account Executive",
        startDate: monthsAgo(96),
        endDate: monthsAgo(28),
      }),
    ]),
  }),
});

// Tenure is 1 month (10 months short of the 12-month floor, 3-month
// tolerance: closeness clamps to 0) and total experience is 1 month (well
// under the 5-year floor even with its 3-month tolerance): two requirements
// fail at once, so the row bands Hidden regardless of the employer
// predicate this fixture cannot confidently fail.
const hiddenRow: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Ramp",
  currentTitle: "Account Executive",
  fullName: "Harper Hidden",
  linkedinUrl: "https://www.linkedin.com/in/harper-hidden",
  providerRank: 3,
  employment: Object.freeze({
    current: Object.freeze([
      Object.freeze({
        employerName: "Ramp",
        title: "Account Executive",
        startDate: monthsAgo(1),
      }),
    ]),
  }),
});

/**
 * S3 (PRO-302). A checklist requirement naming an editable `company_class`
 * definition instead of a guessed company list: "worked at a currently
 * high-growth company", growth measured while the person was there. The
 * browser lane has no worker to run `ensureCompanyFacts`, so
 * `companyDefinitionFacts` below stands in for its cache exactly as
 * `settleQueuedSourcingRun`'s injected rows stand in for a real Crust
 * search.
 */
const highGrowthCompanyId = 5_001_001;

const highGrowthDefinition = Object.freeze({
  id: "high-growth",
  name: "High-growth company",
  kind: "company_class" as const,
  predicate: Object.freeze({
    notAcquired: false,
    notPublic: false,
    foundedAfter: null,
    minTotalRaisedUsd: 0,
    minHeadcountGrowthPctPerYear: 20,
    measured: "while_there" as const,
  }),
});

const companyDefinitionSpec = Object.freeze({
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
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "high-growth-employer",
      label: "Worked at a high-growth company",
      rule: Object.freeze({
        kind: "employer_definition" as const,
        quantifier: "current" as const,
        definitionId: "high-growth",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([highGrowthDefinition]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

// The stint spans exactly 24 months, comfortably over the 6-month floor
// `growthWhileThere` requires; both anchors have an exact (zero-distance)
// history point, well inside the 90-day tolerance. Headcount 1000 -> 2000
// over 24 months is a 41.4%/yr CAGR -- clear of both the definition's
// original 20%/yr floor and the 30%/yr this suite edits it to, so the row
// reads Met before and after the edit without depending on the exact
// threshold.
const companyDefinitionStintStart = monthsAgo(24).value;

function companyDefinitionFacts(): ReadonlyMap<number, CompanyFactsView> {
  return new Map([
    [
      highGrowthCompanyId,
      Object.freeze({
        acquisitionStatus: null,
        growthPctTwelveMonthToday: null,
        history: Object.freeze([
          Object.freeze({
            headcount: 1000,
            observedOn: companyDefinitionStintStart,
          }),
          Object.freeze({
            headcount: 2000,
            observedOn: new Date().toISOString().slice(0, 10),
          }),
        ]),
        historyStatus: "complete" as const,
        ipoOn: null,
        providerCompanyId: highGrowthCompanyId,
        snapshotObservedAt: new Date().toISOString(),
        totalInvestmentUsd: null,
        yearFounded: null,
      }),
    ],
  ]);
}

const companyDefinitionMatchRow: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Ramp",
  currentTitle: "Account Executive",
  fullName: "Gray Growth",
  linkedinUrl: "https://www.linkedin.com/in/gray-growth",
  providerRank: 1,
  employment: Object.freeze({
    current: Object.freeze([
      Object.freeze({
        companyId: highGrowthCompanyId,
        employerName: "Ramp",
        title: "Account Executive",
        startDate: monthsAgo(24),
      }),
    ]),
  }),
});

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
    "Requirements: 12-24 months in current role; At least 5 years of experience; Preferences: tenure stability (high)",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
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
  await page.getByRole("button", { name: sourcing.run.run }).click();
  expect((await actionResponse).ok()).toBe(true);
}

test.describe("the Sourcing tab's checklist card and Match/Near-miss bands", () => {
  test("renders the checklist's three sections instead of Filters/Ranking tabs", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      checklistSpec,
      "Current title includes Account Executive",
      "Requirements: 12-24 months in current role; At least 5 years of experience; Preferences: tenure stability (high)",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByRole("heading", { name: sourcing.checklist.title }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.sections.pool, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.sections.requirements, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("12-24 months in current role", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(/^At least 5 years of experience/),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.assumed, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.sections.preferences, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.strategy.signals.tenure_stability, {
        exact: true,
      }),
    ).toBeVisible();
    // The legacy tabs never render for a checklist version.
    await expect(
      page.getByRole("tab", { name: sourcing.strategy.filtersTab }),
    ).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-card-axe-results",
      page,
      testInfo,
    });
  });

  test("removing a requirement appends a version that survives reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      checklistSpec,
      "Current title includes Account Executive",
      "Requirements: 12-24 months in current role; At least 5 years of experience; Preferences: tenure stability (high)",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", {
        name: "Remove requirement: 12-24 months in current role",
      })
      .click();

    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("12-24 months in current role", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(/^At least 5 years of experience/),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByText("12-24 months in current role", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(/^At least 5 years of experience/),
    ).toBeVisible();
  });

  test("bands a completed run into Matches and Near misses, hides the Hidden row and opens it no Candidacy", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      matchRow,
      nearMissRow,
      hiddenRow,
    ]);

    await page.reload();

    // Default tab is Matches; the Near-miss and Hidden people are absent.
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Near misses (1)" }),
    ).toBeVisible();
    await expect(page.getByText("Morgan Match", { exact: true })).toBeVisible();
    await expect(page.getByText("Nia Nearmiss")).toHaveCount(0);
    await expect(page.getByText("Harper Hidden")).toHaveCount(0);

    // The Match row's Why chips both read Met.
    await expect(
      page.getByText("12-24 months in current role · Met"),
    ).toBeVisible();
    await expect(
      page.getByText("At least 5 years of experience · Met"),
    ).toBeVisible();

    // Switch tabs: the Near-miss person appears with its own Why evidence,
    // and the Matches person is gone from this tab.
    await page.getByRole("tab", { name: "Near misses (1)" }).click();
    await expect(page.getByText("Nia Nearmiss", { exact: true })).toBeVisible();
    await expect(page.getByText("Morgan Match")).toHaveCount(0);
    await expect(
      page.getByText("12-24 months in current role · Near"),
    ).toBeVisible();
    await expect(
      page.getByText("At least 5 years of experience · Met"),
    ).toBeVisible();

    // The Tier filter never renders for a checklist run.
    await expect(
      page.getByRole("combobox", { name: sourcing.results.filters.tier }),
    ).toHaveCount(0);

    expect(
      await readCandidacyExistsByFullName(fixture.roleId, "Harper Hidden"),
    ).toBe(false);
    expect(
      await readCandidacyExistsByFullName(fixture.roleId, "Morgan Match"),
    ).toBe(true);
    expect(
      await readCandidacyExistsByFullName(fixture.roleId, "Nia Nearmiss"),
    ).toBe(true);
  });

  test("names a chosen pool chip's origin and a derived chip's Safe narrowing badge with no remove control (S4, PRO-304)", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      originAndNarrowingSpec,
      "Current title includes Account Executive; current role tenure at most 60 months",
      "Requirements: promoted into current role within the last 4 years",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.chosen, { exact: true }),
    ).toBeVisible();

    const narrowingText = `Current role started after ${monthsAgoMonthYear(60)}`;
    const narrowingChip = page.getByText(narrowingText, { exact: true });
    await expect(narrowingChip).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.safeNarrowing, { exact: true }),
    ).toBeVisible();
    // A derived chip carries no remove control at all.
    await expect(
      page.getByRole("button", { name: `Remove ${narrowingText}` }),
    ).toHaveCount(0);
  });
});

test.describe("the Checklist card's company-fact Definitions section (S3, PRO-302)", () => {
  test("renders a definition, edits its growth threshold, and a settled run's Why chip shows the measured growth", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      companyDefinitionSpec,
      "Current title includes Account Executive",
      "Requirements: worked at a high-growth company",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByRole("heading", { name: sourcing.checklist.definitions.title }),
    ).toBeVisible();
    await expect(
      page.getByText("High-growth company", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("headcount growth >= 20%/yr, measured while there", {
        exact: true,
      }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-definitions-card-axe-results",
      page,
      testInfo,
    });

    // Edit the growth threshold 20 -> 30 through the real inline form.
    await page
      .getByRole("button", { name: "Edit definition: High-growth company" })
      .click();
    const growthInput = page.getByLabel(
      sourcing.checklist.definitions.fields.minGrowth,
    );
    await growthInput.fill("30");
    // S5a/S5b (PRO-303) also gave this same requirement's own allowance
    // stepper a "Save allowance: …" button on this page -- `exact` keeps
    // this locator on the Definitions section's own plain "Save" button
    // rather than substring-matching both.
    await page
      .getByRole("button", {
        exact: true,
        name: sourcing.checklist.definitions.save,
      })
      .click();

    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("headcount growth >= 30%/yr, measured while there", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("headcount growth >= 20%/yr, measured while there", {
        exact: true,
      }),
    ).toHaveCount(0);

    // The edited value survives a reload, read back from the stored version.
    await page.reload();
    await expect(
      page.getByText("headcount growth >= 30%/yr, measured while there", {
        exact: true,
      }),
    ).toBeVisible();

    // Approve the now-current (edited) version and run the search.
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    await requestRun(page);
    await settleQueuedSourcingRun(
      fixture.roleId,
      [companyDefinitionMatchRow],
      companyDefinitionFacts(),
    );

    await page.reload();
    await expect(page.getByText("Gray Growth", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "Worked at a high-growth company · Met · +41.4%/yr while there",
      ),
    ).toBeVisible();
  });
});

test.describe("the Checklist card's Definitions section at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the Definitions section and a settled Why chip without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      companyDefinitionSpec,
      "Current title includes Account Executive",
      "Requirements: worked at a high-growth company",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    await requestRun(page);
    await settleQueuedSourcingRun(
      fixture.roleId,
      [companyDefinitionMatchRow],
      companyDefinitionFacts(),
    );
    await page.reload();

    await expect(
      page.getByRole("heading", { name: sourcing.checklist.definitions.title }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Worked at a high-growth company · Met · +41.4%/yr while there",
      ),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-definitions-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Checklist card's Definitions section in dark mode", () => {
  test("renders the Definitions section and Why chip without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      companyDefinitionSpec,
      "Current title includes Account Executive",
      "Requirements: worked at a high-growth company",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    await requestRun(page);
    await settleQueuedSourcingRun(
      fixture.roleId,
      [companyDefinitionMatchRow],
      companyDefinitionFacts(),
    );
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      page.getByRole("heading", { name: sourcing.checklist.definitions.title }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Worked at a high-growth company · Met · +41.4%/yr while there",
      ),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-definitions-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the checklist card and Match/Near-miss bands at phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the checklist card and result tabs without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [matchRow, nearMissRow]);
    await page.reload();

    await expect(
      page.getByRole("heading", { name: sourcing.checklist.title }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the checklist card and Match/Near-miss bands at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("passes an accessibility scan with a banded run loaded", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [matchRow, nearMissRow]);
    await page.reload();

    await expect(page.getByText("Morgan Match", { exact: true })).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-desktop-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the checklist card in dark mode", () => {
  test("renders the checklist card and Why chips without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [matchRow, nearMissRow]);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      page.getByRole("heading", { name: sourcing.checklist.title }),
    ).toBeVisible();
    await expect(
      page.getByText("12-24 months in current role · Met"),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("origin and safe-narrowing pool chips at phone width (S4, PRO-304)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the chosen-origin and Safe narrowing badges without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      originAndNarrowingSpec,
      "Current title includes Account Executive; current role tenure at most 60 months",
      "Requirements: promoted into current role within the last 4 years",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByText(sourcing.checklist.origin.chosen, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.safeNarrowing, { exact: true }),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-origin-narrowing-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("origin and safe-narrowing pool chips in dark mode (S4, PRO-304)", () => {
  test("renders the chosen-origin and Safe narrowing badges without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      originAndNarrowingSpec,
      "Current title includes Account Executive; current role tenure at most 60 months",
      "Requirements: promoted into current role within the last 4 years",
    );
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByText(sourcing.checklist.origin.chosen, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.safeNarrowing, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName:
        "sourcing-checklist-origin-narrowing-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});
