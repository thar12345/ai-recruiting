import type {
  CompanyDataUsePolicyActor,
  CompanyDataUsePolicyEntry,
  CompanyDataUsePolicyLoadResult,
  CompanyDataUsePolicyPort,
  CompanyDataUsePolicyRecordResult,
  RecordCompanyDataUsePolicyPortCommand,
} from "@provena/application";
import { isDataUseBasisCode, isTrainingUse } from "@provena/domain";

/**
 * Adapts the web-role data-use policy doors to `CompanyDataUsePolicyPort`.
 * Each door checks the Member pair and answers a closed outcome. Every key is
 * checked exactly, so a database revision this adapter was not written for is
 * refused rather than half-read.
 */
export type CompanyDataUsePolicyQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d{0,17})$/u;
const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;
const maximumPolicies = 200;

const loadKeys = [
  "companyLockVersion",
  "currentPolicyId",
  "outcome",
  "policiesJson",
] as const;
const recordKeys = [
  "lockVersion",
  "outcome",
  "policyId",
  "wasReplayed",
] as const;
const policyKeys = [
  "basisCode",
  "documentReference",
  "effectiveFrom",
  "note",
  "policyId",
  "recordedAt",
  "recordedByDisplayName",
  "recordedByMemberId",
  "trainingUse",
] as const;
const loadRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "not_found",
]);
const recordRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "company_inactive",
  "idempotency_conflict",
  "invalid_request",
  "lock_conflict",
  "not_found",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !uuidPattern.test(value)) {
    throw new Error("Invalid data-use policy identifier.");
  }
  return value.toLowerCase();
}

function readLockVersion(value: unknown): string {
  if (typeof value !== "string" || !lockVersionPattern.test(value)) {
    throw new Error("Invalid data-use policy lock version.");
  }
  return value;
}

function readNullableText(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string")
    throw new Error("Invalid data-use policy text.");
  return value;
}

function readInstant(value: unknown): Date {
  if (typeof value !== "string" || !instantPattern.test(value)) {
    throw new Error("Invalid data-use policy instant.");
  }
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    throw new Error("Invalid data-use policy instant.");
  }
  return instant;
}

function readEntry(value: unknown): CompanyDataUsePolicyEntry {
  if (!isRecord(value) || !hasExactKeys(value, policyKeys)) {
    throw new Error("Invalid data-use policy entry.");
  }
  const { basisCode, recordedByDisplayName, trainingUse } = value;
  if (
    !isTrainingUse(trainingUse) ||
    !isDataUseBasisCode(basisCode) ||
    typeof recordedByDisplayName !== "string"
  ) {
    throw new Error("Invalid data-use policy entry.");
  }
  return Object.freeze({
    basisCode,
    documentReference: readNullableText(value.documentReference),
    effectiveFrom: readInstant(value.effectiveFrom),
    note: readNullableText(value.note),
    policyId: readUuid(value.policyId),
    recordedAt: readInstant(value.recordedAt),
    recordedByDisplayName,
    recordedByMemberId: readUuid(value.recordedByMemberId),
    trainingUse,
  });
}

function mapLoad(rows: unknown): CompanyDataUsePolicyLoadResult {
  if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0])) {
    throw new Error("Invalid data-use policy load result.");
  }
  const row = rows[0];
  if (!hasExactKeys(row, loadKeys) || typeof row.outcome !== "string") {
    throw new Error("Invalid data-use policy load result.");
  }
  if (row.outcome !== "loaded") {
    if (
      !loadRefusals.has(row.outcome) ||
      row.companyLockVersion !== null ||
      row.currentPolicyId !== null ||
      row.policiesJson !== null
    ) {
      throw new Error("Invalid data-use policy load refusal.");
    }
    return Object.freeze({
      outcome: row.outcome as "actor_forbidden" | "not_found",
    });
  }
  if (
    !Array.isArray(row.policiesJson) ||
    row.policiesJson.length > maximumPolicies
  ) {
    throw new Error("Invalid data-use policy history.");
  }
  const policies = row.policiesJson.map(readEntry);
  const currentPolicyId =
    row.currentPolicyId === null ? null : readUuid(row.currentPolicyId);
  // The pointer names the policy in force now, which is the first row listed.
  // A mismatch means the history cannot be trusted.
  if (
    (currentPolicyId === null) !== (policies.length === 0) ||
    (currentPolicyId !== null && policies[0]?.policyId !== currentPolicyId)
  ) {
    throw new Error("Invalid data-use policy current pointer.");
  }
  return Object.freeze({
    outcome: "loaded" as const,
    snapshot: Object.freeze({
      companyLockVersion: readLockVersion(row.companyLockVersion),
      currentPolicyId,
      policies: Object.freeze(policies),
    }),
  });
}

function mapRecord(rows: unknown): CompanyDataUsePolicyRecordResult {
  if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0])) {
    throw new Error("Invalid data-use policy record result.");
  }
  const row = rows[0];
  if (!hasExactKeys(row, recordKeys) || typeof row.outcome !== "string") {
    throw new Error("Invalid data-use policy record result.");
  }
  if (row.outcome === "recorded") {
    if (typeof row.wasReplayed !== "boolean") {
      throw new Error("Invalid data-use policy record result.");
    }
    return Object.freeze({
      lockVersion: readLockVersion(row.lockVersion),
      outcome: "recorded" as const,
      policyId: readUuid(row.policyId),
      wasReplayed: row.wasReplayed,
    });
  }
  // A refusal may carry the current lock_version, which the page reloads.
  if (
    !recordRefusals.has(row.outcome) ||
    row.policyId !== null ||
    row.wasReplayed !== false
  ) {
    throw new Error("Invalid data-use policy record refusal.");
  }
  if (row.lockVersion !== null) readLockVersion(row.lockVersion);
  return Object.freeze({
    outcome: row.outcome as Exclude<
      CompanyDataUsePolicyRecordResult["outcome"],
      "recorded"
    >,
  });
}

export function createCompanyDataUsePolicyRepository(
  execute: CompanyDataUsePolicyQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company data-use policy database unavailable."),
): CompanyDataUsePolicyPort {
  return Object.freeze({
    async loadCompanyDataUsePolicies(
      actor: CompanyDataUsePolicyActor,
      companyId: string,
    ): Promise<CompanyDataUsePolicyLoadResult> {
      try {
        const rows = await execute`
          select outcome,
            company_lock_version::text as "companyLockVersion",
            current_policy_id::text as "currentPolicyId",
            policies_json as "policiesJson"
          from private.load_company_data_use_policies(
            ${actor.actorMemberId}::uuid, ${actor.actorAuthUserId}::uuid,
            ${companyId}::uuid)`;
        return mapLoad(rows);
      } catch {
        throw createError();
      }
    },
    async recordCompanyDataUsePolicy(
      command: RecordCompanyDataUsePolicyPortCommand,
    ): Promise<CompanyDataUsePolicyRecordResult> {
      try {
        const rows = await execute`
          select outcome,
            policy_id::text as "policyId",
            lock_version::text as "lockVersion",
            was_replayed as "wasReplayed"
          from private.record_company_data_use_policy(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.companyId}::uuid, ${command.expectedLockVersion}::pg_catalog.int8,
            ${command.trainingUse}::pg_catalog.text, ${command.basisCode}::pg_catalog.text,
            ${command.documentReference}::pg_catalog.text,
            ${command.effectiveFrom.toISOString()}::pg_catalog.timestamptz,
            ${command.note}::pg_catalog.text, ${command.idempotencyKey}::uuid,
            ${command.correlationId}::uuid)`;
        return mapRecord(rows);
      } catch {
        throw createError();
      }
    },
  });
}
