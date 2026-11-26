import type {
  AutonomousSourcingRunNowBlocker,
  ResumeAutonomousSourcingOutcome,
} from "@provena/application";

/**
 * Why a start request was not accepted: a problem with the request itself, a
 * Role that is gone, a repeated request that disagreed with its first, the
 * database being out of reach, or the reason the Role cannot start a cycle.
 */
export type AutonomousSourcingCycleActionErrorCode =
  | "invalid"
  | "not_found"
  | "state_conflict"
  | "unavailable"
  | AutonomousSourcingRunNowBlocker;

export type AutonomousSourcingCycleActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingCycleActionErrorCode }>
  | Readonly<{ status: "success" }>;

export const idleAutonomousSourcingCycleActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingCycleActionState);

/**
 * Why a Resume was not accepted: a problem with the request itself, a Role that is
 * gone, a pause that changed since the page loaded, a pause that is not the kind a
 * Member can lift, the Role being off, or the database being out of reach.
 */
export type AutonomousSourcingResumeActionErrorCode =
  | "invalid"
  | "not_found"
  | "unavailable"
  | Extract<
      ResumeAutonomousSourcingOutcome,
      "not_enabled" | "not_overridable" | "not_paused" | "state_conflict"
    >;

export type AutonomousSourcingResumeActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingResumeActionErrorCode;
    }>
  | Readonly<{ status: "success" }>;

export const idleAutonomousSourcingResumeActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingResumeActionState);
