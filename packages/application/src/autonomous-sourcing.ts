export type AutonomousSourcingActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/** The engine's tuning numbers, read from the stored policy version. */
export type AutonomousSourcingPolicy = Readonly<{
  policyVersionId: string;
  versionNumber: number;
  cycleCapMicroUsd: number;
  monthlyRoleCapMicroUsd: number;
  profilesPerCompany: number;
  companiesPerCycle: number;
}>;

/** What stands between a Role and its switch; `ready` means switching on is allowed. */
export type AutonomousSourcingReadiness =
  | "ready"
  | "role_brain_not_approved"
  | "company_brain_missing"
  | "seniority_band_missing";

export type AutonomousSourcingPauseReason =
  | "queue_full"
  | "targets_exhausted"
  | "low_approval"
  | "monthly_cap_reached"
  | "role_inactive"
  | "role_brain_not_approved";

export type AutonomousSourcingHomeRole = Readonly<{
  roleId: string;
  roleTitle: string;
  companyId: string;
  companyName: string;
  enabled: boolean;
  /** 0 for a Role that has never been switched. */
  lockVersion: bigint;
  readiness: AutonomousSourcingReadiness;
  pauseReason: AutonomousSourcingPauseReason | null;
  enabledChangedAt: Date | null;
}>;

export type AutonomousSourcingHome = Readonly<{
  policy: AutonomousSourcingPolicy;
  roles: readonly AutonomousSourcingHomeRole[];
  /** True when more Roles qualified than the list holds. */
  truncated: boolean;
}>;

export type SetAutonomousSourcingCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    enabled: boolean;
    expectedLockVersion: bigint;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type SetAutonomousSourcingOutcome =
  | "enabled"
  | "disabled"
  | "unchanged"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "role_inactive"
  | "role_brain_not_approved"
  | "company_brain_missing"
  | "seniority_band_missing"
  | "state_conflict"
  | "idempotency_conflict";

export type SetAutonomousSourcingResult = Readonly<{
  outcome: SetAutonomousSourcingOutcome;
  /** The switch as the database holds it; null when the outcome names no Role state. */
  enabled: boolean | null;
  lockVersion: bigint | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingPort {
  loadAutonomousSourcingHome: (
    actor: AutonomousSourcingActor,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; home: AutonomousSourcingHome }>
    | Readonly<{ outcome: "actor_forbidden" }>
  >;
  /**
   * Switches autonomous sourcing on or off for one Role. Switching on is
   * refused unless the Role is active, its Role Brain is approved and current,
   * the Company has a Company Brain and the Role Brain has a seniority band. A
   * request for the state the Role already has answers `unchanged` and writes
   * nothing. It opens no cycle and writes no outbox row.
   */
  setAutonomousSourcing: (
    command: SetAutonomousSourcingCommand,
  ) => Promise<SetAutonomousSourcingResult>;
}

export async function loadAutonomousSourcingHome(
  port: Pick<AutonomousSourcingPort, "loadAutonomousSourcingHome">,
  actor: AutonomousSourcingActor,
) {
  return port.loadAutonomousSourcingHome(actor);
}

export async function setAutonomousSourcing(
  port: Pick<AutonomousSourcingPort, "setAutonomousSourcing">,
  command: SetAutonomousSourcingCommand,
) {
  return port.setAutonomousSourcing(command);
}
