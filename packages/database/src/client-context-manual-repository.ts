import type {
  AddMemberContextItemPortResult,
  ClientContextManualPort,
  ImportRoleInputsAsContextResult,
  RemoveMemberContextItemResult,
} from "@provena/application";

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

const addBareOutcomes = [
  "not_found",
  "company_archived",
  "role_archived",
  "empty_content",
  "invalid_text",
  "too_large",
  "idempotency_conflict",
  "invalid_request",
  "actor_forbidden",
] as const;

const removeBareOutcomes = [
  "connector_item",
  "not_found",
  "invalid_request",
  "actor_forbidden",
] as const;

const importLimitMaximum = 100;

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

function addResult(value: unknown): AddMemberContextItemPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "added") {
    const row = readRecord(value, ["outcome", "itemId", "outboxEventId"]);
    return {
      outcome: "added",
      itemId: readUuid(row.itemId),
      outboxEventId: readUuid(row.outboxEventId),
    };
  }
  if (outcome === "duplicate") {
    const row = readRecord(value, ["outcome", "itemId"]);
    return { outcome: "duplicate", itemId: readUuid(row.itemId) };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      addBareOutcomes,
    ),
  };
}

function removeResult(value: unknown): RemoveMemberContextItemResult {
  const outcome = outcomeOf(value);
  if (outcome === "removed") {
    const row = readRecord(value, ["outcome", "itemId", "outboxEventId"]);
    return {
      outcome: "removed",
      itemId: readUuid(row.itemId),
      outboxEventId: readUuid(row.outboxEventId),
    };
  }
  if (outcome === "already_removed") {
    const row = readRecord(value, ["outcome", "itemId"]);
    return { outcome: "already_removed", itemId: readUuid(row.itemId) };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      removeBareOutcomes,
    ),
  };
}

function importResult(value: unknown): ImportRoleInputsAsContextResult {
  if (outcomeOf(value) !== "imported")
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "invalid_request",
      ] as const),
    };
  const row = readRecord(value, [
    "outcome",
    "importedCount",
    "duplicateCount",
    "refusedCount",
    "hasMore",
  ]);
  const importedCount = readInteger(row.importedCount, 0, importLimitMaximum);
  const duplicateCount = readInteger(row.duplicateCount, 0, importLimitMaximum);
  const refusedCount = readInteger(row.refusedCount, 0, importLimitMaximum);
  if (importedCount + duplicateCount + refusedCount > importLimitMaximum)
    fail();
  return {
    outcome: "imported",
    importedCount,
    duplicateCount,
    refusedCount,
    hasMore: readBoolean(row.hasMore),
  };
}

/**
 * The doors behind the manual path: two Member doors for the web runtime and the import for the
 * worker. The text goes to the database as a bound parameter and comes back as nothing: every
 * answer is a closed outcome, identifiers and counts, and every reader checks each key. Every
 * failure, whatever PostgreSQL said, becomes the caller's fixed error with no cause attached,
 * because a constraint failure can quote the row it refused.
 */
export function createClientContextManualRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientContextManualPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    addMemberContextItem: (actor, command) =>
      run(async () => {
        if (
          typeof command.content !== "string" ||
          typeof command.title !== "string"
        )
          fail();
        const roleId =
          command.roleId === null ? null : identifier(command.roleId);
        return addResult(
          readSingleRow(
            await execute`select private.add_member_context_item(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${roleId}::uuid, ${command.kind}::text, ${command.sourceGroup}::text, ${command.title}::text, ${command.content}::text, ${identifier(command.idempotencyKey)}::uuid, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    removeMemberContextItem: (actor, command) =>
      run(async () =>
        removeResult(
          readSingleRow(
            await execute`select private.remove_member_context_item(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.itemId)}::uuid, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    importRoleInputsAsContext: (command) =>
      run(async () => {
        if (
          !Number.isInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > importLimitMaximum
        )
          fail();
        return importResult(
          readSingleRow(
            await execute`select private.import_role_inputs_as_context(${command.limit}::integer, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
  };
}
