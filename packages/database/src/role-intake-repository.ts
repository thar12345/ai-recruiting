import type {
  CreateDraftRolePortCommand,
  CreateDraftRolePortResult,
  RoleIntakePort,
} from "@provena/application";
import { normalizeRoleIntake } from "@provena/domain";

export type RoleIntakeQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type RoleIntakeErrorFactory = () => Error;

const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const resultKeys = Object.freeze([
  "companyId",
  "jobDescriptionVersionId",
  "outcome",
  "roleBrainId",
  "roleId",
  "wasReplayed",
] as const);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function isCanonicalCommand(command: CreateDraftRolePortCommand): boolean {
  const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
  const actorMemberId = normalizeUuid(command.actorMemberId);
  const companyId = normalizeUuid(command.companyId);
  const correlationId = normalizeUuid(command.correlationId);
  const idempotencyKey = normalizeUuid(command.idempotencyKey);
  const intake = normalizeRoleIntake(command);
  return (
    actorAuthUserId !== null &&
    actorAuthUserId === command.actorAuthUserId &&
    actorMemberId !== null &&
    actorMemberId === command.actorMemberId &&
    companyId !== null &&
    companyId === command.companyId &&
    correlationId !== null &&
    correlationId === command.correlationId &&
    idempotencyKey !== null &&
    idempotencyKey === command.idempotencyKey &&
    intake.ok &&
    intake.value.title === command.title &&
    intake.value.hiringManagerName === command.hiringManagerName &&
    intake.value.hiringManagerEmail === command.hiringManagerEmail &&
    intake.value.pastedJobDescription === command.pastedJobDescription &&
    intake.value.schedulingUrl === command.schedulingUrl &&
    intake.value.weeklyApprovalTarget === command.weeklyApprovalTarget
  );
}

function mapResult(
  rows: unknown,
  command: CreateDraftRolePortCommand,
): CreateDraftRolePortResult {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], resultKeys)
  ) {
    throw new Error("Invalid Role intake result.");
  }
  const row = rows[0];

  switch (row.outcome) {
    case "created":
    case "replayed": {
      const roleId = readUuid(row.roleId);
      const companyId = readUuid(row.companyId);
      const roleBrainId = readUuid(row.roleBrainId);
      const jobDescriptionVersionId =
        row.jobDescriptionVersionId === null
          ? null
          : readUuid(row.jobDescriptionVersionId);
      if (
        roleId === null ||
        companyId !== command.companyId ||
        roleBrainId === null ||
        (row.jobDescriptionVersionId !== null &&
          jobDescriptionVersionId === null) ||
        (command.pastedJobDescription === null) !==
          (jobDescriptionVersionId === null) ||
        row.wasReplayed !== (row.outcome === "replayed") ||
        new Set([companyId, roleBrainId, roleId]).size !== 3
      ) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({
        outcome: row.outcome,
        role: Object.freeze({
          companyId,
          jobDescriptionVersionId,
          roleBrainId,
          roleId,
        }),
      });
    }
    case "actor_forbidden":
    case "company_inactive":
    case "company_not_found":
    case "idempotency_conflict":
    case "invalid_request":
      if (
        row.roleId !== null ||
        row.companyId !== null ||
        row.roleBrainId !== null ||
        row.jobDescriptionVersionId !== null ||
        row.wasReplayed !== false
      ) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({ outcome: row.outcome });
    default:
      throw new Error("Invalid Role intake result.");
  }
}

export function createRoleIntakeRepository(
  execute: RoleIntakeQueryExecutor,
  createError: RoleIntakeErrorFactory,
): RoleIntakePort {
  return Object.freeze({
    createDraftRole: async (command) => {
      try {
        if (!isCanonicalCommand(command)) {
          throw new Error("Invalid Role intake command.");
        }
        const rows = await execute`
          select
            created.outcome,
            created.role_id as "roleId",
            created.company_id as "companyId",
            created.role_brain_id as "roleBrainId",
            created.job_description_version_id as "jobDescriptionVersionId",
            created.was_replayed as "wasReplayed"
          from private.create_role_draft(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.companyId}::pg_catalog.uuid,
            ${command.title}::pg_catalog.text,
            ${command.hiringManagerName}::pg_catalog.text,
            ${command.hiringManagerEmail}::pg_catalog.text,
            ${command.pastedJobDescription}::pg_catalog.text,
            ${command.schedulingUrl}::pg_catalog.text,
            ${command.weeklyApprovalTarget}::pg_catalog.int2,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) as created
        `;
        return mapResult(rows, command);
      } catch {
        throw createError();
      }
    },
  } satisfies RoleIntakePort);
}
