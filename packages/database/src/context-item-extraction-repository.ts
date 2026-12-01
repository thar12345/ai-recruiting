import type {
  BeginContextExtractionWindowPortResult,
  CompleteContextItemExtractionPortResult,
  ContextItemExtractionPort,
  DeadLetterContextItemExtractionPortResult,
  RecordContextExtractionWindowCommand,
  RecordContextExtractionWindowPortResult,
  RequeueContextItemExtractionsResult,
  RetryContextItemExtractionResult,
  StartContextItemExtractionPortResult,
} from "@provena/application";
import {
  contextExtractionRolesMaximum,
  contextExtractionWindowsMaximum,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const startBareOutcomes = [
  "not_extractable",
  "prompt_unavailable",
  "item_too_large",
  "not_found",
  "invalid_request",
] as const;
const beginBareOutcomes = [
  "stale",
  "item_unavailable",
  "failed",
  "spend_ceiling_reached",
  "not_found",
  "invalid_request",
] as const;
const recordBareOutcomes = [
  "retry",
  "failed",
  "stale",
  "item_unavailable",
  "not_found",
  "invalid_request",
] as const;
const completeBareOutcomes = [
  "windows_pending",
  "stale",
  "item_unavailable",
  "not_found",
  "invalid_request",
] as const;
const deadLetterBareOutcomes = [
  "not_eligible",
  "not_found",
  "invalid_request",
] as const;
const retryBareOutcomes = [
  "not_found",
  "not_extractable",
  "invalid_request",
  "actor_forbidden",
] as const;
const scopes = ["company", "role"] as const;

/** A window holds whole segments, and an item has at most 20000 of them. */
const segmentsMaximum = 20_000;
const countMaximum = 1_000_000;

function outcomeOf(value: unknown): unknown {
  if (!isRecord(value) || !("outcome" in value)) fail();
  return value.outcome;
}

function bareOutcome<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, allowed),
  };
}

function array(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value;
}

function identifier(value: unknown): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}

function runId(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 255 ||
    value.trim() !== value
  )
    fail();
  return value;
}

function nonNegative(value: unknown): number {
  return readInteger(value, 0, countMaximum);
}

function startResult(value: unknown): StartContextItemExtractionPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "claimed") {
    const row = readRecord(value, [
      "outcome",
      "extractionId",
      "attemptNumber",
      "windowCount",
    ]);
    return {
      outcome,
      extractionId: readUuid(row.extractionId),
      attemptNumber: readInteger(row.attemptNumber, 1),
      windowCount: readInteger(
        row.windowCount,
        1,
        contextExtractionWindowsMaximum,
      ),
    };
  }
  if (outcome === "busy") {
    const row = readRecord(value, ["outcome", "retryAt"]);
    return { outcome, retryAt: readTimestampText(row.retryAt) };
  }
  if (outcome === "already_extracted" || outcome === "already_ended") {
    const row = readRecord(value, ["outcome", "extractionId"]);
    return { outcome, extractionId: readUuid(row.extractionId) };
  }
  return bareOutcome(value, startBareOutcomes);
}

function beginResult(value: unknown): BeginContextExtractionWindowPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "begun") {
    const row = readRecord(value, [
      "outcome",
      "aiRunId",
      "model",
      "reasoningEffort",
      "promptTemplate",
      "outputSchema",
      "item",
      "roles",
      "segments",
    ]);
    if (!isRecord(row.outputSchema)) fail();
    const item = readRecord(row.item, ["kind", "title", "scope"]);
    return {
      outcome,
      aiRunId: readUuid(row.aiRunId),
      model: readNonEmptyString(row.model),
      reasoningEffort: readNullableString(row.reasoningEffort),
      promptTemplate: readNonEmptyString(row.promptTemplate),
      outputSchema: row.outputSchema,
      item: {
        kind: readNonEmptyString(item.kind),
        title: readNonEmptyString(item.title),
        scope: readMember(item.scope, scopes),
      },
      roles: array(row.roles, contextExtractionRolesMaximum).map((entry) => {
        const role = readRecord(entry, ["id", "title"]);
        return { id: readUuid(role.id), title: readNonEmptyString(role.title) };
      }),
      segments: array(row.segments, segmentsMaximum).map((entry) => {
        const segment = readRecord(entry, ["position", "text"]);
        return {
          position: readInteger(segment.position, 1),
          text: readNonEmptyString(segment.text),
        };
      }),
    };
  }
  if (outcome === "already_recorded") {
    const row = readRecord(value, ["outcome", "factsReturned", "factsKept"]);
    return {
      outcome,
      factsReturned: nonNegative(row.factsReturned),
      factsKept: nonNegative(row.factsKept),
    };
  }
  return bareOutcome(value, beginBareOutcomes);
}

function recordResult(value: unknown): RecordContextExtractionWindowPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "recorded" || outcome === "already_recorded") {
    const row = readRecord(value, ["outcome", "factsReturned", "factsKept"]);
    return {
      outcome,
      factsReturned: nonNegative(row.factsReturned),
      factsKept: nonNegative(row.factsKept),
    };
  }
  return bareOutcome(value, recordBareOutcomes);
}

function completeResult(
  value: unknown,
): CompleteContextItemExtractionPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "extracted" || outcome === "replayed") {
    const row = readRecord(value, [
      "outcome",
      "factsReturned",
      "factsKept",
      "buildRequestCount",
    ]);
    return {
      outcome,
      factsReturned: nonNegative(row.factsReturned),
      factsKept: nonNegative(row.factsKept),
      buildRequestCount: nonNegative(row.buildRequestCount),
    };
  }
  return bareOutcome(value, completeBareOutcomes);
}

function deadLetterResult(
  value: unknown,
): DeadLetterContextItemExtractionPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "dead_lettered" || outcome === "replayed") {
    const row = readRecord(value, ["outcome", "extractionId"]);
    return { outcome, extractionId: readUuid(row.extractionId) };
  }
  return bareOutcome(value, deadLetterBareOutcomes);
}

function requeueResult(value: unknown): RequeueContextItemExtractionsResult {
  const outcome = outcomeOf(value);
  if (outcome === "requeued") {
    const row = readRecord(value, [
      "outcome",
      "queuedCount",
      "redispatchedCount",
      "hasMore",
    ]);
    return {
      outcome,
      queuedCount: nonNegative(row.queuedCount),
      redispatchedCount: nonNegative(row.redispatchedCount),
      hasMore: readBoolean(row.hasMore),
    };
  }
  return bareOutcome(value, ["invalid_request"] as const);
}

function retryResult(value: unknown): RetryContextItemExtractionResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued") {
    const row = readRecord(value, [
      "outcome",
      "itemId",
      "extractionId",
      "attemptNumber",
      "outboxEventId",
    ]);
    return {
      outcome,
      itemId: readUuid(row.itemId),
      extractionId: readUuid(row.extractionId),
      attemptNumber: readInteger(row.attemptNumber, 1),
      outboxEventId: readUuid(row.outboxEventId),
    };
  }
  if (outcome === "already_queued" || outcome === "already_extracted") {
    const row = readRecord(value, ["outcome", "itemId"]);
    return { outcome, itemId: readUuid(row.itemId) };
  }
  return bareOutcome(value, retryBareOutcomes);
}

function recordParameters(command: RecordContextExtractionWindowCommand) {
  const succeeded = command.result.outcome === "succeeded";
  const facts =
    command.result.outcome === "succeeded"
      ? JSON.stringify(
          command.result.facts.map((fact) => ({
            scope: fact.scope,
            roleId: fact.roleId,
            sectionKey: fact.sectionKey,
            subject: fact.subject,
            statement: fact.statement,
            quotes: fact.quotes.map((quote) => ({
              quote: quote.quote,
              segmentPosition: quote.segmentPosition,
            })),
          })),
        )
      : null;
  const counts =
    command.result.outcome === "succeeded"
      ? JSON.stringify({
          returned: command.result.counts.returned,
          unquoted: command.result.counts.unquoted,
          scope: command.result.counts.scope,
          refused: command.result.counts.refused,
          privateIndividual: command.result.counts.privateIndividual,
          duplicate: command.result.counts.duplicate,
        })
      : null;
  if (
    !Number.isSafeInteger(command.inputTokenCount) ||
    command.inputTokenCount < 0 ||
    !Number.isSafeInteger(command.outputTokenCount) ||
    command.outputTokenCount < 0 ||
    !Number.isInteger(command.windowNumber) ||
    command.windowNumber < 1 ||
    command.windowNumber > contextExtractionWindowsMaximum
  )
    fail();
  const costMicroUsd =
    command.cost.status === "calculated" ? command.cost.costMicroUsd : null;
  if (costMicroUsd !== null && !Number.isSafeInteger(costMicroUsd)) fail();
  return {
    outcome: succeeded ? "succeeded" : "failed",
    errorCode:
      command.result.outcome === "failed" ? command.result.errorCode : null,
    retryable:
      command.result.outcome === "failed" ? command.result.retryable : null,
    facts,
    counts,
    costMicroUsd,
  };
}

/**
 * The extraction doors: the worker claims an item, opens and records the model call of each window,
 * completes the attempt, dead-letters it and sweeps for extractions that never ran; the web runtime
 * retries an item for a Member. The begin answer carries item text, and nothing else here returns
 * any. Every reader checks each key, so an unknown outcome or a drifted shape fails closed, and every
 * failure, whatever PostgreSQL said, becomes the caller's fixed error with no cause attached,
 * because a constraint failure can quote the row it refused.
 */
export function createContextItemExtractionRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ContextItemExtractionPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    startContextItemExtraction: (command) =>
      run(async () =>
        startResult(
          readSingleRow(
            await execute`select private.start_context_item_extraction(${identifier(command.itemId)}::uuid, ${identifier(command.outboxEventId)}::uuid, ${runId(command.workflowRunId)}::text, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    beginContextExtractionWindow: (command) =>
      run(async () => {
        if (
          !Number.isInteger(command.windowNumber) ||
          command.windowNumber < 1 ||
          command.windowNumber > contextExtractionWindowsMaximum
        )
          fail();
        return beginResult(
          readSingleRow(
            await execute`select private.begin_context_extraction_window(${identifier(command.extractionId)}::uuid, ${runId(command.workflowRunId)}::text, ${command.windowNumber}::integer)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    recordContextExtractionWindow: (command) =>
      run(async () => {
        const parameters = recordParameters(command);
        return recordResult(
          readSingleRow(
            await execute`select private.record_context_extraction_window(${identifier(command.extractionId)}::uuid, ${runId(command.workflowRunId)}::text, ${command.windowNumber}::integer, ${identifier(command.aiRunId)}::uuid, ${parameters.outcome}::text, ${parameters.errorCode}::text, ${parameters.retryable}::boolean, ${parameters.facts}::jsonb, ${parameters.counts}::jsonb, ${command.inputTokenCount}::integer, ${command.outputTokenCount}::integer, ${command.usageMeasurementStatus}::text, ${command.providerResponseId}::text, ${parameters.costMicroUsd}::bigint, ${command.cost.status}::text)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    completeContextItemExtraction: (command) =>
      run(async () =>
        completeResult(
          readSingleRow(
            await execute`select private.complete_context_item_extraction(${identifier(command.extractionId)}::uuid, ${runId(command.workflowRunId)}::text, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    deadLetterContextItemExtraction: (command) =>
      run(async () =>
        deadLetterResult(
          readSingleRow(
            await execute`select private.dead_letter_context_item_extraction(${identifier(command.itemId)}::uuid, ${runId(command.workflowRunId)}::text)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    requeueContextItemExtractions: (command) =>
      run(async () => {
        if (
          !Number.isInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 100
        )
          fail();
        return requeueResult(
          readSingleRow(
            await execute`select private.requeue_context_item_extractions(${command.limit}::integer, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    retryContextItemExtraction: (actor, command) =>
      run(async () =>
        retryResult(
          readSingleRow(
            await execute`select private.retry_context_item_extraction(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.itemId)}::uuid, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
  };
}
