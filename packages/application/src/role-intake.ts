import {
  normalizeRoleIntake,
  type NormalizedRoleIntake,
  type RoleIntakeInput,
  type RoleIntakeValidationError,
} from "@provena/domain";

/** The authenticated pair every protected Role command checks again. */
export type RoleIntakeActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/**
 * The application boundary deliberately accepts unknown scalar values. A
 * Server Action must parse its transport, but this command still refuses a
 * malformed caller before a protected write is attempted.
 */
export type CreateDraftRoleCommand = RoleIntakeInput &
  Readonly<{
    actorAuthUserId: unknown;
    actorMemberId: unknown;
    companyId: unknown;
    correlationId: unknown;
    idempotencyKey: unknown;
  }>;

/** The canonical command a database adapter is allowed to receive. */
export type CreateDraftRolePortCommand = NormalizedRoleIntake &
  RoleIntakeActor &
  Readonly<{
    companyId: string;
    correlationId: string;
    idempotencyKey: string;
  }>;

export type DraftRoleCreation = Readonly<{
  companyId: string;
  jobDescriptionVersionId: string | null;
  roleBrainId: string;
  roleId: string;
}>;

export type CreateDraftRolePortResult =
  | Readonly<{
      outcome: "created" | "replayed";
      role: DraftRoleCreation;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "company_inactive"
        | "company_not_found"
        | "idempotency_conflict"
        | "invalid_request";
    }>;

export interface RoleIntakePort {
  readonly createDraftRole: (
    command: CreateDraftRolePortCommand,
  ) => Promise<CreateDraftRolePortResult>;
}

export type RoleIntakeForbidden = Readonly<{
  code: "role_intake_forbidden";
  kind: "forbidden";
}>;

export type RoleIntakeInvalidRequest = Readonly<{
  code: "role_intake_invalid_request";
  kind: "validation";
}>;

export type RoleIntakeCompanyNotFound = Readonly<{
  code: "role_intake_company_not_found";
  kind: "not_found";
}>;

export type RoleIntakeCompanyInactive = Readonly<{
  code: "role_intake_company_inactive";
  kind: "conflict";
}>;

export type RoleIntakeIdempotencyConflict = Readonly<{
  code: "role_intake_idempotency_conflict";
  kind: "conflict";
}>;

export type CreateDraftRoleError =
  | RoleIntakeCompanyInactive
  | RoleIntakeCompanyNotFound
  | RoleIntakeForbidden
  | RoleIntakeIdempotencyConflict
  | RoleIntakeInvalidRequest
  | RoleIntakeValidationError;

export type CreateDraftRoleResult =
  | Readonly<{
      ok: true;
      outcome: "created" | "replayed";
      role: DraftRoleCreation;
    }>
  | Readonly<{ error: CreateDraftRoleError; ok: false }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const roleIntakeForbidden = Object.freeze({
  code: "role_intake_forbidden",
  kind: "forbidden",
} as const satisfies RoleIntakeForbidden);

const roleIntakeInvalidRequest = Object.freeze({
  code: "role_intake_invalid_request",
  kind: "validation",
} as const satisfies RoleIntakeInvalidRequest);

const roleIntakeCompanyNotFound = Object.freeze({
  code: "role_intake_company_not_found",
  kind: "not_found",
} as const satisfies RoleIntakeCompanyNotFound);

const roleIntakeCompanyInactive = Object.freeze({
  code: "role_intake_company_inactive",
  kind: "conflict",
} as const satisfies RoleIntakeCompanyInactive);

const roleIntakeIdempotencyConflict = Object.freeze({
  code: "role_intake_idempotency_conflict",
  kind: "conflict",
} as const satisfies RoleIntakeIdempotencyConflict);

function isUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

/**
 * Create one Draft for an existing active Company. The protected port owns the
 * transaction, authorization recheck, idempotency claim, and persisted roots;
 * this use case guarantees that it sees only normalized, bounded values.
 */
export async function createDraftRole(
  roles: Pick<RoleIntakePort, "createDraftRole">,
  command: CreateDraftRoleCommand,
): Promise<CreateDraftRoleResult> {
  if (
    typeof command !== "object" ||
    command === null ||
    !isUuid(command.actorAuthUserId) ||
    !isUuid(command.actorMemberId)
  ) {
    return Object.freeze({ error: roleIntakeForbidden, ok: false });
  }

  if (
    !isUuid(command.companyId) ||
    !isUuid(command.correlationId) ||
    !isUuid(command.idempotencyKey)
  ) {
    return Object.freeze({ error: roleIntakeInvalidRequest, ok: false });
  }

  const intake = normalizeRoleIntake(command);
  if (!intake.ok) {
    return Object.freeze({ error: intake.error, ok: false });
  }

  const result = await roles.createDraftRole({
    actorAuthUserId: command.actorAuthUserId.toLowerCase(),
    actorMemberId: command.actorMemberId.toLowerCase(),
    companyId: command.companyId.toLowerCase(),
    correlationId: command.correlationId.toLowerCase(),
    hiringManagerEmail: intake.value.hiringManagerEmail,
    hiringManagerName: intake.value.hiringManagerName,
    idempotencyKey: command.idempotencyKey.toLowerCase(),
    pastedJobDescription: intake.value.pastedJobDescription,
    schedulingUrl: intake.value.schedulingUrl,
    title: intake.value.title,
    weeklyApprovalTarget: intake.value.weeklyApprovalTarget,
  });

  switch (result.outcome) {
    case "created":
    case "replayed":
      return Object.freeze({
        ok: true,
        outcome: result.outcome,
        role: result.role,
      });
    case "actor_forbidden":
      return Object.freeze({ error: roleIntakeForbidden, ok: false });
    case "company_not_found":
      return Object.freeze({ error: roleIntakeCompanyNotFound, ok: false });
    case "company_inactive":
      return Object.freeze({ error: roleIntakeCompanyInactive, ok: false });
    case "idempotency_conflict":
      return Object.freeze({
        error: roleIntakeIdempotencyConflict,
        ok: false,
      });
    case "invalid_request":
      return Object.freeze({ error: roleIntakeInvalidRequest, ok: false });
  }
}
