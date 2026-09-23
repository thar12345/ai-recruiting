import type {
  BeginSourcingJudgementBatchPortResult,
  BeginSourcingRunEvaluationPortResult,
  CompleteSourcingJudgementBatchCommand,
  CompleteSourcingJudgementBatchPortResult,
  FailSourcingJudgementBatchCommand,
  FailSourcingJudgementBatchPortResult,
  FinalizeSourcingRunEvaluationPortResult,
  SourcingJudgementBatchCriterion,
  SourcingJudgementBatchRow,
  SourcingRunEvaluationPort,
  SourcingSignalScores,
} from "@provena/application";

/**
 * F13 (PRO-263). Adapts the five worker-only judgement doors in `private` to
 * the application port, following `sourcing-run-repository.ts`.
 */

export type SourcingRunEvaluationQueryExecutor = (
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
    throw new Error("Invalid sourcing judgement signal scores.");
  }
  return value as unknown as SourcingSignalScores;
}

function readCriteria(
  value: unknown,
): readonly SourcingJudgementBatchCriterion[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid sourcing judgement criteria.");
  }
  return value.map((entry) => {
    const strategyCriterionId = readUuid(
      isRecord(entry) ? entry.strategyCriterionId : null,
    );
    if (
      strategyCriterionId === null ||
      !isRecord(entry) ||
      typeof entry.text !== "string" ||
      (entry.weight !== "high" &&
        entry.weight !== "medium" &&
        entry.weight !== "low")
    ) {
      throw new Error("Invalid sourcing judgement criteria.");
    }
    return Object.freeze({
      strategyCriterionId,
      text: entry.text,
      weight: entry.weight,
    });
  });
}

function readBatchRows(value: unknown): readonly SourcingJudgementBatchRow[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid sourcing judgement batch rows.");
  }
  return value.map((entry) => {
    const resultId = readUuid(isRecord(entry) ? entry.resultId : null);
    if (
      resultId === null ||
      !isRecord(entry) ||
      entry.profileJson === undefined
    ) {
      throw new Error("Invalid sourcing judgement batch rows.");
    }
    return Object.freeze({
      profileJson: entry.profileJson,
      resultId,
      signalScoresJson: readSignalScores(entry.signalScoresJson),
    });
  });
}

const beginRunKeys = ["batchCount", "outcome", "runId"] as const;

const beginRunSettledOutcomes: ReadonlySet<string> = new Set([
  "already_settled",
  "not_found",
  "stale",
  "role_inactive",
]);

function mapBeginRun(value: unknown): BeginSourcingRunEvaluationPortResult {
  const rows = exactRows(value, beginRunKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run evaluation begin result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome === "string" &&
    beginRunSettledOutcomes.has(row.outcome)
  ) {
    return Object.freeze({
      outcome: row.outcome as
        "already_settled" | "not_found" | "stale" | "role_inactive",
    });
  }
  if (
    row.outcome !== "claimed" ||
    typeof row.batchCount !== "number" ||
    !Number.isSafeInteger(row.batchCount)
  ) {
    throw new Error("Invalid sourcing run evaluation begin result.");
  }
  const runId = readUuid(row.runId);
  if (runId === null) {
    throw new Error("Invalid sourcing run evaluation begin result.");
  }
  return Object.freeze({
    batchCount: row.batchCount,
    outcome: "claimed" as const,
    runId,
  });
}

const beginBatchKeys = [
  "aiRunId",
  "criteriaJson",
  "model",
  "outcome",
  "outputSchemaJson",
  "promptTemplate",
  "rowsJson",
] as const;

const beginBatchSettledOutcomes: ReadonlySet<string> = new Set([
  "already_scored",
  "prompt_unavailable",
  "stale",
  "role_inactive",
]);

function mapBeginBatch(value: unknown): BeginSourcingJudgementBatchPortResult {
  const rows = exactRows(value, beginBatchKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing judgement batch begin result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome === "string" &&
    beginBatchSettledOutcomes.has(row.outcome)
  ) {
    return Object.freeze({
      outcome: row.outcome as
        "already_scored" | "prompt_unavailable" | "stale" | "role_inactive",
    });
  }
  if (
    row.outcome !== "claimed" ||
    typeof row.promptTemplate !== "string" ||
    typeof row.model !== "string" ||
    row.outputSchemaJson === null ||
    row.outputSchemaJson === undefined
  ) {
    throw new Error("Invalid sourcing judgement batch begin result.");
  }
  const aiRunId = readUuid(row.aiRunId);
  if (aiRunId === null) {
    throw new Error("Invalid sourcing judgement batch begin result.");
  }
  return Object.freeze({
    aiRunId,
    criteria: readCriteria(row.criteriaJson),
    model: row.model,
    outcome: "claimed" as const,
    outputSchemaJson: row.outputSchemaJson,
    promptTemplate: row.promptTemplate,
    rows: readBatchRows(row.rowsJson),
  });
}

const completeBatchKeys = ["outcome", "scoredCount"] as const;

function mapCompleteBatch(
  value: unknown,
): CompleteSourcingJudgementBatchPortResult {
  const rows = exactRows(value, completeBatchKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing judgement batch completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "completed" &&
    row.outcome !== "not_found" &&
    row.outcome !== "replayed" &&
    row.outcome !== "stale"
  ) {
    throw new Error("Invalid sourcing judgement batch completion result.");
  }
  return Object.freeze({
    outcome: row.outcome,
    scoredCount: typeof row.scoredCount === "number" ? row.scoredCount : null,
  });
}

function mapOutcomeOnly<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const rows = exactRows(value, ["outcome"]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing judgement batch command result.");
  }
  const outcome = rows[0]!.outcome;
  if (
    typeof outcome !== "string" ||
    !(allowed as readonly string[]).includes(outcome)
  ) {
    throw new Error("Invalid sourcing judgement batch command result.");
  }
  return outcome as T;
}

const finalizeKeys = [
  "eligibleCount",
  "outcome",
  "runId",
  "scoredCount",
] as const;

function mapFinalize(value: unknown): FinalizeSourcingRunEvaluationPortResult {
  const rows = exactRows(value, finalizeKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run evaluation finalize result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "already_settled" &&
    row.outcome !== "completed" &&
    row.outcome !== "not_found" &&
    row.outcome !== "replayed" &&
    row.outcome !== "role_inactive"
  ) {
    throw new Error("Invalid sourcing run evaluation finalize result.");
  }
  return Object.freeze({
    eligibleCount:
      typeof row.eligibleCount === "number" ? row.eligibleCount : null,
    outcome: row.outcome,
    runId: readUuid(row.runId),
    scoredCount: typeof row.scoredCount === "number" ? row.scoredCount : null,
  });
}

export function createSourcingRunEvaluationRepository(
  execute: SourcingRunEvaluationQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing run evaluation database unavailable."),
): SourcingRunEvaluationPort {
  return Object.freeze({
    async beginSourcingRunEvaluation(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, run_id as "runId", batch_count as "batchCount"
          from private.begin_sourcing_run_evaluation(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapBeginRun(rows);
      } catch {
        throw createError();
      }
    },
    async beginSourcingJudgementBatch(command: {
      batchIndex: number;
      jobId: string;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        if (
          jobId === null ||
          !Number.isSafeInteger(command.batchIndex) ||
          command.batchIndex < 0
        ) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome, ai_run_id as "aiRunId",
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchemaJson", model,
            criteria_json as "criteriaJson", rows_json as "rowsJson"
          from private.begin_sourcing_judgement_batch(
            ${jobId}::pg_catalog.uuid, ${command.batchIndex}::pg_catalog.int4
          )
        `;
        return mapBeginBatch(rows);
      } catch {
        throw createError();
      }
    },
    async completeSourcingJudgementBatch(
      command: CompleteSourcingJudgementBatchCommand,
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        if (
          jobId === null ||
          aiRunId === null ||
          command.rows.length === 0 ||
          command.rows.length > 25 ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          !Number.isSafeInteger(command.costMinor) ||
          command.costMinor < 0
        ) {
          return Object.freeze({
            outcome: "stale" as const,
            scoredCount: null,
          });
        }
        const rows = await execute`
          select outcome, scored_count as "scoredCount"
          from private.complete_sourcing_judgement_batch(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${JSON.stringify(command.rows)}::pg_catalog.jsonb,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.costMinor}::pg_catalog.int8
          )
        `;
        return mapCompleteBatch(rows);
      } catch {
        throw createError();
      }
    },
    async failSourcingJudgementBatch(
      command: FailSourcingJudgementBatchCommand,
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        if (jobId === null || aiRunId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.fail_sourcing_judgement_batch(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, [
            "failed",
            "not_found",
            "replayed",
            "stale",
          ]),
        } satisfies FailSourcingJudgementBatchPortResult);
      } catch {
        throw createError();
      }
    },
    async finalizeSourcingRunEvaluation(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({
            eligibleCount: null,
            outcome: "not_found" as const,
            runId: null,
            scoredCount: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", scored_count as "scoredCount",
            eligible_count as "eligibleCount"
          from private.finalize_sourcing_run_evaluation(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapFinalize(rows);
      } catch {
        throw createError();
      }
    },
  });
}
