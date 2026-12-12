import { describe, expect, it } from "vitest";

import {
  autonomousSourcingApproveReasonCodes,
  autonomousSourcingRejectReasonCodes,
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewReasonCodes,
  isBlankAutonomousSourcingReviewNote,
  validateAutonomousSourcingReviewReasons,
  type AutonomousSourcingReviewDecision,
} from "../src/index.js";

function check(
  decision: AutonomousSourcingReviewDecision,
  picks: readonly string[],
  note: string | null,
) {
  return validateAutonomousSourcingReviewReasons({ decision, note, picks });
}

describe("autonomous sourcing review reasons", () => {
  it("splits the nine codes into the two sides, other on both", () => {
    expect(autonomousSourcingReviewReasonCodes).toHaveLength(9);
    const union = new Set([
      ...autonomousSourcingApproveReasonCodes,
      ...autonomousSourcingRejectReasonCodes,
    ]);
    expect([...union].sort()).toEqual(
      [...autonomousSourcingReviewReasonCodes].sort(),
    );
    const both = autonomousSourcingApproveReasonCodes.filter((code) =>
      (autonomousSourcingRejectReasonCodes as readonly string[]).includes(code),
    );
    expect(both).toEqual(["other"]);
  });

  it("holds the bounds the table holds", () => {
    expect(autonomousSourcingReviewNoteMaxLength).toBe(2_000);
    expect(autonomousSourcingReviewDwellMaxMs).toBe(3_600_000);
  });

  it.each([
    ["approved", [], null, "ok"],
    ["approved", ["great_fit"], null, "ok"],
    ["approved", ["great_fit", "strong_company"], "Good", "ok"],
    ["approved", ["wrong_level"], null, "reason_invalid"],
    ["approved", ["bogus"], null, "reason_invalid"],
    ["approved", ["great_fit", "great_fit"], null, "reason_invalid"],
    ["approved", ["other"], null, "reason_required"],
    ["approved", ["other"], "   ", "reason_required"],
    ["approved", ["other"], "Spoke at a conference", "ok"],
    ["rejected", [], null, "reason_required"],
    ["rejected", [], "     ", "reason_required"],
    ["rejected", [], "Not a fit for this team", "ok"],
    ["rejected", ["wrong_level"], null, "ok"],
    ["rejected", ["company_too_strong"], null, "ok"],
    ["rejected", ["company_too_strong", "wrong_level"], null, "ok"],
    ["approved", ["company_too_strong"], null, "reason_invalid"],
    ["rejected", ["great_fit"], null, "reason_invalid"],
    ["rejected", ["location", "location"], null, "reason_invalid"],
    ["rejected", ["other"], null, "reason_required"],
    ["rejected", ["other"], "Moves every year", "ok"],
  ] as const)(
    "%s with picks %j and note %j is %s",
    (decision, picks, note, expected) => {
      expect(check(decision, picks, note)).toBe(expected);
    },
  );

  it("counts the note in characters and refuses over 2000, before anything else", () => {
    const longNote = "x".repeat(2_001);
    expect(check("approved", [], "x".repeat(2_000))).toBe("ok");
    expect(check("approved", [], longNote)).toBe("note_too_long");
    expect(check("rejected", ["bogus"], longNote)).toBe("note_too_long");
    expect(check("approved", [], "😀".repeat(2_000))).toBe("ok");
    expect(check("approved", [], "😀".repeat(2_001))).toBe("note_too_long");
  });

  it("checks the picks before it asks for a reason", () => {
    expect(check("rejected", ["great_fit"], null)).toBe("reason_invalid");
  });

  it("treats a note of only whitespace as no note", () => {
    expect(isBlankAutonomousSourcingReviewNote(null)).toBe(true);
    expect(isBlankAutonomousSourcingReviewNote("")).toBe(true);
    expect(
      isBlankAutonomousSourcingReviewNote(
        ` \n\t\u0085${String.fromCharCode(0xfeff)}`,
      ),
    ).toBe(true);
    expect(isBlankAutonomousSourcingReviewNote(" a ")).toBe(false);
  });
});
