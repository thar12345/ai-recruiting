import {
  autonomousSourcingApproveReasonCodes,
  autonomousSourcingRejectReasonCodes,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewNoteRequiredCodes,
  isBlankAutonomousSourcingReviewNote,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonResult,
} from "./review-reason.ts";

/**
 * One-click review decisions and their undo. A Member approves a card with no reason or rejects it
 * with exactly one, and can take either back while the person has not been contacted. A decision is
 * never edited: an undo is a new row that supersedes it, so a result's decisions form one chain and
 * the newest row, the head, is what counts. The head is an answer only when it is an approval or a
 * rejection; the head of an undone result is an undo, which reads as no decision and puts the card
 * back in the queue.
 *
 * Each list is also a SQL literal in the decision table's checks and in the two doors, and
 * `review-decision.vectors.json` is executed by both. `scripts/database` holds the tests that fail
 * when a literal differs from the values here.
 */

export const autonomousSourcingReviewDecisionKinds = Object.freeze([
  "approved",
  "rejected",
  "approval_undone",
  "rejection_undone",
] as const);
export type AutonomousSourcingReviewDecisionKind =
  (typeof autonomousSourcingReviewDecisionKinds)[number];

export const autonomousSourcingReviewUndoKinds = Object.freeze([
  "approval_undone",
  "rejection_undone",
] as const satisfies readonly AutonomousSourcingReviewDecisionKind[]);
export type AutonomousSourcingReviewUndoKind =
  (typeof autonomousSourcingReviewUndoKinds)[number];

/** What the queue was sorted by when the card was decided. */
export const autonomousSourcingReviewQueueSorts = Object.freeze([
  "fit",
  "willingness",
] as const);
export type AutonomousSourcingReviewQueueSort =
  (typeof autonomousSourcingReviewQueueSorts)[number];

/**
 * What the decide door answers: the two written decisions, five answers that take the card out of
 * the queue, one that asks for a refresh, and the closed errors.
 */
export const autonomousSourcingDecideOutcomes = Object.freeze([
  "approved",
  "rejected",
  "suppressed",
  "already_in_pipeline",
  "employer_excluded",
  "already_decided",
  "not_reviewable",
  "stale_card",
  "state_conflict",
  "actor_forbidden",
  "invalid_request",
  "idempotency_conflict",
  "not_found",
  "role_inactive",
  "mode_mismatch",
  "note_too_long",
  "reason_invalid",
  "reason_required",
] as const);
export type AutonomousSourcingDecideOutcome =
  (typeof autonomousSourcingDecideOutcomes)[number];

/** Refusals that are answers: the card is not decidable by this Member any more and leaves the queue. */
export const autonomousSourcingDecideCardLeavesOutcomes = Object.freeze([
  "suppressed",
  "already_in_pipeline",
  "employer_excluded",
  "already_decided",
  "not_reviewable",
] as const satisfies readonly AutonomousSourcingDecideOutcome[]);

export const autonomousSourcingUndoOutcomes = Object.freeze([
  "undone",
  "not_undoable",
  "superseded",
  "not_decider",
  "undo_window_closed",
  "candidate_published",
  "outreach_started",
  "state_conflict",
  "actor_forbidden",
  "invalid_request",
  "idempotency_conflict",
  "not_found",
  "role_inactive",
  "mode_mismatch",
] as const);
export type AutonomousSourcingUndoOutcome =
  (typeof autonomousSourcingUndoOutcomes)[number];

/** The reasons an undo is refused after the Role and the actor were accepted, in the order they are checked. */
export const autonomousSourcingUndoRefusals = Object.freeze([
  "not_found",
  "not_undoable",
  "superseded",
  "not_decider",
  "undo_window_closed",
  "candidate_published",
  "outreach_started",
  "state_conflict",
] as const satisfies readonly AutonomousSourcingUndoOutcome[]);
export type AutonomousSourcingUndoRefusal =
  (typeof autonomousSourcingUndoRefusals)[number];

export function isAutonomousSourcingReviewAnswer(
  kind: string,
): kind is AutonomousSourcingReviewDecision {
  return kind === "approved" || kind === "rejected";
}

/**
 * The same rules, in the same order, as the decide door: a note over 2,000 characters; picks that
 * are not distinct codes of the decision's own list, or more than one pick on a rejection; a
 * rejection with no pick, even with a note; then `other` with no note. An approval takes none to
 * all three of its picks.
 */
export function validateAutonomousSourcingOneClickReasons(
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
  const allowed: readonly string[] =
    decision === "approved"
      ? autonomousSourcingApproveReasonCodes
      : autonomousSourcingRejectReasonCodes;
  if (
    new Set(picks).size !== picks.length ||
    picks.some((pick) => !allowed.includes(pick)) ||
    (decision === "rejected" && picks.length > 1)
  ) {
    return "reason_invalid";
  }
  if (decision === "rejected" && picks.length === 0) return "reason_required";
  if (
    isBlankAutonomousSourcingReviewNote(note) &&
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

export type AutonomousSourcingReviewChainRow = Readonly<{
  id: string;
  decision: AutonomousSourcingReviewDecisionKind;
  supersedesDecisionId: string | null;
}>;

/**
 * The head of one result's chain: the one row no other row supersedes. Null for no rows. A chain
 * that forks, or holds a row whose predecessor is missing from it, is a defect and throws.
 */
export function autonomousSourcingReviewChainHead(
  chain: readonly AutonomousSourcingReviewChainRow[],
): AutonomousSourcingReviewChainRow | null {
  if (chain.length === 0) return null;
  const ids = new Set(chain.map((row) => row.id));
  const superseded = new Set<string>();
  for (const row of chain) {
    if (row.supersedesDecisionId === null) continue;
    if (
      !ids.has(row.supersedesDecisionId) ||
      superseded.has(row.supersedesDecisionId)
    ) {
      throw new Error("A review decision chain is broken.");
    }
    superseded.add(row.supersedesDecisionId);
  }
  if (chain.filter((row) => row.supersedesDecisionId === null).length !== 1) {
    throw new Error("A review decision chain is broken.");
  }
  const heads = chain.filter((row) => !superseded.has(row.id));
  if (heads.length !== 1) throw new Error("A review decision chain is broken.");
  return heads[0]!;
}

/**
 * The answer a result holds: the head of its chain when that is an approval or a rejection, and
 * null when there is no decision or the head is an undo. Counts, the learning trigger and lessons
 * all read this and never an earlier row.
 */
export function currentAutonomousSourcingReviewAnswer(
  chain: readonly AutonomousSourcingReviewChainRow[],
): AutonomousSourcingReviewChainRow | null {
  const head = autonomousSourcingReviewChainHead(chain);
  return head !== null && isAutonomousSourcingReviewAnswer(head.decision)
    ? head
    : null;
}

const millisecondsPerHour = 3_600_000;

/**
 * A decision can be taken back strictly before `decidedAt` plus the hours of the policy's
 * `review_undo_hours`, which the policy keeps between 1 and 168.
 */
export function isAutonomousSourcingReviewUndoOpen(
  input: Readonly<{ decidedAt: Date; undoHours: number; now: Date }>,
): boolean {
  const { decidedAt, now, undoHours } = input;
  const closesAt = decidedAt.getTime() + undoHours * millisecondsPerHour;
  return (
    Number.isFinite(closesAt) &&
    Number.isFinite(now.getTime()) &&
    now.getTime() < closesAt
  );
}
