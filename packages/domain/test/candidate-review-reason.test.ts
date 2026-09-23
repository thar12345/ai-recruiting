import { describe, expect, it } from "vitest";
import {
  candidateReviewReasonTextMaxLength,
  candidateReviewReasonCatalogVersion,
  candidateReviewStandardReasonCodes,
  validateCandidateReviewRejectionReason,
} from "../src/candidate-review-reason.js";

describe("candidate review rejection reasons", () => {
  it.each(candidateReviewStandardReasonCodes)("accepts standard %s", (code) => {
    expect(
      validateCandidateReviewRejectionReason({
        kind: "standard",
        code,
        catalogVersion: candidateReviewReasonCatalogVersion,
        note: "  Context  ",
      }),
    ).toEqual({
      ok: true,
      value: { kind: "standard", code, catalogVersion: 1, note: "Context" },
    });
  });

  it("accepts a pinned Brain source and preserves its ids", () => {
    expect(
      validateCandidateReviewRejectionReason({
        kind: "brain",
        itemId: "11111111-1111-4111-8111-111111111111",
        versionId: "22222222-2222-4222-8222-222222222222",
        note: "",
      }),
    ).toEqual({
      ok: true,
      value: {
        kind: "brain",
        itemId: "11111111-1111-4111-8111-111111111111",
        versionId: "22222222-2222-4222-8222-222222222222",
        note: null,
      },
    });
  });

  it.each(["", " \t\n ", "\u00a0\u2003"])(
    "rejects whitespace-only custom text %#",
    (text) => {
      expect(
        validateCandidateReviewRejectionReason({ kind: "custom", text }),
      ).toEqual({
        ok: false,
        code: "reason_required",
      });
    },
  );

  it("rejects unknown and malformed sources", () => {
    expect(
      validateCandidateReviewRejectionReason({
        kind: "standard",
        code: "wrong_location",
        catalogVersion: 1,
        note: "",
      }),
    ).toEqual({ ok: false, code: "unknown_standard" });
    expect(
      validateCandidateReviewRejectionReason({
        kind: "brain",
        itemId: "not-an-id",
        versionId: "22222222-2222-4222-8222-222222222222",
        note: "",
      }),
    ).toEqual({ ok: false, code: "invalid_brain_source" });
  });

  it("rejects rather than truncating overlong text", () => {
    expect(
      validateCandidateReviewRejectionReason({
        kind: "custom",
        text: "x".repeat(candidateReviewReasonTextMaxLength + 1),
      }),
    ).toEqual({ ok: false, code: "text_too_long" });
  });

  it("counts Unicode code points like PostgreSQL char_length", () => {
    expect(
      validateCandidateReviewRejectionReason({
        kind: "custom",
        text: "😀".repeat(candidateReviewReasonTextMaxLength),
      }).ok,
    ).toBe(true);
  });
});
