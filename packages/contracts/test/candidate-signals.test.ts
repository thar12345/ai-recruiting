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

  it("reconciles the Run summary", () => {
    const summary = {
      candidateCount: 3,
      enrichedCount: 1,
      evaluatedCount: 2,
      medianEvidenceCoverage: "0.4500",
      medianSignalCoverageBp: 6111,
      needsEnrichedEvidenceCount: 1,
      poolSize: null,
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
  });
});
