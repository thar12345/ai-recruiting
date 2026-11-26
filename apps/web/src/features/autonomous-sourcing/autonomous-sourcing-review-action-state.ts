import type { AutonomousSourcingReviewDecision } from "@provena/application";

/**
 * Why a decision was not stored: a request the form could not have made, a
 * result or Role that is gone, a result that has been decided, left the queue or
 * changed since the page loaded, a person who is on the do-not-contact list or in
 * the pipeline now, a missing or unusable reason, or the database being out of
 * reach.
 */
export type AutonomousSourcingReviewActionErrorCode =
  | "invalid"
  | "not_found"
  | "state_conflict"
  | "unavailable"
  | "role_inactive"
  | "note_too_long"
  | "reason_invalid"
  | "reason_required"
  | "already_decided"
  | "not_reviewable"
  | "suppressed"
  | "already_in_pipeline";

export type AutonomousSourcingReviewActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingReviewActionErrorCode;
    }>
  | Readonly<{
      status: "success";
      decision: AutonomousSourcingReviewDecision;
    }>;

export const idleAutonomousSourcingReviewActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingReviewActionState);
