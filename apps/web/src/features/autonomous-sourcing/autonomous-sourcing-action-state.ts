export type AutonomousSourcingActionErrorCode =
  | "invalid"
  | "role_inactive"
  | "role_brain_not_approved"
  | "company_brain_missing"
  | "seniority_band_missing"
  | "state_conflict"
  | "not_found"
  | "unavailable";

export type AutonomousSourcingActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingActionErrorCode }>
  /** `enabled` is the switch as the database now holds it. */
  | Readonly<{ status: "success"; enabled: boolean }>;

export const idleAutonomousSourcingActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingActionState);
