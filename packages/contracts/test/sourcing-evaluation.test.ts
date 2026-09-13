import { createHash } from "node:crypto";

import { canonicalStrategyJson } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  sourcingAcceptedEvaluationSchema,
  sourcingCriterionAssessmentSchema,
  sourcingEvaluationInputSchema,
  sourcingEvaluationModelOutputJsonSchema,
  sourcingEvaluationModelOutputSchema,
} from "../src/index.js";

const fieldId = "employment.current.0.description";
const valueJson = '"Built repeatable outbound pipelines"';

function assessment() {
  return {
    criterionId: "outbound_motion",
    effect: "positive" as const,
    evidence: [{ fieldId, valueJson }],
    explanation: "The current role describes repeatable outbound work.",
    fulfillment: 0.75,
    magnitude: 3 as const,
    outcome: "matched" as const,
    severity: 0,
  };
}

function output() {
  return {
    assessments: [assessment()],
    reason: {
      criterionIds: ["outbound_motion"],
      evidence: [{ fieldId, valueJson }],
      text: "Outbound motion is supported by Built repeatable outbound pipelines.",
    },
    schemaVersion: 1 as const,
  };
}

function input() {
  return {
    criteria: [
      {
        description: "Has built a repeatable outbound sales motion.",
        effect: "positive" as const,
        id: "outbound_motion",
        label: "Outbound motion",
        magnitude: 3 as const,
        ordinal: 0,
      },
    ],
    professionalEvidence: [
      {
        availability: "present" as const,
        fieldId,
        inputTruncated: false,
        sourceTruncated: false,
        valueJson,
      },
    ],
    schemaVersion: 1 as const,
    truncation: {
      completeEnvelopeMaximumUtf8Bytes: 64_000 as const,
      inputUtf8ByteMaximum: 59_000,
      omittedCurrentEmploymentOrdinals: [],
      omittedEducationOrdinals: [],
      omittedPastEmploymentOrdinals: [],
      reservedManifestUtf8Bytes: 1_000,
      reservedPromptUtf8Bytes: 4_000,
    },
  };
}

describe("A5 sourcing evaluation model contract", () => {
  it("matches the schema-v1 checksum pinned by the database policy", () => {
    expect(
      createHash("sha256")
        .update(canonicalStrategyJson(sourcingEvaluationModelOutputJsonSchema))
        .digest("hex"),
    ).toBe("182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7");
  });

  it("accepts the exact evidence-bound assessment and omits model arithmetic", () => {
    expect(sourcingEvaluationModelOutputSchema.parse(output())).toEqual(
      output(),
    );
    expect(
      sourcingEvaluationModelOutputSchema.safeParse({
        ...output(),
        score: 75,
        tier: 2,
      }).success,
    ).toBe(false);
    expect(
      sourcingEvaluationModelOutputJsonSchema.properties,
    ).not.toHaveProperty("score");
    expect(
      sourcingEvaluationModelOutputJsonSchema.properties,
    ).not.toHaveProperty("tier");
  });

  it("rejects changed IDs, duplicate criteria, imprecise fractions and prose drift", () => {
    expect(
      sourcingEvaluationModelOutputSchema.safeParse({
        ...output(),
        assessments: [assessment(), assessment()],
      }).success,
    ).toBe(false);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        fulfillment: 0.12345,
      }).success,
    ).toBe(false);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        explanation: "One sentence. Another sentence.",
      }).success,
    ).toBe(false);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        explanation: 'The title reads "Senior Software Engineer."',
      }).success,
    ).toBe(true);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        explanation: 'The title reads "Senior Engineer." It fits.',
      }).success,
    ).toBe(false);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        criterionId: "changed-id",
      }).success,
    ).toBe(false);
  });

  it("requires evidence for findings and a rationale-only not-applicable result", () => {
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        evidence: [],
      }).success,
    ).toBe(false);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        evidence: [],
        fulfillment: 0,
        outcome: "not_applicable",
      }).success,
    ).toBe(true);
    expect(
      sourcingCriterionAssessmentSchema.safeParse({
        ...assessment(),
        evidence: [{ fieldId, valueJson: null }],
        fulfillment: 0,
        outcome: "unknown",
      }).success,
    ).toBe(true);
  });
});

describe("A5 sourcing evaluation input and accepted result contracts", () => {
  it("accepts a canonical professional envelope with exact reserved overhead", () => {
    expect(sourcingEvaluationInputSchema.safeParse(input()).success).toBe(true);
    expect(
      sourcingEvaluationInputSchema.safeParse({
        ...input(),
        truncation: {
          ...input().truncation,
          reservedPromptUtf8Bytes: 3_999,
        },
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate or noncanonical evidence values and oversized input", () => {
    expect(
      sourcingEvaluationInputSchema.safeParse({
        ...input(),
        professionalEvidence: [
          ...input().professionalEvidence,
          input().professionalEvidence[0],
        ],
      }).success,
    ).toBe(false);
    expect(
      sourcingEvaluationInputSchema.safeParse({
        ...input(),
        professionalEvidence: [
          {
            ...input().professionalEvidence[0],
            valueJson: '{"b":1,"a":2}',
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      sourcingEvaluationInputSchema.safeParse({
        ...input(),
        professionalEvidence: Array.from({ length: 4 }, (_, index) => ({
          ...input().professionalEvidence[0],
          fieldId: `employment.current.${index}.description`,
          valueJson: JSON.stringify("x".repeat(19_000)),
        })),
      }).success,
    ).toBe(false);
  });

  it("validates the code-owned score, coverage and tier projection", () => {
    const accepted = {
      assessments: [
        {
          ...assessment(),
          evidence: input().professionalEvidence,
          fulfillment: "0.7500",
          severity: "0.0000",
        },
      ],
      evidenceCoverage: "1.0000",
      limitedEvidence: false,
      manualReviewRequired: false,
      reason: output().reason.text,
      score: "75.0000",
      scoringPolicyVersion: 1,
      thresholdsVersion: 1,
      tier: 2,
    };
    expect(sourcingAcceptedEvaluationSchema.safeParse(accepted).success).toBe(
      true,
    );
    expect(
      sourcingAcceptedEvaluationSchema.safeParse({
        ...accepted,
        limitedEvidence: true,
        tier: 1,
      }).success,
    ).toBe(false);
    expect(
      sourcingAcceptedEvaluationSchema.safeParse({
        assessments: [],
        evidenceCoverage: "1.0000",
        limitedEvidence: false,
        manualReviewRequired: false,
        reason: output().reason.text,
        score: "100.0001",
        scoringPolicyVersion: 1,
        thresholdsVersion: 1,
        tier: 1,
      }).success,
    ).toBe(false);
  });
});
