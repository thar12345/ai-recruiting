/**
 * What a client can decide about a submission from its Slack card, and why.
 *
 * The Pass window offers three kinds of reason: the Role Brain's current
 * anti-patterns, a fixed five for a thin Brain, and one standing pick that
 * says nothing about the Role and instead marks the person as already known
 * to the client. The fixed set is closed here because the window that offers
 * it, the command that stores a choice, and the reason on the CPL's task
 * sentence must agree on codes and labels.
 *
 * A Brain reason is `brain:<itemId>`: only the database knows which items are
 * current, so this module recognises the shape and leaves the item to the
 * caller. `readPassSubmission` is the one reader of a Pass window's values;
 * the request is refused against the field at fault so Slack can show the
 * message inline.
 */

export const slackDecisionKinds = Object.freeze(["approve", "pass"] as const);

export type SlackDecisionKind = (typeof slackDecisionKinds)[number];

export const slackFixedPassReasons = Object.freeze([
  "too_senior",
  "too_junior",
  "not_right_background",
  "compensation_mismatch",
  "location",
] as const);

export type SlackFixedPassReason = (typeof slackFixedPassReasons)[number];

export const slackFixedPassReasonLabels: Readonly<
  Record<SlackFixedPassReason, string>
> = Object.freeze({
  too_senior: "Too senior",
  too_junior: "Too junior",
  not_right_background: "Not the right background",
  compensation_mismatch: "Compensation mismatch",
  location: "Location",
});

export const slackAlreadyKnownPassReason = "already_known";

export const slackAlreadyKnownPassReasonLabel = "We already know this person";

export const slackBrainPassReasonPrefix = "brain:";

/** Brain items are keyed by RFC 4122 UUIDs; anything else after the prefix is not one. */
const brainItemIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export type SlackPassReasonCode =
  | Readonly<{ kind: "fixed"; code: SlackFixedPassReason }>
  | Readonly<{ kind: "already_known" }>
  | Readonly<{ kind: "brain"; itemId: string }>;

function isFixedPassReason(value: string): value is SlackFixedPassReason {
  return (slackFixedPassReasons as readonly string[]).includes(value);
}

export function parsePassReasonCode(value: string): SlackPassReasonCode | null {
  if (isFixedPassReason(value))
    return Object.freeze({ kind: "fixed", code: value });
  if (value === slackAlreadyKnownPassReason) {
    return Object.freeze({ kind: "already_known" });
  }
  if (value.startsWith(slackBrainPassReasonPrefix)) {
    const itemId = value.slice(slackBrainPassReasonPrefix.length);
    if (!brainItemIdPattern.test(itemId)) return null;
    return Object.freeze({ kind: "brain", itemId });
  }
  return null;
}

export const slackPassNoteMaximumCharacters = 4_000;

export type SlackPassSubmissionField = "pass_reasons" | "pass_note";

export const slackPassSubmissionErrors: Readonly<
  Record<SlackPassSubmissionField, string>
> = Object.freeze({
  pass_reasons: "Pick a reason or tell us why below.",
  pass_note: "Keep it under 4,000 characters.",
});

export type SlackPassSubmissionInput = Readonly<{
  reasons: readonly string[];
  note: string;
}>;

export type SlackPassSubmission = Readonly<{
  reasons: readonly string[];
  note: string;
  alreadyKnown: boolean;
}>;

export type SlackPassSubmissionResult =
  | Readonly<{ ok: true; value: SlackPassSubmission }>
  | Readonly<{
      ok: false;
      errors: Readonly<Partial<Record<SlackPassSubmissionField, string>>>;
    }>;

function refused(field: SlackPassSubmissionField): SlackPassSubmissionResult {
  return Object.freeze({
    ok: false,
    errors: Object.freeze({ [field]: slackPassSubmissionErrors[field] }),
  });
}

/**
 * A Pass needs a reason or a note; a reason the window never offered, or one
 * ticked twice, can only come from a tampered payload and is refused against
 * the reasons block like an empty one. The note is trimmed before both the
 * emptiness and the length check, so what is refused is what would be stored.
 */
export function readPassSubmission(
  input: SlackPassSubmissionInput,
): SlackPassSubmissionResult {
  const reasons: string[] = [];
  for (const reason of input.reasons) {
    if (parsePassReasonCode(reason) === null || reasons.includes(reason)) {
      return refused("pass_reasons");
    }
    reasons.push(reason);
  }

  const note = input.note.trim();
  if (note.length > slackPassNoteMaximumCharacters) return refused("pass_note");
  if (reasons.length === 0 && note === "") return refused("pass_reasons");

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      reasons: Object.freeze(reasons),
      note,
      alreadyKnown: reasons.includes(slackAlreadyKnownPassReason),
    }),
  });
}
