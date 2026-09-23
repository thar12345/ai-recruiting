import type {
  ClaimSourcingRunPortResult,
  CompleteSourcingRunPortResult,
  LoadSourcingRunResultsPagePortResult,
  PersistSourcingRunChunkPortResult,
  RequestSourcingRunCommand,
  RequestSourcingRunPortResult,
  RequestSourcingRunRescoreCommand,
  RequestSourcingRunRescorePortResult,
  SourcingRunClaim,
  SourcingRunFailFunctionCode,
  SourcingRunPort,
  SourcingRunResultRow,
  SourcingRunResultsPageCommand,
  SourcingRunResultsPageRunSummary,
  SourcingRunScoredRow,
  SourcingSignalScores,
} from "@provena/application";

/**
 * Adapts the guarded sourcing-run doors in `private` to the application
 * port, following `sourcing-chat-turn-repository.ts`.
 */

export type SourcingRunQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const expected = [...keys].sort();
  for (const row of value) {
    if (
      !isRecord(row) ||
      Object.keys(row).length !== expected.length ||
      Object.keys(row)
        .sort()
        .some((key, index) => key !== expected[index])
    ) {
      return null;
    }
  }
  return value as Record<string, unknown>[];
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readNullableUuid(value: unknown): string | null | undefined {
  if (value === null) return null;
  return readUuid(value) ?? undefined;
}

function readTimestamp(value: unknown): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Invalid sourcing run timestamp.");
  }
  return value;
}

const requestKeys = [
  "companyId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "runId",
  "runNumber",
  "wasReplayed",
] as const;

const requestRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "conflict",
  "invalid_request",
  "not_approved",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "run_active",
]);

function mapRequest(value: unknown): RequestSourcingRunPortResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run request result.");
  }
  const row = rows[0]!;
  // A reused idempotency key against a changed request (a stale double
  // submission) has no dedicated application outcome: it reads as an
  // ordinary conflict, which the same "mint a fresh key and retry" recovery
  // already covers.
  if (row.outcome === "idempotency_conflict") {
    return Object.freeze({ outcome: "conflict" as const });
  }
  if (typeof row.outcome === "string" && requestRefusals.has(row.outcome)) {
    return Object.freeze({
      outcome: row.outcome as Exclude<
        RequestSourcingRunPortResult["outcome"],
        "created" | "replayed"
      >,
    });
  }
  const runId = readUuid(row.runId);
  const jobId = readUuid(row.jobId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const outboxEventId = readNullableUuid(row.outboxEventId);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    runId === null ||
    jobId === null ||
    roleId === null ||
    companyId === null ||
    outboxEventId === undefined ||
    (row.outcome === "created" && outboxEventId === null) ||
    typeof row.runNumber !== "number" ||
    !Number.isSafeInteger(row.runNumber) ||
    typeof row.wasReplayed !== "boolean" ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid sourcing run request result.");
  }
  return Object.freeze({
    companyId,
    jobId,
    outboxEventId,
    outcome: row.outcome,
    roleId,
    runId,
    runNumber: row.runNumber,
    wasReplayed: row.wasReplayed,
  });
}

function mapRescore(value: unknown): RequestSourcingRunRescorePortResult {
  const rows = exactRows(value, [
    "outcome",
    "runId",
    "jobId",
    "wasReplayed",
    "outboxEventId",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing rescore result.");
  }
  const row = rows[0]!;
  const allowed = [
    "created",
    "replayed",
    "already_complete",
    "completed",
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "role_inactive",
    "run_not_found",
    "run_active",
    "source_unavailable",
    "not_repairable",
    "conflict",
  ] as const;
  if (
    typeof row.outcome !== "string" ||
    !allowed.includes(row.outcome as (typeof allowed)[number]) ||
    typeof row.wasReplayed !== "boolean"
  )
    throw new Error("Invalid sourcing rescore result.");
  const runId = readNullableUuid(row.runId);
  const jobId = readNullableUuid(row.jobId);
  const outboxEventId = readNullableUuid(row.outboxEventId);
  if (
    runId === undefined ||
    jobId === undefined ||
    outboxEventId === undefined
  ) {
    throw new Error("Invalid sourcing rescore result.");
  }
  return Object.freeze({
    outcome: row.outcome as RequestSourcingRunRescorePortResult["outcome"],
    runId,
    jobId,
    wasReplayed: row.wasReplayed,
    outboxEventId,
  });
}

const claimKeys = [
  "claimToken",
  "companyId",
  "jobId",
  "leaseExpiresAt",
  "outcome",
  "requestedBatchSize",
  "roleId",
  "runId",
  "specJson",
] as const;

const claimSettledOutcomes: ReadonlySet<string> = new Set([
  "abandoned",
  "already_settled",
  "busy",
  "not_found",
  "rate_limited",
  "role_inactive",
]);

function mapClaim(value: unknown): ClaimSourcingRunPortResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run claim result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome === "string" &&
    claimSettledOutcomes.has(row.outcome)
  ) {
    return Object.freeze({
      outcome: row.outcome as ClaimSourcingRunPortResult["outcome"] &
        (
          | "abandoned"
          | "already_settled"
          | "busy"
          | "not_found"
          | "rate_limited"
          | "role_inactive"
        ),
    });
  }
  if (row.outcome !== "claimed") {
    throw new Error("Invalid sourcing run claim result.");
  }
  const jobId = readUuid(row.jobId);
  const runId = readUuid(row.runId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const claimToken = readUuid(row.claimToken);
  if (
    jobId === null ||
    runId === null ||
    roleId === null ||
    companyId === null ||
    claimToken === null ||
    typeof row.requestedBatchSize !== "number" ||
    !isRecord(row.specJson) ||
    row.specJson === null
  ) {
    throw new Error("Invalid sourcing run claim result.");
  }
  const claim: SourcingRunClaim = Object.freeze({
    claimToken,
    companyId,
    jobId,
    requestedBatchSize:
      row.requestedBatchSize as SourcingRunClaim["requestedBatchSize"],
    roleId,
    runId,
    specJson: row.specJson,
  });
  return Object.freeze({ claim, outcome: "claimed" as const });
}

function mapOutcomeOnly<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const rows = exactRows(value, ["outcome"]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run command result.");
  }
  const outcome = rows[0]!.outcome;
  if (
    typeof outcome !== "string" ||
    !(allowed as readonly string[]).includes(outcome)
  ) {
    throw new Error("Invalid sourcing run command result.");
  }
  return outcome as T;
}

const chunkKeys = [
  "identityConflictCount",
  "outcome",
  "persistedCount",
] as const;

function mapChunk(value: unknown): PersistSourcingRunChunkPortResult {
  const rows = exactRows(value, chunkKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run chunk result.");
  }
  const row = rows[0]!;
  if (row.outcome === "lease_expired" || row.outcome === "stale") {
    return Object.freeze({
      identityConflictCount: 0,
      outcome: row.outcome,
      persistedCount: 0,
    });
  }
  if (
    row.outcome !== "persisted" ||
    typeof row.persistedCount !== "number" ||
    typeof row.identityConflictCount !== "number"
  ) {
    throw new Error("Invalid sourcing run chunk result.");
  }
  return Object.freeze({
    identityConflictCount: row.identityConflictCount,
    outcome: "persisted" as const,
    persistedCount: row.persistedCount,
  });
}

const completeKeys = ["netNewCount", "outcome", "runId"] as const;

function mapComplete(value: unknown): CompleteSourcingRunPortResult {
  const rows = exactRows(value, completeKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "stale" ||
    row.outcome === "lease_expired" ||
    row.outcome === "role_inactive"
  ) {
    return Object.freeze({
      netNewCount: null,
      outcome: row.outcome,
      runId: null,
    });
  }
  if (
    row.outcome !== "completed" &&
    row.outcome !== "evaluating" &&
    row.outcome !== "replayed"
  ) {
    throw new Error("Invalid sourcing run completion result.");
  }
  const runId = readUuid(row.runId);
  if (runId === null || typeof row.netNewCount !== "number") {
    throw new Error("Invalid sourcing run completion result.");
  }
  return Object.freeze({
    netNewCount: row.netNewCount,
    outcome: row.outcome,
    runId,
  });
}

const resultsPageKeys = [
  "eligibleCount",
  "scoredCount",
  "missingCount",
  "latestEvaluationJobId",
  "failureCode",
  "hasNext",
  "hasPrevious",
  "judgementCriteriaCount",
  "netNewCount",
  "outcome",
  "requestedBatchSize",
  "returnedCount",
  "rowJson",
  "runCompletedAt",
  "runCreatedAt",
  "runId",
  "runNumber",
  "runStatus",
] as const;

const eligibilities: ReadonlySet<string> = new Set([
  "eligible",
  "suppressed",
  "recent_contact",
  "duplicate",
  "error",
]);

/**
 * A shallow structural check, not a full re-validation: the database package
 * may not import `@provena/contracts` (see `docs/TYPESCRIPT_ARCHITECTURE.md`
 * on package boundaries), and `signal_scores_json` is a `security definer`
 * function's own JSON output the application layer already produced and
 * validated once, through `sourcingSignalScoresSchema`, before it was ever
 * persisted -- this only proves the shape survived the round trip.
 */
function readSignalScores(value: unknown): SourcingSignalScores {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.criteria) ||
    typeof value.judgementPending !== "number" ||
    !isRecord(value.facts) ||
    !isRecord(value.facts.tenure) ||
    !isRecord(value.facts.trajectory)
  ) {
    throw new Error("Invalid sourcing run signal scores.");
  }
  return value as unknown as SourcingSignalScores;
}

function readResultRow(value: unknown): SourcingRunResultRow {
  if (
    !isRecord(value) ||
    typeof value.fullName !== "string" ||
    typeof value.providerRank !== "number" ||
    typeof value.matchRank !== "number" ||
    typeof value.eligibility !== "string" ||
    !eligibilities.has(value.eligibility)
  ) {
    throw new Error("Invalid sourcing run result row.");
  }
  const candidacyId = readNullableUuid(value.candidacyId ?? null);
  if (candidacyId === undefined) {
    throw new Error("Invalid sourcing run result row.");
  }
  if (value.matchScore !== null && typeof value.matchScore !== "number") {
    throw new Error("Invalid sourcing run result row.");
  }
  if (value.tier !== null && typeof value.tier !== "number") {
    throw new Error("Invalid sourcing run result row.");
  }
  if (value.rankingReason !== null && typeof value.rankingReason !== "string") {
    throw new Error("Invalid sourcing run result row.");
  }
  if (typeof value.fullyScored !== "boolean") {
    throw new Error("Invalid sourcing run result row.");
  }
  const signalScores = readSignalScores(value.signalScores);
  return Object.freeze({
    candidacyId,
    currentCompanyName:
      typeof value.currentCompanyName === "string"
        ? value.currentCompanyName
        : null,
    currentTitle:
      typeof value.currentTitle === "string" ? value.currentTitle : null,
    eligibility: value.eligibility as SourcingRunResultRow["eligibility"],
    fullName: value.fullName,
    fullyScored: value.fullyScored,
    headline: typeof value.headline === "string" ? value.headline : null,
    linkedinUrl:
      typeof value.linkedinUrl === "string" ? value.linkedinUrl : null,
    matchRank: value.matchRank,
    matchScore: value.matchScore,
    providerRank: value.providerRank,
    rankingReason:
      typeof value.rankingReason === "string" ? value.rankingReason : null,
    signalScores,
    tier: typeof value.tier === "number" ? value.tier : null,
  });
}

function mapResultsPage(value: unknown): LoadSourcingRunResultsPagePortResult {
  const rows = exactRows(value, resultsPageKeys);
  if (rows === null || rows.length === 0) {
    throw new Error("Invalid sourcing run results page result.");
  }
  const first = rows[0]!;
  if (
    first.outcome === "actor_forbidden" ||
    first.outcome === "role_not_found"
  ) {
    return Object.freeze({ outcome: first.outcome });
  }
  if (first.outcome === "no_completed_run") {
    return Object.freeze({ outcome: "no_completed_run" as const });
  }
  if (first.outcome !== "loaded") {
    throw new Error("Invalid sourcing run results page result.");
  }
  const runId = readUuid(first.runId);
  const runCreatedAt = readTimestamp(first.runCreatedAt);
  const latestEvaluationJobId = readNullableUuid(first.latestEvaluationJobId);
  if (
    runId === null ||
    typeof first.runNumber !== "number" ||
    typeof first.runStatus !== "string" ||
    typeof first.requestedBatchSize !== "number" ||
    typeof first.returnedCount !== "number" ||
    typeof first.netNewCount !== "number" ||
    typeof first.judgementCriteriaCount !== "number" ||
    !Number.isSafeInteger(first.eligibleCount) ||
    !Number.isSafeInteger(first.scoredCount) ||
    !Number.isSafeInteger(first.missingCount) ||
    latestEvaluationJobId === undefined ||
    typeof first.hasPrevious !== "boolean" ||
    typeof first.hasNext !== "boolean" ||
    runCreatedAt === null
  ) {
    throw new Error("Invalid sourcing run results page result.");
  }
  const run: SourcingRunResultsPageRunSummary = Object.freeze({
    batchSize: first.requestedBatchSize,
    completedAt: readTimestamp(first.runCompletedAt),
    createdAt: runCreatedAt,
    failureCode:
      typeof first.failureCode === "string" ? first.failureCode : null,
    eligibleCount: first.eligibleCount as number,
    scoredCount: first.scoredCount as number,
    missingCount: first.missingCount as number,
    evaluationJobId: latestEvaluationJobId,
    id: runId,
    judgementCriteriaCount: first.judgementCriteriaCount,
    netNewCount: first.netNewCount,
    returnedCount: first.returnedCount,
    runNumber: first.runNumber,
    status: first.runStatus,
  });
  const resultRows: SourcingRunResultRow[] = [];
  for (const row of rows) {
    if (
      row.outcome !== "loaded" ||
      row.runId !== first.runId ||
      row.hasPrevious !== first.hasPrevious ||
      row.hasNext !== first.hasNext
    ) {
      throw new Error("Invalid sourcing run results page result.");
    }
    if (row.rowJson === null) continue;
    resultRows.push(readResultRow(row.rowJson));
  }
  return Object.freeze({
    hasNext: first.hasNext,
    hasPrevious: first.hasPrevious,
    outcome: "loaded" as const,
    rows: Object.freeze(resultRows),
    run,
  });
}

function serializeRows(rows: readonly SourcingRunScoredRow[]): string {
  return JSON.stringify(rows);
}

export function createSourcingRunRepository(
  execute: SourcingRunQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing run database unavailable."),
): SourcingRunPort {
  return Object.freeze({
    async requestSourcingRunRescore(command: RequestSourcingRunRescoreCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.runId,
          command.idempotencyKey,
          command.correlationId,
        ].map(normalizeUuid);
        const expectedJobId =
          command.expectedEvaluationJobId === null
            ? null
            : normalizeUuid(command.expectedEvaluationJobId);
        if (
          identifiers.some((value) => value === null) ||
          (command.expectedEvaluationJobId !== null && expectedJobId === null)
        ) {
          return Object.freeze({
            outcome: "invalid_request" as const,
            runId: null,
            jobId: null,
            wasReplayed: false,
            outboxEventId: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", job_id as "jobId",
            was_replayed as "wasReplayed", outbox_event_id as "outboxEventId"
          from private.request_sourcing_run_rescore(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${expectedJobId}::pg_catalog.uuid,
            ${identifiers[4]}::pg_catalog.uuid,
            ${identifiers[5]}::pg_catalog.uuid)
        `;
        return mapRescore(rows);
      } catch {
        throw createError();
      }
    },
    async requestSourcingRun(command: RequestSourcingRunCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.versionId,
          command.correlationId,
        ].map(normalizeUuid);
        if (
          identifiers.some((value) => value === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > 200
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, run_id as "runId", job_id as "jobId",
            run_number as "runNumber", role_id as "roleId",
            company_id as "companyId", was_replayed as "wasReplayed",
            outbox_event_id as "outboxEventId"
          from private.request_sourcing_run(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${command.versionLockVersion}::pg_catalog.int8,
            ${command.batchSize}::pg_catalog.int4,
            ${
              command.providerQuery === null ||
              command.providerQuery === undefined
                ? null
                : JSON.stringify(command.providerQuery)
            }::pg_catalog.jsonb,
            ${command.idempotencyKey}::pg_catalog.text,
            ${identifiers[4]}::pg_catalog.uuid
          )
        `;
        return mapRequest(rows);
      } catch {
        throw createError();
      }
    },
    async claimSourcingRun(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", run_id as "runId",
            role_id as "roleId", company_id as "companyId",
            requested_batch_size as "requestedBatchSize",
            spec_json as "specJson", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt"
          from private.claim_sourcing_run(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async persistSourcingRunChunk(command: {
      claimToken: string;
      jobId: string;
      rows: readonly SourcingRunScoredRow[];
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          command.rows.length === 0 ||
          command.rows.length > 100
        ) {
          return Object.freeze({
            identityConflictCount: 0,
            outcome: "stale" as const,
            persistedCount: 0,
          });
        }
        const rows = await execute`
          select outcome, persisted_count as "persistedCount",
            identity_conflict_count as "identityConflictCount"
          from private.persist_sourcing_run_chunk(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${serializeRows(command.rows)}::pg_catalog.jsonb
          )
        `;
        return mapChunk(rows);
      } catch {
        throw createError();
      }
    },
    async completeSourcingRun(command: {
      claimToken: string;
      creditsUsedMilli: number | null;
      jobId: string;
      quarantinedCount: number;
      returnedCount: number;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          !Number.isSafeInteger(command.returnedCount) ||
          command.returnedCount < 0 ||
          !Number.isSafeInteger(command.quarantinedCount) ||
          command.quarantinedCount < 0
        ) {
          return Object.freeze({
            netNewCount: null,
            outcome: "stale" as const,
            runId: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", net_new_count as "netNewCount"
          from private.complete_sourcing_run(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.returnedCount}::pg_catalog.int4,
            ${command.quarantinedCount}::pg_catalog.int4,
            ${command.creditsUsedMilli}::pg_catalog.int8
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },
    async failSourcingRun(command: {
      claimToken: string;
      creditsUsedMilli: number | null;
      errorCode: SourcingRunFailFunctionCode;
      jobId: string;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (jobId === null || claimToken === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.fail_sourcing_run(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.creditsUsedMilli}::pg_catalog.int8
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, [
            "failed",
            "lease_expired",
            "not_found",
            "replayed",
            "stale",
          ]),
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterSourcingRun(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_sourcing_run(${canonicalJobId}::pg_catalog.uuid)
        `;
        const parsed = exactRows(rows, ["leaseExpiresAt", "outcome"]);
        if (parsed === null || parsed.length !== 1) {
          throw new Error("Invalid sourcing run dead-letter result.");
        }
        const row = parsed[0]!;
        if (row.outcome === "busy") {
          const leaseExpiresAt = readTimestamp(row.leaseExpiresAt);
          if (!(leaseExpiresAt instanceof Date)) {
            throw new Error("Invalid sourcing run dead-letter result.");
          }
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: leaseExpiresAt.toISOString(),
          });
        }
        if (
          row.outcome !== "dead_lettered" &&
          row.outcome !== "not_found" &&
          row.outcome !== "replayed"
        ) {
          throw new Error("Invalid sourcing run dead-letter result.");
        }
        return Object.freeze({ outcome: row.outcome });
      } catch {
        throw createError();
      }
    },
    async loadSourcingRunResultsPage(command: SourcingRunResultsPageCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          ...(typeof command.runId === "string" ? [command.runId] : []),
        ].map(normalizeUuid);
        if (
          identifiers.some((value) => value === null) ||
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 50 ||
          (command.afterRank !== null && command.beforeRank !== null)
        ) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        if (typeof command.runId === "string") {
          const scopedRows = await execute`
            select outcome, run_json as "runJson", row_json as "rowJson",
              has_previous as "hasPrevious", has_next as "hasNext"
            from private.load_sourcing_run_results_for_run_page(
              ${identifiers[0]}::pg_catalog.uuid,
              ${identifiers[1]}::pg_catalog.uuid,
              ${identifiers[2]}::pg_catalog.uuid,
              ${identifiers[3]}::pg_catalog.uuid,
              ${command.afterRank}::pg_catalog.int4,
              ${command.beforeRank}::pg_catalog.int4,
              ${command.limit}::pg_catalog.int4
            )`;
          if (
            !Array.isArray(scopedRows) ||
            scopedRows.length === 0 ||
            !isRecord(scopedRows[0])
          )
            throw new Error();
          const first = scopedRows[0];
          if (first.outcome === "actor_forbidden")
            return Object.freeze({ outcome: "actor_forbidden" as const });
          if (first.outcome === "run_not_found")
            return Object.freeze({ outcome: "run_not_found" as const });
          if (
            first.outcome !== "loaded" ||
            !isRecord(first.runJson) ||
            typeof first.hasPrevious !== "boolean" ||
            typeof first.hasNext !== "boolean"
          )
            throw new Error();
          const run = first.runJson;
          const runId = readUuid(run.id);
          const createdAt = new Date(String(run.createdAt));
          const completedAt =
            run.completedAt === null ? null : new Date(String(run.completedAt));
          const evaluationJobId = readNullableUuid(run.evaluationJobId);
          if (
            runId === null ||
            runId !== identifiers[3] ||
            !Number.isSafeInteger(run.runNumber) ||
            typeof run.status !== "string" ||
            !Number.isSafeInteger(run.batchSize) ||
            !Number.isSafeInteger(run.returnedCount) ||
            !Number.isSafeInteger(run.netNewCount) ||
            !Number.isSafeInteger(run.judgementCriteriaCount) ||
            !Number.isSafeInteger(run.eligibleCount) ||
            !Number.isSafeInteger(run.scoredCount) ||
            !Number.isSafeInteger(run.missingCount) ||
            evaluationJobId === undefined ||
            Number.isNaN(createdAt.getTime()) ||
            (completedAt !== null && Number.isNaN(completedAt.getTime()))
          )
            throw new Error();
          const resultRows: SourcingRunResultRow[] = [];
          for (const raw of scopedRows) {
            if (
              !isRecord(raw) ||
              raw.outcome !== "loaded" ||
              !isRecord(raw.runJson) ||
              raw.runJson.id !== run.id ||
              raw.hasPrevious !== first.hasPrevious ||
              raw.hasNext !== first.hasNext
            )
              throw new Error();
            if (raw.rowJson !== null)
              resultRows.push(readResultRow(raw.rowJson));
          }
          return Object.freeze({
            outcome: "loaded" as const,
            hasPrevious: first.hasPrevious,
            hasNext: first.hasNext,
            run: Object.freeze({
              id: runId,
              runNumber: run.runNumber as number,
              status: run.status,
              batchSize: run.batchSize as number,
              returnedCount: run.returnedCount as number,
              netNewCount: run.netNewCount as number,
              judgementCriteriaCount: run.judgementCriteriaCount as number,
              eligibleCount: run.eligibleCount as number,
              scoredCount: run.scoredCount as number,
              missingCount: run.missingCount as number,
              evaluationJobId,
              failureCode:
                typeof run.failureCode === "string" ? run.failureCode : null,
              createdAt,
              completedAt,
            }),
            rows: Object.freeze(resultRows),
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", run_number as "runNumber",
            run_status as "runStatus",
            requested_batch_size as "requestedBatchSize",
            returned_count as "returnedCount",
            net_new_count as "netNewCount", failure_code as "failureCode",
            run_created_at as "runCreatedAt",
            run_completed_at as "runCompletedAt",
            judgement_criteria_count as "judgementCriteriaCount",
            eligible_count as "eligibleCount",
            scored_count as "scoredCount",
            missing_count as "missingCount",
            latest_evaluation_job_id as "latestEvaluationJobId",
            row_json as "rowJson",
            has_previous as "hasPrevious", has_next as "hasNext"
          from private.load_sourcing_run_results_page(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${command.afterRank}::pg_catalog.int4,
            ${command.beforeRank}::pg_catalog.int4,
            ${command.limit}::pg_catalog.int4
          )
        `;
        return mapResultsPage(rows);
      } catch {
        throw createError();
      }
    },
  });
}
