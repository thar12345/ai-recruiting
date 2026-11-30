import type { AutonomousSourcingReviewDecision } from "@provena/domain";

/** The posted fields of the two actions, so a screen and the actions name them once. */
export const autonomousSourcingDecisionFormFields = Object.freeze({
  decision: "decision",
  decisionId: "decisionId",
  dwellMs: "dwellMs",
  idempotencyKey: "idempotencyKey",
  judgementId: "judgementId",
  willingnessReadId: "willingnessReadId",
  note: "note",
  queueSort: "queueSort",
  quickPicks: "quickPicks",
  resultId: "resultId",
  roleId: "roleId",
} as const);

/**
 * Why a decision was not stored: a request the form could not have made, a result or Role that is
 * gone or not in the persona mode, a card that is stale or that somebody decided, a person who is on
 * the do-not-contact list, in the pipeline or at an excluded employer now, a missing or unusable
 * reason, or the database being out of reach.
 */
export type AutonomousSourcingDecisionActionErrorCode =
  | "invalid"
  | "unavailable"
  | "not_found"
  | "role_inactive"
  | "mode_mismatch"
  | "state_conflict"
  | "note_too_long"
  | "reason_invalid"
  | "reason_required"
  | "suppressed"
  | "already_in_pipeline"
  | "employer_excluded"
  | "already_decided"
  | "not_reviewable"
  | "stale_card";

/**
 * A refusal with `cardLeaves` is an answer about the person: the card cannot be decided by this
 * Member any more and goes from the queue. `decisionId` names the decision that holds a card
 * somebody else decided.
 */
export type AutonomousSourcingDecisionActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingDecisionActionErrorCode;
      cardLeaves: boolean;
      decisionId?: string;
    }>
  | Readonly<{
      status: "success";
      decision: AutonomousSourcingReviewDecision;
      decisionId: string;
      /** The candidacy an approval opened or reopened; null for a rejection. */
      candidacyId: string | null;
      wasReplayed: boolean;
    }>;

export const idleAutonomousSourcingDecisionActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingDecisionActionState);

/** Why a decision was not taken back. */
export type AutonomousSourcingUndoActionErrorCode =
  | "invalid"
  | "unavailable"
  | "not_found"
  | "role_inactive"
  | "mode_mismatch"
  | "state_conflict"
  | "not_undoable"
  | "superseded"
  | "not_decider"
  | "undo_window_closed"
  | "candidate_published"
  | "outreach_started";

export type AutonomousSourcingUndoActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingUndoActionErrorCode }>
  | Readonly<{
      status: "success";
      undoDecisionId: string;
      wasReplayed: boolean;
    }>;

export const idleAutonomousSourcingUndoActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingUndoActionState);
