import { describe, expect, it } from "vitest";

import {
  sourcingSampleCriterionVerdictsMaximum,
  sourcingSampleCriterionVerdictsSchema,
  sourcingSampleLabelNoteMaxLength,
  sourcingSampleLabelSchema,
} from "../src/index.js";

const sample = "00000000-0000-4000-8000-000000000010";
const version = "00000000-0000-4000-8000-000000000011";
const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";

function label(overrides: Record<string, unknown> = {}) {
  return {
    sampleId: sample,
    strategyVersionId: version,
    criterionVerdicts: [{ strategyCriterionId: first, verdict: "met" }],
    overallWouldApprove: true,
    note: null,
    ...overrides,
  };
}

describe("sourcing sample labels", () => {
  it("accepts a label with and without a note", () => {
    expect(sourcingSampleLabelSchema.parse(label())).toEqual(label());
    expect(
      sourcingSampleLabelSchema.parse(label({ note: "  Strong fit.  " })),
    ).toEqual(label({ note: "Strong fit." }));
  });

  it("accepts a version with no judgement criteria", () => {
    expect(
      sourcingSampleLabelSchema.safeParse(label({ criterionVerdicts: [] }))
        .success,
    ).toBe(true);
  });

  it.each(["met", "partly", "not", "not_enough_evidence"])(
    "accepts the judge's verdict %s",
    (verdict) => {
      expect(
        sourcingSampleCriterionVerdictsSchema.safeParse([
          { strategyCriterionId: first, verdict },
        ]).success,
      ).toBe(true);
    },
  );

  it.each([
    ["a verdict outside the judge's vocabulary", { verdict: "maybe" }],
    ["a criterion that is not a uuid", { strategyCriterionId: "criterion" }],
    ["an unknown key", { agrees: true }],
  ])("refuses %s", (_name, overrides) => {
    expect(
      sourcingSampleCriterionVerdictsSchema.safeParse([
        { strategyCriterionId: first, verdict: "met", ...overrides },
      ]).success,
    ).toBe(false);
  });

  it("refuses one criterion given two verdicts, whatever its letter case", () => {
    expect(
      sourcingSampleCriterionVerdictsSchema.safeParse([
        { strategyCriterionId: first, verdict: "met" },
        { strategyCriterionId: first.toUpperCase(), verdict: "not" },
      ]).success,
    ).toBe(false);
    expect(
      sourcingSampleCriterionVerdictsSchema.safeParse([
        { strategyCriterionId: first, verdict: "met" },
        { strategyCriterionId: second, verdict: "not" },
      ]).success,
    ).toBe(true);
  });

  it("bounds the verdicts at the most criteria a version carries", () => {
    const verdicts = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        strategyCriterionId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        verdict: "met",
      }));
    expect(
      sourcingSampleCriterionVerdictsSchema.safeParse(
        verdicts(sourcingSampleCriterionVerdictsMaximum),
      ).success,
    ).toBe(true);
    expect(
      sourcingSampleCriterionVerdictsSchema.safeParse(
        verdicts(sourcingSampleCriterionVerdictsMaximum + 1),
      ).success,
    ).toBe(false);
  });

  it.each([
    ["a missing overall answer", { overallWouldApprove: undefined }],
    ["an overall answer that is not a boolean", { overallWouldApprove: "yes" }],
    ["a blank note", { note: "   " }],
    [
      "a note over the limit",
      {
        note: "x".repeat(sourcingSampleLabelNoteMaxLength + 1),
      },
    ],
    ["an undefined note", { note: undefined }],
    ["a sample that is not a uuid", { sampleId: "sample" }],
    ["an unknown key", { wouldHire: true }],
  ])("refuses %s", (_name, overrides) => {
    expect(sourcingSampleLabelSchema.safeParse(label(overrides)).success).toBe(
      false,
    );
  });

  it("accepts a note of exactly the limit", () => {
    expect(
      sourcingSampleLabelSchema.safeParse(
        label({ note: "x".repeat(sourcingSampleLabelNoteMaxLength) }),
      ).success,
    ).toBe(true);
  });
});
