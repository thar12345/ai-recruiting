import type {
  ClientContextIntakePort,
  ContextItemPartResult,
} from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const bareOutcomes = [
  "source_not_allowed",
  "too_large",
  "limit_reached",
  "not_found",
  "part_conflict",
  "idempotency_conflict",
  "invalid_request",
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

function partResult(value: unknown): ContextItemPartResult {
  const outcome = outcomeOf(value);
  if (outcome === "accepted") {
    const row = readRecord(value, ["outcome", "itemId", "outboxEventId"]);
    return {
      outcome: "accepted",
      itemId: readUuid(row.itemId),
      outboxEventId: readNullableUuid(row.outboxEventId),
    };
  }
  if (outcome === "received") {
    const row = readRecord(value, [
      "outcome",
      "itemId",
      "receivedPartCount",
      "partCount",
    ]);
    const partCount = readInteger(row.partCount, 2, 50);
    return {
      outcome: "received",
      itemId: readUuid(row.itemId),
      receivedPartCount: readInteger(row.receivedPartCount, 1, partCount - 1),
      partCount,
    };
  }
  if (outcome === "duplicate") {
    const row = readRecord(value, ["outcome", "itemId"]);
    return { outcome: "duplicate", itemId: readUuid(row.itemId) };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, bareOutcomes),
  };
}

/**
 * The worker door that accepts one part of a context item. The text goes to
 * the database as a bound parameter and comes back as nothing: the door's
 * answer is a closed outcome and identifiers, and every reader checks each
 * key. Every failure, whatever PostgreSQL said, becomes the caller's fixed
 * error with no cause attached, because a constraint failure can quote the
 * row it refused.
 */
export function createClientContextItemRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientContextIntakePort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    acceptContextItemPart: (command) =>
      run(async () => {
        const roleId =
          command.roleId === null ? null : identifier(command.roleId);
        if (
          !Number.isInteger(command.partIndex) ||
          !Number.isInteger(command.partCount) ||
          typeof command.content !== "string"
        ) {
          fail();
        }
        const value = readSingleRow(
          await execute`select private.accept_context_item_part(${identifier(command.connectionId)}::uuid, ${identifier(command.companyId)}::uuid, ${roleId}::uuid, ${command.kind}::text, ${command.sourceGroup}::text, ${command.originLabel}::text, ${command.title}::text, ${command.sourceUrl}::text, ${command.sourceDatedOn}::date, ${command.itemKey}::text, ${command.partIndex}::integer, ${command.partCount}::integer, ${command.content}::text, ${command.idempotencyKey}::text, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
          ["value"],
        ).value;
        return partResult(value);
      }),
  };
}
