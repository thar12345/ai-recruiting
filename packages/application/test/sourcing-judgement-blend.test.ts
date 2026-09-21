import { describe, expect, it } from "vitest";

import type { SourcingSignalScores } from "@provena/contracts";

import {
  blendSourcingJudgement,
  type SourcingJudgementAssessmentInput,
} from "../src/sourcing-judgement-blend.ts";
import vectors from "./sourcing-judgement-blend.vectors.json" with { type: "json" };

describe("golden sourcing judgement blend vectors", () => {
  it("has a closed, uniquely named vector format", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(new Set(vectors.cases.map((item) => item.name)).size).toBe(
      vectors.cases.length,
    );
  });

  it.each(vectors.cases)(
    "blends: $name",
    ({ signalScores, assessments, expected }) => {
      const result = blendSourcingJudgement(
        signalScores as SourcingSignalScores,
        assessments as readonly SourcingJudgementAssessmentInput[],
      );
      expect(result).toEqual(expected);
    },
  );

  it("is deterministic: two calls with the same input are identical", () => {
    const testCase = vectors.cases[4]!;
    const first = blendSourcingJudgement(
      testCase.signalScores as SourcingSignalScores,
      testCase.assessments as readonly SourcingJudgementAssessmentInput[],
    );
    const second = blendSourcingJudgement(
      testCase.signalScores as SourcingSignalScores,
      testCase.assessments as readonly SourcingJudgementAssessmentInput[],
    );
    expect(first).toEqual(second);
  });

  it("never returns a score outside 0..100 regardless of extreme verdict mixes", () => {
    const allMet: SourcingSignalScores = {
      criteria: [],
      facts: {
        tenure: { averageMonths: null, currentMonths: null, employers: 0 },
        trajectory: { label: "unknown", promotions: 0, spanMonths: null },
      },
      judgementPending: 1,
      schemaVersion: 1,
    };
    const met = blendSourcingJudgement(allMet, [
      {
        explanation: "x",
        strategyCriterionId: "a",
        verdict: "met",
        weight: "high",
      },
    ]);
    expect(met.score).toBe(100);
    const notMet = blendSourcingJudgement(allMet, [
      {
        explanation: "x",
        strategyCriterionId: "a",
        verdict: "not",
        weight: "high",
      },
    ]);
    expect(notMet.score).toBe(0);
  });
});
