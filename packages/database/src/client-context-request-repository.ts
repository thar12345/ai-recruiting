import type {
  ClientContextRequestPort,
  LoadOpenContextAsksPortResult,
  OpenContextAskRecord,
  RecordContextAskResultsResult,
  RequestContextRefreshResult,
  RequestRoleContextResult,
  SweepContextRequestsResult,
} from "@provena/application";
import {
  clientContextSourceGroups,
  contextAskMemberQuestionCode,
  contextOpenAsksMaximum,
  contextRequestAskCodes,
  contextRequestKinds,
  contextRequestResultsMaximum,
  contextRequestStatuses,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}
function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}
function bare<T extends string>(value: unknown, outcomes: readonly T[]): T {
  return readMember(readRecord(value, ["outcome"]).outcome, outcomes);
}

const requestKeys = [
  "outcome",
  "requestId",
  "kind",
  "status",
  "outboxEventId",
] as const;

function requestAnswer(value: unknown) {
  const row = readRecord(value, requestKeys);
  return {
    requestId: readUuid(row.requestId),
    kind: readMember(row.kind, contextRequestKinds),
    status: readMember(row.status, contextRequestStatuses),
    outboxEventId:
      row.outboxEventId === null ? null : readUuid(row.outboxEventId),
  };
}

function roleContextResult(value: unknown): RequestRoleContextResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued" || outcome === "already_queued") {
    const answer = requestAnswer(value);
    if (outcome === "queued") {
      if (answer.outboxEventId === null) fail();
      return { outcome, ...answer, outboxEventId: answer.outboxEventId };
    }
    if (answer.outboxEventId !== null) fail();
    return { outcome, ...answer, outboxEventId: null };
  }
  return {
    outcome: bare(value, [
      "no_active_connection",
      "not_found",
      "actor_forbidden",
      "invalid_request",
    ]),
  };
}

function refreshResult(value: unknown): RequestContextRefreshResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued" || outcome === "already_open") {
    const answer = requestAnswer(value);
    if (outcome === "queued") {
      if (answer.outboxEventId === null) fail();
      return { outcome, ...answer, outboxEventId: answer.outboxEventId };
    }
    if (answer.outboxEventId !== null) fail();
    return { outcome, ...answer, outboxEventId: null };
  }
  return {
    outcome: bare(value, [
      "no_active_connection",
      "not_found",
      "actor_forbidden",
      "invalid_request",
    ]),
  };
}

function sweepResult(value: unknown): SweepContextRequestsResult {
  if (outcomeOf(value) !== "swept")
    return { outcome: bare(value, ["invalid_request"]) };
  const row = readRecord(value, [
    "outcome",
    "expiredCount",
    "cancelledCount",
    "queuedCount",
    "hasMore",
  ]);
  return {
    outcome: "swept",
    expiredCount: readInteger(row.expiredCount, 0),
    cancelledCount: readInteger(row.cancelledCount, 0),
    queuedCount: readInteger(row.queuedCount, 0),
    hasMore: readBoolean(row.hasMore),
  };
}

const openAskKeys = [
  "requestId",
  "requestKind",
  "requestStatus",
  "expiresAt",
  "fulfilledAt",
  "askId",
  "askCode",
  "roleId",
  "roleTitle",
  "roleReference",
  "questionText",
] as const;

function openAsk(value: unknown): OpenContextAskRecord {
  const row = readRecord(value, openAskKeys);
  return {
    requestId: readUuid(row.requestId),
    requestKind: readMember(row.requestKind, contextRequestKinds),
    requestStatus: readMember(row.requestStatus, contextRequestStatuses),
    expiresAt: readTimestampText(row.expiresAt),
    fulfilledAt: readNullableTimestampText(row.fulfilledAt),
    askId: readUuid(row.askId),
    askCode: readMember(row.askCode, contextRequestAskCodes),
    roleId: row.roleId === null ? null : readUuid(row.roleId),
    roleTitle: readNullableString(row.roleTitle),
    roleReference:
      row.roleReference === null ? null : readUuid(row.roleReference),
    questionText: readNullableString(row.questionText),
  };
}

function loadResult(value: unknown): LoadOpenContextAsksPortResult {
  if (outcomeOf(value) !== "loaded")
    return { outcome: bare(value, ["not_found", "invalid_request"]) };
  const row = readRecord(value, [
    "outcome",
    "companyName",
    "allowedSourceGroups",
    "asks",
    "truncated",
  ]);
  if (!Array.isArray(row.allowedSourceGroups) || !Array.isArray(row.asks))
    fail();
  if (row.asks.length > contextOpenAsksMaximum) fail();
  const allowedSourceGroups = row.allowedSourceGroups.map((group) =>
    readMember(group, clientContextSourceGroups),
  );
  if (new Set(allowedSourceGroups).size !== allowedSourceGroups.length) fail();
  const asks = row.asks.map(openAsk);
  for (const ask of asks) {
    // A Role ask names its Role and its reference, and a Company ask names neither.
    if (
      (ask.roleId === null) !== (ask.roleTitle === null) ||
      (ask.roleId === null) !== (ask.roleReference === null) ||
      // Question text is set exactly on a Member question.
      (ask.askCode === contextAskMemberQuestionCode) !==
        (ask.questionText !== null)
    )
      fail();
  }
  return {
    outcome: "loaded",
    companyName: readNonEmptyString(row.companyName),
    allowedSourceGroups,
    asks,
    truncated: readBoolean(row.truncated),
  };
}

function recordResult(value: unknown): RecordContextAskResultsResult {
  const outcome = outcomeOf(value);
  if (outcome === "recorded") {
    const row = readRecord(value, [
      "outcome",
      "requestId",
      "status",
      "recordedCount",
      "alreadyReportedCount",
      "openAskCount",
    ]);
    const recordedCount = readInteger(
      row.recordedCount,
      0,
      contextRequestResultsMaximum,
    );
    const alreadyReportedCount = readInteger(
      row.alreadyReportedCount,
      0,
      contextRequestResultsMaximum,
    );
    if (recordedCount + alreadyReportedCount > contextRequestResultsMaximum)
      fail();
    return {
      outcome: "recorded",
      requestId: readUuid(row.requestId),
      status: readMember(row.status, contextRequestStatuses),
      recordedCount,
      alreadyReportedCount,
      openAskCount: readInteger(row.openAskCount, 0, 50),
    };
  }
  if (outcome === "request_closed") {
    const row = readRecord(value, ["outcome", "requestId", "status"]);
    return {
      outcome: "request_closed",
      requestId: readUuid(row.requestId),
      status: readMember(row.status, contextRequestStatuses),
    };
  }
  return { outcome: bare(value, ["not_found", "invalid_request"]) };
}

/**
 * The doors behind context requests: two Member doors for the web runtime and the sweep, the read of
 * open asks and the report door for the worker. Every answer is read by its exact keys, every ask
 * code is checked against the catalogue's list, and every failure, whatever PostgreSQL said,
 * becomes the caller's fixed error with no cause attached.
 */
export function createClientContextRequestRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientContextRequestPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    requestRoleContext: (actor, command) =>
      run(async () =>
        roleContextResult(
          document(
            await execute`select private.request_role_context(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.roleId)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    requestContextRefresh: (actor, command) =>
      run(async () => {
        const roleId =
          command.roleId === null ? null : identifier(command.roleId);
        return refreshResult(
          document(
            await execute`select private.request_context_refresh(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${roleId}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
    sweepContextRequests: (command) =>
      run(async () => {
        if (
          !Number.isInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 500
        )
          fail();
        return sweepResult(
          document(
            await execute`select private.sweep_context_requests(${command.limit}::integer, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
    loadOpenContextAsks: (scope) =>
      run(async () =>
        loadResult(
          document(
            await execute`select private.load_open_context_asks(${identifier(scope.connectionId)}::uuid, ${identifier(scope.companyId)}::uuid) as value`,
          ),
        ),
      ),
    recordContextAskResults: (scope, command) =>
      run(async () => {
        if (
          command.results.length < 1 ||
          command.results.length > contextRequestResultsMaximum
        )
          fail();
        const results = JSON.stringify(
          command.results.map((entry) => ({
            askId: identifier(entry.askId),
            outcome: entry.outcome,
          })),
        );
        return recordResult(
          document(
            await execute`select private.record_context_ask_results(${identifier(scope.connectionId)}::uuid, ${identifier(scope.companyId)}::uuid, ${identifier(command.requestId)}::uuid, ${results}::jsonb, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
  };
}
