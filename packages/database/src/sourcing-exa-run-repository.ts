/**
 * PRO-481. The worker and web doors an Exa sourcing run uses beyond the Crust
 * ones the deployed build calls: the run request with a source and a dollar
 * budget, the page claim that hands out a query variant, the persist door that
 * binds a provider connection, the settlement that records dollar cost, and the
 * Exa admission gate. Every reader checks the exact keys it was written for, so
 * a database revision this adapter was not written for is refused rather than
 * half-read. Kept apart from `SourcingRunPort` until the scan pipeline moves
 * onto these doors.
 */
export type SourcingExaRunQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const poolAsOfDatePattern = /^\d{4}-\d{2}-\d{2}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(
  value: unknown,
  keys: readonly string[],
): readonly Record<string, unknown>[] | null {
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
  return value as readonly Record<string, unknown>[];
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readNullableUuid(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid identifier.");
  }
  return value;
}

function readCount(value: unknown): number {
  if (typeof value === "bigint") value = Number(value);
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid count.");
  }
  return value;
}

function readNullableCount(value: unknown): number | null {
  return value === null ? null : readCount(value);
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Invalid timestamp.");
  }
  return value;
}

export const exaSourcingRunRequestOutcomes = Object.freeze([
  "actor_forbidden",
  "conflict",
  "continuation_unavailable",
  "created",
  "idempotency_conflict",
  "invalid_request",
  "not_approved",
  "plan_missing",
  "pool_changed",
  "replayed",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "run_active",
  "thread_archived",
  "thread_not_found",
  "thread_required",
] as const);

export type ExaSourcingRunRequestOutcome =
  (typeof exaSourcingRunRequestOutcomes)[number];

export type RequestExaSourcingRunCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  batchSize: 100;
  correlationId: string;
  /** Micro-dollars, 100000 to 10000000; the door's default (2500000) when
   * omitted. */
  costCapMicroUsd?: number | null;
  idempotencyKey: string;
  poolAsOfDateUtc: string;
  /** Optional ceiling of 1 to 25; the door bounds it by the plan's length. */
  queryVariantCap?: number | null;
  requestedMatchCount: 25 | 50 | 100 | 200;
  roleId: string;
  strategyId: string;
  versionId: string;
  versionLockVersion: number;
}>;

export type RequestExaSourcingRunResult =
  | Readonly<{
      companyId: string;
      jobId: string;
      outboxEventId: string | null;
      outcome: "created" | "replayed";
      roleId: string;
      runId: string;
      runNumber: number;
      wasReplayed: boolean;
    }>
  | Readonly<{
      blockingStrategyId: string | null;
      outcome: Exclude<ExaSourcingRunRequestOutcome, "created" | "replayed">;
    }>;

const requestKeys = [
  "blockingStrategyId",
  "companyId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "runId",
  "runNumber",
  "wasReplayed",
] as const;

export const exaSourcingPageClaimOutcomes = Object.freeze([
  "already_persisted",
  "already_settled",
  "ambiguous",
  "not_found",
  "page",
  "role_inactive",
  "stop",
  "waiting",
] as const);

export type ExaSourcingPageClaim =
  | Readonly<{
      claimToken: string;
      companyId: string;
      jobId: string;
      leaseExpiresAt: Date;
      outcome: "page";
      pageId: string;
      pageOrdinal: number;
      /** Micro-dollars left under the run's cap; null for a Crust run. */
      remainingCostMicroUsd: number | null;
      /** Credits left for a Crust run; null for an Exa run. */
      remainingCreditMilli: number | null;
      roleId: string;
      runId: string;
      specJson: Readonly<Record<string, unknown>>;
      /** The query variant this page issues; null for a Crust run. */
      variant: Readonly<{ index: number; query: unknown }> | null;
    }>
  | Readonly<{
      claimToken: string;
      jobId: string;
      leaseExpiresAt: Date;
      outcome: "stop";
      runId: string;
      stopReason:
        "credit_cap" | "page_cap" | "pool_exhausted" | "target_reached";
    }>
  | Readonly<{ nextEligibleAt: Date; outcome: "waiting" }>
  | Readonly<{
      outcome: Exclude<
        (typeof exaSourcingPageClaimOutcomes)[number],
        "page" | "stop" | "waiting"
      >;
    }>;

const claimKeys = [
  "claimToken",
  "companyId",
  "jobId",
  "leaseExpiresAt",
  "nextEligibleAt",
  "outcome",
  "pageId",
  "pageOrdinal",
  "queryVariant",
  "remainingCostMicroUsd",
  "remainingCreditMilli",
  "roleId",
  "runId",
  "specJson",
  "stopReason",
  "variantIndex",
] as const;

const stopReasons: ReadonlySet<unknown> = new Set([
  "credit_cap",
  "page_cap",
  "pool_exhausted",
  "target_reached",
]);

export type PersistExaSourcingRunChunkResult = Readonly<{
  identityConflictCount: number | null;
  outcome: "connection_unavailable" | "lease_expired" | "persisted" | "stale";
  persistedCount: number | null;
  runDuplicateCount: number | null;
  /** Rows dropped because the Company suppresses their LinkedIn URL, before
   * any person, snapshot or result row was written. */
  suppressedBeforeStorageCount: number | null;
}>;

export type SettleExaSourcingRunPageCommand = Readonly<{
  claimToken: string;
  /** Micro-dollars the page cost; null when the provider reported none. */
  costMicroUsd: number | null;
  cursorOut: string | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported" | null;
  failureCode: string | null;
  jobId: string;
  outcome: "ambiguous" | "failed" | "persisted";
  pageId: string;
  poolTotalCount: number | null;
  requirementPassCounts: readonly Readonly<{
    id: string;
    passedCount: number;
  }>[];
  returnedCount: number | null;
  suppressedBeforeStorageCount: number;
}>;

export type SettleExaSourcingRunPageResult = Readonly<{
  hiddenCount: number | null;
  matchCount: number | null;
  nearMissCount: number | null;
  outcome:
    | "ambiguous"
    | "failed"
    | "lease_expired"
    | "persisted"
    | "replayed"
    | "stale";
  scannedCount: number | null;
}>;

export type ExaAdmissionResult =
  | Readonly<{ nextEligibleAt: Date; outcome: "admitted" }>
  | Readonly<{ nextEligibleAt: Date; outcome: "waiting" }>
  | Readonly<{ outcome: "locked" | "unavailable" }>;

export interface SourcingExaRunStore {
  readonly admitExaRequest: (
    command: Readonly<{
      admissionId: string;
      consume: boolean;
      endpoint: "company_search" | "search";
      queriesPerSecond: number;
    }>,
  ) => Promise<ExaAdmissionResult>;
  readonly claimExaSourcingRunPage: (
    jobId: string,
    pageOrdinal: number,
  ) => Promise<ExaSourcingPageClaim>;
  readonly ensureGlobalProviderConnectionId: (
    provider: "crust" | "exa",
  ) => Promise<string | null>;
  readonly persistExaSourcingRunChunk: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      providerConnectionId: string;
      rows: readonly Readonly<Record<string, unknown>>[];
    }>,
  ) => Promise<PersistExaSourcingRunChunkResult>;
  readonly recordExaRateCooldown: (
    command: Readonly<{ admissionId: string; retryAfterMs: number }>,
  ) => Promise<void>;
  readonly requestExaSourcingRun: (
    command: RequestExaSourcingRunCommand,
  ) => Promise<RequestExaSourcingRunResult>;
  readonly settleExaSourcingRunPage: (
    command: SettleExaSourcingRunPageCommand,
  ) => Promise<SettleExaSourcingRunPageResult>;
}

function mapRequest(value: unknown): RequestExaSourcingRunResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run request result.");
  }
  const row = rows[0]!;
  const outcome = row.outcome;
  if (
    typeof outcome !== "string" ||
    !(exaSourcingRunRequestOutcomes as readonly string[]).includes(outcome)
  ) {
    throw new Error("Invalid sourcing run request result.");
  }
  if (outcome === "created" || outcome === "replayed") {
    const runId = readNullableUuid(row.runId);
    const jobId = readNullableUuid(row.jobId);
    const roleId = readNullableUuid(row.roleId);
    const companyId = readNullableUuid(row.companyId);
    if (
      runId === null ||
      jobId === null ||
      roleId === null ||
      companyId === null ||
      typeof row.wasReplayed !== "boolean" ||
      row.wasReplayed !== (outcome === "replayed")
    ) {
      throw new Error("Invalid sourcing run request result.");
    }
    return Object.freeze({
      companyId,
      jobId,
      outboxEventId: readNullableUuid(row.outboxEventId),
      outcome,
      roleId,
      runId,
      runNumber: readCount(row.runNumber),
      wasReplayed: row.wasReplayed,
    });
  }
  return Object.freeze({
    blockingStrategyId: readNullableUuid(row.blockingStrategyId),
    outcome: outcome as Exclude<
      ExaSourcingRunRequestOutcome,
      "created" | "replayed"
    >,
  });
}

function mapClaim(value: unknown): ExaSourcingPageClaim {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing page claim result.");
  }
  const row = rows[0]!;
  const outcome = row.outcome;
  if (
    typeof outcome !== "string" ||
    !(exaSourcingPageClaimOutcomes as readonly string[]).includes(outcome)
  ) {
    throw new Error("Invalid sourcing page claim result.");
  }
  if (outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: readDate(row.nextEligibleAt),
      outcome,
    });
  }
  if (outcome === "stop") {
    const jobId = readNullableUuid(row.jobId);
    const runId = readNullableUuid(row.runId);
    const claimToken = readNullableUuid(row.claimToken);
    if (
      jobId === null ||
      runId === null ||
      claimToken === null ||
      !stopReasons.has(row.stopReason)
    ) {
      throw new Error("Invalid sourcing page claim result.");
    }
    return Object.freeze({
      claimToken,
      jobId,
      leaseExpiresAt: readDate(row.leaseExpiresAt),
      outcome,
      runId,
      stopReason: row.stopReason as
        "credit_cap" | "page_cap" | "pool_exhausted" | "target_reached",
    });
  }
  if (outcome === "page") {
    const jobId = readNullableUuid(row.jobId);
    const runId = readNullableUuid(row.runId);
    const roleId = readNullableUuid(row.roleId);
    const companyId = readNullableUuid(row.companyId);
    const pageId = readNullableUuid(row.pageId);
    const claimToken = readNullableUuid(row.claimToken);
    if (
      jobId === null ||
      runId === null ||
      roleId === null ||
      companyId === null ||
      pageId === null ||
      claimToken === null ||
      !isRecord(row.specJson)
    ) {
      throw new Error("Invalid sourcing page claim result.");
    }
    const remainingCostMicroUsd = readNullableCount(row.remainingCostMicroUsd);
    const variantIndex = readNullableCount(row.variantIndex);
    // An Exa page names its variant and its remaining dollars together; a
    // Crust page names neither.
    if (
      (variantIndex === null) !== (row.queryVariant === null) ||
      (variantIndex === null) !== (remainingCostMicroUsd === null)
    ) {
      throw new Error("Invalid sourcing page claim result.");
    }
    return Object.freeze({
      claimToken,
      companyId,
      jobId,
      leaseExpiresAt: readDate(row.leaseExpiresAt),
      outcome,
      pageId,
      pageOrdinal: readCount(row.pageOrdinal),
      remainingCostMicroUsd,
      remainingCreditMilli: readNullableCount(row.remainingCreditMilli),
      roleId,
      runId,
      specJson: row.specJson,
      variant:
        variantIndex === null
          ? null
          : Object.freeze({ index: variantIndex, query: row.queryVariant }),
    });
  }
  return Object.freeze({
    outcome: outcome as Exclude<
      (typeof exaSourcingPageClaimOutcomes)[number],
      "page" | "stop" | "waiting"
    >,
  });
}

const chunkKeys = [
  "identityConflictCount",
  "outcome",
  "persistedCount",
  "runDuplicateCount",
  "suppressedBeforeStorageCount",
] as const;

const chunkOutcomes: ReadonlySet<unknown> = new Set([
  "connection_unavailable",
  "lease_expired",
  "persisted",
  "stale",
]);

function mapChunk(value: unknown): PersistExaSourcingRunChunkResult {
  const rows = exactRows(value, chunkKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing chunk result.");
  }
  const row = rows[0]!;
  if (!chunkOutcomes.has(row.outcome)) {
    throw new Error("Invalid sourcing chunk result.");
  }
  const persisted = row.outcome === "persisted";
  const counts = [
    row.identityConflictCount,
    row.persistedCount,
    row.runDuplicateCount,
    row.suppressedBeforeStorageCount,
  ];
  if (
    persisted
      ? counts.some((count) => count === null)
      : counts.some((count) => count !== null)
  ) {
    throw new Error("Invalid sourcing chunk result.");
  }
  return Object.freeze({
    identityConflictCount: readNullableCount(row.identityConflictCount),
    outcome: row.outcome as PersistExaSourcingRunChunkResult["outcome"],
    persistedCount: readNullableCount(row.persistedCount),
    runDuplicateCount: readNullableCount(row.runDuplicateCount),
    suppressedBeforeStorageCount: readNullableCount(
      row.suppressedBeforeStorageCount,
    ),
  });
}

const settleKeys = [
  "hiddenCount",
  "matchCount",
  "nearMissCount",
  "outcome",
  "scannedCount",
] as const;

const settleOutcomes: ReadonlySet<unknown> = new Set([
  "ambiguous",
  "failed",
  "lease_expired",
  "persisted",
  "replayed",
  "stale",
]);

function mapSettle(value: unknown): SettleExaSourcingRunPageResult {
  const rows = exactRows(value, settleKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing page settlement result.");
  }
  const row = rows[0]!;
  if (!settleOutcomes.has(row.outcome)) {
    throw new Error("Invalid sourcing page settlement result.");
  }
  return Object.freeze({
    hiddenCount: readNullableCount(row.hiddenCount),
    matchCount: readNullableCount(row.matchCount),
    nearMissCount: readNullableCount(row.nearMissCount),
    outcome: row.outcome as SettleExaSourcingRunPageResult["outcome"],
    scannedCount: readNullableCount(row.scannedCount),
  });
}

function mapAdmission(value: unknown): ExaAdmissionResult {
  if (!Array.isArray(value) || value.length !== 1) {
    throw new Error("Invalid Exa admission result.");
  }
  const row: unknown = value[0];
  if (
    !isRecord(row) ||
    Object.keys(row).length !== 1 ||
    !isRecord(row.admission)
  ) {
    throw new Error("Invalid Exa admission result.");
  }
  const admission = row.admission;
  const outcome = admission.outcome;
  if (outcome === "locked" || outcome === "unavailable") {
    return Object.freeze({ outcome });
  }
  if (
    (outcome !== "admitted" && outcome !== "waiting") ||
    typeof admission.nextEligibleAt !== "string"
  ) {
    throw new Error("Invalid Exa admission result.");
  }
  const nextEligibleAt = new Date(admission.nextEligibleAt);
  if (Number.isNaN(nextEligibleAt.getTime())) {
    throw new Error("Invalid Exa admission result.");
  }
  return Object.freeze({ nextEligibleAt, outcome });
}

export function createSourcingExaRunRepository(
  execute: SourcingExaRunQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing run database unavailable."),
): SourcingExaRunStore {
  const store: SourcingExaRunStore = {
    async admitExaRequest(command) {
      try {
        const admissionId = normalizeUuid(command.admissionId);
        if (
          admissionId === null ||
          (command.endpoint !== "search" &&
            command.endpoint !== "company_search") ||
          !Number.isFinite(command.queriesPerSecond) ||
          command.queriesPerSecond <= 0 ||
          command.queriesPerSecond > 1000
        ) {
          return Object.freeze({ outcome: "unavailable" as const });
        }
        const rows = await execute`
          select private.admit_exa_request(
            ${admissionId}::pg_catalog.uuid, ${command.endpoint}::pg_catalog.text,
            ${command.queriesPerSecond}::pg_catalog.numeric,
            ${command.consume}::pg_catalog.bool
          ) as admission
        `;
        return mapAdmission(rows);
      } catch {
        throw createError();
      }
    },

    async claimExaSourcingRunPage(jobId, pageOrdinal) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (
          canonicalJobId === null ||
          !Number.isSafeInteger(pageOrdinal) ||
          pageOrdinal < 1
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", run_id as "runId",
            role_id as "roleId", company_id as "companyId",
            page_id as "pageId", page_ordinal as "pageOrdinal",
            spec_json as "specJson", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt", stop_reason as "stopReason",
            next_eligible_at as "nextEligibleAt",
            remaining_credit_milli as "remainingCreditMilli",
            remaining_cost_micro_usd as "remainingCostMicroUsd",
            variant_index as "variantIndex", query_variant as "queryVariant"
          from private.claim_sourcing_run_page_v2(
            ${canonicalJobId}::pg_catalog.uuid, ${pageOrdinal}::pg_catalog.int4
          )
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },

    async ensureGlobalProviderConnectionId(provider) {
      try {
        if (provider !== "crust" && provider !== "exa") return null;
        const rows = await execute`
          select private.ensure_global_provider_connection_id(${provider}::pg_catalog.text) as "connectionId"
        `;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid provider connection result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          Object.keys(row).length !== 1 ||
          !("connectionId" in row)
        ) {
          throw new Error("Invalid provider connection result.");
        }
        return readNullableUuid(row.connectionId);
      } catch {
        throw createError();
      }
    },

    async persistExaSourcingRunChunk(command) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const connectionId = normalizeUuid(command.providerConnectionId);
        if (
          jobId === null ||
          claimToken === null ||
          connectionId === null ||
          command.rows.length === 0 ||
          command.rows.length > 100
        ) {
          return Object.freeze({
            identityConflictCount: null,
            outcome: "stale" as const,
            persistedCount: null,
            runDuplicateCount: null,
            suppressedBeforeStorageCount: null,
          });
        }
        const rows = await execute`
          select outcome, persisted_count as "persistedCount",
            identity_conflict_count as "identityConflictCount",
            run_duplicate_count as "runDuplicateCount",
            suppressed_before_storage_count as "suppressedBeforeStorageCount"
          from private.persist_sourcing_run_chunk(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${JSON.stringify(command.rows)}::pg_catalog.jsonb,
            ${connectionId}::pg_catalog.uuid
          )
        `;
        return mapChunk(rows);
      } catch {
        throw createError();
      }
    },

    async recordExaRateCooldown(command) {
      try {
        const admissionId = normalizeUuid(command.admissionId);
        if (
          admissionId === null ||
          !Number.isSafeInteger(command.retryAfterMs) ||
          command.retryAfterMs < 0 ||
          command.retryAfterMs > 3_600_000
        ) {
          return;
        }
        await execute`
          select private.record_exa_rate_cooldown(
            ${admissionId}::pg_catalog.uuid,
            ${command.retryAfterMs}::pg_catalog.int4
          )
        `;
      } catch {
        throw createError();
      }
    },

    async requestExaSourcingRun(command) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.versionId,
          command.correlationId,
          command.strategyId,
        ].map(normalizeUuid);
        const costCap = command.costCapMicroUsd ?? null;
        const variantCap = command.queryVariantCap ?? null;
        if (
          identifiers.some((value) => value === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > 200 ||
          !poolAsOfDatePattern.test(command.poolAsOfDateUtc) ||
          (costCap !== null &&
            (!Number.isSafeInteger(costCap) ||
              costCap < 100_000 ||
              costCap > 10_000_000)) ||
          (variantCap !== null &&
            (!Number.isSafeInteger(variantCap) ||
              variantCap < 1 ||
              variantCap > 25))
        ) {
          return Object.freeze({
            blockingStrategyId: null,
            outcome: "invalid_request" as const,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", job_id as "jobId",
            run_number as "runNumber", role_id as "roleId",
            company_id as "companyId", was_replayed as "wasReplayed",
            outbox_event_id as "outboxEventId",
            blocking_strategy_id as "blockingStrategyId"
          from private.request_sourcing_run(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${command.versionLockVersion}::pg_catalog.int8,
            ${command.batchSize}::pg_catalog.int4,
            null::pg_catalog.jsonb,
            ${command.idempotencyKey}::pg_catalog.text,
            ${identifiers[4]}::pg_catalog.uuid,
            ${command.requestedMatchCount}::pg_catalog.int4,
            null::pg_catalog.int8,
            null::pg_catalog.uuid,
            ${command.poolAsOfDateUtc}::pg_catalog.date,
            ${identifiers[5]}::pg_catalog.uuid,
            'exa_search'::pg_catalog.text,
            ${costCap}::pg_catalog.int8,
            ${variantCap}::pg_catalog.int4
          )
        `;
        return mapRequest(rows);
      } catch {
        throw createError();
      }
    },

    async settleExaSourcingRunPage(command) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const pageId = normalizeUuid(command.pageId);
        if (
          jobId === null ||
          claimToken === null ||
          pageId === null ||
          (command.costMicroUsd !== null &&
            (!Number.isSafeInteger(command.costMicroUsd) ||
              command.costMicroUsd < 0)) ||
          !Number.isSafeInteger(command.suppressedBeforeStorageCount) ||
          command.suppressedBeforeStorageCount < 0
        ) {
          return Object.freeze({
            hiddenCount: null,
            matchCount: null,
            nearMissCount: null,
            outcome: "stale" as const,
            scannedCount: null,
          });
        }
        const rows = await execute`
          select outcome, scanned_count as "scannedCount",
            match_count as "matchCount", near_miss_count as "nearMissCount",
            hidden_count as "hiddenCount"
          from private.settle_sourcing_run_page(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${pageId}::pg_catalog.uuid, ${command.outcome}::pg_catalog.text,
            ${command.returnedCount}::pg_catalog.int4,
            null::pg_catalog.int8,
            ${command.cursorOut}::pg_catalog.text,
            ${command.cursorState}::pg_catalog.text,
            ${command.poolTotalCount}::pg_catalog.int4,
            ${command.failureCode}::pg_catalog.text,
            ${JSON.stringify(command.requirementPassCounts)}::pg_catalog.jsonb,
            ${command.costMicroUsd}::pg_catalog.int8,
            ${command.suppressedBeforeStorageCount}::pg_catalog.int4
          )
        `;
        return mapSettle(rows);
      } catch {
        throw createError();
      }
    },
  };
  return Object.freeze(store);
}
