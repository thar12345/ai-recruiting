import type {
  CreateDraftRolePortCommand,
  CreateDraftRolePortResult,
  PreflightDraftRolePortCommand,
  PreflightDraftRolePortResult,
  RoleIntakePort,
} from "@provena/application";
import {
  evaluateManualSuppressionIntent,
  normalizeRoleCompanySelection,
  normalizeRoleIntake,
  type NormalizedRoleCompanySelection,
  type NormalizedRoleJobDescription,
} from "@provena/domain";

export type RoleIntakeQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type RoleIntakeErrorFactory = () => Error;
type RoleIntakeIntentCommand =
  CreateDraftRolePortCommand | PreflightDraftRolePortCommand;

const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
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

function intentJobDescription(
  value: unknown,
): NormalizedRoleJobDescription | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case "none":
      return Object.freeze({ kind: "none" });
    case "pasted_text":
      return typeof value.text === "string"
        ? Object.freeze({ kind: "pasted_text", text: value.text })
        : null;
    case "url":
      return typeof value.sourceUrl === "string"
        ? Object.freeze({ kind: "url", sourceUrl: value.sourceUrl })
        : null;
    default:
      return null;
  }
}

function jobDescriptionMatches(
  left: NormalizedRoleJobDescription,
  right: NormalizedRoleJobDescription,
): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case "none":
      return true;
    case "pasted_text":
      return right.kind === "pasted_text" && left.text === right.text;
    case "url":
      return right.kind === "url" && left.sourceUrl === right.sourceUrl;
  }
}

function isCanonicalSuppressionEntries(input: unknown): boolean {
  if (input === undefined) return true;
  if (!Array.isArray(input) || input.length > 1_000) return false;
  return input.every((entry: unknown) => {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, ["displayName", "identifiers"]) ||
      !Array.isArray(entry.identifiers) ||
      entry.identifiers.length < 1 ||
      entry.identifiers.length > 2
    )
      return false;
    const identifiers: readonly unknown[] = entry.identifiers;
    let email: unknown = null;
    let linkedInUrl: unknown = null;
    for (const identifier of entry.identifiers) {
      if (
        !isRecord(identifier) ||
        !hasExactKeys(identifier, ["kind", "rawValue", "normalizedValue"]) ||
        typeof identifier.rawValue !== "string"
      )
        return false;
      if (identifier.kind === "email" && email === null)
        email = identifier.rawValue;
      else if (identifier.kind === "linkedin_url" && linkedInUrl === null)
        linkedInUrl = identifier.rawValue;
      else return false;
    }
    const normalized = evaluateManualSuppressionIntent({
      displayName: entry.displayName,
      email,
      linkedInUrl,
      reasonNote: null,
    });
    return (
      normalized.ok &&
      normalized.value.displayName === entry.displayName &&
      normalized.value.identifiers.length === entry.identifiers.length &&
      normalized.value.identifiers.every((identifier, index) => {
        const supplied = identifiers[index];
        return (
          isRecord(supplied) &&
          supplied.kind === identifier.kind &&
          supplied.rawValue === identifier.rawValue &&
          supplied.normalizedValue === identifier.normalizedValue
        );
      })
    );
  });
}

function isCanonicalIntentCommand(command: RoleIntakeIntentCommand): boolean {
  const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
  const actorMemberId = normalizeUuid(command.actorMemberId);
  const company = normalizeRoleCompanySelection(command.company);
  const correlationId = normalizeUuid(command.correlationId);
  const idempotencyKey = normalizeUuid(command.idempotencyKey);
  const jobDescription = intentJobDescription(command.jobDescription);
  if (jobDescription === null) return false;

  const intake = normalizeRoleIntake({
    hiringManagerEmail: command.hiringManagerEmail,
    hiringManagerName: command.hiringManagerName,
    jobDescriptionMode: jobDescription.kind === "url" ? "url" : "pasted_text",
    jobDescriptionValue:
      jobDescription.kind === "none"
        ? null
        : jobDescription.kind === "url"
          ? jobDescription.sourceUrl
          : jobDescription.text,
    schedulingUrl: command.schedulingUrl,
    title: command.title,
    weeklyApprovalTarget: command.weeklyApprovalTarget,
  });
  return (
    isCanonicalSuppressionEntries(command.suppressions) &&
    actorAuthUserId !== null &&
    actorAuthUserId === command.actorAuthUserId &&
    actorMemberId !== null &&
    actorMemberId === command.actorMemberId &&
    company.ok &&
    companySelectionMatches(company.value, command.company) &&
    correlationId !== null &&
    correlationId === command.correlationId &&
    idempotencyKey !== null &&
    idempotencyKey === command.idempotencyKey &&
    intake.ok &&
    intake.value.title === command.title &&
    intake.value.hiringManagerName === command.hiringManagerName &&
    intake.value.hiringManagerEmail === command.hiringManagerEmail &&
    jobDescriptionMatches(intake.value.jobDescription, jobDescription) &&
    intake.value.schedulingUrl === command.schedulingUrl &&
    intake.value.weeklyApprovalTarget === command.weeklyApprovalTarget
  );
}

function companySelectionMatches(
  normalized: NormalizedRoleCompanySelection,
  provided: NormalizedRoleCompanySelection,
): boolean {
  if (normalized.kind !== provided.kind) return false;
  return normalized.kind === "existing"
    ? provided.kind === "existing" &&
        normalized.companyId === provided.companyId
    : provided.kind === "new" &&
        normalized.name === provided.name &&
        normalized.primaryDomain === provided.primaryDomain &&
        normalized.trainingUse === provided.trainingUse;
}

function isCanonicalCreateCommand(
  command: CreateDraftRolePortCommand,
): boolean {
  if (!isCanonicalIntentCommand(command)) return false;
  switch (command.jobDescription.kind) {
    case "none":
    case "pasted_text":
      return true;
    case "url":
      return (
        command.jobDescription.extractedText.trim() !== "" &&
        Array.from(command.jobDescription.extractedText).length <= 250_000 &&
        !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(
          command.jobDescription.extractedText,
        ) &&
        checksumPattern.test(command.jobDescription.contentChecksum)
      );
  }
}

function hasExpectedJobDescription(
  command: RoleIntakeIntentCommand,
  jobDescriptionVersionId: string | null,
): boolean {
  return (
    (command.jobDescription.kind === "none") ===
    (jobDescriptionVersionId === null)
  );
}

function readRole(
  row: Readonly<Record<string, unknown>>,
  command: RoleIntakeIntentCommand,
) {
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const roleBrainId = readUuid(row.roleBrainId);
  const jobDescriptionVersionId =
    row.jobDescriptionVersionId === null
      ? null
      : readUuid(row.jobDescriptionVersionId);
  if (
    roleId === null ||
    companyId === null ||
    (command.company.kind === "existing" &&
      companyId !== command.company.companyId) ||
    roleBrainId === null ||
    (row.jobDescriptionVersionId !== null &&
      jobDescriptionVersionId === null) ||
    !hasExpectedJobDescription(command, jobDescriptionVersionId) ||
    new Set([companyId, roleBrainId, roleId]).size !== 3
  ) {
    return null;
  }
  return Object.freeze({
    companyId,
    jobDescriptionVersionId,
    roleBrainId,
    roleId,
  });
}

function oneResultRow(rows: unknown): Readonly<Record<string, unknown>> {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], resultKeys)
  ) {
    throw new Error("Invalid Role intake result.");
  }
  return rows[0];
}

function isEmptyFailureRow(row: Readonly<Record<string, unknown>>): boolean {
  return (
    row.roleId === null &&
    row.companyId === null &&
    row.roleBrainId === null &&
    row.jobDescriptionVersionId === null &&
    row.wasReplayed === false
  );
}

function mapCreateResult(
  rows: unknown,
  command: CreateDraftRolePortCommand,
): CreateDraftRolePortResult {
  const row = oneResultRow(rows);
  switch (row.outcome) {
    case "created":
    case "replayed": {
      const role = readRole(row, command);
      if (role === null || row.wasReplayed !== (row.outcome === "replayed")) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({ outcome: row.outcome, role });
    }
    case "actor_forbidden":
    case "company_already_exists":
    case "company_inactive":
    case "company_not_found":
    case "idempotency_conflict":
    case "invalid_request":
      if (!isEmptyFailureRow(row)) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({ outcome: row.outcome });
    default:
      throw new Error("Invalid Role intake result.");
  }
}

function mapPreflightResult(
  rows: unknown,
  command: PreflightDraftRolePortCommand,
): PreflightDraftRolePortResult {
  const row = oneResultRow(rows);
  switch (row.outcome) {
    case "ready":
      if (!isEmptyFailureRow(row)) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({ outcome: "ready" });
    case "replayed": {
      const role = readRole(row, command);
      if (role === null || row.wasReplayed !== true) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({ outcome: "replayed", role });
    }
    case "actor_forbidden":
    case "company_already_exists":
    case "company_inactive":
    case "company_not_found":
    case "idempotency_conflict":
    case "invalid_request":
      if (!isEmptyFailureRow(row)) {
        throw new Error("Invalid Role intake result.");
      }
      return Object.freeze({ outcome: row.outcome });
    default:
      throw new Error("Invalid Role intake result.");
  }
}

function intentValues(
  command: RoleIntakeIntentCommand,
): readonly [string, string | null] {
  switch (command.jobDescription.kind) {
    case "none":
      return ["none", null];
    case "pasted_text":
      return ["pasted_text", command.jobDescription.text];
    case "url":
      return ["url", command.jobDescription.sourceUrl];
  }
}

function preparedValues(
  command: CreateDraftRolePortCommand,
): readonly [string, string | null, string | null, string | null] {
  const [kind, value] = intentValues(command);
  return command.jobDescription.kind === "url"
    ? [
        kind,
        value,
        command.jobDescription.extractedText,
        command.jobDescription.contentChecksum,
      ]
    : [kind, value, null, null];
}

function companyValues(
  company: NormalizedRoleCompanySelection,
): readonly [
  string,
  string | null,
  string | null,
  string | null,
  string | null,
] {
  return company.kind === "existing"
    ? ["existing", company.companyId, null, null, null]
    : ["new", null, company.name, company.primaryDomain, company.trainingUse];
}

export function createRoleIntakeRepository(
  execute: RoleIntakeQueryExecutor,
  createError: RoleIntakeErrorFactory,
): RoleIntakePort {
  return Object.freeze({
    createDraftRole: async (command) => {
      try {
        if (!isCanonicalCreateCommand(command)) {
          throw new Error("Invalid Role intake command.");
        }
        const [kind, value, extractedText, contentChecksum] =
          preparedValues(command);
        const [
          companyKind,
          companyId,
          companyName,
          companyPrimaryDomain,
          companyTrainingUse,
        ] = companyValues(command.company);
        const rows = await execute`
          select
            created.outcome,
            created.role_id as "roleId",
            created.company_id as "companyId",
            created.role_brain_id as "roleBrainId",
            created.job_description_version_id as "jobDescriptionVersionId",
            created.was_replayed as "wasReplayed"
          from private.create_role_draft_with_company_and_suppressions(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${companyKind}::pg_catalog.text,
            ${companyId}::pg_catalog.uuid,
            ${companyName}::pg_catalog.text,
            ${companyPrimaryDomain}::pg_catalog.text,
            ${companyTrainingUse}::pg_catalog.text,
            ${command.title}::pg_catalog.text,
            ${command.hiringManagerName}::pg_catalog.text,
            ${command.hiringManagerEmail}::pg_catalog.text,
            ${kind}::pg_catalog.text,
            ${value}::pg_catalog.text,
            ${extractedText}::pg_catalog.text,
            ${contentChecksum}::pg_catalog.text,
            ${command.schedulingUrl}::pg_catalog.text,
            ${command.weeklyApprovalTarget}::pg_catalog.int2,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid,
            ${JSON.stringify(command.suppressions ?? [])}::pg_catalog.jsonb
          ) as created
        `;
        return mapCreateResult(rows, command);
      } catch {
        throw createError();
      }
    },
    preflightDraftRole: async (command) => {
      try {
        if (!isCanonicalIntentCommand(command)) {
          throw new Error("Invalid Role intake preflight command.");
        }
        const [kind, value] = intentValues(command);
        const [
          companyKind,
          companyId,
          companyName,
          companyPrimaryDomain,
          companyTrainingUse,
        ] = companyValues(command.company);
        const rows = await execute`
          select
            preflight.outcome,
            preflight.role_id as "roleId",
            preflight.company_id as "companyId",
            preflight.role_brain_id as "roleBrainId",
            preflight.job_description_version_id as "jobDescriptionVersionId",
            preflight.was_replayed as "wasReplayed"
          from private.preflight_create_role_draft_with_company_suppressions(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${companyKind}::pg_catalog.text,
            ${companyId}::pg_catalog.uuid,
            ${companyName}::pg_catalog.text,
            ${companyPrimaryDomain}::pg_catalog.text,
            ${companyTrainingUse}::pg_catalog.text,
            ${command.title}::pg_catalog.text,
            ${command.hiringManagerName}::pg_catalog.text,
            ${command.hiringManagerEmail}::pg_catalog.text,
            ${kind}::pg_catalog.text,
            ${value}::pg_catalog.text,
            ${command.schedulingUrl}::pg_catalog.text,
            ${command.weeklyApprovalTarget}::pg_catalog.int2,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid,
            ${JSON.stringify(command.suppressions ?? [])}::pg_catalog.jsonb
          ) as preflight
        `;
        return mapPreflightResult(rows, command);
      } catch {
        throw createError();
      }
    },
  } satisfies RoleIntakePort);
}
