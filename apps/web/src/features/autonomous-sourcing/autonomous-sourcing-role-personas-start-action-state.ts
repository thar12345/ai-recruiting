export type AutonomousSourcingRolePersonasStartActionErrorCode =
  | "invalid"
  | "feature_disabled"
  | "state_conflict"
  | "not_role_personas"
  | "role_inactive"
  | "role_brain_not_approved"
  | "company_brain_missing"
  | "seniority_band_missing"
  | "monthly_cap_reached"
  | "not_found"
  | "unavailable";

export type AutonomousSourcingRolePersonasStartActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingRolePersonasStartActionErrorCode;
    }>
  /** The Role is started, was already, or is the repeat of a start that was: it is sourcing. */
  | Readonly<{ status: "success" }>;

export const idleAutonomousSourcingRolePersonasStartActionState = Object.freeze(
  {
    status: "idle",
  } as const satisfies AutonomousSourcingRolePersonasStartActionState,
);
