import { describe, expect, it } from "vitest";
import {
  candidateReviewApprovalMaximumCodes,
  candidateReviewApprovalReasonCodes,
  candidateReviewApprovalReasonLabels,
  candidateReviewReasonTextMaxLength,
  candidateReviewReasonCatalogVersion,
  candidateReviewRejectionReasonSeparator,
  candidateReviewRejectionStandardsVersion,
  candidateReviewStandardReasonCodes,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReason,
  validateCandidateReviewRejectionReasons,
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

describe("candidate review rejection with several reasons", () => {
  const itemA = "11111111-1111-4111-8111-111111111111";
  const itemB = "33333333-3333-4333-8333-333333333333";
  const version = "22222222-2222-4222-8222-222222222222";
  const standard = (code: string, catalogVersion = 1) =>
    ({ kind: "standard", code, catalogVersion }) as const;
  const brain = (itemId: string, versionId = version) =>
    ({ kind: "brain", itemId, versionId }) as const;
  const reject = (
    reasons: Parameters<
      typeof validateCandidateReviewRejectionReasons
    >[0]["reasons"],
    text: string | null = null,
  ) => validateCandidateReviewRejectionReasons({ reasons, text });

  it("joins labels with a semicolon and a space", () => {
    expect(candidateReviewRejectionReasonSeparator).toBe("; ");
  });

  it("keeps the pick order across standards and Role Brain items", () => {
    expect(
      reject(
        [
          brain(itemA),
          standard("too_senior"),
          brain(itemB),
          standard("wrong_industry"),
        ],
        "  Context  ",
      ),
    ).toEqual({
      ok: true,
      value: {
        kind: "picked",
        reasons: [
          { kind: "brain", itemId: itemA, versionId: version },
          { kind: "standard", code: "too_senior", catalogVersion: 1 },
          { kind: "brain", itemId: itemB, versionId: version },
          { kind: "standard", code: "wrong_industry", catalogVersion: 1 },
        ],
        note: "Context",
      },
    });
  });

  it("accepts one pick with no note and every standard together", () => {
    expect(reject([standard("too_junior")])).toEqual({
      ok: true,
      value: {
        kind: "picked",
        reasons: [{ kind: "standard", code: "too_junior", catalogVersion: 1 }],
        note: null,
      },
    });
    expect(
      reject(candidateReviewStandardReasonCodes.map((code) => standard(code)))
        .ok,
    ).toBe(true);
  });

  it("has no count limit beyond distinctness", () => {
    const items = Array.from(
      { length: 40 },
      (_, index) =>
        `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
    );
    const result = reject([
      ...candidateReviewStandardReasonCodes.map((code) => standard(code)),
      ...items.map((itemId) => brain(itemId)),
    ]);
    expect(
      result.ok &&
        result.value.kind === "picked" &&
        result.value.reasons.length,
    ).toBe(45);
  });

  it("treats text with no pick as a custom reason", () => {
    expect(reject([], "  Not enough ownership  ")).toEqual({
      ok: true,
      value: { kind: "custom", text: "Not enough ownership" },
    });
  });

  it.each([null, "", " \t\n ", "\u00a0\u2003"])(
    "requires a pick or text (%j)",
    (text) => {
      expect(reject([], text)).toEqual({ ok: false, code: "reason_required" });
    },
  );

  it("treats a blank note on picks as no note", () => {
    expect(reject([standard("too_senior")], " \u00a0 ")).toEqual({
      ok: true,
      value: {
        kind: "picked",
        reasons: [{ kind: "standard", code: "too_senior", catalogVersion: 1 }],
        note: null,
      },
    });
  });

  it("refuses unknown standards, a wrong catalogue version and malformed items", () => {
    expect(reject([standard("wrong_location")])).toEqual({
      ok: false,
      code: "unknown_standard",
    });
    expect(
      reject([standard("too_senior", candidateReviewReasonCatalogVersion)]),
    ).toEqual({ ok: false, code: "unknown_standard" });
    expect(reject([brain("not-an-id")])).toEqual({
      ok: false,
      code: "invalid_brain_source",
    });
    expect(reject([brain(itemA, "not-a-version")])).toEqual({
      ok: false,
      code: "invalid_brain_source",
    });
    expect(
      reject([{ kind: "custom" } as unknown as ReturnType<typeof standard>]),
    ).toEqual({ ok: false, code: "invalid_brain_source" });
  });

  it("refuses a repeated standard and a repeated item in any letter case", () => {
    expect(reject([standard("too_senior"), standard("too_senior")])).toEqual({
      ok: false,
      code: "duplicate_reason",
    });
    expect(
      reject([
        brain("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        brain("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"),
      ]),
    ).toEqual({ ok: false, code: "duplicate_reason" });
  });

  it("refuses Role Brain items pinned to different versions", () => {
    expect(
      reject([
        brain(itemA),
        brain(itemB, "44444444-4444-4444-8444-444444444444"),
      ]),
    ).toEqual({ ok: false, code: "invalid_brain_source" });
  });

  it("rejects rather than truncating an overlong note or custom reason", () => {
    const long = "x".repeat(candidateReviewReasonTextMaxLength + 1);
    expect(reject([standard("too_senior")], long)).toEqual({
      ok: false,
      code: "text_too_long",
    });
    expect(reject([], long)).toEqual({ ok: false, code: "text_too_long" });
    expect(
      reject([], "\u{1F600}".repeat(candidateReviewReasonTextMaxLength)).ok,
    ).toBe(true);
  });

  it("refuses input that is not a list or text", () => {
    expect(
      validateCandidateReviewRejectionReasons({
        reasons: "too_senior" as unknown as [],
        text: null,
      }),
    ).toEqual({ ok: false, code: "reason_required" });
    expect(
      validateCandidateReviewRejectionReasons({
        reasons: [],
        text: 5 as unknown as string,
      }),
    ).toEqual({ ok: false, code: "reason_required" });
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
