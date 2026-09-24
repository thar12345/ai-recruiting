/** The reviewed, stored operands for activating one draft Role. */
export type RoleSourcingActivationSnapshot = Readonly<{
  roleId: string;
  roleStatus: "draft" | "active" | "paused" | "archived";
  roleLockVersion: bigint;
  timeZone: string | null;
  companyId: string;
  roleBrainVersionId: string | null;
  companyBrainVersionId: string | null;
  strategyId: string | null;
  strategyVersionId: string | null;
  strategyLockVersion: bigint | null;
  readiness:
    | "ready"
    | "active"
    | "role_inactive"
    | "company_inactive"
    | "role_brain_not_approved"
    | "strategy_not_approved"
    | "strategy_empty";
}>;

export type RoleSourcingActivationActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type ActivateRoleForSourcingCommand = RoleSourcingActivationActor &
  Readonly<{
    roleId: string;
    expectedRoleLockVersion: bigint;
    /** The IANA time zone the Member confirmed; activation stores it. */
    reviewedTimeZone: string;
    expectedCompanyId: string;
    expectedRoleBrainVersionId: string;
    expectedCompanyBrainVersionId: string | null;
    expectedStrategyId: string;
    expectedStrategyVersionId: string;
    expectedStrategyLockVersion: bigint;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type ActivateRoleForSourcingOutcome =
  | "activated"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "conflict"
  | "role_inactive"
  | "company_inactive"
  | "time_zone_missing"
  | "role_brain_not_approved"
  | "strategy_not_approved"
  | "strategy_empty";

export interface RoleSourcingActivationPort {
  loadRoleSourcingActivation: (
    actor: RoleSourcingActivationActor,
    roleId: string,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; snapshot: RoleSourcingActivationSnapshot }>
    | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>
  >;
  activateRoleForSourcing: (command: ActivateRoleForSourcingCommand) => Promise<
    Readonly<{
      outcome: ActivateRoleForSourcingOutcome;
      roleId: string | null;
      roleLockVersion: bigint | null;
      activatedAt: Date | null;
    }>
  >;
}

export async function loadRoleSourcingActivation(
  port: RoleSourcingActivationPort,
  actor: RoleSourcingActivationActor,
  roleId: string,
) {
  return port.loadRoleSourcingActivation(actor, roleId);
}

export async function activateRoleForSourcing(
  port: RoleSourcingActivationPort,
  command: ActivateRoleForSourcingCommand,
) {
  return port.activateRoleForSourcing(command);
}
