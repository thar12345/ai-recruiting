import { describe, expect, it } from "vitest";

import {
  judgeVerdictFromOutcome,
  normalizeCorrectionNote,
  otherVerdicts,
  parseCriterionCorrections,
  serializeCriterionCorrections,
} from "./criterion-verdict-corrections";

const id = "00000000-0000-4000-8000-000000000001";

describe("judge verdicts", () => {
  it.each([
    ["matched", "met"],
    ["partial", "partly"],
    ["missed", "not"],
    ["unknown", "not_enough_evidence"],
    ["not_applicable", null],
  ] as const)("reads the stored outcome %s as %s", (outcome, verdict) => {
    expect(judgeVerdictFromOutcome(outcome)).toBe(verdict);
  });

  it.each([
    ["met", ["partly", "not", "not_enough_evidence"]],
    ["partly", ["met", "not", "not_enough_evidence"]],
    ["not", ["met", "partly", "not_enough_evidence"]],
    ["not_enough_evidence", ["met", "partly", "not"]],
  ] as const)("offers every verdict but %s", (verdict, others) => {
    expect(otherVerdicts(verdict)).toEqual(others);
  });
});

describe("correction notes", () => {
  it("keeps what is said and drops what is not", () => {
    expect(normalizeCorrectionNote("  Only adjacent work. ")).toBe(
      "Only adjacent work.",
    );
    expect(normalizeCorrectionNote("")).toBeNull();
    expect(normalizeCorrectionNote(" \n\t ")).toBeNull();
  });
});

describe("the corrections form field", () => {
  it("writes exactly the three keys of each correction, in order", () => {
    expect(serializeCriterionCorrections([])).toBe("[]");
    expect(
      serializeCriterionCorrections([
        {
          criterionEvaluationId: id,
          humanVerdict: "not",
          note: null,
          // @ts-expect-error a stray key never reaches the wire
          agrees: false,
        },
      ]),
    ).toBe(
      JSON.stringify([
        { criterionEvaluationId: id, humanVerdict: "not", note: null },
      ]),
    );
  });

  it("reads back what it wrote", () => {
    const drafts = [
      { criterionEvaluationId: id, humanVerdict: "partly" as const, note: "x" },
    ];
    expect(
      parseCriterionCorrections(serializeCriterionCorrections(drafts)),
    ).toEqual(drafts);
    expect(parseCriterionCorrections("[]")).toEqual([]);
  });

  it.each([
    "",
    "[",
    "{}",
    "null",
    '[{"criterionEvaluationId":"x","humanVerdict":"not","note":null}]',
    `[{"criterionEvaluationId":"${id}","humanVerdict":"agree","note":null}]`,
    `[{"criterionEvaluationId":"${id}","humanVerdict":"not"}]`,
  ])("refuses %j", (raw) => {
    expect(parseCriterionCorrections(raw)).toBeNull();
  });
});
