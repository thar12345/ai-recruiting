import { describe, expect, it } from "vitest";
import {
  candidateReviewApprovalMaximumCodes,
  candidateReviewApprovalReasonCodes,
  candidateReviewApprovalReasonLabels,
  candidateReviewReasonTextMaxLength,
  candidateReviewReasonCatalogVersion,
  candidateReviewRejectionStandardsVersion,
  candidateReviewStandardReasonCodes,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReason,
} from "../src/candidate-review-reason.js";

describe("candidate review rejection reasons", () => {
  it.each(candidateReviewStandardReasonCodes)("accepts standard %s", (code) => {
    expect(
      validateCandidateReviewRejectionReason({
        kind: "standard",
        code,
        catalogVersion: candidateReviewRejectionStandardsVersion,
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

describe("candidate review approval reasons", () => {
  const approve = (codes: readonly string[], note: string | null = null) =>
    validateCandidateReviewApprovalReason({
      codes,
      catalogVersion: candidateReviewReasonCatalogVersion,
      note,
    });

  it("keeps the rejection standards on their own version", () => {
    expect(candidateReviewReasonCatalogVersion).toBe(2);
    expect(candidateReviewRejectionStandardsVersion).toBe(1);
    expect(
      validateCandidateReviewRejectionReason({
        kind: "standard",
        code: "too_senior",
        catalogVersion: candidateReviewReasonCatalogVersion,
        note: null,
      }),
    ).toEqual({ ok: false, code: "unknown_standard" });
  });

  it("labels every approval code and no other", () => {
    expect(Object.keys(candidateReviewApprovalReasonLabels).sort()).toEqual(
      [...candidateReviewApprovalReasonCodes].sort(),
    );
  });

  it.each(
    candidateReviewApprovalReasonCodes.filter((code) => code !== "other"),
  )("accepts %s without a note", (code) => {
    expect(approve([code])).toEqual({
      ok: true,
      value: { codes: [code], catalogVersion: 2, note: null },
    });
  });

  it("keeps the pick order, normalises the note and accepts the maximum", () => {
    expect(
      approve(["exact_skill_match", "strong_trajectory", "other"], "  Fit  "),
    ).toEqual({
      ok: true,
      value: {
        codes: ["exact_skill_match", "strong_trajectory", "other"],
        catalogVersion: 2,
        note: "Fit",
      },
    });
    expect(candidateReviewApprovalMaximumCodes).toBe(3);
  });

  it("requires at least one code", () => {
    expect(approve([])).toEqual({ ok: false, code: "reason_required" });
    expect(approve([], "A note alone is not a reason")).toEqual({
      ok: false,
      code: "reason_required",
    });
  });

  it("refuses unknown, repeated and too many codes", () => {
    expect(approve(["great_vibes"])).toEqual({
      ok: false,
      code: "unknown_code",
    });
    expect(approve(["too_senior"])).toEqual({
      ok: false,
      code: "unknown_code",
    });
    expect(approve(["strong_trajectory", "strong_trajectory"])).toEqual({
      ok: false,
      code: "duplicate_code",
    });
    expect(
      approve([
        "strong_trajectory",
        "target_company_match",
        "exact_skill_match",
        "brain_must_have_met",
      ]),
    ).toEqual({ ok: false, code: "too_many_codes" });
    expect(
      validateCandidateReviewApprovalReason({
        codes: ["strong_trajectory"],
        catalogVersion: 1,
        note: null,
      }),
    ).toEqual({ ok: false, code: "unknown_code" });
  });

  it.each([null, "", " \t\n ", "\u00a0\u2003"])(
    "requires a note for Other (%j)",
    (note) => {
      expect(approve(["other"], note)).toEqual({
        ok: false,
        code: "note_required",
      });
      expect(approve(["strong_trajectory", "other"], note)).toEqual({
        ok: false,
        code: "note_required",
      });
    },
  );

  it("rejects rather than truncating an overlong note", () => {
    expect(
      approve(
        ["strong_trajectory"],
        "x".repeat(candidateReviewReasonTextMaxLength + 1),
      ),
    ).toEqual({ ok: false, code: "text_too_long" });
    expect(
      approve(
        ["strong_trajectory"],
        "😀".repeat(candidateReviewReasonTextMaxLength),
      ).ok,
    ).toBe(true);
  });
});
