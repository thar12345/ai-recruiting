import type { AutonomousSourcingRoleBrainSuggestionResolution } from "@provena/domain";

/**
 * Why a Dismiss or Mark done did not close the suggestion as asked: a request the
 * screen could not have made, the suggestion changing since it was read, another
 * request having closed it, the approved Role Brain having moved on, a repeated key
 * with another request, a suggestion or Role that is gone, or the database being out
 * of reach.
 */
export type AutonomousSourcingRoleBrainSuggestionActionErrorCode =
  | "invalid"
  | "stale"
  | "already_resolved"
  | "out_of_date"
  | "conflict"
  | "not_found"
  | "unavailable";

export type AutonomousSourcingRoleBrainSuggestionActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingRoleBrainSuggestionActionErrorCode;
    }>
  | Readonly<{
      status: "success";
      resolution: AutonomousSourcingRoleBrainSuggestionResolution;
    }>;

export const idleAutonomousSourcingRoleBrainSuggestionActionState =
  Object.freeze({
    status: "idle",
  } as const satisfies AutonomousSourcingRoleBrainSuggestionActionState);
