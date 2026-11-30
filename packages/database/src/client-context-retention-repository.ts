import type {
  ClientContextRetentionPort,
  DeleteExpiredContextRecordsResult,
  ProcessContextDeletionRequestsResult,
  RedactExpiredContextItemsResult,
  RequestContextDeletionPortResult,
} from "@provena/application";
import {
  contextDeletionScopes,
  contextExpiredRecordBatchMaximum,
  contextRetentionBatchItemMaximum,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const requestBareOutcomes = [
  "not_found",
  "idempotency_conflict",
  "invalid_request",
  "actor_forbidden",
] as const;

function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}

function nullableIdentifier(value: string | null): string | null {
  return value === null ? null : identifier(value);
}

function limitOf(value: number, maximum: number): number {
  if (!Number.isInteger(value) || value < 1 || value > maximum) fail();
  return value;
}

function requestResult(value: unknown): RequestContextDeletionPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "recorded" || outcome === "already_pending") {
    const row = readRecord(value, ["outcome", "requestId"]);
    return {
      outcome: readMember(row.outcome, [
        "recorded",
        "already_pending",
      ] as const),
      requestId: readUuid(row.requestId),
    };
  }
  if (outcome === "already_redacted") {
    const row = readRecord(value, ["outcome", "itemId"]);
    return { outcome: "already_redacted", itemId: readUuid(row.itemId) };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      requestBareOutcomes,
    ),
  };
}

function refused(value: unknown): { outcome: "invalid_request" } {
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "invalid_request",
    ] as const),
  };
}

function processResult(
  value: unknown,
  limit: number,
): ProcessContextDeletionRequestsResult {
  if (outcomeOf(value) !== "processed") return refused(value);
  const row = readRecord(value, [
    "outcome",
    "completedCount",
    "itemCount",
    "purgedCount",
    "hasMore",
  ]);
  return {
    outcome: "processed",
    completedCount: readInteger(row.completedCount, 0),
    itemCount: readInteger(row.itemCount, 0, limit),
    purgedCount: readInteger(row.purgedCount, 0, limit),
    hasMore: readBoolean(row.hasMore),
  };
}

function redactResult(
  value: unknown,
  limit: number,
): RedactExpiredContextItemsResult {
  if (outcomeOf(value) !== "redacted") return refused(value);
  const row = readRecord(value, [
    "outcome",
    "datedCount",
    "clearedCount",
    "redactedCount",
    "hasMore",
  ]);
  return {
    outcome: "redacted",
    datedCount: readInteger(row.datedCount, 0),
    clearedCount: readInteger(row.clearedCount, 0),
    redactedCount: readInteger(row.redactedCount, 0, limit),
    hasMore: readBoolean(row.hasMore),
  };
}

function deleteResult(
  value: unknown,
  limit: number,
): DeleteExpiredContextRecordsResult {
  if (outcomeOf(value) !== "deleted") return refused(value);
  const row = readRecord(value, [
    "outcome",
    "receivingItemCount",
    "refusalCount",
    "callCount",
    "idempotencyRecordCount",
    "authorizationRequestCount",
    "questionTextCount",
    "hasMore",
  ]);
  return {
    outcome: "deleted",
    receivingItemCount: readInteger(row.receivingItemCount, 0, limit),
    refusalCount: readInteger(row.refusalCount, 0, limit),
    callCount: readInteger(row.callCount, 0, limit),
    idempotencyRecordCount: readInteger(row.idempotencyRecordCount, 0, limit),
    authorizationRequestCount: readInteger(
      row.authorizationRequestCount,
      0,
      limit,
    ),
    questionTextCount: readInteger(row.questionTextCount, 0, limit),
    hasMore: readBoolean(row.hasMore),
  };
}

/**
 * The doors behind retention: the Member door that records a client's deletion request for the web
 * runtime, and the three doors the redaction function calls for the worker. Every answer is a closed
 * outcome, identifiers and counts, and every reader checks each key. Every failure, whatever
 * PostgreSQL said, becomes the caller's fixed error with no cause attached, because a constraint
 * failure can quote the row it refused.
 */
export function createClientContextRetentionRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientContextRetentionPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    requestContextDeletion: (actor, command) =>
      run(async () => {
        const scope = readMember(command.scope, contextDeletionScopes);
        return requestResult(
          readSingleRow(
            await execute`select private.request_context_deletion(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${scope}::text, ${nullableIdentifier(command.connectionId)}::uuid, ${nullableIdentifier(command.itemId)}::uuid, ${identifier(command.idempotencyKey)}::uuid, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    processContextDeletionRequests: (command) =>
      run(async () => {
        const limit = limitOf(command.limit, contextRetentionBatchItemMaximum);
        return processResult(
          readSingleRow(
            await execute`select private.process_context_deletion_requests(${limit}::integer, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
          limit,
        );
      }),
    redactExpiredContextItems: (command) =>
      run(async () => {
        const limit = limitOf(command.limit, contextRetentionBatchItemMaximum);
        return redactResult(
          readSingleRow(
            await execute`select private.redact_expired_context_items(${limit}::integer, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
          limit,
        );
      }),
    deleteExpiredContextRecords: (command) =>
      run(async () => {
        const limit = limitOf(command.limit, contextExpiredRecordBatchMaximum);
        return deleteResult(
          readSingleRow(
            await execute`select private.delete_expired_context_records(${limit}::integer, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
          limit,
        );
      }),
  };
}
