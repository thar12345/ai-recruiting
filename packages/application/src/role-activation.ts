/** What activating one draft Role needs, as the database reads it now. */
export type RoleActivationSnapshot = Readonly<{
  roleId: string;
  roleStatus: "draft" | "active" | "paused" | "archived";
  roleLockVersion: bigint;
  /** The zone the Role stores; a draft Role may have none. */
  timeZone: string | null;
  companyId: string;
  roleBrainVersionId: string | null;
  readiness:
    | "ready"
    | "company_inactive"
    | "not_draft"
    | "role_brain_not_approved"
    | "time_zone_missing";
}>;

export type RoleActivationActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type ActivateRoleCommand = RoleActivationActor &
  Readonly<{
    roleId: string;
    expectedRoleLockVersion: bigint;
    /** The IANA time zone the Member confirmed; activation stores it. */
    reviewedTimeZone: string;
    expectedRoleBrainVersionId: string;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type ActivateRoleOutcome =
  | "activated"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "conflict"
  | "role_inactive"
  | "company_inactive"
  | "time_zone_missing"
  | "role_brain_not_approved";

export interface RoleActivationPort {
  loadRoleActivation: (
    actor: RoleActivationActor,
    roleId: string,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; snapshot: RoleActivationSnapshot }>
    | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>
  >;
  /**
   * Moves a draft Role to active. It needs no sourcing strategy, writes no
   * outbox row, campaign or run, and answers a repeat of a finished
   * activation `replayed` before it checks the Role as it is now.
   */
  activateRole: (command: ActivateRoleCommand) => Promise<
    Readonly<{
      outcome: ActivateRoleOutcome;
      roleId: string | null;
      roleLockVersion: bigint | null;
      activatedAt: Date | null;
    }>
  >;
}

export async function loadRoleActivation(
  port: Pick<RoleActivationPort, "loadRoleActivation">,
  actor: RoleActivationActor,
  roleId: string,
) {
  return port.loadRoleActivation(actor, roleId);
}

export async function activateRole(
  port: Pick<RoleActivationPort, "activateRole">,
  command: ActivateRoleCommand,
) {
  return port.activateRole(command);
}
