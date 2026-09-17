/**
 * Why a Member closed a thread, for the two closing decisions that ask.
 *
 * `screens.md` §G and §H, `architecture.md` §3.4. The chip sets are closed and
 * live here because the dialog that offers them, the command that stores one
 * and the SQL allow-list inside `decline_triage_thread` and
 * `close_triage_thread_not_interested` must agree. A Decline may also name one
 * of the Role Brain's current anti-pattern items, which the caller supplies by
 * id because only the database knows which are current.
 *
 * Blank text is absent, and a close with neither a chip nor text is refused:
 * the stored feedback is read later by someone who cannot see the thread.
 */

export const triageDeclineChips = Object.freeze([
  "too_senior",
  "too_junior",
  "wrong_domain_or_industry",
  "location_does_not_work",
  "comp_expectations_too_far_apart",
  "not_a_fit_for_role",
] as const);

export type TriageDeclineChip = (typeof triageDeclineChips)[number];

export const triageNotInterestedChips = Object.freeze([
  "comp_too_low",
  "happy_where_they_are",
  "not_looking",
  "wrong_location",
  "wrong_seniority",
  "bad_timing",
] as const);

export type TriageNotInterestedChip = (typeof triageNotInterestedChips)[number];

export const triageDecisionReasonTextMaxLength = 2_000;

export type TriageDecisionReasonRefusalCode =
  "reason_required" | "unknown_chip" | "duplicate_chip" | "text_too_long";

export type TriageDecisionReasonResult =
  | Readonly<{
      ok: true;
      /** The first chip, stored as the feedback event's reason code. */
      reasonCode: string | null;
      chips: readonly string[];
      text: string | null;
    }>
  | Readonly<{ ok: false; code: TriageDecisionReasonRefusalCode }>;

export type TriageDeclineReasonInput = Readonly<{
  chips: readonly string[];
  text: string;
  /** The Role Brain's current anti-pattern item ids, offered as extra chips. */
  antiPatternItemIds: readonly string[];
}>;

export type TriageNotInterestedReasonInput = Readonly<{
  chips: readonly string[];
  text: string;
}>;

function refused(
  code: TriageDecisionReasonRefusalCode,
): TriageDecisionReasonResult {
  return Object.freeze({ ok: false, code });
}

function validateReason(
  chips: readonly string[],
  rawText: string,
  allowed: ReadonlySet<string>,
): TriageDecisionReasonResult {
  const accepted: string[] = [];
  for (const chip of chips) {
    if (!allowed.has(chip)) return refused("unknown_chip");
    if (accepted.includes(chip)) return refused("duplicate_chip");
    accepted.push(chip);
  }

  const trimmed = rawText.trim();
  const text = trimmed === "" ? null : trimmed;
  if (text !== null && text.length > triageDecisionReasonTextMaxLength) {
    return refused("text_too_long");
  }
  if (accepted.length === 0 && text === null) return refused("reason_required");

  return Object.freeze({
    ok: true,
    reasonCode: accepted[0] ?? null,
    chips: Object.freeze(accepted),
    text,
  });
}

export function validateTriageDeclineReason(
  input: TriageDeclineReasonInput,
): TriageDecisionReasonResult {
  return validateReason(
    input.chips,
    input.text,
    new Set<string>([...triageDeclineChips, ...input.antiPatternItemIds]),
  );
}

export function validateTriageNotInterestedReason(
  input: TriageNotInterestedReasonInput,
): TriageDecisionReasonResult {
  return validateReason(
    input.chips,
    input.text,
    new Set<string>(triageNotInterestedChips),
  );
}
