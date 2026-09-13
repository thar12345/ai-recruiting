import { describe, expect, it } from "vitest";

import {
  candidateSignalFlagKeys,
  candidateSignalPolicyContentSchema,
  candidateSignalPolicyV1,
  candidateSignalsJsonSchema,
  settleCandidateSignalEvaluationsCommandSchema,
  sourcingRunResultsSummarySchema,
} from "../src/index.ts";

const flags = Object.fromEntries(
  candidateSignalFlagKeys.map((key) => [key, "unknown"]),
);

describe("candidate signal contracts", () => {
  it("accepts exactly the reviewed policy content", () => {
    expect(
      candidateSignalPolicyContentSchema.parse(candidateSignalPolicyV1.content),
    ).toEqual(candidateSignalPolicyV1.content);
    expect(
      candidateSignalPolicyContentSchema.safeParse({
        ...candidateSignalPolicyV1.content,
        weights: { ...candidateSignalPolicyV1.content.weights, extra: 1 },
      }).success,
    ).toBe(false);
  });

  it("requires every flag with a closed outcome", () => {
    const measures = {
      company_tenure_months: null,
      current_role_tenure_months: { maximumMonths: 13, minimumMonths: 12 },
    };
    expect(
      candidateSignalsJsonSchema.safeParse({
        flags,
        measures,
        schemaVersion: 1,
      }).success,
    ).toBe(true);
    const withoutFlag: Record<string, unknown> = { ...flags };
    delete withoutFlag.between_jobs;
    expect(
      candidateSignalsJsonSchema.safeParse({
        flags: withoutFlag,
        measures,
        schemaVersion: 1,
      }).success,
    ).toBe(false);
    expect(
      candidateSignalsJsonSchema.safeParse({
        flags: { ...flags, between_jobs: "maybe" },
        measures,
        schemaVersion: 1,
      }).success,
    ).toBe(false);
  });

  it("bounds a settlement chunk to fifty evaluations", () => {
    expect(
      settleCandidateSignalEvaluationsCommandSchema.safeParse({
        correlationId: "00000000-0000-4000-8000-000000000002",
        evaluations: [],
        expectedGeneration: 1,
        policyChecksum: candidateSignalPolicyV1.checksum,
        policyId: candidateSignalPolicyV1.id,
        schemaVersion: 1,
        sourcingRunId: "00000000-0000-4000-8000-000000000004",
      }).success,
    ).toBe(false);
  });

  it("sums route pools only when every route reported one", () => {
    const base = {
      aggregatePoolSize: 74_578,
      candidateCount: 3,
      enrichedProfileCount: 0,
      stage2ScoredCount: 0,
      evaluatedCount: 0,
      medianEvidenceCoverage: null,
      medianSignalCoverageBp: null,
      needsEnrichedEvidenceCount: 0,
      quadrantCounts: {
        strong_fit_less_likely: 0,
        strong_fit_likely_to_move: 0,
        unscored: 3,
        weaker_fit_less_likely: 0,
        weaker_fit_likely_to_move: 0,
      },
      routePools: [
        {
          intent: "New York engineers",
          kind: "ranked" as const,
          ordinal: 0,
          totalCount: 56_643,
          estimatedTotalCount: 56_717,
        },
        {
          intent: "New Jersey engineers",
          kind: "filtered" as const,
          ordinal: 1,
          totalCount: 17_935,
          estimatedTotalCount: null,
        },
      ],
      signalsComputedCount: 0,
    };
    expect(sourcingRunResultsSummarySchema.safeParse(base).success).toBe(true);
    // A single route's figure can no longer stand in for the Run's pools.
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...base,
        aggregatePoolSize: 17_935,
      }).success,
    ).toBe(false);
    const unreported = {
      ...base,
      routePools: [
        base.routePools[0]!,
        { ...base.routePools[1]!, totalCount: null },
      ],
    };
    expect(sourcingRunResultsSummarySchema.safeParse(unreported).success).toBe(
      false,
    );
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...unreported,
        aggregatePoolSize: null,
      }).success,
    ).toBe(true);
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...base,
        routePools: [{ ...base.routePools[1]!, ordinal: 1 }],
        aggregatePoolSize: 17_935,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...base,
        aggregatePoolSize: null,
        routePools: [],
      }).success,
    ).toBe(true);
  });

  it("reconciles the Run summary", () => {
    const summary = {
      aggregatePoolSize: null,
      candidateCount: 3,
      enrichedProfileCount: 1,
      evaluatedCount: 2,
      stage2ScoredCount: 1,
      medianEvidenceCoverage: "0.4500",
      medianSignalCoverageBp: 6111,
      needsEnrichedEvidenceCount: 1,
      routePools: [],
      quadrantCounts: {
        strong_fit_less_likely: 0,
        strong_fit_likely_to_move: 1,
        unscored: 1,
        weaker_fit_less_likely: 1,
        weaker_fit_likely_to_move: 0,
      },
      signalsComputedCount: 3,
    };
    expect(sourcingRunResultsSummarySchema.safeParse(summary).success).toBe(
      true,
    );
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...summary,
        evaluatedCount: 0,
      }).success,
    ).toBe(false);
    // A Stage-2 score needs a loaded enriched profile, and a profile needs a
    // candidate: the two counts are reported separately and never swapped.
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...summary,
        stage2ScoredCount: 2,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...summary,
        enrichedProfileCount: 4,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...summary,
        enrichedProfileCount: 3,
        stage2ScoredCount: 1,
      }).success,
    ).toBe(true);
    expect(
      sourcingRunResultsSummarySchema.safeParse({
        ...summary,
        enrichedCount: 1,
      }).success,
    ).toBe(false);
  });
});
