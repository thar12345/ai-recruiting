/**
 * What a Member says was wrong with a Triage draft before it is regenerated.
 *
 * `architecture.md` §3.5 and requirements V1-TRI-33. Stored as a
 * `draft_regenerate` feedback event whose structured feedback is
 * `{ draftKind, complaints, wantedInstead }` and whose reason code is the first
 * chip; the chip sets are mirrored as SQL allow-lists, as campaign copy's are.
 * What the Member wants instead is kept and is deliberately not a reason on its
 * own: it says nothing about what was wrong with the draft that is there.
 */

export const triageMessageDraftKinds = Object.freeze([
  "candidate_reply",
  "submission_note",
] as const);

export type TriageMessageDraftKind = (typeof triageMessageDraftKinds)[number];

export const triageReplyDraftComplaints = Object.freeze([
  "inaccurate",
  "wrong_tone",
  "too_long",
  "does_not_answer_question",
  "wrong_emphasis",
] as const);

export type TriageReplyDraftComplaint =
  (typeof triageReplyDraftComplaints)[number];

export const triageSubmissionNoteComplaints = Object.freeze([
  "inaccurate",
  "too_generic",
  "wrong_emphasis",
  "misses_what_they_said",
  "too_long",
] as const);

export type TriageSubmissionNoteComplaint =
  (typeof triageSubmissionNoteComplaints)[number];

export type TriageDraftComplaint =
  TriageReplyDraftComplaint | TriageSubmissionNoteComplaint;

export const triageDraftComplaintTextMaxLength = 2_000;

export type TriageDraftComplaintInput = Readonly<{
  draftKind: TriageMessageDraftKind;
  complaints: readonly string[];
  text: string;
  wantedInstead: string;
}>;

export type TriageDraftComplaintStructuredFeedback = Readonly<{
  draftKind: TriageMessageDraftKind;
  complaints: readonly TriageDraftComplaint[];
  wantedInstead: string | null;
}>;

export type TriageDraftComplaintRefusalCode =
  | "reason_required"
  | "unknown_complaint"
  | "duplicate_complaint"
  | "text_too_long";

export type TriageDraftComplaintResult =
  | Readonly<{
      ok: true;
      reasonCode: TriageDraftComplaint | null;
      structuredFeedback: TriageDraftComplaintStructuredFeedback;
      text: string | null;
    }>
  | Readonly<{ ok: false; code: TriageDraftComplaintRefusalCode }>;

function isComplaintFor(
  draftKind: TriageMessageDraftKind,
  value: string,
): value is TriageDraftComplaint {
  const allowed: readonly string[] =
    draftKind === "candidate_reply"
      ? triageReplyDraftComplaints
      : triageSubmissionNoteComplaints;
  return allowed.includes(value);
}

function blankIsAbsent(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function refused(
  code: TriageDraftComplaintRefusalCode,
): TriageDraftComplaintResult {
  return Object.freeze({ ok: false, code });
}

export function validateTriageDraftComplaint(
  input: TriageDraftComplaintInput,
): TriageDraftComplaintResult {
  const complaints: TriageDraftComplaint[] = [];
  for (const complaint of input.complaints) {
    if (!isComplaintFor(input.draftKind, complaint)) {
      return refused("unknown_complaint");
    }
    if (complaints.includes(complaint)) return refused("duplicate_complaint");
    complaints.push(complaint);
  }

  const text = blankIsAbsent(input.text);
  const wantedInstead = blankIsAbsent(input.wantedInstead);
  for (const value of [text, wantedInstead]) {
    if (value !== null && value.length > triageDraftComplaintTextMaxLength) {
      return refused("text_too_long");
    }
  }
  if (complaints.length === 0 && text === null) {
    return refused("reason_required");
  }

  return Object.freeze({
    ok: true,
    reasonCode: complaints[0] ?? null,
    structuredFeedback: Object.freeze({
      draftKind: input.draftKind,
      complaints: Object.freeze(complaints),
      wantedInstead,
    }),
    text,
  });
}
