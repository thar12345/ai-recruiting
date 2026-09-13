import type { SourcingRunResultsPage } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  emptySourcingResultsPanel,
  parseExplicitRunId,
  parseSourcingResultsPage,
  parseSourcingResultsSort,
  projectSourcingResultsPanel,
} from "./sourcing-results-view";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const ids = {
  candidacy: id("1"),
  company: id("2"),
  contactSafety: id("3"),
  message: id("4"),
  otherRole: id("5"),
  person: id("6"),
  result: id("7"),
  role: id("8"),
  run: id("9"),
  snapshot: id("10"),
  strategy: id("11"),
  suppression: id("12"),
} as const;

const absent = (fieldId: string) => ({
  availability: "absent" as const,
  fieldId,
  value: null,
});

function candidate(
  overrides: Partial<
    Extract<SourcingRunResultsPage["rows"][number], { kind: "candidate" }>
  > = {},
): Extract<SourcingRunResultsPage["rows"][number], { kind: "candidate" }> {
  return {
    candidacyId: null,
    currentReviewability: "not_reviewable",
    currentSuppression: null,
    display: {
      currentCompanyName: "Acme",
      currentTitle: "VP Sales",
      fullName: "Alex Rivera",
      headline: "Revenue leader",
      location: "Austin, Texas",
    },
    eligibility: "recent_contact",
    enrichment: null,
    evaluation: { outcome: "not_applicable" },
    exclusionReason: "recent_contact_other_role",
    id: ids.result,
    kind: "candidate",
    personId: ids.person,
    profile: {
      collections: {
        currentEmploymentTruncated: false,
        educationTruncated: false,
        pastEmploymentTruncated: false,
      },
      currentEmployment: [],
      education: [],
      pastEmployment: [],
      photoState: "unavailable",
      profileSummary: absent("basic_profile.profile_summary"),
    },
    profileSnapshotId: ids.snapshot,
    providerRank: 1,
    quadrant: "unscored",
    retrievalFit: null,
    recentContact: {
      channel: "email",
      checkedAt: "2026-09-08T16:00:00.000Z",
      contactSafetyCheckId: ids.contactSafety,
      expectedStateToken: "a".repeat(64),
      messageId: ids.message,
      otherRoleId: ids.otherRole,
      sentAt: "2026-09-01T12:00:00.000Z",
      windowDays: 90,
    },
    reviewDisposition: "not_reviewable",
    signals: null,
    ...overrides,
  };
}

const summary: SourcingRunResultsPage["summary"] = {
  candidateCount: 1,
  enrichedProfileCount: 0,
  stage2ScoredCount: 0,
  evaluatedCount: 0,
  stage1MedianEvidenceCoverage: null,
  stage2MedianEvidenceCoverage: null,
  medianSignalCoverageBp: null,
  needsEnrichedEvidenceCount: 0,
  aggregatePoolSize: 4200,
  routePools: [
    {
      estimatedTotalCount: null,
      intent: null,
      kind: "filtered",
      ordinal: 0,
      release: null,
      totalCount: 4200,
    },
  ],
  quadrantCounts: {
    strong_fit_less_likely: 0,
    strong_fit_likely_to_move: 0,
    unscored: 1,
    weaker_fit_less_likely: 0,
    weaker_fit_likely_to_move: 0,
  },
  signalsComputedCount: 0,
};

function page(
  rows: SourcingRunResultsPage["rows"] = [candidate()],
  isLatest = true,
  sort: SourcingRunResultsPage["sort"] = "fit",
): SourcingRunResultsPage {
  return {
    company: { id: ids.company, name: "Acme" },
    page: {
      number: 1,
      size: 50,
      totalPages: rows.length > 0 ? 1 : 0,
      totalRows: rows.length,
    },
    role: { id: ids.role, title: "VP Sales" },
    rows,
    run: {
      companyBrainVersionId: null,
      completedAt: "2026-09-08T17:00:00.000Z",
      completionRevision: 1,
      createdAt: "2026-09-08T16:00:00.000Z",
      failureCode: null,
      id: ids.run,
      isLatest,
      provenance: {
        companyBrainCurrent: false,
        roleBrainCurrent: true,
        strategyCurrent: true,
      },
      requestedBatchSize: 100,
      roleBrainVersionId: ids.role,
      runNumber: 2,
      source: "crust_search",
      startedAt: "2026-09-08T16:01:00.000Z",
      status: "completed",
      strategyVersionId: ids.strategy,
    },
    schemaVersion: 1,
    sort,
    summary,
  };
}

describe("projectSourcingResultsPanel", () => {
  it("keeps readable evidence and only the exact override binding", () => {
    const projected = projectSourcingResultsPanel(page(), null);
    expect(projected).toMatchObject({
      companyName: "Acme",
      results: [
        {
          displayName: "Alex Rivera",
          exclusionReason: "recent_contact_other_role",
          override: {
            contactSafetyCheckId: ids.contactSafety,
            expectedStateToken: "a".repeat(64),
            recentMessageId: ids.message,
          },
        },
      ],
      run: { id: ids.run, isLatest: true, number: 2 },
    });
  });

  it("withdraws override on later suppression and on historical Runs", () => {
    const suppressed = projectSourcingResultsPanel(
      page([
        candidate({
          currentReviewability: "suppressed",
          currentSuppression: { suppressionId: ids.suppression },
        }),
      ]),
      null,
    );
    expect(suppressed.results[0]).toMatchObject({
      currentSuppressed: true,
      override: null,
    });
    expect(
      projectSourcingResultsPanel(page([candidate()], false), null).results[0]
        ?.override,
    ).toBeNull();
  });

  it("keeps identity conflicts separate from Person identities", () => {
    const projected = projectSourcingResultsPanel(
      page([
        {
          displayName: null,
          id: id("13"),
          kind: "identity_conflict",
          providerOrdinal: 7,
        },
      ]),
      null,
    );
    expect(projected.identityConflicts[0]).toEqual({
      displayName: null,
      id: id("13"),
      providerOrdinal: 7,
    });
    expect(projected.identityConflicts[0]).not.toHaveProperty("personId");
  });

  it("does not turn an explicit malformed Run into latest", () => {
    expect(parseExplicitRunId(undefined)).toEqual({
      explicit: false,
      runId: null,
    });
    expect(parseExplicitRunId("bad")).toEqual({ explicit: true, runId: null });
    expect(parseExplicitRunId(ids.run)).toEqual({
      explicit: true,
      runId: ids.run,
    });
    expect(parseSourcingResultsPage(["2"])).toBe(1);
    expect(parseSourcingResultsPage("2")).toBe(2);
  });

  it("accepts only the three closed sorts and defaults to fit", () => {
    expect(parseSourcingResultsSort(undefined)).toBe("fit");
    expect(parseSourcingResultsSort("quadrant")).toBe("quadrant");
    expect(parseSourcingResultsSort("receptivity")).toBe("receptivity");
    expect(parseSourcingResultsSort(["quadrant"])).toBe("fit");
    expect(parseSourcingResultsSort("score desc")).toBe("fit");
  });

  it("projects receptivity, quadrant, sort and whole-Run summary unchanged", () => {
    const signals = {
      flags: {
        between_jobs: "met",
        big_company_fully_vested: "unknown",
        employer_acquired: "unknown",
        employer_headcount_decline_6m: "unknown",
        employer_layoff_event: "unknown",
        employer_next_round_trigger: "unknown",
        employer_status_deleted: "unknown",
        founder_of_shutdown_company: "not_met",
        fully_vested: "not_met",
        management_drift: "not_met",
        open_to_work_retrieved: "unknown",
        post_cliff_window: "not_met",
        pre_cliff: "not_met",
        profile_updated_within_30d: "unknown",
        recently_left: "met",
        recently_started: "not_met",
        stale_funding: "unknown",
        title_stagnation: "not_met",
      },
      inputs: {
        companyEvents: "unavailable",
        employerFacts: "not_requested",
        retrievalFlags: "not_requested",
        schemaVersion: 1,
      },
      measures: {
        company_tenure_months: null,
        current_role_tenure_months: null,
      },
      policyId: "candidate-signals-2026-09-11-v1",
      receptivityScore: 65,
      signalCoverageBp: 5556,
    } as const;
    const projected = projectSourcingResultsPanel(
      page(
        [
          candidate({
            quadrant: "strong_fit_likely_to_move",
            signals,
          }),
        ],
        true,
        "quadrant",
      ),
      null,
    );
    expect(projected.sort).toBe("quadrant");
    expect(projected.summary).toEqual(summary);
    expect(projected.results[0]).toMatchObject({
      quadrant: "strong_fit_likely_to_move",
      signals,
    });
    expect(emptySourcingResultsPanel(ids.role)).toMatchObject({
      sort: "fit",
      summary: null,
    });
  });

  it("offers the server enrichment quote only on the latest Run's unsuppressed eligible result", () => {
    const enrichment = {
      devPlatformState: null,
      enrichedProfile: null,
      generation: null,
      request: {
        available: true,
        generation: 1 as const,
        priceMilliCredits: 3_000,
        reason: "available" as const,
        scoringReservationMilliUsd: 176,
      },
      source: null,
      stage2FailureSubCode: null,
      stage2Status: "not_registered" as const,
      state: "not_requested" as const,
    };
    const eligible = candidate({
      candidacyId: ids.candidacy,
      currentReviewability: "reviewable",
      eligibility: "eligible",
      enrichment,
      evaluation: {
        failureCode: null,
        outcome: "pending",
        workGeneration: 1,
        workItemId: ids.strategy,
        workStatus: "pending",
      },
      exclusionReason: null,
      recentContact: null,
      reviewDisposition: "pending",
    });
    expect(
      projectSourcingResultsPanel(page([eligible]), null).results[0]
        ?.enrichment,
    ).toEqual({
      devPlatformState: null,
      enrichedProfile: null,
      generation: null,
      request: {
        generation: 1,
        priceMilliCredits: 3_000,
        scoringReservationMilliUsd: 176,
      },
      requestReason: "available",
      source: null,
      stage2FailureSubCode: null,
      stage2Status: "not_registered",
      state: "not_requested",
    });
    expect(
      projectSourcingResultsPanel(page([eligible], false), null).results[0]
        ?.enrichment?.request,
    ).toBeNull();
    expect(
      projectSourcingResultsPanel(
        page([
          {
            ...eligible,
            currentReviewability: "suppressed",
            currentSuppression: { suppressionId: ids.suppression },
          },
        ]),
        null,
      ).results[0]?.enrichment?.request,
    ).toBeNull();
    expect(
      projectSourcingResultsPanel(page(), null).results[0]?.enrichment,
    ).toBeNull();
  });

  it("represents no persisted Run without fabricating totals", () => {
    expect(emptySourcingResultsPanel(ids.role)).toMatchObject({
      companyName: null,
      progress: null,
      results: [],
      run: null,
    });
  });
});
