export type AutonomousSourcingPersonaModeActionErrorCode =
  | "invalid"
  | "feature_disabled"
  | "cycle_active"
  | "target_list_build_active"
  | "state_conflict"
  | "not_found"
  | "unavailable";

export type AutonomousSourcingPersonaModeActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingPersonaModeActionErrorCode;
    }>
  /** The Role now runs in Role personas mode; a repeat of the move reports the same. */
  | Readonly<{ status: "success" }>;

export const idleAutonomousSourcingPersonaModeActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingPersonaModeActionState);
