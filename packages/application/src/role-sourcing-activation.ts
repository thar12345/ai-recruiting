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
  /** PRO-326. Readiness is the named thread's. A null thread reads as a Role
   * with no strategy; an id that is not one of the Role's threads is
   * `thread_not_found`. */
  loadRoleSourcingActivation: (
    actor: RoleSourcingActivationActor,
    roleId: string,
    strategyId: string | null,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; snapshot: RoleSourcingActivationSnapshot }>
    | Readonly<{
        outcome: "actor_forbidden" | "role_not_found" | "thread_not_found";
      }>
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
  strategyId: string | null,
) {
  return port.loadRoleSourcingActivation(actor, roleId, strategyId);
}

export async function activateRoleForSourcing(
  port: RoleSourcingActivationPort,
  command: ActivateRoleForSourcingCommand,
) {
  return port.activateRoleForSourcing(command);
}
