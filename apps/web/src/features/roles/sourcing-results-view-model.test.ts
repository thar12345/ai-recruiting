// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  parseSourcingResultsPage,
  toSourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

describe("parseSourcingResultsPage", () => {
  it("reads a valid resultsAfter cursor", () => {
    expect(parseSourcingResultsPage({ resultsAfter: "40" })).toEqual({
      afterRank: 40,
      beforeRank: null,
    });
  });

  it("reads a valid resultsBefore cursor", () => {
    expect(parseSourcingResultsPage({ resultsBefore: "10" })).toEqual({
      afterRank: null,
      beforeRank: 10,
    });
  });

  it("reads no cursor as the first page", () => {
    expect(parseSourcingResultsPage({})).toEqual({
      afterRank: null,
      beforeRank: null,
    });
  });

  const malformedCursors: readonly (string | string[])[][] = [
    ["0"],
    ["-1"],
    ["abc"],
    [""],
    [["40", "41"]],
  ];

  it.each(malformedCursors)(
    "rejects a malformed cursor %j as the first page",
    (value) => {
      expect(parseSourcingResultsPage({ resultsAfter: value })).toEqual({
        afterRank: null,
        beforeRank: null,
      });
    },
  );

  it("resets to the first page rather than guessing when both cursors are posted", () => {
    expect(
      parseSourcingResultsPage({ resultsAfter: "40", resultsBefore: "10" }),
    ).toEqual({ afterRank: null, beforeRank: null });
  });
});

describe("toSourcingResultsView", () => {
  it("maps a loaded page's dates and rows", () => {
    const view = toSourcingResultsView({
      hasNext: true,
      hasPrevious: false,
      ok: true,
      rows: [
        {
          candidacyId: "11111111-1111-4111-8111-111111111111",
          currentCompanyName: "Ramp",
          currentTitle: "AE",
          eligibility: "eligible",
          fullName: "Jane Doe",
          fullyScored: true,
          headline: "Sales leader",
          linkedinUrl: "https://www.linkedin.com/in/jane-doe",
          matchRank: 1,
          matchScore: 82.5,
          providerRank: 1,
          rankingReason: "Built payments infrastructure at two companies.",
          signalScores: {
            criteria: [],
            facts: {
              tenure: { averageMonths: 24, currentMonths: 24, employers: 1 },
              trajectory: { label: "flat", promotions: 0, spanMonths: 24 },
            },
            judgementPending: 1,
            schemaVersion: 1,
          },
          tier: 1,
        },
      ],
      run: {
        batchSize: 300,
        eligibleCount: 1,
        scoredCount: 1,
        missingCount: 0,
        evaluationJobId: null,
        completedAt: new Date("2026-09-18T09:12:00.000Z"),
        createdAt: new Date("2026-09-18T09:10:00.000Z"),
        failureCode: null,
        id: "22222222-2222-4222-8222-222222222222",
        judgementCriteriaCount: 1,
        netNewCount: 5,
        returnedCount: 30,
        runNumber: 2,
        status: "completed",
      },
    });

    expect(view).toEqual({
      hasNext: true,
      hasPrevious: false,
      outcome: "loaded",
      rows: [
        {
          candidacyId: "11111111-1111-4111-8111-111111111111",
          currentCompanyName: "Ramp",
          currentTitle: "AE",
          eligibility: "eligible",
          fullName: "Jane Doe",
          fullyScored: true,
          headline: "Sales leader",
          judgementPending: 1,
          linkedinUrl: "https://www.linkedin.com/in/jane-doe",
          matchRank: 1,
          matchScore: 82.5,
          providerRank: 1,
          rankingReason: "Built payments infrastructure at two companies.",
          tenure: { averageMonths: 24, currentMonths: 24, employers: 1 },
          tier: 1,
          trajectory: { label: "flat", promotions: 0, spanMonths: 24 },
        },
      ],
      run: {
        batchSize: 300,
        eligibleCount: 1,
        scoredCount: 1,
        missingCount: 0,
        evaluationJobId: null,
        completedAt: "2026-09-18T09:12:00.000Z",
        createdAt: "2026-09-18T09:10:00.000Z",
        failureCode: null,
        id: "22222222-2222-4222-8222-222222222222",
        judgementCriteriaCount: 1,
        netNewCount: 5,
        returnedCount: 30,
        runNumber: 2,
        status: "completed",
      },
    });
  });

  it("maps a completed run with zero rows", () => {
    const view = toSourcingResultsView({
      hasNext: false,
      hasPrevious: false,
      ok: true,
      rows: [],
      run: {
        batchSize: 300,
        eligibleCount: 0,
        scoredCount: 0,
        missingCount: 0,
        evaluationJobId: null,
        completedAt: new Date("2026-09-18T09:12:00.000Z"),
        createdAt: new Date("2026-09-18T09:10:00.000Z"),
        failureCode: null,
        id: "22222222-2222-4222-8222-222222222222",
        judgementCriteriaCount: 0,
        netNewCount: 0,
        returnedCount: 0,
        runNumber: 2,
        status: "completed",
      },
    });
    expect(view).toMatchObject({ outcome: "loaded", rows: [] });
  });
});
