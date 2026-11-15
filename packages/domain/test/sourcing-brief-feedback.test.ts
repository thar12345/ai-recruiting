import { describe, expect, it } from "vitest";

import { candidateReviewStandardReasonCodes } from "../src/candidate-review-reason.js";
import {
  isSourcingRejectionStandardReason,
  sourcingRejectionReasonBriefHints,
} from "../src/sourcing-brief-feedback.js";

describe("sourcing rejection reason brief hints", () => {
  it("covers every standard reason, the Role Brain reason and a custom one", () => {
    expect(Object.keys(sourcingRejectionReasonBriefHints).sort()).toEqual(
      [
        ...candidateReviewStandardReasonCodes,
        "custom",
        "role_brain_anti_pattern",
      ].sort(),
    );
  });

  it("points seniority reasons at seniority, in opposite directions", () => {
    expect(sourcingRejectionReasonBriefHints.too_senior).toEqual({
      direction: "lower",
      item: "seniority",
    });
    expect(sourcingRejectionReasonBriefHints.too_junior).toEqual({
      direction: "higher",
      item: "seniority",
    });
  });

  it("gives the other reasons an item and no direction, and a custom reason nothing", () => {
    expect(sourcingRejectionReasonBriefHints.wrong_industry).toEqual({
      direction: null,
      item: "target_companies",
    });
    for (const reason of [
      "tenure_too_long",
      "already_done_exact_role",
      "role_brain_anti_pattern",
    ] as const) {
      expect(sourcingRejectionReasonBriefHints[reason]).toEqual({
        direction: null,
        item: "must_haves",
      });
    }
    expect(sourcingRejectionReasonBriefHints.custom).toBeNull();
  });

  it("tells a standard code from anything else", () => {
    expect(isSourcingRejectionStandardReason("too_senior")).toBe(true);
    expect(isSourcingRejectionStandardReason("custom")).toBe(false);
    expect(isSourcingRejectionStandardReason("role_brain_anti_pattern")).toBe(
      false,
    );
  });
});
