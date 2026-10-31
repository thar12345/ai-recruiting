/**
 * The worker doors an Exa sourcing run uses beyond the Crust ones: the persist
 * door that binds a provider connection, the settlement that records dollar
 * cost, the run status system turn and the Exa admission gate. The page claim
 * and the run request are the shared doors in `sourcing-run-repository.ts`.
 * Every reader checks the exact keys it was written for, so a database
 * revision this adapter was not written for is refused rather than half-read.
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
  /** Records one run lifecycle entry in the run's thread, fenced by the
   * calling scan job's claim. The id of the turn, or null when the fence no
   * longer holds. */
  readonly recordSourcingSystemTurn: (
    command: Readonly<{
      claimToken: string;
      components: readonly unknown[];
      jobId: string;
      runId: string;
    }>,
  ) => Promise<string | null>;
  readonly settleExaSourcingRunPage: (
    command: SettleExaSourcingRunPageCommand,
  ) => Promise<SettleExaSourcingRunPageResult>;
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

    async recordSourcingSystemTurn(command) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const runId = normalizeUuid(command.runId);
        if (
          jobId === null ||
          claimToken === null ||
          runId === null ||
          command.components.length !== 1
        ) {
          return null;
        }
        const rows = await execute`
          select private.record_sourcing_system_turn(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${runId}::pg_catalog.uuid,
            ${JSON.stringify(command.components)}::pg_catalog.jsonb
          ) as "turnId"
        `;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid sourcing system turn result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          Object.keys(row).length !== 1 ||
          !("turnId" in row)
        ) {
          throw new Error("Invalid sourcing system turn result.");
        }
        return readNullableUuid(row.turnId);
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
