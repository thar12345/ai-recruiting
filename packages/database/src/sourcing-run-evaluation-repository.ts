import type {
  BeginSourcingJudgementBatchPortResult,
  BeginSourcingRunEvaluationPortResult,
  SettleSourcingJudgementBatchCommand,
  SettleSourcingJudgementBatchPortResult,
  FinalizeSourcingRunEvaluationPortResult,
  SourcingJudgementBatchCriterion,
  SourcingJudgementBatchRow,
  SourcingRunEvaluationPort,
  SourcingSignalScores,
} from "@provena/application";
import { upgradeChecklistEvidenceToV6 } from "./sourcing-checklist-evidence-upgrade.ts";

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
        entry.weight !== "low") ||
      (entry.role !== "requirement" && entry.role !== "preference") ||
      (entry.requirementId !== null && typeof entry.requirementId !== "string")
    ) {
      throw new Error("Invalid sourcing judgement criteria.");
    }
    return Object.freeze({
      requirementId: entry.requirementId as string | null,
      role: entry.role,
      strategyCriterionId,
      text: entry.text,
      weight: entry.weight,
    });
  });
}

/** Evidence staged before the checklist evaluator was versioned was produced
 * by the evaluator as it stood when `sourcingChecklistEvaluatorVersion`
 * started at 1, so it is settled as version 1. A literal on purpose: this
 * must not follow the current constant when the evaluator is bumped. */
const unversionedStagedEvaluatorVersion = 1;

/** S6 (PRO-305): a shallow structural check, mirroring `readSignalScores`'s
 * own rationale -- this database package does not import `@provena/contracts`'
 * `sourcingChecklistEvidenceSchema`, and this JSON already passed that exact
 * schema once before it was staged as `code_checklist_evidence_json`. A row
 * staged before PRO-343 is still in flight after deploy as schemaVersion 3 to
 * 5; it is upgraded to v6 here so the judgement resolver sees v6 only. */
function readCodeChecklistEvidence(
  value: unknown,
): SourcingJudgementBatchRow["codeChecklistEvidence"] {
  if (value === null || value === undefined) return null;
  if (
    !isRecord(value) ||
    (value.schemaVersion !== 3 &&
      value.schemaVersion !== 4 &&
      value.schemaVersion !== 5 &&
      value.schemaVersion !== 6 &&
      value.schemaVersion !== 7) ||
    typeof value.closeness !== "number" ||
    !isRecord(value.judgement) ||
    typeof value.judgement.state !== "string" ||
    !Array.isArray(value.requirements) ||
    (value.schemaVersion === 6 &&
      !(
        typeof value.evaluatorVersion === "number" &&
        Number.isSafeInteger(value.evaluatorVersion) &&
        value.evaluatorVersion >= 1
      )) ||
    (value.schemaVersion === 7 &&
      !(
        typeof value.evaluatorVersion === "number" &&
        Number.isSafeInteger(value.evaluatorVersion) &&
        value.evaluatorVersion >= 2
      ))
  ) {
    throw new Error("Invalid sourcing judgement batch row evidence.");
  }
  // Version 7 (PRO-481) is passed through whole: its shape belongs to the
  // contracts that write it, and nothing here needs to upgrade it.
  if (value.schemaVersion === 6 || value.schemaVersion === 7) {
    return value as unknown as SourcingJudgementBatchRow["codeChecklistEvidence"];
  }
  return upgradeChecklistEvidenceToV6(value, {
    addJudgement: false,
    addV2Detail: false,
    evaluatorVersion: unversionedStagedEvaluatorVersion,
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
      entry.profileJson === undefined ||
      (entry.provisionalBand !== null &&
        entry.provisionalBand !== "match" &&
        entry.provisionalBand !== "near_miss" &&
        entry.provisionalBand !== "hidden") ||
      (entry.provisionalMatchScore !== null &&
        typeof entry.provisionalMatchScore !== "number")
    ) {
      throw new Error("Invalid sourcing judgement batch rows.");
    }
    return Object.freeze({
      codeChecklistEvidence: readCodeChecklistEvidence(
        entry.codeChecklistEvidence,
      ),
      profileJson: entry.profileJson,
      provisionalBand: entry.provisionalBand,
      provisionalMatchScore: entry.provisionalMatchScore,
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

const batchPlanKeys = ["batchIndex", "rowCount"] as const;

/** One count per batch, in batch order. Anything but exactly `batchCount`
 * contiguous batches of 1 to 25 rows is a refusal: the worker would otherwise
 * skip or double-run a batch. */
function mapBatchPlan(value: unknown, batchCount: number): readonly number[] {
  const rows = batchCount === 0 ? [] : exactRows(value, batchPlanKeys);
  if (rows === null || rows.length !== batchCount) {
    throw new Error("Invalid sourcing judgement batch plan.");
  }
  return Object.freeze(
    rows.map((row, index) => {
      const rowCount = row.rowCount;
      if (
        row.batchIndex !== index ||
        typeof rowCount !== "number" ||
        !Number.isSafeInteger(rowCount) ||
        rowCount < 1 ||
        rowCount > 25
      ) {
        throw new Error("Invalid sourcing judgement batch plan.");
      }
      return rowCount;
    }),
  );
}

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
    batchRowCounts: Object.freeze([] as number[]),
    outcome: "claimed" as const,
    runId,
  });
}

const beginBatchKeys = [
  "aiRunId",
  "claimToken",
  "attemptNumber",
  "criteriaJson",
  "model",
  "outcome",
  "outputSchemaJson",
  "promptTemplate",
  "reasoningEffort",
  "rowsJson",
  "runKind",
] as const;

const reasoningEfforts: ReadonlySet<string> = new Set([
  "high",
  "low",
  "medium",
  "minimal",
]);

const beginBatchSettledOutcomes: ReadonlySet<string> = new Set([
  "already_scored",
  "busy",
  "retry_exhausted",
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
        | "already_scored"
        | "busy"
        | "retry_exhausted"
        | "prompt_unavailable"
        | "stale"
        | "role_inactive",
    });
  }
  if (
    row.outcome !== "claimed" ||
    typeof row.promptTemplate !== "string" ||
    typeof row.model !== "string" ||
    row.outputSchemaJson === null ||
    row.outputSchemaJson === undefined ||
    (row.runKind !== "checklist" &&
      row.runKind !== "checklist_import" &&
      row.runKind !== "legacy") ||
    (row.reasoningEffort !== null &&
      (typeof row.reasoningEffort !== "string" ||
        !reasoningEfforts.has(row.reasoningEffort)))
  ) {
    throw new Error("Invalid sourcing judgement batch begin result.");
  }
  const aiRunId = readUuid(row.aiRunId);
  const claimToken = readUuid(row.claimToken);
  if (
    aiRunId === null ||
    claimToken === null ||
    !Number.isSafeInteger(row.attemptNumber) ||
    (row.attemptNumber as number) < 1 ||
    (row.attemptNumber as number) > 3
  ) {
    throw new Error("Invalid sourcing judgement batch begin result.");
  }
  return Object.freeze({
    aiRunId,
    attemptNumber: row.attemptNumber as number,
    claimToken,
    criteria: readCriteria(row.criteriaJson),
    model: row.model,
    outcome: "claimed" as const,
    outputSchemaJson: row.outputSchemaJson,
    promptTemplate: row.promptTemplate,
    reasoningEffort: row.reasoningEffort as
      "high" | "low" | "medium" | "minimal" | null,
    rows: readBatchRows(row.rowsJson),
    runKind: row.runKind,
  });
}

const completeBatchKeys = ["outcome", "scoredCount"] as const;

function mapSettleBatch(
  value: unknown,
): SettleSourcingJudgementBatchPortResult {
  const rows = exactRows(value, completeBatchKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing judgement batch completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "settled" &&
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
    row.outcome !== "failed" &&
    row.outcome !== "busy" &&
    row.outcome !== "not_found" &&
    row.outcome !== "replayed" &&
    row.outcome !== "role_inactive" &&
    row.outcome !== "scan_resumed"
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
        const begun = mapBeginRun(rows);
        if (begun.outcome !== "claimed") return begun;
        const plan = await execute`
          select batch_index as "batchIndex", row_count as "rowCount"
          from private.load_sourcing_judgement_batch_plan(${canonicalJobId}::pg_catalog.uuid)
        `;
        return Object.freeze({
          ...begun,
          batchRowCounts: mapBatchPlan(plan, begun.batchCount),
        });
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
            claim_token as "claimToken", attempt_number as "attemptNumber",
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchemaJson", model,
            reasoning_effort as "reasoningEffort", run_kind as "runKind",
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
    async settleSourcingJudgementBatch(
      command: SettleSourcingJudgementBatchCommand,
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !Number.isSafeInteger(command.batchIndex) ||
          command.batchIndex < 0 ||
          command.rows.length > 25 ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          !Number.isSafeInteger(command.costMinor) ||
          command.costMinor < 0 ||
          !Number.isSafeInteger(command.projectionVersion) ||
          command.projectionVersion < 1
        ) {
          return Object.freeze({
            outcome: "stale" as const,
            scoredCount: null,
          });
        }
        const rows = await execute`
          select outcome, scored_count as "scoredCount"
          from private.settle_sourcing_judgement_batch(
            ${jobId}::pg_catalog.uuid,
            ${command.batchIndex}::pg_catalog.int4,
            ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${JSON.stringify(command.rows)}::pg_catalog.jsonb,
            ${JSON.stringify(command.diagnostics)}::pg_catalog.jsonb,
            ${command.errorCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.costMinor}::pg_catalog.int8,
            ${command.projectionVersion}::pg_catalog.int4
          )
        `;
        return mapSettleBatch(rows);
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
