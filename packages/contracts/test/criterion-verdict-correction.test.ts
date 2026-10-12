import { describe, expect, it } from "vitest";

import {
  criterionVerdictCorrectionNoteMaxLength,
  criterionVerdictCorrectionsMaximum,
  criterionVerdictCorrectionsSchema,
} from "../src/index.js";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";

function correction(id: string, overrides: Record<string, unknown> = {}) {
  return {
    criterionEvaluationId: id,
    humanVerdict: "partly",
    note: null,
    ...overrides,
  };
}

describe("criterion verdict corrections", () => {
  it("accepts none, one and a noted correction", () => {
    expect(criterionVerdictCorrectionsSchema.parse([])).toEqual([]);
    expect(
      criterionVerdictCorrectionsSchema.parse([correction(first)]),
    ).toEqual([correction(first)]);
    expect(
      criterionVerdictCorrectionsSchema.parse([
        correction(first, { note: "  Only adjacent work.  " }),
      ]),
    ).toEqual([correction(first, { note: "Only adjacent work." })]);
  });

  it.each(["met", "partly", "not", "not_enough_evidence"])(
    "accepts the judge's verdict %s",
    (humanVerdict) => {
      expect(
        criterionVerdictCorrectionsSchema.safeParse([
          correction(first, { humanVerdict }),
        ]).success,
      ).toBe(true);
    },
  );

  it.each([
    ["a verdict outside the judge's vocabulary", { humanVerdict: "maybe" }],
    ["a missing verdict", { humanVerdict: undefined }],
    ["a criterion that is not a uuid", { criterionEvaluationId: "criterion" }],
    ["a blank note", { note: "   " }],
    ["a note over the limit", { note: "x".repeat(2001) }],
    ["an undefined note", { note: undefined }],
    ["an unknown key", { agrees: true }],
  ])("refuses %s", (_name, overrides) => {
    expect(
      criterionVerdictCorrectionsSchema.safeParse([
        correction(first, overrides),
      ]).success,
    ).toBe(false);
  });

  it("accepts a note of exactly the maximum length", () => {
    expect(
      criterionVerdictCorrectionsSchema.safeParse([
        correction(first, {
          note: "x".repeat(criterionVerdictCorrectionNoteMaxLength),
        }),
      ]).success,
    ).toBe(true);
  });

  it("refuses the same criterion twice, whatever the letter case", () => {
    expect(
      criterionVerdictCorrectionsSchema.safeParse([
        correction(first),
        correction(first.toUpperCase(), { humanVerdict: "not" }),
      ]).success,
    ).toBe(false);
    expect(
      criterionVerdictCorrectionsSchema.safeParse([
        correction(first),
        correction(second, { humanVerdict: "not" }),
      ]).success,
    ).toBe(true);
  });

  it("refuses more corrections than a strategy has criteria", () => {
    const ids = Array.from(
      { length: criterionVerdictCorrectionsMaximum + 1 },
      (_value, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    expect(
      criterionVerdictCorrectionsSchema.safeParse(
        ids
          .slice(0, criterionVerdictCorrectionsMaximum)
          .map((id) => correction(id)),
      ).success,
    ).toBe(true);
    expect(
      criterionVerdictCorrectionsSchema.safeParse(
        ids.map((id) => correction(id)),
      ).success,
    ).toBe(false);
  });

  it("refuses anything that is not an array", () => {
    expect(criterionVerdictCorrectionsSchema.safeParse({}).success).toBe(false);
    expect(criterionVerdictCorrectionsSchema.safeParse(null).success).toBe(
      false,
    );
  });
});
