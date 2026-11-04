import {
  linkedInImportRowErrorCodes,
  linkedInImportRowOutcomes,
  sourcingChecklistBands,
  type ClaimLinkedInImportRowPortResult,
  type CompleteLinkedInImportPortResult,
  type LinkedInImportDeadLetterCode,
  type LinkedInImportReadPort,
  type LinkedInImportRequestPort,
  type LinkedInImportRowView,
  type LinkedInImportRunPort,
  type LinkedInImportStatusView,
  type LinkedInImportView,
  type RequestLinkedInImportPortResult,
  type SettleLinkedInImportRowCommand,
  type SettleLinkedInImportRowPortResult,
} from "@provena/application";

type LinkedInImportRowErrorCode = NonNullable<
  LinkedInImportRowView["errorCode"]
>;
type LinkedInImportRowOutcome = LinkedInImportRowView["outcome"];
type SourcingChecklistBand = NonNullable<LinkedInImportRowView["band"]>;

/**
 * Adapts the LinkedIn import doors to the application ports. The web runtime
 * calls the request and read doors; the worker calls the claim, settle,
 * complete and dead-letter doors. Every key a door returns is checked
 * exactly, so a database revision this adapter was not written for is
 * refused rather than half-read.
 */
export type LinkedInImportQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

const requestOutcomes: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "checklist_required",
  "conflict",
  "idempotency_conflict",
  "import_active",
  "invalid_request",
  "not_approved",
  "role_brain_not_approved",
  "role_inactive",
  "role_locked",
  "role_not_found",
  "thread_archived",
  "thread_not_found",
]);
const requestKeys = [
  "companyId",
  "importId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "runId",
  "runNumber",
  "wasReplayed",
] as const;

const claimKeys = [
  "claimToken",
  "companyId",
  "importRowId",
  "jobId",
  "leaseExpiresAt",
  "linkedinUrl",
  "nextEligibleAt",
  "outcome",
  "poolAsOfDate",
  "remainingCreditMilli",
  "roleId",
  "rowOrdinal",
  "runId",
  "specJson",
] as const;
const claimSimpleOutcomes: ReadonlySet<string> = new Set([
  "already_settled",
  "ambiguous",
  "duplicate",
  "not_found",
  "role_inactive",
  "row_settled",
  "suppressed",
]);

const settleOutcomes: ReadonlySet<string> = new Set([
  "lease_expired",
  "replayed",
  "settled",
  "stale",
]);
const completeOutcomes: ReadonlySet<string> = new Set([
  "completed",
  "evaluating",
  "lease_expired",
  "replayed",
  "role_inactive",
  "rows_unsettled",
  "stale",
]);

const importKeys = [
  "completedAt",
  "createdAt",
  "failedRowCount",
  "importId",
  "importedByName",
  "rowCount",
  "rows",
  "runId",
  "runNumber",
  "runStatus",
  "status",
  "strategyId",
  "succeededRowCount",
] as const;
const importKeysByThread = [...importKeys, "failureCode"] as const;
const importRowKeys = [
  "band",
  "candidacyId",
  "candidacyState",
  "eligibility",
  "errorCode",
  "exclusionReason",
  "fullName",
  "headline",
  "linkedinUrl",
  "outcome",
  "resultId",
  "reviewDisposition",
  "rowNumber",
  "status",
] as const;
const statusKeys = [
  "importId",
  "outcome",
  "rowCount",
  "runId",
  "runStatus",
  "settledRowCount",
] as const;

const rowOutcomes: ReadonlySet<string> = new Set(linkedInImportRowOutcomes);
const rowErrorCodes: ReadonlySet<string> = new Set(linkedInImportRowErrorCodes);
const bands: ReadonlySet<string> = new Set(sourcingChecklistBands);
const maximumImports = 10;
const maximumRows = 50;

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

function singleRow(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!Array.isArray(value) || value.length !== 1) {
    throw new Error("Invalid LinkedIn import result.");
  }
  const row: unknown = value[0];
  if (!isRecord(row) || !hasExactKeys(row, keys)) {
    throw new Error("Invalid LinkedIn import result.");
  }
  return row;
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid LinkedIn import identifier.");
  }
  return value;
}

function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

function readText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Invalid LinkedIn import text.");
  }
  return value;
}

function readNullableText(value: unknown): string | null {
  return value === null ? null : readText(value);
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid LinkedIn import count.");
  }
  return value;
}

function readPositive(value: unknown): number {
  const count = readCount(value);
  if (count < 1) throw new Error("Invalid LinkedIn import count.");
  return count;
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("Invalid LinkedIn import flag.");
  }
  return value;
}

function readIsoTimestamp(value: unknown): string {
  const parsed =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  if (parsed === null || Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid LinkedIn import timestamp.");
  }
  return parsed.toISOString();
}

function readNullableIsoTimestamp(value: unknown): string | null {
  return value === null ? null : readIsoTimestamp(value);
}

function readImportRow(value: unknown): LinkedInImportRowView {
  if (!isRecord(value) || !hasExactKeys(value, importRowKeys)) {
    throw new Error("Invalid LinkedIn import row.");
  }
  const outcome = value.outcome;
  if (typeof outcome !== "string" || !rowOutcomes.has(outcome)) {
    throw new Error("Invalid LinkedIn import row outcome.");
  }
  const errorCode = value.errorCode;
  if (
    errorCode !== null &&
    (typeof errorCode !== "string" || !rowErrorCodes.has(errorCode))
  ) {
    throw new Error("Invalid LinkedIn import row error code.");
  }
  const band = value.band;
  if (band !== null && (typeof band !== "string" || !bands.has(band))) {
    throw new Error("Invalid LinkedIn import row band.");
  }
  return Object.freeze({
    band: band as SourcingChecklistBand | null,
    candidacyId: readNullableUuid(value.candidacyId),
    candidacyState: readNullableText(value.candidacyState),
    eligibility: readNullableText(value.eligibility),
    errorCode: errorCode as LinkedInImportRowErrorCode | null,
    exclusionReason: readNullableText(value.exclusionReason),
    fullName: readNullableText(value.fullName),
    headline: readNullableText(value.headline),
    linkedinUrl: readText(value.linkedinUrl),
    outcome: outcome as LinkedInImportRowOutcome,
    resultId: readNullableUuid(value.resultId),
    reviewDisposition: readNullableText(value.reviewDisposition),
    rowNumber: readPositive(value.rowNumber),
  });
}

function readImport(value: unknown, byThread: boolean): LinkedInImportView {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, byThread ? importKeysByThread : importKeys)
  ) {
    throw new Error("Invalid LinkedIn import.");
  }
  const rows = value.rows;
  if (!Array.isArray(rows) || rows.length > maximumRows) {
    throw new Error("Invalid LinkedIn import rows.");
  }
  return Object.freeze({
    completedAt: readNullableIsoTimestamp(value.completedAt),
    createdAt: readIsoTimestamp(value.createdAt),
    failedRowCount: readCount(value.failedRowCount),
    failureCode: byThread ? readNullableText(value.failureCode) : null,
    importId: readUuid(value.importId),
    importedByName: readNullableText(value.importedByName),
    rowCount: readCount(value.rowCount),
    rows: Object.freeze(rows.map(readImportRow)),
    runId: readUuid(value.runId),
    runNumber: readPositive(value.runNumber),
    runStatus: readText(value.runStatus),
    status: readText(value.status),
    strategyId: readUuid(value.strategyId),
    succeededRowCount: readCount(value.succeededRowCount),
  });
}

function readStatus(
  row: Record<string, unknown>,
): LinkedInImportStatusView | null {
  if (row.importId === null) {
    if (
      row.runId !== null ||
      row.runStatus !== null ||
      row.rowCount !== null ||
      row.settledRowCount !== null
    ) {
      throw new Error(
        "LinkedIn import status names a field without an import.",
      );
    }
    return null;
  }
  return Object.freeze({
    importId: readUuid(row.importId),
    rowCount: readCount(row.rowCount),
    runId: readUuid(row.runId),
    runStatus: readText(row.runStatus),
    settledRowCount: readCount(row.settledRowCount),
  });
}

function readClaim(rows: unknown): ClaimLinkedInImportRowPortResult {
  const row = singleRow(rows, claimKeys);
  const outcome = row.outcome;
  if (typeof outcome !== "string") {
    throw new Error("Invalid LinkedIn import claim.");
  }
  if (claimSimpleOutcomes.has(outcome)) {
    return Object.freeze({
      outcome: outcome as Extract<
        ClaimLinkedInImportRowPortResult,
        { outcome: "ambiguous" }
      >["outcome"],
    });
  }
  if (outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: readIsoTimestamp(row.nextEligibleAt),
      outcome: "waiting" as const,
    });
  }
  if (outcome === "stop") {
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      jobId: readUuid(row.jobId),
      outcome: "stop" as const,
      runId: readUuid(row.runId),
    });
  }
  if (outcome === "row") {
    const poolAsOfDate = row.poolAsOfDate;
    if (
      poolAsOfDate !== null &&
      (typeof poolAsOfDate !== "string" || !datePattern.test(poolAsOfDate))
    ) {
      throw new Error("Invalid LinkedIn import claim date.");
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      companyId: readUuid(row.companyId),
      importRowId: readUuid(row.importRowId),
      jobId: readUuid(row.jobId),
      linkedinUrl: readText(row.linkedinUrl),
      outcome: "row" as const,
      poolAsOfDate,
      remainingCreditMilli: readCount(row.remainingCreditMilli),
      roleId: readUuid(row.roleId),
      rowOrdinal: readPositive(row.rowOrdinal),
      runId: readUuid(row.runId),
      specJson: row.specJson,
    });
  }
  throw new Error("Invalid LinkedIn import claim outcome.");
}

export function createLinkedInImportRepository(
  execute: LinkedInImportQueryExecutor,
  createError: () => Error,
): LinkedInImportRequestPort &
  LinkedInImportReadPort &
  Omit<LinkedInImportRunPort, "persistSourcingRunChunk"> {
  return {
    async requestLinkedInImport(command) {
      try {
        const actorMemberId = normalizeUuid(command.actorMemberId);
        const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
        const roleId = normalizeUuid(command.roleId);
        const strategyId = normalizeUuid(command.strategyId);
        const versionId = normalizeUuid(command.versionId);
        const correlationId = normalizeUuid(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          versionId === null ||
          correlationId === null
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, import_id as "importId", run_id as "runId",
            job_id as "jobId", run_number as "runNumber", role_id as "roleId",
            company_id as "companyId", was_replayed as "wasReplayed",
            outbox_event_id as "outboxEventId"
          from private.request_linkedin_import(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid,
            ${versionId}::pg_catalog.uuid,
            ${command.versionLockVersion}::pg_catalog.int8,
            ${[...command.urls]}::pg_catalog.text[],
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          )
        `;
        const row = singleRow(rows, requestKeys);
        const outcome = row.outcome;
        if (outcome === "created" || outcome === "replayed") {
          return Object.freeze({
            companyId: readUuid(row.companyId),
            importId: readUuid(row.importId),
            jobId: readUuid(row.jobId),
            outboxEventId: readNullableUuid(row.outboxEventId),
            outcome,
            roleId: readUuid(row.roleId),
            runId: readUuid(row.runId),
            runNumber: readPositive(row.runNumber),
            wasReplayed: readBoolean(row.wasReplayed),
          }) satisfies RequestLinkedInImportPortResult;
        }
        if (typeof outcome !== "string" || !requestOutcomes.has(outcome)) {
          throw new Error("Invalid LinkedIn import request outcome.");
        }
        return Object.freeze({
          outcome: outcome as Exclude<
            RequestLinkedInImportPortResult["outcome"],
            "created" | "replayed"
          >,
        });
      } catch {
        throw createError();
      }
    },

    async loadLinkedInImports(command) {
      try {
        const actorMemberId = normalizeUuid(command.actorMemberId);
        const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
        const roleId = normalizeUuid(command.roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        const rows = await execute`
          select outcome, imports_json as "importsJson"
          from private.load_linkedin_imports(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          )
        `;
        const row = singleRow(rows, ["importsJson", "outcome"]);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") {
          throw new Error("Invalid LinkedIn imports outcome.");
        }
        const imports = row.importsJson;
        if (!Array.isArray(imports) || imports.length > maximumImports) {
          throw new Error("Invalid LinkedIn imports list.");
        }
        return Object.freeze({
          imports: Object.freeze(
            imports.map((entry) => readImport(entry, false)),
          ),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },

    async loadLinkedInImportsByThread(command) {
      try {
        const actorMemberId = normalizeUuid(command.actorMemberId);
        const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
        const roleId = normalizeUuid(command.roleId);
        const strategyId = normalizeUuid(command.strategyId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        if (strategyId === null) {
          return Object.freeze({ outcome: "thread_not_found" as const });
        }
        const rows = await execute`
          select outcome, imports_json as "importsJson"
          from private.load_linkedin_imports_v2(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid
          )
        `;
        const row = singleRow(rows, ["importsJson", "outcome"]);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found" ||
          row.outcome === "thread_not_found"
        ) {
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") {
          throw new Error("Invalid LinkedIn imports outcome.");
        }
        const imports = row.importsJson;
        if (!Array.isArray(imports) || imports.length > maximumImports) {
          throw new Error("Invalid LinkedIn imports list.");
        }
        return Object.freeze({
          imports: Object.freeze(
            imports.map((entry) => readImport(entry, true)),
          ),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },

    async loadLinkedInImportStatus(command) {
      try {
        const actorMemberId = normalizeUuid(command.actorMemberId);
        const actorAuthUserId = normalizeUuid(command.actorAuthUserId);
        const roleId = normalizeUuid(command.roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        const rows = await execute`
          select outcome, import_id as "importId", run_id as "runId",
            run_status as "runStatus", row_count as "rowCount",
            settled_row_count as "settledRowCount"
          from private.load_linkedin_import_status(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          )
        `;
        const row = singleRow(rows, statusKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") {
          throw new Error("Invalid LinkedIn import status outcome.");
        }
        return Object.freeze({
          active: readStatus(row),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },

    async claimLinkedInImportRow(jobId: string, rowOrdinal: number) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (
          canonicalJobId === null ||
          !Number.isSafeInteger(rowOrdinal) ||
          rowOrdinal < 1
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", run_id as "runId",
            role_id as "roleId", company_id as "companyId",
            import_row_id as "importRowId", row_ordinal as "rowOrdinal",
            linkedin_url as "linkedinUrl", spec_json as "specJson",
            claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt",
            next_eligible_at as "nextEligibleAt",
            pool_as_of_date::pg_catalog.text as "poolAsOfDate",
            remaining_credit_milli as "remainingCreditMilli"
          from private.claim_linkedin_import_row(
            ${canonicalJobId}::pg_catalog.uuid,
            ${rowOrdinal}::pg_catalog.int4
          )
        `;
        return readClaim(rows);
      } catch {
        throw createError();
      }
    },

    async settleLinkedInImportRow(command: SettleLinkedInImportRowCommand) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const importRowId = normalizeUuid(command.importRowId);
        if (jobId === null || claimToken === null || importRowId === null) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome from private.settle_linkedin_import_row(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${importRowId}::pg_catalog.uuid, ${command.outcome}::pg_catalog.text,
            ${command.errorCode}::pg_catalog.text,
            ${command.creditsUsedMilli}::pg_catalog.int8,
            ${command.companyCreditsUsedMilli}::pg_catalog.int8
          )
        `;
        const row = singleRow(rows, ["outcome"]);
        if (
          typeof row.outcome !== "string" ||
          !settleOutcomes.has(row.outcome)
        ) {
          throw new Error("Invalid LinkedIn import settlement outcome.");
        }
        return Object.freeze({
          outcome: row.outcome as SettleLinkedInImportRowPortResult["outcome"],
        });
      } catch {
        throw createError();
      }
    },

    async completeLinkedInImport(command: {
      claimToken: string;
      jobId: string;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (jobId === null || claimToken === null) {
          return Object.freeze({
            netNewCount: null,
            outcome: "stale" as const,
            runId: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", net_new_count as "netNewCount"
          from private.complete_linkedin_import(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid
          )
        `;
        const row = singleRow(rows, ["netNewCount", "outcome", "runId"]);
        if (
          typeof row.outcome !== "string" ||
          !completeOutcomes.has(row.outcome)
        ) {
          throw new Error("Invalid LinkedIn import completion outcome.");
        }
        return Object.freeze({
          netNewCount:
            row.netNewCount === null ? null : readCount(row.netNewCount),
          outcome: row.outcome as CompleteLinkedInImportPortResult["outcome"],
          runId: readNullableUuid(row.runId),
        });
      } catch {
        throw createError();
      }
    },

    async deadLetterLinkedInImport(
      jobId: string,
      failureCode: LinkedInImportDeadLetterCode = "workflow_retries_exhausted",
    ) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_linkedin_import(
            ${canonicalJobId}::pg_catalog.uuid, ${failureCode}::pg_catalog.text
          )
        `;
        const row = singleRow(rows, ["leaseExpiresAt", "outcome"]);
        if (row.outcome === "busy") {
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: readIsoTimestamp(row.leaseExpiresAt),
          });
        }
        if (
          row.outcome !== "dead_lettered" &&
          row.outcome !== "not_found" &&
          row.outcome !== "replayed"
        ) {
          throw new Error("Invalid LinkedIn import dead-letter outcome.");
        }
        return Object.freeze({ outcome: row.outcome });
      } catch {
        throw createError();
      }
    },
  };
}
