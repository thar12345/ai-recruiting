import {
  parseCandidateImportWorkspace,
  parseCandidateImportSelectedProfile,
  type CandidateImportNormalizedRow,
  type CandidateImportWorkspace,
  type CandidateImportCommandStore,
  type CandidateImportLookupReceipt,
  type CandidateImportReadStore,
  type CandidateImportRepairStore,
  type CommitCandidateImportCommand,
  type CommitCandidateImportPortResult,
  type LoadCandidateImportsCommand,
  type RepairCandidateImportRowCommand,
  type RepairCandidateImportRowPortResult,
  type SourcingProfessionalProfileSnapshot,
} from "@provena/application";

export type CandidateImportQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type JsonRecord = Record<string, unknown>;
type ErrorFactory = () => Error;

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function result(rows: unknown, createError: ErrorFactory): JsonRecord {
  if (!Array.isArray(rows) || rows.length !== 1) throw createError();
  const row = record(rows[0]);
  const value = row === null ? null : record(row.result);
  if (value === null || value.schemaVersion !== 1) throw createError();
  return value;
}

function outcome<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return typeof value === "string" && allowed.includes(value as T)
    ? (value as T)
    : null;
}

export type RegisterCandidateImportWorkflowResult =
  | Readonly<{
      generation: number;
      outcome: "registered" | "replayed";
      sourcingRunId: string;
    }>
  | Readonly<{
      outcome: "already_terminal" | "not_found" | "stale" | "unavailable";
    }>;

export type CandidateImportWorkRow = Readonly<{
  importRowId: string;
  normalized: CandidateImportNormalizedRow;
  revision: number;
  rowRevisionId: string;
}>;

export type LoadCandidateImportWorkPageResult =
  | Readonly<{
      failedCount: number;
      pendingCount: number;
      succeededCount: number;
      outcome: "ready";
      roleId: string;
      rows: readonly CandidateImportWorkRow[];
      sourcingRunId: string;
    }>
  | Readonly<{ outcome: "not_found" | "stale" | "unavailable" }>;

export type SettleCandidateImportRowResult =
  | Readonly<{
      failedCount: number;
      outcome: "settled";
      pendingCount: number;
      sourcingRunId: string;
      succeededCount: number;
    }>
  | Readonly<{ outcome: "already_settled" | "stale" | "unavailable" }>;

export type SurfaceCandidateImportResultsResult =
  | Readonly<{
      advancedCount: number;
      completionRevision: number;
      eligibleCount: number;
      evaluationWorkCount: number;
      excludedCount: number;
      outcome: "advanced" | "completed";
      remainingCount: number;
      sourcingRunId: string;
    }>
  | Readonly<{ outcome: "inactive" | "not_found" | "stale" | "unavailable" }>;

export type CandidateImportLookupAdmission =
  | Readonly<{
      outcome: "selected";
      profile: SourcingProfessionalProfileSnapshot;
      profileChecksum: string;
      sourceReceiptId: string;
      requestHash: string;
    }>
  | Readonly<{
      outcome: "calling" | "uncertain";
      attemptId: string;
      claimToken: string;
      requestHash: string;
    }>
  | Readonly<{ outcome: "wait"; retryAfterMs: number }>
  | Readonly<{
      outcome:
        | "no_lookup"
        | "stale"
        | "inactive"
        | "retry_exhausted"
        | "capability_unavailable";
    }>;

export interface CandidateImportWorkerRepository {
  readonly admitCandidateImportLookup: (
    input: Readonly<{
      importId: string;
      importRowId: string;
      rowRevisionId: string;
      expectedGeneration: number;
      correlationId: string;
    }>,
  ) => Promise<CandidateImportLookupAdmission>;
  readonly loadCandidateImportWorkPage: (
    input: Readonly<{
      correlationId: string;
      expectedGeneration: number;
      importId: string;
      maximumRows: number;
    }>,
  ) => Promise<LoadCandidateImportWorkPageResult>;
  readonly registerCandidateImportWorkflow: (
    input: Readonly<{
      correlationId: string;
      expectedCompanyId: string;
      expectedRoleId: string;
      importId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<RegisterCandidateImportWorkflowResult>;
  readonly settleCandidateImportRow: (
    input: Readonly<{
      correlationId: string;
      errorCode: string | null;
      expectedGeneration: number;
      importId: string;
      importRowId: string;
      profile: SourcingProfessionalProfileSnapshot | null;
      profileChecksum: string | null;
      receipt: CandidateImportLookupReceipt;
      resolution: string;
      rowRevisionId: string;
    }>,
  ) => Promise<SettleCandidateImportRowResult>;
  readonly surfaceCandidateImportResults: (
    input: Readonly<{
      correlationId: string;
      expectedGeneration: number;
      importId: string;
      maximumRows: number;
    }>,
  ) => Promise<SurfaceCandidateImportResultsResult>;
}

export type CandidateImportRepository = CandidateImportCommandStore &
  CandidateImportRepairStore &
  CandidateImportReadStore &
  CandidateImportWorkerRepository;

const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/iu;
const integer = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;

export function createCandidateImportRepository(
  execute: CandidateImportQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Invalid Candidate Import database result."),
): CandidateImportRepository {
  return Object.freeze({
    async admitCandidateImportLookup(
      input: Parameters<
        CandidateImportWorkerRepository["admitCandidateImportLookup"]
      >[0],
    ): Promise<CandidateImportLookupAdmission> {
      const value = result(
        await execute`select private.admit_candidate_import_lookup(
        ${input.importId}::uuid,${input.importRowId}::uuid,${input.rowRevisionId}::uuid,
        ${input.expectedGeneration}::bigint,${input.correlationId}::uuid
      ) as result`,
        createError,
      );
      if (value.outcome === "selected") {
        const profile = parseCandidateImportSelectedProfile(value.profile);
        if (
          profile === null ||
          typeof value.profileChecksum !== "string" ||
          !/^[0-9a-f]{64}$/u.test(value.profileChecksum) ||
          typeof value.sourceReceiptId !== "string" ||
          !uuid.test(value.sourceReceiptId) ||
          typeof value.requestHash !== "string" ||
          !/^[0-9a-f]{64}$/u.test(value.requestHash)
        )
          throw createError();
        return Object.freeze({
          outcome: "selected",
          profile,
          profileChecksum: value.profileChecksum,
          sourceReceiptId: value.sourceReceiptId,
          requestHash: value.requestHash,
        });
      }
      if (
        (value.outcome === "calling" || value.outcome === "uncertain") &&
        typeof value.attemptId === "string" &&
        uuid.test(value.attemptId) &&
        typeof value.claimToken === "string" &&
        uuid.test(value.claimToken) &&
        typeof value.requestHash === "string" &&
        /^[0-9a-f]{64}$/u.test(value.requestHash)
      )
        return Object.freeze({
          outcome: value.outcome,
          attemptId: value.attemptId,
          claimToken: value.claimToken,
          requestHash: value.requestHash,
        });
      if (value.outcome === "wait" && value.retryAfterMs === 2000)
        return Object.freeze({ outcome: "wait", retryAfterMs: 2000 });
      const refusal = outcome(value.outcome, [
        "no_lookup",
        "stale",
        "inactive",
        "retry_exhausted",
        "capability_unavailable",
      ] as const);
      if (refusal !== null) return Object.freeze({ outcome: refusal });
      throw createError();
    },
    async commitCandidateImport(command: CommitCandidateImportCommand) {
      const value = result(
        await execute`select private.commit_candidate_import(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,
          ${command.source}::text,${command.inputSha256}::text,${command.selectionSha256}::text,
          ${JSON.stringify(command.rows)}::jsonb,${command.artifact === null ? null : JSON.stringify(command.artifact)}::jsonb,
          ${command.idempotencyKey}::uuid,${command.correlationId}::uuid
        ) as result`,
        createError,
      );
      const success = outcome(value.outcome, ["created", "replayed"] as const);
      if (
        success !== null &&
        typeof value.importId === "string" &&
        uuid.test(value.importId) &&
        typeof value.runId === "string" &&
        uuid.test(value.runId) &&
        typeof value.outboxEventId === "string" &&
        uuid.test(value.outboxEventId) &&
        (value.artifactId === null ||
          (typeof value.artifactId === "string" && uuid.test(value.artifactId)))
      )
        return Object.freeze({
          artifactId: value.artifactId,
          importId: value.importId,
          outcome: success,
          outboxEventId: value.outboxEventId,
          runId: value.runId,
          schemaVersion: 1 as const,
        });
      const failure = outcome(value.outcome, [
        "forbidden",
        "idempotency_conflict",
        "inactive",
        "invalid_input",
        "not_found",
        "strategy_not_ready",
      ] as const);
      if (failure === null) throw createError();
      return Object.freeze({
        outcome: failure,
        schemaVersion: 1 as const,
      }) as CommitCandidateImportPortResult;
    },

    async repairCandidateImportRow(command: RepairCandidateImportRowCommand) {
      const value = result(
        await execute`select private.repair_candidate_import_row_v2(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,
          ${command.importId}::uuid,${command.importRowId}::uuid,${command.expectedRevision}::integer,
          ${JSON.stringify(command.normalized)}::jsonb,${command.reason}::text,
          ${command.idempotencyKey}::uuid,${command.correlationId}::uuid,
          ${command.selection === undefined ? null : JSON.stringify(command.selection)}::jsonb
        ) as result`,
        createError,
      );
      const success = outcome(value.outcome, ["queued", "replayed"] as const);
      const generation = integer(value.generation);
      const revision = integer(value.revision);
      if (
        success !== null &&
        generation !== null &&
        revision !== null &&
        typeof value.importId === "string" &&
        uuid.test(value.importId) &&
        typeof value.importRowId === "string" &&
        uuid.test(value.importRowId)
      )
        return Object.freeze({
          generation,
          importId: value.importId,
          importRowId: value.importRowId,
          outcome: success,
          revision,
          schemaVersion: 1 as const,
        });
      const failure = outcome(value.outcome, [
        "conflict",
        "forbidden",
        "idempotency_conflict",
        "inactive",
        "invalid_input",
        "not_found",
        "retry_exhausted",
      ] as const);
      if (failure === null) throw createError();
      return Object.freeze({
        outcome: failure,
        schemaVersion: 1 as const,
      }) as RepairCandidateImportRowPortResult;
    },

    async loadCandidateImports(command: LoadCandidateImportsCommand) {
      const value = result(
        await execute`select private.load_candidate_import_workspace(
        ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid
      ) as result`,
        createError,
      );
      const failure = outcome(value.outcome, [
        "forbidden",
        "not_found",
      ] as const);
      if (failure !== null) return Object.freeze({ outcome: failure });
      if (value.outcome !== "ready") throw createError();
      const workspace = parseCandidateImportWorkspace(value.workspace);
      if (workspace === null) throw createError();
      return Object.freeze({
        outcome: "ready" as const,
        workspace: workspace as CandidateImportWorkspace,
      });
    },

    async registerCandidateImportWorkflow(
      input: Parameters<
        CandidateImportWorkerRepository["registerCandidateImportWorkflow"]
      >[0],
    ) {
      const value = result(
        await execute`select private.register_candidate_import_workflow(
        ${input.importId}::uuid,${input.expectedCompanyId}::uuid,${input.expectedRoleId}::uuid,
        ${input.outboxEventId}::uuid,${input.workflowRunId}::text,${input.correlationId}::uuid
      ) as result`,
        createError,
      );
      const ready = outcome(value.outcome, ["registered", "replayed"] as const);
      const generation = integer(value.generation);
      if (
        ready !== null &&
        generation !== null &&
        typeof value.sourcingRunId === "string" &&
        uuid.test(value.sourcingRunId)
      )
        return Object.freeze({
          generation,
          outcome: ready,
          sourcingRunId: value.sourcingRunId,
        });
      const failure = outcome(value.outcome, [
        "already_terminal",
        "not_found",
        "stale",
      ] as const);
      if (failure === null) throw createError();
      return Object.freeze({ outcome: failure });
    },

    async loadCandidateImportWorkPage(
      input: Parameters<
        CandidateImportWorkerRepository["loadCandidateImportWorkPage"]
      >[0],
    ) {
      const value = result(
        await execute`select private.load_candidate_import_work_page(
        ${input.importId}::uuid,${input.expectedGeneration}::bigint,
        ${input.maximumRows}::integer,${input.correlationId}::uuid
      ) as result`,
        createError,
      );
      const failure = outcome(value.outcome, ["not_found", "stale"] as const);
      if (failure !== null) return Object.freeze({ outcome: failure });
      if (
        value.outcome !== "ready" ||
        !Array.isArray(value.rows) ||
        integer(value.failedCount) === null ||
        integer(value.pendingCount) === null ||
        integer(value.succeededCount) === null ||
        typeof value.sourcingRunId !== "string" ||
        typeof value.roleId !== "string"
      )
        throw createError();
      return Object.freeze({
        failedCount: value.failedCount as number,
        pendingCount: value.pendingCount as number,
        succeededCount: value.succeededCount as number,
        outcome: "ready" as const,
        roleId: value.roleId,
        rows: value.rows as readonly CandidateImportWorkRow[],
        sourcingRunId: value.sourcingRunId,
      });
    },

    async settleCandidateImportRow(
      input: Parameters<
        CandidateImportWorkerRepository["settleCandidateImportRow"]
      >[0],
    ) {
      const value = result(
        await execute`select private.settle_candidate_import_row(
        ${input.importId}::uuid,${input.importRowId}::uuid,${input.rowRevisionId}::uuid,
        ${input.expectedGeneration}::bigint,${input.resolution}::text,${input.errorCode}::text,
        ${input.profile === null ? null : JSON.stringify(input.profile)}::jsonb,
        ${input.profileChecksum}::text,${JSON.stringify(input.receipt)}::jsonb,
        ${input.correlationId}::uuid
      ) as result`,
        createError,
      );
      const failure = outcome(value.outcome, [
        "already_settled",
        "stale",
      ] as const);
      if (failure !== null) return Object.freeze({ outcome: failure });
      const pendingCount = integer(value.pendingCount);
      const succeededCount = integer(value.succeededCount);
      const failedCount = integer(value.failedCount);
      if (
        value.outcome !== "settled" ||
        pendingCount === null ||
        succeededCount === null ||
        failedCount === null ||
        typeof value.sourcingRunId !== "string"
      )
        throw createError();
      return Object.freeze({
        failedCount,
        outcome: "settled" as const,
        pendingCount,
        sourcingRunId: value.sourcingRunId,
        succeededCount,
      });
    },

    async surfaceCandidateImportResults(
      input: Parameters<
        CandidateImportWorkerRepository["surfaceCandidateImportResults"]
      >[0],
    ) {
      const value = result(
        await execute`select private.surface_candidate_import_results(
        ${input.importId}::uuid,${input.expectedGeneration}::bigint,
        ${input.maximumRows}::integer,${input.correlationId}::uuid
      ) as result`,
        createError,
      );
      const failure = outcome(value.outcome, [
        "inactive",
        "not_found",
        "stale",
      ] as const);
      if (failure !== null) return Object.freeze({ outcome: failure });
      const state = outcome(value.outcome, ["advanced", "completed"] as const);
      if (state === null || typeof value.sourcingRunId !== "string")
        throw createError();
      const fields = [
        "advancedCount",
        "completionRevision",
        "eligibleCount",
        "evaluationWorkCount",
        "excludedCount",
        "remainingCount",
      ] as const;
      const numbers = Object.fromEntries(
        fields.map((field) => [field, integer(value[field])]),
      );
      if (fields.some((field) => numbers[field] === null)) throw createError();
      return Object.freeze({
        ...numbers,
        outcome: state,
        sourcingRunId: value.sourcingRunId,
      }) as SurfaceCandidateImportResultsResult;
    },
  });
}
