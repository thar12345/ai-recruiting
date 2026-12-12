/**
 * The reasons a Member can give when they approve or reject a result of the
 * autonomous sourcing queue. A rejection says why it declined and an approval can
 * say what it liked; `other` is on both sides and means nothing without a note.
 * A rejection needs a pick or a note, an approval needs neither.
 *
 * `private.autonomous_sourcing_review_picks_valid` and the decision table hold the
 * same lists as SQL literals, and a catalogue test in `scripts/database` fails
 * when either side drifts. The doors apply the same rules in the same order, so
 * the form can refuse a request before the database does.
 */

export const autonomousSourcingReviewDecisions = [
  "approved",
  "rejected",
] as const;
export type AutonomousSourcingReviewDecision =
  (typeof autonomousSourcingReviewDecisions)[number];

/** Every code the decision table accepts, in the order of its CHECK. */
export const autonomousSourcingReviewReasonCodes = Object.freeze([
  "wrong_level",
  "wrong_background",
  "wrong_company_type",
  "company_too_strong",
  "job_hopper",
  "location",
  "great_fit",
  "strong_company",
  "other",
] as const);
export type AutonomousSourcingReviewReasonCode =
  (typeof autonomousSourcingReviewReasonCodes)[number];

export const autonomousSourcingApproveReasonCodes = Object.freeze([
  "great_fit",
  "strong_company",
  "other",
] as const satisfies readonly AutonomousSourcingReviewReasonCode[]);

export const autonomousSourcingRejectReasonCodes = Object.freeze([
  "wrong_level",
  "wrong_background",
  "wrong_company_type",
  "company_too_strong",
  "job_hopper",
  "location",
  "other",
] as const satisfies readonly AutonomousSourcingReviewReasonCode[]);

/** Codes whose meaning is only in the note, so the note is mandatory. */
export const autonomousSourcingReviewNoteRequiredCodes = Object.freeze([
  "other",
] as const satisfies readonly AutonomousSourcingReviewReasonCode[]);

/** Characters, not UTF-16 units: the table counts with `char_length`. */
export const autonomousSourcingReviewNoteMaxLength = 2_000;

/** One hour in milliseconds. The browser clamps the time a card was in front of
 * the Member to this, and the table refuses anything outside 0 to this. */
export const autonomousSourcingReviewDwellMaxMs = 3_600_000;

export type AutonomousSourcingReviewReasonResult =
  "ok" | "reason_required" | "reason_invalid" | "note_too_long";

/** A note of only whitespace is no note. `\s` already covers U+FEFF and the Unicode spaces. */
export function isBlankAutonomousSourcingReviewNote(
  note: string | null,
): boolean {
  return note === null || /^[\s\u0085]*$/u.test(note);
}

function codesFor(
  decision: AutonomousSourcingReviewDecision,
): readonly string[] {
  return decision === "approved"
    ? autonomousSourcingApproveReasonCodes
    : autonomousSourcingRejectReasonCodes;
}

/**
 * The same rules, in the same order, as the approve and reject doors: a note over
 * 2,000 characters, then picks that are not distinct codes of the decision's own
 * list, then a rejection with no pick and no note, then `other` with no note.
 */
export function validateAutonomousSourcingReviewReasons(
  input: Readonly<{
    decision: AutonomousSourcingReviewDecision;
    picks: readonly string[];
    note: string | null;
  }>,
): AutonomousSourcingReviewReasonResult {
  const { decision, note, picks } = input;
  if (
    note !== null &&
    Array.from(note).length > autonomousSourcingReviewNoteMaxLength
  ) {
    return "note_too_long";
  }
  const allowed = codesFor(decision);
  if (
    new Set(picks).size !== picks.length ||
    picks.some((pick) => !allowed.includes(pick))
  ) {
    return "reason_invalid";
  }
  const blank = isBlankAutonomousSourcingReviewNote(note);
  if (decision === "rejected" && picks.length === 0 && blank) {
    return "reason_required";
  }
  if (
    blank &&
    picks.some((pick) =>
      (autonomousSourcingReviewNoteRequiredCodes as readonly string[]).includes(
        pick,
      ),
    )
  ) {
    return "reason_required";
  }
  return "ok";
}
