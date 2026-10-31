import { expect, type Page } from "@playwright/test";
import type { CompanyFactsView } from "@provena/application";

import englishMessages from "../messages/en.json";
import { approveCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  actionFooter,
  approveAndNextButton,
  approvedStatus,
  candidateDetail,
  candidateItem,
  openAllowanceEditor,
  openCandidate,
  openReviewStep,
  openSetupStep,
  sourcingWorkspace,
  switchReviewView,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  readCandidacyExistsByFullName,
  readCandidateDecisionContexts,
  readCriterionVerdictCorrections,
  readSourcingResultEligibilityByFullName,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  settleSourcingRescore,
  settleSourcingRunEvaluation,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";
import type { SourcingEvaluationOptions } from "./sourcing-worker-bridge";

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
  // The app names the month in UTC; formatting in the runner's local zone
  // turns midnight-UTC into the previous month for a runner west of Greenwich.
  return new Intl.DateTimeFormat("en", {
    month: "short",
    timeZone: "UTC",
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

/**
 * T5 (PRO-312). An "under 26" age requirement and the
 * `deriveSafeNarrowing`-shaped `years_of_experience` ceiling it derives
 * (25 - 16 + the default 2-year allowance + 2 years of margin = 13).
 */
const ageCeilingSpec = Object.freeze({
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
        fromRequirementIds: Object.freeze(["under-26"]),
      }),
      field: "years_of_experience",
      max: 13,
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
      id: "under-26",
      label: "Under 26",
      rule: Object.freeze({
        kind: "estimated_age" as const,
        min: null,
        max: 25,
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

/**
 * PRO-460. A "worked at Ramp" employer requirement and the
 * `deriveSafeNarrowing`-shaped `any_company` filter it derives.
 */
const namedCompanySpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "any_title",
      max: null,
      min: null,
      mode: "include",
      origin: "chosen" as const,
      radiusKm: null,
      values: Object.freeze(["Business Development Representative"]),
    }),
    Object.freeze({
      companyIds: Object.freeze([689494]),
      derived: Object.freeze({
        fromRequirementIds: Object.freeze(["ramp-alumni"]),
      }),
      field: "any_company",
      max: null,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: Object.freeze(["Ramp"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "ramp-alumni",
      label: "Ramp alumni",
      rule: Object.freeze({
        kind: "employer" as const,
        quantifier: "any" as const,
        companyIds: Object.freeze([689494]),
        values: Object.freeze(["Ramp"]),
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

/** Fixtures name companies by the integers their profiles carry; the cache
 * is keyed by the same id as text. */
function factsByCompany(
  entries: readonly (readonly [number, CompanyFactsView])[],
): ReadonlyMap<string, CompanyFactsView> {
  return new Map(entries.map(([id, view]) => [String(id), view] as const));
}

function companyDefinitionFacts(): ReadonlyMap<string, CompanyFactsView> {
  return factsByCompany([
    [
      highGrowthCompanyId,
      Object.freeze({
        acquisitionStatus: null,
        fundingRounds: Object.freeze([]),
        growthPctTwelveMonthToday: null,
        headcountTotal: null,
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
        lastFundraiseOn: null,
        lastRoundType: null,
        provider: "crust" as const,
        providerCompanyId: String(highGrowthCompanyId),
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
    // A version with no definitions has no Definitions section.
    await expect(
      page.getByRole("heading", { name: sourcing.checklist.definitions.title }),
    ).toHaveCount(0);
    // One line per requirement: the label is not printed again with its
    // allowance, and the steppers wait behind each row's Edit button.
    await expect(page.getByText(/years of experience \(/u)).toHaveCount(0);
    const requirements = page.getByRole("region", {
      name: sourcing.checklist.sections.requirements,
    });
    await expect(requirements.getByRole("textbox")).toHaveCount(0);
    await expect(
      requirements.getByRole("button", {
        name: `Edit allowance: ${checklistSpec.requirements[0]!.label}`,
      }),
    ).toBeVisible();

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
      (await sourcingWorkspace(page)).getByText(
        "12-24 months in current role",
        { exact: true },
      ),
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
    await openReviewStep(page);

    // Default tab is Matches; the Near-miss and Hidden people are absent.
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Near misses (1)" }),
    ).toBeVisible();
    await expect(candidateItem(page, "Morgan Match")).toBeVisible();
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
    await expect(candidateItem(page, "Nia Nearmiss")).toBeVisible();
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
      (await sourcingWorkspace(page)).getByText("Account Executive", {
        exact: true,
      }),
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

  test("shows the derived experience ceiling as Safe narrowing and drops it when the age requirement is removed (T5, PRO-312)", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      ageCeilingSpec,
      "Current title includes Account Executive; years of experience at most 13",
      "Requirements: under 26",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const ceilingText = "Up to 13 years of experience, or none recorded";
    await expect(page.getByText(ceilingText, { exact: true })).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.safeNarrowing, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Remove ${ceilingText}` }),
    ).toHaveCount(0);

    // Removing the requirement the ceiling came from re-derives, so the
    // orphaned ceiling goes with it instead of failing the save.
    await page
      .getByRole("button", { name: "Remove requirement: Under 26" })
      .click();
    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(page.getByText(ceilingText, { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(ceilingText, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toBeVisible();
  });

  test("shows the derived company filter as a Safe narrowing chip with no remove control (PRO-460)", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      namedCompanySpec,
      "Any title includes Business Development Representative; worked at Ramp",
      "Requirements: Ramp alumni",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const companyText = "Worked at Ramp";
    await expect(page.getByText(companyText, { exact: true })).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.safeNarrowing, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Remove ${companyText}` }),
    ).toHaveCount(0);
  });
});

test.describe("the decision presentation context (PRO-344)", () => {
  test("approves from page 2 of the Matches band and stores where the row sat, in Focus and in the cards", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    // 27 Matches make a second page of two; two protected settlements and
    // several real navigations share one fixture.
    test.setTimeout(120_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedChecklistRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    const matches = Array.from({ length: 27 }, (_, index) => ({
      ...matchRow,
      fullName: `Match Candidate ${String(index + 1).padStart(2, "0")}`,
      linkedinUrl: `https://www.linkedin.com/in/pro344-match-${index + 1}`,
      providerRank: index + 1,
    }));
    await settleQueuedSourcingRun(fixture.roleId, [
      ...matches,
      { ...nearMissRow, providerRank: 28 },
    ]);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openReviewStep(page);

    await expect(page.getByRole("tab", { name: "Matches (27)" })).toBeVisible();
    await page
      .getByRole("link", { name: sourcing.results.pagination.next })
      .click();
    await expect(page).toHaveURL(/resultsPage=2/u);
    await expect(page).toHaveURL(/resultsBand=match/u);
    await expect(candidateItem(page, "Match Candidate 26")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(candidateItem(page, "Match Candidate 27")).toBeVisible();

    // The first row of page 2 is the 26th Match and sits first on its page.
    await approveCandidate(page, approveAndNextButton(page));
    await expect
      .poll(
        async () =>
          (await readCandidateDecisionContexts(fixture.roleId)).length,
      )
      .toBe(1);
    await expect(candidateItem(page, "Match Candidate 27")).toHaveAttribute(
      "aria-current",
      "true",
    );
    // Focus writes the advance into the address only once the refreshed page
    // carries the decision; switching views before then lets that late
    // replaceState undo the switch.
    await expect(page).toHaveURL(/[?&]candidate=/u);

    // The remaining row, now in the cards, sits second on the same page.
    await switchReviewView(page, "cards");
    await expect(page).toHaveURL(/resultsPage=2/u);
    const approveButtons = page.getByRole("button", {
      exact: true,
      name: sourcing.results.decision.approve,
    });
    await expect(approveButtons).toHaveCount(1);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-decision-context-cards-axe",
      page,
      testInfo,
    });
    const screenshot = testInfo.outputPath("sourcing-decision-context.png");
    await page.screenshot({ fullPage: true, path: screenshot });
    await testInfo.attach("sourcing-decision-context", {
      contentType: "image/png",
      path: screenshot,
    });
    await approveCandidate(page, approveButtons);
    await expect(approveButtons).toHaveCount(0);

    const shared = {
      schemaVersion: 2,
      band: "match",
      review: "all",
      tier: "all",
      score: "all",
      company: null,
      page: 2,
      pageSize: 25,
      dwellMs: expect.any(Number),
      firstReasonCode: "strong_trajectory",
      dialogOpenMs: expect.any(Number),
    };
    await expect
      .poll(() => readCandidateDecisionContexts(fixture.roleId))
      .toEqual([
        { ...shared, view: "focus", ordinalOnPage: 1 },
        { ...shared, view: "cards", ordinalOnPage: 2 },
      ]);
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
    // `exact` keeps this locator on the Definitions section's own plain
    // "Save" button rather than substring-matching an allowance popover's
    // "Save allowance: …" button when one is open.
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
      (await sourcingWorkspace(page)).getByText(
        "headcount growth >= 30%/yr, measured while there",
        {
          exact: true,
        },
      ),
    ).toBeVisible();

    // Approve the now-current (edited) version and run the search.
    await page
      .getByRole("button", { name: sourcing.footer.approveChecklist })
      .click();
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
    await openReviewStep(page);
    await expect(candidateItem(page, "Gray Growth")).toBeVisible();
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
    await page
      .getByRole("button", { name: sourcing.footer.approveChecklist })
      .click();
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
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-definitions-phone-setup-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    // At phone width the list stands alone until a candidate is chosen.
    await openCandidate(page, "Gray Growth");
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Worked at a high-growth company · Met · +41.4%/yr while there",
      ),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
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
    await page
      .getByRole("button", { name: sourcing.footer.approveChecklist })
      .click();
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
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-definitions-dark-mode-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Worked at a high-growth company · Met · +41.4%/yr while there",
      ),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-definitions-why-chip-dark-mode-axe-results",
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
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-phone-setup-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-phone-axe-results",
      page,
      testInfo,
    });

    // The candidate chosen from the list opens in a pane of its own.
    await openCandidate(page, "Morgan Match");
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-phone-detail-axe-results",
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
    await sourcingWorkspace(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-desktop-setup-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    await expect(candidateItem(page, "Morgan Match")).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-desktop-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the pinned action footer at desktop width (PRO-369)", () => {
  // Short enough that the long checklist below runs past the fold.
  test.use({ viewport: { width: 1280, height: 600 } });

  test("stays at the foot of the viewport while the checklist card runs past it", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);
    const footer = actionFooter(page);
    await expect(footer).toBeVisible();

    const viewportHeight = 600;
    const card = page.locator('[data-slot="card"]').filter({ has: footer });
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();
    // Unpinned, the footer would sit below the fold at the card's own bottom.
    expect(cardBox!.y + cardBox!.height).toBeGreaterThan(viewportHeight);

    await expect(footer).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => {
        const box = await footer.boundingBox();
        return box === null ? null : box.y + box.height;
      })
      .toBeLessThanOrEqual(viewportHeight);

    // At the end of the page it rests at the card's own foot, not over a row.
    await page.mouse.wheel(0, 100_000);
    await expect(footer).toBeInViewport({ ratio: 1 });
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
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-checklist-dark-mode-setup-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "12-24 months in current role · Met",
      ),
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

    // Scoped to the page's main region: a streamed Suspense boundary can leave
    // a hidden copy of its content in the document until it is swapped in.
    const main = page.getByRole("main");
    await expect(
      main.getByText(sourcing.checklist.origin.chosen, { exact: true }),
    ).toBeVisible();
    await expect(
      main.getByText(sourcing.checklist.origin.safeNarrowing, { exact: true }),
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
      (await sourcingWorkspace(page)).getByText(
        sourcing.checklist.origin.chosen,
        { exact: true },
      ),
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

/**
 * S6 (PRO-305). "Tenure 12-24 months in the current role" (code) plus
 * "has worked on payments infrastructure" as an AI-judged requirement and
 * "mentors other engineers" as an AI-judged preference. Every fixture row
 * below passes the code requirement, so each survivor is staged
 * `awaiting_judgement` -- no Candidacy -- until the real evaluation worker,
 * driven by the fake judge, resolves it.
 */
const judgementSpec = Object.freeze({
  ...checklistSpec,
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "judgement" as const,
      max: null,
      min: null,
      signal: null,
      text: "mentors other engineers",
      values: null,
      weight: "low" as const,
    }),
  ]),
  requirements: Object.freeze([
    checklistSpec.requirements[0]!,
    Object.freeze({
      id: "payments-infra",
      label: "Has worked on payments infrastructure",
      rule: Object.freeze({
        kind: "judgement" as const,
        text: "has worked on payments infrastructure",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

function judgedRow(
  fullName: string,
  providerRank: number,
  tenureMonths = 18,
): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName,
    linkedinUrl: `https://www.linkedin.com/in/${fullName
      .toLowerCase()
      .replaceAll(" ", "-")}`,
    providerRank,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          title: "Account Executive",
          startDate: monthsAgo(tenureMonths),
        }),
      ]),
    }),
  });
}

// The judge sees only code survivors, in provider-rank order (refs p1..p4).
// Riley is p1: the fake judge's default "not" hides them once judged.
const rileyRejected = judgedRow("Riley Rejected", 1);
const morganMatch = judgedRow("Morgan Judged", 2);
const patPartly = judgedRow("Pat Partly", 3);
const noraNoEvidence = judgedRow("Nora Noevidence", 4);
// One month in role fails the code requirement outright: never judged.
const harperCodeHidden = judgedRow("Harper Codehidden", 5, 1);

const judgedRows = Object.freeze([
  rileyRejected,
  morganMatch,
  patPartly,
  noraNoEvidence,
  harperCodeHidden,
]);

const judgedVerdicts: NonNullable<SourcingEvaluationOptions["verdicts"]> =
  Object.freeze({
    p1: "not",
    p2: "met",
    p3: "partly",
    p4: "not_enough_evidence",
  });

const paymentsLabel = "Has worked on payments infrastructure";

async function seedApprovedJudgementRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    judgementSpec,
    "Current title includes Account Executive",
    "Requirements: 12-24 months in current role; has worked on payments infrastructure (AI-judged); Preferences: mentors other engineers (AI-judged)",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function runAndStageJudgementRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedApprovedJudgementRole(page, roleId, memberId);
  await requestRun(page);
  await settleQueuedSourcingRun(roleId, judgedRows);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const hasHorizontalOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
}

test.describe("AI-judged requirements and preferences (S6, PRO-305)", () => {
  test("labels a judgement requirement and preference AI-judged and gives the requirement no allowance stepper", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      judgementSpec,
      "Current title includes Account Executive",
      "Requirements: 12-24 months in current role; has worked on payments infrastructure (AI-judged)",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const requirementRow = page
      .getByRole("listitem")
      .filter({ hasText: paymentsLabel });
    await expect(requirementRow).toBeVisible();
    await expect(
      requirementRow.getByText(sourcing.checklist.aiJudged, { exact: true }),
    ).toBeVisible();
    await expect(
      requirementRow.getByText(sourcing.checklist.judgementSurvivorsNote),
    ).toBeVisible();
    await expect(
      requirementRow.getByRole("button", { name: /Edit allowance/u }),
    ).toHaveCount(0);

    // The code requirement beside it keeps its allowance editor.
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: "12-24 months in current role" })
        .getByRole("button", { name: /Edit allowance/u }),
    ).toBeVisible();

    const preferenceRow = page
      .getByRole("listitem")
      .filter({ hasText: "mentors other engineers" });
    await expect(
      preferenceRow.getByText(sourcing.checklist.aiJudged, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-card-axe-results",
      page,
      testInfo,
    });
  });

  test("stages survivors as Scoring with no Candidacy until the judge runs, then bands them by verdict", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await runAndStageJudgementRole(page, fixture.roleId, fixture.memberId);
    await page.reload();

    // Before evaluation: the action footer on Set up says how many survivors the AI
    // is still checking, and every survivor row on Review reads Scoring...
    // provisionally.
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Scoring candidates… 4 still being checked by AI. Match counts are provisional and can drop.",
      ),
    ).toBeVisible();
    await openReviewStep(page);
    await expect(page.getByRole("tab", { name: "Matches (4)" })).toBeVisible();
    await expect(candidateItem(page, "Riley Rejected")).toBeVisible();
    await expect(
      page.getByText(sourcing.results.why.pending, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.results.status.scoring, { exact: true }).first(),
    ).toBeVisible();
    // A code-hidden person was never a survivor, and no awaiting row has a
    // Candidacy yet.
    await expect(page.getByText("Harper Codehidden")).toHaveCount(0);
    for (const person of [
      "Riley Rejected",
      "Morgan Judged",
      "Pat Partly",
      "Nora Noevidence",
    ]) {
      expect(
        await readSourcingResultEligibilityByFullName(fixture.roleId, person),
      ).toBe("awaiting_judgement");
      expect(await readCandidacyExistsByFullName(fixture.roleId, person)).toBe(
        false,
      );
    }
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-scoring-axe-results",
      page,
      testInfo,
    });

    await settleSourcingRunEvaluation(fixture.roleId, {
      verdicts: judgedVerdicts,
    });
    await page.reload();

    // After evaluation: one Match, two Near misses; the judged-hidden and
    // code-hidden people are gone.
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Near misses (2)" }),
    ).toBeVisible();
    await expect(candidateItem(page, "Morgan Judged")).toBeVisible();
    await expect(page.getByText("Riley Rejected")).toHaveCount(0);
    await expect(page.getByText("Harper Codehidden")).toHaveCount(0);
    await expect(
      page.getByText(`${paymentsLabel} · Met`, { exact: true }),
    ).toBeVisible();
    // The judge's own sentence stays visible as plain text, not a tooltip.
    await expect(
      page.getByText(/^Synthetic explanation for p2, criterion \d+\.$/u),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.results.why.pending, { exact: true }),
    ).toHaveCount(0);

    await page.getByRole("tab", { name: "Near misses (2)" }).click();
    await expect(candidateItem(page, "Pat Partly")).toBeVisible();
    await expect(candidateItem(page, "Nora Noevidence")).toBeVisible();
    await expect(
      (await openCandidate(page, "Pat Partly")).getByText(
        `${paymentsLabel} · Partly met`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      (await openCandidate(page, "Nora Noevidence")).getByText(
        `${paymentsLabel} · Not enough evidence`,
        { exact: true },
      ),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-judged-axe-results",
      page,
      testInfo,
    });

    // The judged-hidden person never opened a Candidacy; the judged Match
    // and Near-misses did, once their verdicts landed.
    expect(
      await readSourcingResultEligibilityByFullName(
        fixture.roleId,
        "Riley Rejected",
      ),
    ).toBe("filtered");
    expect(
      await readCandidacyExistsByFullName(fixture.roleId, "Riley Rejected"),
    ).toBe(false);
    expect(
      await readCandidacyExistsByFullName(fixture.roleId, "Harper Codehidden"),
    ).toBe(false);
    for (const person of ["Morgan Judged", "Pat Partly", "Nora Noevidence"]) {
      expect(await readCandidacyExistsByFullName(fixture.roleId, person)).toBe(
        true,
      );
    }
  });

  test("keeps unjudged survivors unadmitted when the judge fails", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await runAndStageJudgementRole(page, fixture.roleId, fixture.memberId);
    await settleSourcingRunEvaluation(fixture.roleId, { judgement: "failed" });
    await page.reload();
    await expect((await actionFooter(page)).getByRole("status")).toContainText(
      sourcing.run.failed.sourcingScoringIncomplete,
    );
    await openReviewStep(page);

    await expect(page.getByRole("tab", { name: "Matches (4)" })).toBeVisible();
    await expect(candidateItem(page, "Riley Rejected")).toBeVisible();
    await expect(
      page.getByText(sourcing.results.why.pending, { exact: true }).first(),
    ).toBeVisible();
    for (const person of [
      "Riley Rejected",
      "Morgan Judged",
      "Pat Partly",
      "Nora Noevidence",
    ]) {
      expect(
        await readSourcingResultEligibilityByFullName(fixture.roleId, person),
      ).toBe("awaiting_judgement");
      expect(await readCandidacyExistsByFullName(fixture.roleId, person)).toBe(
        false,
      );
    }
    await openCandidate(page, "Riley Rejected");
    await expect(approveAndNextButton(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: sourcing.results.incomplete.retry }),
    ).toHaveCount(0);
  });
});

test.describe("disagreeing with a judged verdict (PRO-347)", () => {
  const correction = sourcing.results.why.correction;
  const verdicts = sourcing.results.why.verdict;
  const disagreeName = correction.disagreeFor.replace("{label}", paymentsLabel);

  async function stageJudgedMatch(
    page: Page,
    memberId: string,
    roleId: string,
  ): Promise<void> {
    await runAndStageJudgementRole(page, roleId, memberId);
    await settleSourcingRunEvaluation(roleId, { verdicts: judgedVerdicts });
    await page.goto(`/roles/${roleId}/sourcing`);
    await openReviewStep(page);
    await expect(
      (await openCandidate(page, "Morgan Judged")).getByText(
        `${paymentsLabel} · ${verdicts.met}`,
        { exact: true },
      ),
    ).toBeVisible();
  }

  async function capture(
    page: Page,
    testInfo: import("@playwright/test").TestInfo,
    name: string,
  ): Promise<void> {
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { contentType: "image/png", path });
  }

  test("picks a verdict by keyboard, keeps it across Escape and stores it with the approval", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(120_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await stageJudgedMatch(page, fixture.memberId, fixture.roleId);

    const row = candidateDetail(page);
    const trigger = row.getByRole("button", { name: disagreeName });
    await trigger.focus();
    await page.keyboard.press("Enter");

    const popover = page.getByRole("dialog");
    await expect(popover).toBeVisible();
    await expect(
      popover.getByText(correction.title.replace("{label}", paymentsLabel)),
    ).toBeVisible();
    const group = popover.getByRole("group", { name: correction.legend });
    await expect(group.getByRole("radio")).toHaveCount(3);
    await expect(
      group.getByRole("radio", { name: verdicts.met, exact: true }),
    ).toHaveCount(0);

    // Focus opens on the first verdict; the arrow keys move and select.
    await expect(group.getByRole("radio").first()).toBeFocused();

    // The Focus shortcuts are off inside the popover: no key opens a dialog,
    // moves the selection or decides.
    const addressInPopover = await page.evaluate(() => document.URL);
    for (const letter of ["a", "r", "j", "k"])
      await page.keyboard.press(letter);
    expect(await page.evaluate(() => document.URL)).toBe(addressInPopover);
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(popover).toBeVisible();
    await expect(group.getByRole("radio").first()).toBeFocused();

    await page.keyboard.press("ArrowDown");
    await expect(
      group.getByRole("radio", { name: verdicts.not, exact: true }),
    ).toBeChecked();
    await page.keyboard.press("ArrowUp");
    await expect(
      group.getByRole("radio", { name: verdicts.partly, exact: true }),
    ).toBeChecked();

    const note = popover.getByRole("textbox", { name: correction.noteLabel });
    await note.fill("Only adjacent work, not payments infrastructure.");
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-correction-popover-axe",
      page,
      testInfo,
    });
    await capture(page, testInfo, "correction-popover-1280");

    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(trigger).toBeHidden();
    const change = row.getByRole("button", {
      name: correction.changeFor.replace("{label}", paymentsLabel),
    });
    await expect(change).toBeFocused();
    await expect(
      row.getByText(correction.chosen.replace("{verdict}", verdicts.partly), {
        exact: true,
      }),
    ).toBeVisible();

    await approveCandidate(page, approveAndNextButton(page));
    await expect
      .poll(() => readCriterionVerdictCorrections(fixture.roleId))
      .toEqual([
        {
          action: "approve",
          humanVerdict: "partly",
          judgeOutcome: "matched",
          note: "Only adjacent work, not payments infrastructure.",
          requirementKey: expect.stringContaining("payments infrastructure"),
          sameDecision: true,
        },
      ]);

    // The decided row reads the stored correction in words, and offers no more.
    await page.reload();
    await expect(
      (await openCandidate(page, "Morgan Judged")).getByText(
        correction.stored.replace("{verdict}", verdicts.partly),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        correction.storedNote.replace(
          "{note}",
          "Only adjacent work, not payments infrastructure.",
        ),
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: disagreeName })).toHaveCount(
      0,
    );
  });

  test("stores nothing when the Member agrees with every verdict", async ({
    page,
    syntheticSession,
  }) => {
    test.setTimeout(120_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await stageJudgedMatch(page, fixture.memberId, fixture.roleId);
    await approveCandidate(page, approveAndNextButton(page));
    await expect(candidateItem(page, "Morgan Judged")).toContainText(
      approvedStatus(),
    );
    expect(await readCriterionVerdictCorrections(fixture.roleId)).toEqual([]);
  });
});

test.describe("disagreeing with a judged verdict at phone width (PRO-347)", () => {
  test.use({ viewport: { width: 320, height: 900 } });

  test("opens the verdict form within the screen and keeps the page free of horizontal overflow", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(120_000);
    const correction = sourcing.results.why.correction;
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await runAndStageJudgementRole(page, fixture.roleId, fixture.memberId);
    await settleSourcingRunEvaluation(fixture.roleId, {
      verdicts: judgedVerdicts,
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openReviewStep(page);
    await openCandidate(page, "Morgan Judged");
    await page
      .getByRole("button", {
        name: correction.disagreeFor.replace("{label}", paymentsLabel),
      })
      .click();
    const popover = page.getByRole("dialog");
    await expect(popover).toBeVisible();
    await page
      .getByRole("radio", { name: sourcing.results.why.verdict.not })
      .check();
    await expectNoHorizontalOverflow(page);
    const box = await popover.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-correction-popover-phone-axe",
      page,
      testInfo,
    });
    const path = testInfo.outputPath("correction-popover-320.png");
    await page.screenshot({ path });
    await testInfo.attach("correction-popover-320", {
      contentType: "image/png",
      path,
    });
  });
});

test.describe("AI-judged results at phone width (S6, PRO-305)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the judged card and verdict chips without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await runAndStageJudgementRole(page, fixture.roleId, fixture.memberId);
    await settleSourcingRunEvaluation(fixture.roleId, {
      verdicts: judgedVerdicts,
    });
    await page.reload();

    await expect(
      (await sourcingWorkspace(page))
        .getByText(sourcing.checklist.aiJudged, { exact: true })
        .first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-phone-setup-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    await openCandidate(page, "Morgan Judged");
    await expect(
      (await sourcingWorkspace(page)).getByText(`${paymentsLabel} · Met`, {
        exact: true,
      }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-phone-axe-results",
      page,
      testInfo,
    });
  });

  test("renders the provisional Scoring state without horizontal overflow", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await runAndStageJudgementRole(page, fixture.roleId, fixture.memberId);
    await page.reload();
    await expectNoHorizontalOverflow(page);

    await openReviewStep(page);
    await expect(
      (await sourcingWorkspace(page))
        .getByText(sourcing.results.why.pending, { exact: true })
        .first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("AI-judged results in dark mode (S6, PRO-305)", () => {
  test("renders judged chips, the sentence and the Scoring state without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await runAndStageJudgementRole(page, fixture.roleId, fixture.memberId);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await sourcingWorkspace(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-setup-dark-mode-axe-results",
      page,
      testInfo,
    });

    await openReviewStep(page);
    await expect(
      (await sourcingWorkspace(page))
        .getByText(sourcing.results.why.pending, { exact: true })
        .first(),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-scoring-dark-mode-axe-results",
      page,
      testInfo,
    });

    await settleSourcingRunEvaluation(fixture.roleId, {
      verdicts: judgedVerdicts,
    });
    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(`${paymentsLabel} · Met`, {
        exact: true,
      }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-judgement-judged-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});

/**
 * PRO-313 (T6). Age, graduation, gender and stage requirements on one Role, and
 * a "Series C company" definition naming a stage and a headcount range. Every
 * case runs the real evaluators over fixture profiles and company facts
 * (PRO-314 removed the injected evidence), so a chip is populated only when the
 * persisted profile and the cached company facts produce it.
 */
const attributeFilters = Object.freeze([
  Object.freeze({
    companyIds: null,
    field: "current_title",
    max: null,
    min: null,
    mode: "include",
    radiusKm: null,
    values: Object.freeze(["Account Executive"]),
  }),
]);

const attributesSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: attributeFilters,
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "age-under-25",
      label: "Under 25",
      rule: Object.freeze({
        kind: "estimated_age" as const,
        min: null,
        max: 25,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
    Object.freeze({
      id: "graduated-recently",
      label: "Graduated within 5 years",
      rule: Object.freeze({
        kind: "years_since_graduation" as const,
        min: null,
        max: 5,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
    Object.freeze({
      id: "woman",
      label: "A woman",
      rule: Object.freeze({
        kind: "inferred_gender" as const,
        value: "female" as const,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
    Object.freeze({
      id: "series-c-employer",
      label: "Worked at a Series C company",
      rule: Object.freeze({
        kind: "employer_definition" as const,
        quantifier: "any" as const,
        definitionId: "series-c-company",
        minMonths: 36,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([
    Object.freeze({
      id: "series-c-company",
      name: "Series C company",
      kind: "company_class" as const,
      predicate: Object.freeze({
        notAcquired: false,
        notPublic: false,
        foundedAfter: null,
        minTotalRaisedUsd: 0,
        minHeadcountGrowthPctPerYear: 0,
        measured: "while_there" as const,
        fundingStages: Object.freeze(["series_c"]),
        minHeadcount: 50,
        maxHeadcount: 200,
      }),
    }),
  ]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

const thisYear = new Date().getUTCFullYear();

function yearDate(year: number): Readonly<{
  precision: "year";
  value: string;
}> {
  return { precision: "year", value: String(year) };
}

// Company ids no other case in this file uses. 990001 held Series C before the
// stint began, so its stage reads "while there"; 990002 has no dated stage
// event, so today's stage decides; 990003 has the same gap and a past stint,
// which cannot be read; 990004 has dated rounds but no headcount history.
const seriesCWhileThereCompanyId = 990_001;
const seriesCTodayCompanyId = 990_002;
const seriesCUnreadableCompanyId = 990_003;
const seriesCStageOnlyCompanyId = 990_004;

function companyFacts(
  providerCompanyId: number,
  facts: Pick<
    CompanyFactsView,
    | "fundingRounds"
    | "headcountTotal"
    | "history"
    | "historyStatus"
    | "lastFundraiseOn"
    | "lastRoundType"
  > &
    Partial<Pick<CompanyFactsView, "ipoOn">>,
): CompanyFactsView {
  return Object.freeze({
    acquisitionStatus: null,
    growthPctTwelveMonthToday: null,
    ipoOn: null,
    provider: "crust" as const,
    providerCompanyId: String(providerCompanyId),
    snapshotObservedAt: new Date().toISOString(),
    totalInvestmentUsd: null,
    yearFounded: null,
    ...facts,
  });
}

const seriesCRound = Object.freeze({
  amountUsd: null,
  announcedOn: monthsAgo(72).value,
  roundType: "series_c",
});

function attributeCompanyFacts(): ReadonlyMap<string, CompanyFactsView> {
  return factsByCompany([
    [
      seriesCWhileThereCompanyId,
      companyFacts(seriesCWhileThereCompanyId, {
        fundingRounds: [seriesCRound],
        headcountTotal: 400,
        history: [{ headcount: 120, observedOn: monthsAgo(36).value }],
        historyStatus: "complete",
        lastFundraiseOn: monthsAgo(2).value,
        lastRoundType: "series_e",
      }),
    ],
    [
      seriesCTodayCompanyId,
      companyFacts(seriesCTodayCompanyId, {
        fundingRounds: [],
        headcountTotal: 120,
        history: [],
        historyStatus: "none",
        lastFundraiseOn: null,
        lastRoundType: "series_c",
      }),
    ],
  ]);
}

function attributeRow(
  fullName: string,
  providerRank: number,
  profile: Pick<SourcingRunResultFixtureRow, "employment" | "schools">,
): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: profile.employment?.current?.[0]?.employerName ?? null,
    currentTitle: "Account Executive",
    fullName,
    linkedinUrl: `https://www.linkedin.com/in/${fullName.toLowerCase().replace(" ", "-")}`,
    profileSchemaVersion: 3,
    providerRank,
    ...profile,
  });
}

function bachelor(
  degree: string,
  startYear: number,
  endYear: number,
): NonNullable<SourcingRunResultFixtureRow["schools"]>[number] {
  return {
    degree,
    name: "State University",
    startDate: yearDate(startYear),
    endDate: yearDate(endYear),
  };
}

// "Ava" and "Sarah" and "Nora" are decided female by the real first-name
// table; the age and graduation figures come from the degree dates.
const attributeRows: readonly SourcingRunResultFixtureRow[] = Object.freeze([
  // Age 24 from the degree start; Series C while at Cedar, 120 people then.
  attributeRow("Ava Attribute", 1, {
    schools: [bachelor("Bachelor of Science", thisYear - 6, thisYear - 2)],
    employment: {
      current: [
        {
          employerName: "Ramp",
          title: "Account Executive",
          startDate: monthsAgo(12),
        },
      ],
      past: [
        {
          companyId: seriesCWhileThereCompanyId,
          employerName: "Cedar",
          title: "Account Executive",
          startDate: monthsAgo(60),
          endDate: monthsAgo(13),
        },
      ],
    },
  }),
  // Still studying: age 20, graduation counted as 0; today's stage decides.
  attributeRow("Sarah Student", 2, {
    schools: [bachelor("Bachelor of Arts", thisYear - 2, thisYear + 2)],
    employment: {
      current: [
        {
          companyId: seriesCTodayCompanyId,
          employerName: "Birch",
          title: "Account Executive",
          startDate: monthsAgo(40),
        },
      ],
    },
  }),
  // The degree gives 25; a job ten years ago raises the estimate to 26 and the
  // basis to the first job.
  attributeRow("Nora Nearmiss", 3, {
    schools: [bachelor("Bachelor of Science", thisYear - 7, thisYear - 3)],
    employment: {
      current: [
        {
          companyId: seriesCTodayCompanyId,
          employerName: "Birch",
          title: "Account Executive",
          startDate: monthsAgo(120),
        },
      ],
    },
  }),
]);

async function seedAttributesRole(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
): Promise<void> {
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    attributesSpec,
    "Current title includes Account Executive",
    "Requirements: under 25; graduated within 5 years; a woman; worked at a Series C company",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
}

async function settleAttributeRun(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
): Promise<void> {
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page);
  await settleQueuedSourcingRun(
    fixture.roleId,
    attributeRows,
    attributeCompanyFacts(),
  );
  await page.reload();
  await openReviewStep(page);
}

/** Seeds, approves and runs the real evaluator over `rows` for a spec of one
 * `years_of_experience` or `estimated_age` requirement. */
function singleRequirementSpec(
  requirement: Readonly<{
    id: string;
    label: string;
    rule: Readonly<Record<string, unknown>>;
  }>,
) {
  return Object.freeze({
    kind: "checklist" as const,
    schemaVersion: 1 as const,
    filters: attributeFilters,
    ranking: Object.freeze([]),
    sort: "stable" as const,
    requirements: Object.freeze([
      Object.freeze({
        ...requirement,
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
}

// "At least 5 years of experience" at the default 1-year tolerance below the
// floor: 8 years is a Match, 3 years is two years short and bands Hidden.
// Raising "Min (yr)" to 5 widens the tolerance until 3 years reads near.
const yearsRescoreSpec = singleRequirementSpec({
  id: "years-experience",
  label: "At least 5 years of experience",
  rule: { kind: "years_of_experience", min: 5, max: null },
});

const yearsRescoreRows: readonly SourcingRunResultFixtureRow[] = Object.freeze([
  Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName: "Eli Eightyears",
    linkedinUrl: "https://www.linkedin.com/in/eli-eightyears",
    providerRank: 1,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          title: "Account Executive",
          startDate: monthsAgo(96),
        }),
      ]),
    }),
  }),
  Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName: "Tess Threeyears",
    linkedinUrl: "https://www.linkedin.com/in/tess-threeyears",
    providerRank: 2,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          title: "Account Executive",
          startDate: monthsAgo(36),
        }),
      ]),
    }),
  }),
]);

// A person with no school and no job dates has nothing an age can be
// estimated from, so the requirement reads unverified: Near-miss with
// "Not known", before and after the age evaluator merges.
const ageUnknownSpec = singleRequirementSpec({
  id: "age-under-25",
  label: "Under 25",
  rule: { kind: "estimated_age", min: null, max: 25 },
});

const ageUnknownRow: SourcingRunResultFixtureRow = Object.freeze({
  currentCompanyName: "Ramp",
  currentTitle: "Account Executive",
  fullName: "Una Undated",
  linkedinUrl: "https://www.linkedin.com/in/una-undated",
  providerRank: 1,
});

const ageRescoreRows: readonly SourcingRunResultFixtureRow[] = Object.freeze([
  // Age 24 from the degree start: a Match at the ceiling of 25.
  attributeRow("Mary Match", 1, {
    schools: [bachelor("Bachelor of Science", thisYear - 6, thisYear - 2)],
  }),
  // Age 27 is two years over the ceiling, which is the whole default
  // tolerance, so closeness is 0 and the row is Hidden until it is widened.
  attributeRow("Olivia Older", 2, {
    schools: [bachelor("Bachelor of Science", thisYear - 9, thisYear - 5)],
  }),
]);

const stageSizeSpec = Object.freeze({
  ...attributesSpec,
  requirements: Object.freeze([
    Object.freeze({
      id: "series-c-employer",
      label: "Worked at a Series C company",
      rule: Object.freeze({
        kind: "employer_definition" as const,
        quantifier: "any" as const,
        definitionId: "series-c-company",
        minMonths: null,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
});

function stageSizeCompanyFacts(): ReadonlyMap<string, CompanyFactsView> {
  return new Map<string, CompanyFactsView>([
    ...attributeCompanyFacts(),
    // Neither a dated stage event nor a headcount history, and a Series E
    // dated after the stint ended: the stage at the time cannot be read.
    [
      String(seriesCUnreadableCompanyId),
      companyFacts(seriesCUnreadableCompanyId, {
        fundingRounds: [],
        headcountTotal: 120,
        history: [],
        historyStatus: "none",
        lastFundraiseOn: monthsAgo(2).value,
        lastRoundType: "series_e",
      }),
    ],
    // A dated Series C before the stint, and no headcount history.
    [
      String(seriesCStageOnlyCompanyId),
      companyFacts(seriesCStageOnlyCompanyId, {
        fundingRounds: [seriesCRound],
        headcountTotal: 120,
        history: [],
        historyStatus: "complete",
        lastFundraiseOn: null,
        lastRoundType: null,
      }),
    ],
  ]);
}

const stageSizeRows: readonly SourcingRunResultFixtureRow[] = Object.freeze([
  attributeRow("Tess Today", 1, {
    employment: {
      current: [
        {
          companyId: seriesCTodayCompanyId,
          employerName: "Birch",
          title: "Account Executive",
          startDate: monthsAgo(24),
        },
      ],
    },
  }),
  attributeRow("Paula Past", 2, {
    employment: {
      past: [
        {
          companyId: seriesCUnreadableCompanyId,
          employerName: "Dune",
          title: "Account Executive",
          startDate: monthsAgo(60),
          endDate: monthsAgo(13),
        },
      ],
    },
  }),
  attributeRow("Mia Mixed", 3, {
    employment: {
      past: [
        {
          companyId: seriesCStageOnlyCompanyId,
          employerName: "Elm",
          title: "Account Executive",
          startDate: monthsAgo(60),
          endDate: monthsAgo(13),
        },
      ],
    },
  }),
]);

async function seedAndApprove(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
  spec: unknown,
): Promise<void> {
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    spec,
    "Current title includes Account Executive",
    "Requirements: one",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function saveAllowance(page: Page, label: string): Promise<void> {
  const saveResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: `Save allowance: ${label}` }).click();
  expect((await saveResponse).ok()).toBe(true);
}

test.describe("people and company attribute requirements (T6, PRO-313)", () => {
  test("renders age, graduation, gender and stage requirements with badges and helper text", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);

    const age = page.getByRole("listitem").filter({ hasText: "Under 25" });
    await expect(age.getByText("Estimated", { exact: true })).toBeVisible();
    await expect(age).toContainText("at most 25 years old (estimated)");
    await expect(age).toContainText("Age is estimated from education dates");
    const allowanceEditor = await openAllowanceEditor(page, "Under 25");
    await expect(
      allowanceEditor.getByText("Max (yr)", { exact: true }),
    ).toBeVisible();
    await expect(
      allowanceEditor.getByText("Min (yr)", { exact: true }),
    ).toHaveCount(0);
    await expect(allowanceEditor.getByRole("textbox")).toHaveAttribute(
      "aria-describedby",
      "age-under-25-estimate-note",
    );
    await page.keyboard.press("Escape");
    await expect(allowanceEditor).toBeHidden();

    const graduation = page
      .getByRole("listitem")
      .filter({ hasText: "Graduated within 5 years" });
    await expect(graduation).toContainText("at most 5 years since graduating");
    await expect(graduation.getByText("Estimated")).toHaveCount(0);
    await expect(graduation.getByText("Inferred from first name")).toHaveCount(
      0,
    );

    const gender = page.getByRole("listitem").filter({ hasText: "A woman" });
    await expect(
      gender.getByText("Inferred from first name", { exact: true }),
    ).toBeVisible();
    await expect(gender).toContainText(
      "Gender is inferred from the first name",
    );
    await expect(gender.getByRole("textbox")).toHaveCount(0);
    await expect(
      gender.getByRole("button", { name: /Edit allowance/u }),
    ).toHaveCount(0);

    const stage = page
      .getByRole("listitem")
      .filter({ hasText: "Worked at a Series C company" });
    await expect(stage).toContainText("for at least 3 years");
    await expect(
      page.getByText("Series C stage · 50–200 people · measured while there", {
        exact: true,
      }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-attributes-card-axe-results",
      page,
      testInfo,
    });
  });

  test("edits a definition's stage and headcount with the keyboard", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);

    // Open the form from the keyboard, tick Series D, widen the ceiling and
    // submit with Enter.
    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .focus();
    await page.keyboard.press("Enter");
    await page.getByRole("checkbox", { name: "Series D" }).focus();
    await page.keyboard.press("Space");
    await expect(
      page.getByRole("checkbox", { name: "Series D" }),
    ).toBeChecked();
    const maximum = page.getByLabel("Maximum headcount", { exact: true });
    await maximum.fill("300");
    await maximum.press("Enter");

    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Series C or Series D stage · 50–300 people · measured while there",
        { exact: true },
      ),
    ).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Series C or Series D stage · 50–300 people · measured while there",
        { exact: true },
      ),
    ).toBeVisible();

    // Untick every stage and clear both bounds: all three store null.
    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .click();
    await page.getByRole("checkbox", { name: "Series C", exact: true }).click();
    await page.getByRole("checkbox", { name: "Series D" }).click();
    await page.getByLabel("Minimum headcount", { exact: true }).fill("");
    await page.getByLabel("Maximum headcount", { exact: true }).fill("");
    await page
      .getByRole("button", {
        exact: true,
        name: sourcing.checklist.definitions.save,
      })
      .click();
    await expect(
      page.getByRole("alert").getByText(/Version 3 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("headcount growth >= 0%/yr, measured while there", {
        exact: true,
      }),
    ).toBeVisible();

    // The Not acquired checkbox used to post a stray key and be refused.
    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .click();
    await page.getByRole("checkbox", { name: "Not acquired" }).click();
    await page
      .getByRole("button", {
        exact: true,
        name: sourcing.checklist.definitions.save,
      })
      .click();
    await expect(
      page.getByRole("alert").getByText(/Version 4 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText(
        "not acquired · headcount growth >= 0%/yr, measured while there",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("refuses an inverted headcount range before anything is sent", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") posts.push(request.url());
    });

    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .click();
    await page.getByLabel("Minimum headcount", { exact: true }).fill("500");
    await page.getByLabel("Maximum headcount", { exact: true }).fill("50");
    await page
      .getByRole("button", {
        exact: true,
        name: sourcing.checklist.definitions.save,
      })
      .click();

    await expect(
      page.getByText("Minimum headcount can't be more than the maximum."),
    ).toBeVisible();
    await expect(
      page.getByLabel("Minimum headcount", { exact: true }),
    ).toHaveAttribute("aria-invalid", "true");
    expect(posts).toEqual([]);
    await expect(page.getByText(/Version 2 saved/u)).toHaveCount(0);
  });

  test("tunes a years allowance and re-checks at zero cost", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(page, fixture, yearsRescoreSpec);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, yearsRescoreRows);
    await page.reload();
    await openReviewStep(page);
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();

    // Tuning is on Set up.
    await openSetupStep(page);
    const label = "At least 5 years of experience";
    const editor = await openAllowanceEditor(page, label);
    await expect(editor.getByText("Min (yr)", { exact: true })).toBeVisible();
    await expect(editor.getByText("Max (yr)", { exact: true })).toHaveCount(0);
    // 1 -> 5 years of tolerance below the floor.
    for (let step = 0; step < 4; step += 1) {
      await editor.getByRole("button", { name: "Increase" }).click();
    }
    await saveAllowance(page, label);
    // The popover closes, hands focus back to Edit, and the row carries the
    // message.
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
    expect(settled.matchCount).toBe(1);
    expect(settled.nearMissCount).toBe(1);
    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Re-checked 2 people: 1 still match, 1 near-misses · 0 credits",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("an age requirement with no dates reads Not known and re-checks", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(page, fixture, ageUnknownSpec);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [ageUnknownRow]);
    await page.reload();
    await openReviewStep(page);

    await page.getByRole("tab", { name: "Near misses (1)" }).click();
    await expect(candidateItem(page, "Una Undated")).toBeVisible();
    await expect(page.getByText("Under 25 · Not known")).toBeVisible();
    await expect(page.getByText("Under 25 · Unverified")).toHaveCount(0);
    await testInfo.attach("not-known-chip-ready", { body: "ok" });

    await openSetupStep(page);
    const editor = await openAllowanceEditor(page, "Under 25");
    await editor.getByRole("button", { name: "Increase" }).click();
    await saveAllowance(page, "Under 25");
    await expect(
      page.getByText("Version 2 saved · re-checking scanned people.", {
        exact: true,
      }),
    ).toBeVisible();

    const settled = await settleSourcingRescore(fixture.roleId);
    expect(settled.nearMissCount).toBe(1);
    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Re-checked 1 people: 0 still match, 1 near-misses · 0 credits",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("shows the figures each requirement was decided on", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);
    await settleAttributeRun(page, fixture);

    await expect(page.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
    const first = await openCandidate(page, "Ava Attribute");
    await expect(first).toContainText("Under 25 · Met");
    await expect(first).toContainText("about 24 · from degree dates");
    await expect(first).toContainText(`Graduated ${String(thisYear - 2)}`);
    await expect(first).toContainText("Likely female · from first name");
    await expect(first).toContainText(
      "Series C while there · 120 people while there",
    );

    const student = await openCandidate(page, "Sarah Student");
    await expect(student).toContainText(`Graduates ${String(thisYear + 2)}`);

    await page.getByRole("tab", { name: "Near misses (1)" }).click();
    const near = await openCandidate(page, "Nora Nearmiss");
    await expect(near).toContainText("Under 25 · Near");
    await expect(near).toContainText("about 26 · from first job");
    await expect(near).toContainText("Series C today · 120 people today");
  });

  test("raising an age tolerance moves a person from Hidden to Near-miss at zero cost", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(page, fixture, ageUnknownSpec);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, ageRescoreRows);
    await page.reload();
    await openReviewStep(page);

    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expect(page.getByText(/Near misses \(1\)/u)).toHaveCount(0);

    await openSetupStep(page);
    const editor = await openAllowanceEditor(page, "Under 25");
    // 2 -> 4 years of tolerance above the ceiling.
    await editor.getByRole("button", { name: "Increase" }).click();
    await editor.getByRole("button", { name: "Increase" }).click();
    await saveAllowance(page, "Under 25");
    await expect(
      page.getByText("Version 2 saved · re-checking scanned people.", {
        exact: true,
      }),
    ).toBeVisible();

    const settled = await settleSourcingRescore(fixture.roleId);
    expect(settled.matchCount).toBe(1);
    expect(settled.nearMissCount).toBe(1);
    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Re-checked 2 people: 1 still match, 1 near-misses · 0 credits",
        { exact: true },
      ),
    ).toBeVisible();

    await openReviewStep(page);
    await page.getByRole("tab", { name: "Near misses (1)" }).click();
    const older = await openCandidate(page, "Olivia Older");
    await expect(older).toContainText("Under 25 · Near");
    await expect(older).toContainText("about 27 · from degree dates");
  });

  test("a current stint with no round history reads today and a past stint whose stage cannot be read reads Not known", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(page, fixture, stageSizeSpec);
    await requestRun(page);
    await settleQueuedSourcingRun(
      fixture.roleId,
      stageSizeRows,
      stageSizeCompanyFacts(),
    );
    await page.reload();
    await openReviewStep(page);

    await expect(page.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
    const today = await openCandidate(page, "Tess Today");
    await expect(today).toContainText("Series C today · 120 people today");

    await page.getByRole("tab", { name: "Near misses (1)" }).click();
    const past = await openCandidate(page, "Paula Past");
    await expect(past).toContainText(
      "Worked at a Series C company · Not known",
    );
    for (const absent of [
      "Series E",
      "Series C today",
      "Series C while there",
      "people",
    ]) {
      await expect(past).not.toContainText(absent);
    }
  });

  test("a stage read while there and a size known only today show the stage alone", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(page, fixture, stageSizeSpec);
    await requestRun(page);
    await settleQueuedSourcingRun(
      fixture.roleId,
      stageSizeRows,
      stageSizeCompanyFacts(),
    );
    await page.reload();
    await openReviewStep(page);

    await expect(page.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
    const mixed = await openCandidate(page, "Mia Mixed");
    await expect(mixed).toContainText("Worked at a Series C company · Met");
    await expect(mixed).toContainText("Series C while there");
    await expect(mixed).not.toContainText("people");
  });
});

test.describe("people and company attribute requirements at phone width (T6, PRO-313)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the card, the edit form and populated chips without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);
    await settleAttributeRun(page, fixture);

    await openCandidate(page, "Ava Attribute");
    await expect(page.getByText("about 24 · from degree dates")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await openSetupStep(page);
    // The allowance popover fits the phone: both steppers and the buttons
    // stay inside the viewport.
    const allowanceEditor = await openAllowanceEditor(page, "Under 25");
    const popover = await allowanceEditor.boundingBox();
    expect(popover).not.toBeNull();
    expect(popover!.x).toBeGreaterThanOrEqual(0);
    expect(popover!.x + popover!.width).toBeLessThanOrEqual(375);
    await expect(
      allowanceEditor.getByRole("button", {
        name: sourcing.checklist.editorClose,
      }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-attributes-popover-phone-axe-results",
      page,
      testInfo,
    });
    await page.keyboard.press("Escape");
    await expect(allowanceEditor).toBeHidden();

    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .click();
    await expect(
      page.getByRole("group", { name: "Funding stage" }),
    ).toBeVisible();
    await page.getByLabel("Minimum headcount", { exact: true }).fill("500");
    await page.getByLabel("Maximum headcount", { exact: true }).fill("50");
    await page
      .getByRole("button", {
        exact: true,
        name: sourcing.checklist.definitions.save,
      })
      .click();
    await expect(
      page.getByText("Minimum headcount can't be more than the maximum."),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-attributes-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("people and company attribute requirements in dark mode (T6, PRO-313)", () => {
  test("renders badges, notes and captions without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAttributesRole(page, fixture);
    await settleAttributeRun(page, fixture);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText("about 24 · from degree dates"),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-attributes-captions-dark-mode-axe-results",
      page,
      testInfo,
    });

    await openSetupStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText("Inferred from first name", {
        exact: true,
      }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-attributes-dark-mode-axe-results",
      page,
      testInfo,
    });

    await openAllowanceEditor(page, "Under 25");
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-attributes-popover-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});

/**
 * PRO-318 (M3). A company-class definition that sets `raisedWithinMonths`,
 * and the Checklist card that states and edits it. These cases seed a stored
 * version and read the card; none settles a run.
 */
function milestoneDefinition(
  id: string,
  name: string,
  predicate: Readonly<{
    fundingStages: readonly string[] | null;
    maxHeadcount?: number | null;
    measured?: "today" | "while_there";
    minHeadcount?: number | null;
    raisedWithinMonths: number | null;
  }>,
) {
  return Object.freeze({
    id,
    name,
    kind: "company_class" as const,
    predicate: Object.freeze({
      notAcquired: false,
      notPublic: false,
      foundedAfter: null,
      minTotalRaisedUsd: 0,
      minHeadcountGrowthPctPerYear: 0,
      measured: "while_there" as const,
      maxHeadcount: null,
      minHeadcount: null,
      ...predicate,
    }),
  });
}

function milestoneRequirementSpec(
  requirement: Readonly<{
    definitionId: string;
    id: string;
    label: string;
  }>,
  definitions: readonly ReturnType<typeof milestoneDefinition>[],
) {
  return Object.freeze({
    kind: "checklist" as const,
    schemaVersion: 1 as const,
    filters: attributeFilters,
    ranking: Object.freeze([]),
    sort: "stable" as const,
    requirements: Object.freeze([
      Object.freeze({
        id: requirement.id,
        label: requirement.label,
        rule: Object.freeze({
          kind: "employer_definition" as const,
          quantifier: "current" as const,
          definitionId: requirement.definitionId,
          minMonths: null,
        }),
        allowance: Object.freeze({ min: null, max: null }),
        origin: "agent" as const,
      }),
    ]),
    definitions: Object.freeze(definitions),
    notes: Object.freeze({
      assumptions: Object.freeze([]),
      answers: Object.freeze([]),
    }),
  });
}

// One definition per sentence shape. The contract allows a definition no
// requirement references, so one requirement on the first is enough.
const milestoneCardSpec = milestoneRequirementSpec(
  {
    definitionId: "raised-series-c",
    id: "raised-series-c-employer",
    label: "Works at a company that raised Series C in the past year",
  },
  [
    milestoneDefinition("raised-series-c", "Raised Series C recently", {
      fundingStages: ["series_c"],
      raisedWithinMonths: 12,
    }),
    milestoneDefinition("raised-any", "Raised recently", {
      fundingStages: null,
      raisedWithinMonths: 12,
    }),
    milestoneDefinition("went-public", "Went public recently", {
      fundingStages: ["ipo"],
      raisedWithinMonths: 18,
    }),
    milestoneDefinition("series-c-sized", "Mid-sized, raised Series C", {
      fundingStages: ["series_c"],
      maxHeadcount: 200,
      minHeadcount: 50,
      raisedWithinMonths: 12,
    }),
  ],
);

// A held-stage definition with no window: the edit form sets one and clears it.
const stageThenWindowSpec = milestoneRequirementSpec(
  {
    definitionId: "series-c-company",
    id: "series-c-employer",
    label: "Works at a Series C company",
  },
  [
    milestoneDefinition("series-c-company", "Series C company", {
      fundingStages: ["series_c"],
      measured: "today",
      raisedWithinMonths: null,
    }),
  ],
);

async function seedMilestoneRole(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
  spec: unknown,
): Promise<void> {
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    spec,
    "Current title includes Account Executive",
    "Requirements: works at a company that raised a round",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
}

const raisedWithinNote = sourcing.checklist.definitions.raisedWithinNote;
const raisedWithinLabel =
  sourcing.checklist.definitions.fields.raisedWithinMonths;

test.describe("funding milestone definitions (M3, PRO-318)", () => {
  test("states a raised-within window on each definition and explains how it is read", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedMilestoneRole(page, fixture, milestoneCardSpec);

    for (const sentence of [
      "raised Series C in the last 12 months",
      "raised a round in the last 12 months",
      "went public in the last 18 months",
      "raised Series C in the last 12 months · 50–200 people · size measured while there",
    ]) {
      await expect(page.getByText(sentence, { exact: true })).toBeVisible();
    }
    await expect(page.getByText(raisedWithinNote, { exact: true })).toHaveCount(
      4,
    );

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-milestone-definitions-axe-results",
      page,
      testInfo,
    });
  });

  test("sets and clears a definition's raised-within window with the keyboard", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedMilestoneRole(page, fixture, stageThenWindowSpec);
    await expect(
      page.getByText("Series C stage · measured today", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(raisedWithinNote, { exact: true })).toHaveCount(
      0,
    );

    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .focus();
    await page.keyboard.press("Enter");
    const windowField = page.getByLabel(raisedWithinLabel, { exact: true });
    await windowField.focus();
    await page.keyboard.type("12");
    await page.keyboard.press("Enter");

    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("raised Series C in the last 12 months", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(raisedWithinNote, { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "raised Series C in the last 12 months",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(raisedWithinNote, { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .click();
    await expect(
      page.getByLabel(raisedWithinLabel, { exact: true }),
    ).toHaveValue("12");
    await page.getByLabel(raisedWithinLabel, { exact: true }).fill("");
    await page
      .getByRole("button", {
        exact: true,
        name: sourcing.checklist.definitions.save,
      })
      .click();

    await expect(
      page.getByRole("alert").getByText(/Version 3 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("Series C stage · measured today", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(raisedWithinNote, { exact: true })).toHaveCount(
      0,
    );
  });

  test("refuses a window outside 1 to 120 before anything is sent", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedMilestoneRole(page, fixture, stageThenWindowSpec);
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") posts.push(request.url());
    });

    await page
      .getByRole("button", { name: "Edit definition: Series C company" })
      .click();
    const windowField = page.getByLabel(raisedWithinLabel, { exact: true });
    const save = page.getByRole("button", {
      exact: true,
      name: sourcing.checklist.definitions.save,
    });

    await windowField.fill("121");
    await save.click();
    expect(
      await windowField.evaluate(
        (input: HTMLInputElement) => input.validity.rangeOverflow,
      ),
    ).toBe(true);
    expect(posts).toEqual([]);

    await windowField.fill("0");
    await save.click();
    expect(
      await windowField.evaluate(
        (input: HTMLInputElement) => input.validity.rangeUnderflow,
      ),
    ).toBe(true);
    expect(posts).toEqual([]);
    await expect(page.getByText(/Version 2 saved/u)).toHaveCount(0);
  });

  test("keeps the open edit form reachable inside the card on desktop", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedMilestoneRole(page, fixture, milestoneCardSpec);
    await page
      .getByRole("button", {
        name: "Edit definition: Raised Series C recently",
      })
      .click();
    await expect(
      page.getByLabel(raisedWithinLabel, { exact: true }),
    ).toBeVisible();

    const card = page.locator('[data-slot="card"]').filter({
      has: page.getByRole("heading", {
        exact: true,
        level: 2,
        name: sourcing.checklist.title,
      }),
    });

    // The card grows with its open form instead of clipping it: nothing is
    // left over in the card, so there is no region to scroll.
    expect(
      await card.evaluate(
        (element) => element.scrollHeight - element.clientHeight,
      ),
    ).toBeLessThanOrEqual(1);

    // The Save button is fully inside the card as it stands, with no
    // scrolling to reach it.
    const save = card.getByRole("button", {
      exact: true,
      name: sourcing.checklist.definitions.save,
    });
    await expect(save).toBeVisible();
    const cardBox = await card.boundingBox();
    const saveBox = await save.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(saveBox).not.toBeNull();
    expect(saveBox!.y).toBeGreaterThanOrEqual(cardBox!.y - 1);
    expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(
      cardBox!.y + cardBox!.height + 1,
    );
  });
});

test.describe("funding milestone definitions at phone width (M3, PRO-318)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders the milestone card and its edit form without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedMilestoneRole(page, fixture, milestoneCardSpec);

    await page
      .getByRole("button", {
        name: "Edit definition: Raised Series C recently",
      })
      .click();
    await expect(
      page.getByLabel(raisedWithinLabel, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        sourcing.checklist.definitions.fields.raisedWithinMonthsHint,
        { exact: true },
      ),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-milestone-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("funding milestone definitions in dark mode (M3, PRO-318)", () => {
  test("renders the milestone sentence, note and edit form without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedMilestoneRole(page, fixture, milestoneCardSpec);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(
        "raised Series C in the last 12 months",
        { exact: true },
      ),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Edit definition: Raised Series C recently",
      })
      .click();
    await expect(
      page.getByLabel(raisedWithinLabel, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-milestone-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});

// The months a milestone fixture's round sits from the as-of date are day
// offsets, not month arithmetic, so no case depends on how a month is clamped.
// With a 12 month window the as-of date's window starts 365 or 366 days back
// and its three-month grace band reaches 454 to 458 days back; with 18 months
// the window starts 546 to 549 days back. Every offset below sits at least 34
// days inside its region, so crossing UTC midnight changes nothing.
const raisedRecentlyDays = 120;
const raisedInBandDays = 400;
const raisedLongAgoDays = 1_200;
const wentPublicDays = 180;

/** The ISO day `days` days before today's UTC date, which is the as-of date
 * the fixture evaluates with and the pool date a same-day rescore inherits. */
function daysBeforeAsOf(days: number): string {
  const day = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
}

/** "Mar 2026", the app's own month and year in UTC. */
function monthYearOf(isoDay: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(new Date(`${isoDay}T00:00:00Z`));
}

const milestoneRecentId = 990_101;
const milestoneInBandId = 990_102;
const milestoneLongAgoId = 990_103;
const milestoneNoRecordId = 990_104;
const milestoneWentPublicId = 990_105;
const milestoneSeriesCLongAgoId = 990_106;

function milestoneFacts(
  providerCompanyId: number,
  round: Readonly<{
    ipoOn?: string | null;
    lastFundraiseOn: string | null;
    lastRoundType: string | null;
  }>,
): CompanyFactsView {
  return companyFacts(providerCompanyId, {
    fundingRounds: [],
    headcountTotal: 300,
    history: [],
    historyStatus: "none",
    ...round,
  });
}

function milestoneCompanyFacts(): ReadonlyMap<string, CompanyFactsView> {
  return factsByCompany([
    [
      milestoneRecentId,
      milestoneFacts(milestoneRecentId, {
        lastFundraiseOn: daysBeforeAsOf(raisedRecentlyDays),
        lastRoundType: "series_c",
      }),
    ],
    [
      milestoneInBandId,
      milestoneFacts(milestoneInBandId, {
        lastFundraiseOn: daysBeforeAsOf(raisedInBandDays),
        lastRoundType: "series_c",
      }),
    ],
    [
      milestoneLongAgoId,
      milestoneFacts(milestoneLongAgoId, {
        lastFundraiseOn: daysBeforeAsOf(raisedLongAgoDays),
        lastRoundType: "series_b",
      }),
    ],
    [
      milestoneNoRecordId,
      milestoneFacts(milestoneNoRecordId, {
        lastFundraiseOn: null,
        lastRoundType: null,
      }),
    ],
    [
      milestoneWentPublicId,
      milestoneFacts(milestoneWentPublicId, {
        ipoOn: daysBeforeAsOf(wentPublicDays),
        lastFundraiseOn: null,
        lastRoundType: null,
      }),
    ],
    [
      milestoneSeriesCLongAgoId,
      milestoneFacts(milestoneSeriesCLongAgoId, {
        lastFundraiseOn: daysBeforeAsOf(raisedLongAgoDays),
        lastRoundType: "series_c",
      }),
    ],
  ]);
}

// One current stint each, on a profile schema v4 row: `employmentTruncated:
// false` is what lets the evaluator band a stint that fails or nearly passes as
// Hidden or a Near-miss; with that unknown (schema v3) it reads Not known.
function milestoneRow(
  fullName: string,
  providerRank: number,
  providerCompanyId: number,
): SourcingRunResultFixtureRow {
  return {
    ...attributeRow(fullName, providerRank, {
      employment: {
        current: [
          {
            companyId: providerCompanyId,
            employerName: `${fullName.split(" ")[0]} Co`,
            title: "Account Executive",
            startDate: monthsAgo(24),
          },
        ],
      },
    }),
    profileSchemaVersion: 4,
  };
}

const milestoneRows = Object.freeze([
  milestoneRow("Pia Pass", 1, milestoneRecentId),
  milestoneRow("Nia Near", 2, milestoneInBandId),
  milestoneRow("Fay Fail", 3, milestoneLongAgoId),
  milestoneRow("Una Unknown", 4, milestoneNoRecordId),
]);
const ipoRow = milestoneRow("Ian Ipo", 1, milestoneWentPublicId);
const heldStageRows = Object.freeze([
  milestoneRow("Pia Pass", 1, milestoneRecentId),
  milestoneRow("Olga Old", 2, milestoneSeriesCLongAgoId),
]);

const milestoneSpec = milestoneRequirementSpec(
  {
    definitionId: "raised-series-c",
    id: "raised-series-c-employer",
    label: "Works at a company that raised Series C in the past year",
  },
  [
    milestoneDefinition("raised-series-c", "Raised Series C recently", {
      fundingStages: ["series_c"],
      raisedWithinMonths: 12,
    }),
  ],
);

const ipoMilestoneSpec = milestoneRequirementSpec(
  {
    definitionId: "went-public",
    id: "went-public-employer",
    label: "Works at a company that went public recently",
  },
  [
    milestoneDefinition("went-public", "Went public recently", {
      fundingStages: ["ipo"],
      raisedWithinMonths: 18,
    }),
  ],
);

const milestoneLabel =
  "Works at a company that raised Series C in the past year";

/** Seeds, approves, requests and settles a run of the real evaluator over the
 * milestone fixture rows, then reloads and opens Review. */
async function settleMilestoneRun(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
  spec: unknown,
  rows: readonly SourcingRunResultFixtureRow[],
): Promise<void> {
  await seedAndApprove(page, fixture, spec);
  await requestRun(page);
  await settleQueuedSourcingRun(fixture.roleId, rows, milestoneCompanyFacts());
  await page.reload();
  await openReviewStep(page);
}

test.describe("funding milestone bands and round chips (M3, PRO-318)", () => {
  test("bands people by when their employer raised and shows the round and its date", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await settleMilestoneRun(page, fixture, milestoneSpec, milestoneRows);

    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Near misses (2)" }),
    ).toBeVisible();
    await expect(
      page.getByText(/1 matches · 2 near misses · 1 hidden/u),
    ).toBeVisible();

    const pia = await openCandidate(page, "Pia Pass");
    await expect(pia).toContainText(`${milestoneLabel} · Met`);
    await expect(pia).toContainText(
      `Raised Series C · ${monthYearOf(daysBeforeAsOf(raisedRecentlyDays))}`,
    );

    await page.getByRole("tab", { name: "Near misses (2)" }).click();
    const nia = await openCandidate(page, "Nia Near");
    await expect(nia).toContainText(`${milestoneLabel} · Near`);
    await expect(nia).toContainText(
      `Raised Series C · ${monthYearOf(daysBeforeAsOf(raisedInBandDays))}`,
    );
    const una = await openCandidate(page, "Una Unknown");
    await expect(una).toContainText(`${milestoneLabel} · Not known`);
    // Capital R: the requirement label itself says "raised" in lower case.
    await expect(una).not.toContainText("Raised ");
    await expect(una).not.toContainText("Last raised");

    // A failing requirement bands the person Hidden, so no row anywhere shows
    // a "Last raised" caption: that text is proven in the component tests.
    await expect(page.getByText("Fay Fail")).toHaveCount(0);
    await page.getByRole("tab", { name: "Matches (1)" }).click();
    await expect(page.getByText("Fay Fail")).toHaveCount(0);
    await expect(page.getByText(/Last raised/u)).toHaveCount(0);
  });

  test("an IPO window reads Went public and its date", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await settleMilestoneRun(page, fixture, ipoMilestoneSpec, [ipoRow]);

    await openSetupStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "went public in the last 18 months",
        { exact: true },
      ),
    ).toBeVisible();
    await openReviewStep(page);
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    const ian = await openCandidate(page, "Ian Ipo");
    await expect(ian).toContainText(
      `Went public · ${monthYearOf(daysBeforeAsOf(wentPublicDays))}`,
    );
    await expect(ian).not.toContainText("Raised ");
  });

  test("setting a window re-checks scanned people at zero cost and clearing it returns to the stage reading", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await settleMilestoneRun(page, fixture, stageThenWindowSpec, heldStageRows);

    await expect(page.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
    for (const name of ["Pia Pass", "Olga Old"]) {
      await expect(await openCandidate(page, name)).toContainText(
        "Series C today",
      );
    }

    const editButton = page.getByRole("button", {
      name: "Edit definition: Series C company",
    });
    const windowField = page.getByLabel(raisedWithinLabel, { exact: true });
    const save = page.getByRole("button", {
      exact: true,
      name: sourcing.checklist.definitions.save,
    });

    await openSetupStep(page);
    await editButton.click();
    await windowField.fill("12");
    await save.click();
    await expect(
      page.getByText("Version 2 saved · re-checking scanned people.", {
        exact: true,
      }),
    ).toBeVisible();
    const windowed = await settleSourcingRescore(
      fixture.roleId,
      milestoneCompanyFacts(),
    );
    expect(windowed.matchCount).toBe(1);
    expect(windowed.hiddenCount).toBe(1);
    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Re-checked 2 people: 1 still match, 0 near-misses · 0 credits",
        { exact: true },
      ),
    ).toBeVisible();
    await openReviewStep(page);
    await expect(await openCandidate(page, "Pia Pass")).toContainText(
      "Raised Series C ·",
    );

    await openSetupStep(page);
    await editButton.click();
    await windowField.fill("");
    await save.click();
    await expect(
      page.getByText("Version 3 saved · re-checking scanned people.", {
        exact: true,
      }),
    ).toBeVisible();
    const cleared = await settleSourcingRescore(
      fixture.roleId,
      milestoneCompanyFacts(),
    );
    expect(cleared.matchCount).toBe(2);
    await page.reload();
    await openReviewStep(page);
    await expect(page.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
    for (const name of ["Pia Pass", "Olga Old"]) {
      const row = await openCandidate(page, name);
      await expect(row).toContainText("Series C today");
      await expect(row).not.toContainText("Raised");
    }
  });
});

test.describe("funding milestone round chips at phone width (M3, PRO-318)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("renders round chips without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await settleMilestoneRun(page, fixture, milestoneSpec, milestoneRows);

    await openCandidate(page, "Pia Pass");
    await expect(page.getByText(/^Raised Series C · /u).first()).toBeVisible();
    await page.getByRole("tab", { name: "Near misses (2)" }).click();
    await openCandidate(page, "Nia Near");
    await expect(page.getByText(/^Raised Series C · /u).first()).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-milestone-chips-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("funding milestone round chips in dark mode (M3, PRO-318)", () => {
  test("renders round chips without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await settleMilestoneRun(page, fixture, milestoneSpec, milestoneRows);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();

    await expect(
      (await sourcingWorkspace(page)).getByText(/^Raised Series C · /u).first(),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-milestone-chips-dark-axe-results-matches",
      page,
      testInfo,
    });
    await page.getByRole("tab", { name: "Near misses (2)" }).click();
    await expect(page.getByText(/^Raised Series C · /u).first()).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-milestone-chips-dark-axe-results-near",
      page,
      testInfo,
    });
  });
});
