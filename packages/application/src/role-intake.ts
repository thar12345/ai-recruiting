import {
  prepareRoleIntakeSuppressions,
  type PreparedRoleSuppression,
} from "./role-intake-suppression.ts";
import {
  normalizeRoleCompanySelection,
  normalizeRoleIntake,
  type NormalizedRoleCompanySelection,
  type NormalizedRoleIntake,
  type NormalizedRoleJobDescription,
  type RoleCompanySelectionValidationError,
  type RoleIntakeInput,
  type RoleIntakeValidationError,
} from "@provena/domain";

import {
  publicJobDescriptionResolutionFailure,
  resolvePublicJobDescription,
  type PublicJobDescriptionResolutionError,
  type PublicJobDescriptionResolverPort,
} from "./job-descriptions/public-job-description-resolver.ts";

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
    company: unknown;
    suppressions?: unknown;
    correlationId: unknown;
    idempotencyKey: unknown;
  }>;

type RoleIntakePortCommandBase = Omit<NormalizedRoleIntake, "jobDescription"> &
  RoleIntakeActor &
  Readonly<{
    company: NormalizedRoleCompanySelection;
    suppressions?: readonly PreparedRoleSuppression[];
    correlationId: string;
    idempotencyKey: string;
  }>;

/** Stable user intent inspected before any optional URL network request. */
export type PreflightDraftRolePortCommand = RoleIntakePortCommandBase &
  Readonly<{ jobDescription: NormalizedRoleJobDescription }>;

export type PreparedRoleJobDescription =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "pasted_text"; text: string }>
  | Readonly<{
      contentChecksum: string;
      extractedText: string;
      kind: "url";
      sourceUrl: string;
    }>;

/** The canonical, server-prepared command a database adapter may persist. */
export type CreateDraftRolePortCommand = RoleIntakePortCommandBase &
  Readonly<{ jobDescription: PreparedRoleJobDescription }>;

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
        | "company_already_exists"
        | "company_inactive"
        | "company_not_found"
        | "idempotency_conflict"
        | "invalid_request";
    }>;

export type PreflightDraftRolePortResult =
  | Readonly<{ outcome: "ready" }>
  | Readonly<{ outcome: "replayed"; role: DraftRoleCreation }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "company_already_exists"
        | "company_inactive"
        | "company_not_found"
        | "idempotency_conflict"
        | "invalid_request";
    }>;

export interface RoleIntakePort {
  readonly createDraftRole: (
    command: CreateDraftRolePortCommand,
  ) => Promise<CreateDraftRolePortResult>;
  readonly preflightDraftRole: (
    command: PreflightDraftRolePortCommand,
  ) => Promise<PreflightDraftRolePortResult>;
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

export type RoleIntakeCompanyAlreadyExists = Readonly<{
  code: "role_intake_company_already_exists";
  kind: "conflict";
}>;

export type RoleIntakeIdempotencyConflict = Readonly<{
  code: "role_intake_idempotency_conflict";
  kind: "conflict";
}>;

export type CreateDraftRoleError =
  | RoleCompanySelectionValidationError
  | RoleIntakeCompanyAlreadyExists
  | RoleIntakeCompanyInactive
  | RoleIntakeCompanyNotFound
  | RoleIntakeForbidden
  | RoleIntakeIdempotencyConflict
  | RoleIntakeInvalidRequest
  | PublicJobDescriptionResolutionError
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

const roleIntakeCompanyAlreadyExists = Object.freeze({
  code: "role_intake_company_already_exists",
  kind: "conflict",
} as const satisfies RoleIntakeCompanyAlreadyExists);

const roleIntakeIdempotencyConflict = Object.freeze({
  code: "role_intake_idempotency_conflict",
  kind: "conflict",
} as const satisfies RoleIntakeIdempotencyConflict);

function isUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

function portFailure(
  outcome:
    | "actor_forbidden"
    | "company_already_exists"
    | "company_inactive"
    | "company_not_found"
    | "idempotency_conflict"
    | "invalid_request",
): CreateDraftRoleError {
  switch (outcome) {
    case "actor_forbidden":
      return roleIntakeForbidden;
    case "company_not_found":
      return roleIntakeCompanyNotFound;
    case "company_already_exists":
      return roleIntakeCompanyAlreadyExists;
    case "company_inactive":
      return roleIntakeCompanyInactive;
    case "idempotency_conflict":
      return roleIntakeIdempotencyConflict;
    case "invalid_request":
      return roleIntakeInvalidRequest;
  }
}

function isPreparedResolvedText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    Array.from(value).length <= 250_000 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)
  );
}

function isContentChecksum(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

/**
 * Create one Draft for an existing or inline-created Company. The protected port
 * owns the transaction, authorization recheck, idempotency claim, and persisted
 * roots; this use case guarantees that it sees only normalized, bounded values.
 */
export async function createDraftRole(
  roles: RoleIntakePort,
  jobDescriptions: PublicJobDescriptionResolverPort,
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

  if (!isUuid(command.correlationId) || !isUuid(command.idempotencyKey)) {
    return Object.freeze({ error: roleIntakeInvalidRequest, ok: false });
  }

  const intake = normalizeRoleIntake(command);
  if (!intake.ok) {
    return Object.freeze({ error: intake.error, ok: false });
  }

  const company = normalizeRoleCompanySelection(command.company);
  if (!company.ok) {
    return Object.freeze({ error: company.error, ok: false });
  }

  const suppressions = prepareRoleIntakeSuppressions(command.suppressions);
  if (suppressions === null)
    return Object.freeze({ error: roleIntakeInvalidRequest, ok: false });

  const preflightCommand = Object.freeze({
    suppressions,
    actorAuthUserId: command.actorAuthUserId.toLowerCase(),
    actorMemberId: command.actorMemberId.toLowerCase(),
    company: company.value,
    correlationId: command.correlationId.toLowerCase(),
    hiringManagerEmail: intake.value.hiringManagerEmail,
    hiringManagerName: intake.value.hiringManagerName,
    idempotencyKey: command.idempotencyKey.toLowerCase(),
    jobDescription: intake.value.jobDescription,
    schedulingUrl: intake.value.schedulingUrl,
    title: intake.value.title,
    weeklyApprovalTarget: intake.value.weeklyApprovalTarget,
  } satisfies PreflightDraftRolePortCommand);

  const preflight = await roles.preflightDraftRole(preflightCommand);
  if (preflight.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      outcome: "replayed",
      role: preflight.role,
    });
  }
  if (preflight.outcome !== "ready") {
    return Object.freeze({
      error: portFailure(preflight.outcome),
      ok: false,
    });
  }

  let jobDescription: PreparedRoleJobDescription;
  switch (intake.value.jobDescription.kind) {
    case "none":
      jobDescription = Object.freeze({ kind: "none" });
      break;
    case "pasted_text":
      jobDescription = Object.freeze({
        kind: "pasted_text",
        text: intake.value.jobDescription.text,
      });
      break;
    case "url": {
      const resolution = await resolvePublicJobDescription(jobDescriptions, {
        correlationId: preflightCommand.correlationId,
        sourceUrl: intake.value.jobDescription.sourceUrl,
      });
      if (!resolution.ok) {
        const failure = publicJobDescriptionResolutionFailure(
          resolution.error.code,
          preflightCommand.correlationId,
        );
        if (failure.ok) throw new Error("Invalid resolver failure.");
        return Object.freeze({ error: failure.error, ok: false });
      }
      if (
        !isPreparedResolvedText(resolution.value.text) ||
        !isContentChecksum(resolution.value.contentChecksum)
      ) {
        const failure = publicJobDescriptionResolutionFailure(
          "extraction_failed",
          preflightCommand.correlationId,
        );
        if (failure.ok) throw new Error("Invalid resolver failure.");
        return Object.freeze({ error: failure.error, ok: false });
      }
      jobDescription = Object.freeze({
        contentChecksum: resolution.value.contentChecksum,
        extractedText: resolution.value.text,
        kind: "url",
        sourceUrl: intake.value.jobDescription.sourceUrl,
      });
      break;
    }
  }

  const result = await roles.createDraftRole(
    Object.freeze({
      ...preflightCommand,
      jobDescription,
    }),
  );

  switch (result.outcome) {
    case "created":
    case "replayed":
      return Object.freeze({
        ok: true,
        outcome: result.outcome,
        role: result.role,
      });
    case "actor_forbidden":
    case "company_already_exists":
    case "company_not_found":
    case "company_inactive":
    case "idempotency_conflict":
    case "invalid_request":
      return Object.freeze({ error: portFailure(result.outcome), ok: false });
  }
}
