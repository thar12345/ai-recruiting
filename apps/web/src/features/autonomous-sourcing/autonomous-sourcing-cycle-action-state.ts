import type { AutonomousSourcingStartBlocker } from "@provena/application";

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
  | AutonomousSourcingStartBlocker;

export type AutonomousSourcingCycleActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingCycleActionErrorCode }>
  | Readonly<{ status: "success" }>;

export const idleAutonomousSourcingCycleActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingCycleActionState);
