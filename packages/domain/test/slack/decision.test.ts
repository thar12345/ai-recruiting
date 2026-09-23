import { describe, expect, it } from "vitest";

import {
  parsePassReasonCode,
  readPassSubmission,
  slackAlreadyKnownPassReason,
  slackAlreadyKnownPassReasonLabel,
  slackDecisionKinds,
  slackFixedPassReasonLabels,
  slackFixedPassReasons,
  slackPassNoteMaximumCharacters,
} from "../../src/index.js";

const brainItemId = "5f0c2a8e-0000-4000-8000-000000000001";

describe("pass reasons", () => {
  it("pins the decision kinds and the fixed reasons in window order", () => {
    expect(slackDecisionKinds).toStrictEqual(["approve", "pass"]);
    expect(slackFixedPassReasons).toStrictEqual([
      "too_senior",
      "too_junior",
      "not_right_background",
      "compensation_mismatch",
      "location",
    ]);
    expect(slackFixedPassReasonLabels).toStrictEqual({
      too_senior: "Too senior",
      too_junior: "Too junior",
      not_right_background: "Not the right background",
      compensation_mismatch: "Compensation mismatch",
      location: "Location",
    });
    expect(slackAlreadyKnownPassReason).toBe("already_known");
    expect(slackAlreadyKnownPassReasonLabel).toBe(
      "We already know this person",
    );
    expect(Object.isFrozen(slackDecisionKinds)).toBe(true);
    expect(Object.isFrozen(slackFixedPassReasons)).toBe(true);
    expect(Object.isFrozen(slackFixedPassReasonLabels)).toBe(true);
  });

  it.each(slackFixedPassReasons)("parses the fixed reason %s", (code) => {
    expect(parsePassReasonCode(code)).toStrictEqual({ kind: "fixed", code });
  });

  it("parses the standing pick and a Brain item", () => {
    expect(parsePassReasonCode("already_known")).toStrictEqual({
      kind: "already_known",
    });
    expect(parsePassReasonCode(`brain:${brainItemId}`)).toStrictEqual({
      kind: "brain",
      itemId: brainItemId,
    });
  });

  it.each([
    "",
    "brain:",
    "brain",
    "wrong_domain",
    "Too senior",
    "TOO_SENIOR",
    " too_senior",
    "too_senior ",
    "already_known ",
    `brain: ${brainItemId}`,
    "brain:not-a-uuid",
    `brain:${brainItemId}x`,
    `fixed:too_senior`,
  ])("refuses %j", (value) => {
    expect(parsePassReasonCode(value)).toBeNull();
  });
});

describe("readPassSubmission", () => {
  it("accepts every combination of window reasons with and without a note", () => {
    const offered = [
      ...slackFixedPassReasons,
      slackAlreadyKnownPassReason,
      `brain:${brainItemId}`,
    ];
    for (let mask = 1; mask < 1 << offered.length; mask += 1) {
      const reasons = offered.filter((_, index) => (mask & (1 << index)) !== 0);
      for (const note of ["", "  Met them last year.  "]) {
        expect(readPassSubmission({ reasons, note })).toStrictEqual({
          ok: true,
          value: {
            reasons,
            note: note.trim(),
            alreadyKnown: reasons.includes(slackAlreadyKnownPassReason),
          },
        });
      }
    }
  });

  it("accepts a note alone", () => {
    expect(
      readPassSubmission({ reasons: [], note: "Wants a bigger team." }),
    ).toStrictEqual({
      ok: true,
      value: { reasons: [], note: "Wants a bigger team.", alreadyKnown: false },
    });
  });

  it.each(["", "   ", "\n\t "])(
    "refuses no reason and the blank note %j against the reasons block",
    (note) => {
      expect(readPassSubmission({ reasons: [], note })).toStrictEqual({
        ok: false,
        errors: { pass_reasons: "Pick a reason or tell us why below." },
      });
    },
  );

  it("refuses a reason the window never offered, and one ticked twice", () => {
    expect(
      readPassSubmission({ reasons: ["wrong_domain"], note: "text" }),
    ).toStrictEqual({
      ok: false,
      errors: { pass_reasons: "Pick a reason or tell us why below." },
    });
    expect(
      readPassSubmission({ reasons: ["location", "location"], note: "" }),
    ).toStrictEqual({
      ok: false,
      errors: { pass_reasons: "Pick a reason or tell us why below." },
    });
  });

  it("keeps a note at the limit and refuses one over it against the note block", () => {
    const atLimit = "x".repeat(slackPassNoteMaximumCharacters);

    expect(
      readPassSubmission({ reasons: [], note: `  ${atLimit}  ` }),
    ).toMatchObject({ ok: true, value: { note: atLimit } });
    expect(
      readPassSubmission({ reasons: ["too_senior"], note: `${atLimit}y` }),
    ).toStrictEqual({
      ok: false,
      errors: { pass_note: "Keep it under 4,000 characters." },
    });
  });

  it("returns frozen values", () => {
    const result = readPassSubmission({ reasons: ["location"], note: "" });

    expect(Object.isFrozen(result)).toBe(true);
    expect(result.ok && Object.isFrozen(result.value)).toBe(true);
    expect(result.ok && Object.isFrozen(result.value.reasons)).toBe(true);
  });
});
