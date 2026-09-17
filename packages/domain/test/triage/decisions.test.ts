import { describe, expect, it } from "vitest";

import {
  triageDecisionReasonTextMaxLength,
  triageDeclineChips,
  triageDraftComplaintTextMaxLength,
  triageMessageDraftKinds,
  triageNotInterestedChips,
  triageReplyDraftComplaints,
  triageSubmissionNoteComplaints,
  validateTriageDeclineReason,
  validateTriageDraftComplaint,
  validateTriageNotInterestedReason,
} from "../../src/index.js";

const antiPatternItemId = "5f0c2a8e-0000-4000-8000-000000000001";

describe("closing decision reasons", () => {
  it("pins both chip sets in screen order", () => {
    expect(triageDeclineChips).toStrictEqual([
      "too_senior",
      "too_junior",
      "wrong_domain_or_industry",
      "location_does_not_work",
      "comp_expectations_too_far_apart",
      "not_a_fit_for_role",
    ]);
    expect(triageNotInterestedChips).toStrictEqual([
      "comp_too_low",
      "happy_where_they_are",
      "not_looking",
      "wrong_location",
      "wrong_seniority",
      "bad_timing",
    ]);
    expect(Object.isFrozen(triageDeclineChips)).toBe(true);
    expect(Object.isFrozen(triageNotInterestedChips)).toBe(true);
  });

  it("takes the first chip as the reason code and trims the text", () => {
    expect(
      validateTriageDeclineReason({
        antiPatternItemIds: [],
        chips: ["too_junior", "location_does_not_work"],
        text: "  Wants remote only.  ",
      }),
    ).toStrictEqual({
      chips: ["too_junior", "location_does_not_work"],
      ok: true,
      reasonCode: "too_junior",
      text: "Wants remote only.",
    });
  });

  it("accepts free text alone, with no reason code", () => {
    expect(
      validateTriageNotInterestedReason({ chips: [], text: "Just joined." }),
    ).toStrictEqual({
      chips: [],
      ok: true,
      reasonCode: null,
      text: "Just joined.",
    });
  });

  it("accepts a current anti-pattern item on a Decline and nowhere else", () => {
    expect(
      validateTriageDeclineReason({
        antiPatternItemIds: [antiPatternItemId],
        chips: [antiPatternItemId],
        text: "",
      }),
    ).toMatchObject({ ok: true, reasonCode: antiPatternItemId });
    expect(
      validateTriageDeclineReason({
        antiPatternItemIds: [],
        chips: [antiPatternItemId],
        text: "",
      }),
    ).toStrictEqual({ code: "unknown_chip", ok: false });
    expect(
      validateTriageNotInterestedReason({ chips: ["too_senior"], text: "" }),
    ).toStrictEqual({ code: "unknown_chip", ok: false });
  });

  it.each([
    [{ chips: [], text: "   " }, "reason_required"],
    [{ chips: ["bad_timing", "bad_timing"], text: "" }, "duplicate_chip"],
    [
      {
        chips: ["bad_timing"],
        text: "x".repeat(triageDecisionReasonTextMaxLength + 1),
      },
      "text_too_long",
    ],
  ])("refuses %j as %s", (input, code) => {
    expect(validateTriageNotInterestedReason(input)).toStrictEqual({
      code,
      ok: false,
    });
  });

  it("allows text at exactly the bound after trimming", () => {
    expect(
      validateTriageNotInterestedReason({
        chips: [],
        text: ` ${"x".repeat(triageDecisionReasonTextMaxLength)} `,
      }),
    ).toMatchObject({ ok: true });
  });
});

describe("draft complaints", () => {
  it("pins the kinds and both complaint sets", () => {
    expect(triageMessageDraftKinds).toStrictEqual([
      "candidate_reply",
      "submission_note",
    ]);
    expect(triageReplyDraftComplaints).toStrictEqual([
      "inaccurate",
      "wrong_tone",
      "too_long",
      "does_not_answer_question",
      "wrong_emphasis",
    ]);
    expect(triageSubmissionNoteComplaints).toStrictEqual([
      "inaccurate",
      "too_generic",
      "wrong_emphasis",
      "misses_what_they_said",
      "too_long",
    ]);
  });

  it("stores the structured feedback with the first chip as the reason code", () => {
    expect(
      validateTriageDraftComplaint({
        complaints: ["wrong_tone", "too_long"],
        draftKind: "candidate_reply",
        text: " Too formal. ",
        wantedInstead: "  Warmer, two lines. ",
      }),
    ).toStrictEqual({
      ok: true,
      reasonCode: "wrong_tone",
      structuredFeedback: {
        complaints: ["wrong_tone", "too_long"],
        draftKind: "candidate_reply",
        wantedInstead: "Warmer, two lines.",
      },
      text: "Too formal.",
    });
  });

  it("refuses a complaint from the other kind's set", () => {
    expect(
      validateTriageDraftComplaint({
        complaints: ["misses_what_they_said"],
        draftKind: "candidate_reply",
        text: "",
        wantedInstead: "",
      }),
    ).toStrictEqual({ code: "unknown_complaint", ok: false });
  });

  it("does not treat what the Member wants instead as a reason", () => {
    expect(
      validateTriageDraftComplaint({
        complaints: [],
        draftKind: "submission_note",
        text: "  ",
        wantedInstead: "Lead with the enterprise deals.",
      }),
    ).toStrictEqual({ code: "reason_required", ok: false });
  });

  it.each([
    [
      {
        complaints: ["too_generic", "too_generic"],
        text: "",
        wantedInstead: "",
      },
      "duplicate_complaint",
    ],
    [
      {
        complaints: ["too_generic"],
        text: "x".repeat(triageDraftComplaintTextMaxLength + 1),
        wantedInstead: "",
      },
      "text_too_long",
    ],
    [
      {
        complaints: ["too_generic"],
        text: "",
        wantedInstead: "x".repeat(triageDraftComplaintTextMaxLength + 1),
      },
      "text_too_long",
    ],
  ])("refuses %j as %s", (input, code) => {
    expect(
      validateTriageDraftComplaint({ ...input, draftKind: "submission_note" }),
    ).toStrictEqual({ code, ok: false });
  });
});
