import type {
  AskClientAssistantPortResult,
  ClientContextFollowUpPort,
  ContextMemberQuestionRecord,
  LoadContextFollowUpPlanPortResult,
  LoadContextFollowUpStatusPortResult,
  RequestContextFollowUpPortResult,
} from "@provena/application";
import {
  clientContextSourceGroups,
  contextAskCodes,
  contextAskCodesFor,
  contextAskOutcomes,
  contextAskScopes,
  contextBrainCoverages,
  contextBrainSectionsFor,
  contextFollowUpAsksMaximum,
  contextMemberQuestionHistoryMaximum,
  contextMemberQuestionMaximumCharacters,
  contextRequestStatuses,
  type ContextAskScope,
  type ContextFollowUpAskHistory,
  type ContextFollowUpConnection,
  type ContextFollowUpState,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readNullableUuid,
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
function time(value: unknown): Date {
  return new Date(readTimestampText(value));
}
function nullableTime(value: unknown): Date | null {
  return value === null ? null : time(value);
}
function array(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value as readonly unknown[];
}

const connectionsMaximum = 200;

function connection(value: unknown): ContextFollowUpConnection {
  const row = readRecord(value, ["reportedSourceGroups", "sourcesReportedAt"]);
  if ((row.reportedSourceGroups === null) !== (row.sourcesReportedAt === null))
    fail();
  const groups =
    row.reportedSourceGroups === null
      ? null
      : array(row.reportedSourceGroups, clientContextSourceGroups.length).map(
          (group) => readMember(group, clientContextSourceGroups),
        );
  if (groups !== null && new Set(groups).size !== groups.length) fail();
  return {
    reportedSourceGroups: groups,
    sourcesReportedAt: nullableTime(row.sourcesReportedAt),
  };
}

function askHistory(value: unknown): ContextFollowUpAskHistory {
  const row = readRecord(value, [
    "askCode",
    "waitingSince",
    "lastFoundAt",
    "lastNothingFoundAt",
    "lastSourceUnavailableAt",
    "lastDeclinedAt",
  ]);
  return {
    askCode: readMember(row.askCode, contextAskCodes),
    waitingSince: nullableTime(row.waitingSince),
    lastFoundAt: nullableTime(row.lastFoundAt),
    lastNothingFoundAt: nullableTime(row.lastNothingFoundAt),
    lastSourceUnavailableAt: nullableTime(row.lastSourceUnavailableAt),
    lastDeclinedAt: nullableTime(row.lastDeclinedAt),
  };
}

/** The state document of `private.context_follow_up_state`, checked key by key and against the catalogues. */
function stateOf(value: unknown): ContextFollowUpState {
  const row = readRecord(value, [
    "scope",
    "versionNumber",
    "sections",
    "hasSeniorityBand",
    "hasActiveConnection",
    "connections",
    "asks",
    "openGapFollowUpId",
    "openMemberQuestionId",
    "readAt",
  ]);
  const scope: ContextAskScope = readMember(row.scope, contextAskScopes);
  const versionNumber =
    row.versionNumber === null ? null : readInteger(row.versionNumber, 1);
  const order = contextBrainSectionsFor(scope);
  const sections = array(row.sections, order.length).map((entry) => {
    const section = readRecord(entry, ["sectionKey", "coverage"]);
    return {
      sectionKey: readMember(section.sectionKey, order),
      coverage: readMember(section.coverage, contextBrainCoverages),
    };
  });
  if (
    new Set(sections.map((section) => section.sectionKey)).size !==
      sections.length ||
    sections.length !== (versionNumber === null ? 0 : order.length)
  )
    fail();
  if ((scope === "company") !== (row.hasSeniorityBand === null)) fail();
  const asks = array(row.asks, contextAskCodesFor(scope).length).map(
    askHistory,
  );
  const catalogue = contextAskCodesFor(scope);
  if (
    asks.length !== catalogue.length ||
    asks.some((entry, index) => entry.askCode !== catalogue[index])
  )
    fail();
  return {
    scope,
    versionNumber,
    sections,
    hasSeniorityBand:
      row.hasSeniorityBand === null ? null : readBoolean(row.hasSeniorityBand),
    hasActiveConnection: readBoolean(row.hasActiveConnection),
    connections: array(row.connections, connectionsMaximum).map(connection),
    asks,
    openGapFollowUpId: readNullableUuid(row.openGapFollowUpId),
    openMemberQuestionId: readNullableUuid(row.openMemberQuestionId),
    readAt: time(row.readAt),
  };
}

function planResult(value: unknown): LoadContextFollowUpPlanPortResult {
  if (outcomeOf(value) !== "loaded") {
    return {
      outcome: bare(value, [
        "not_found",
        "not_eligible",
        "superseded",
        "invalid_request",
      ]),
    };
  }
  const row = readRecord(value, [
    "outcome",
    "buildId",
    "companyId",
    "roleId",
    "followUpRequestId",
    "state",
  ]);
  const state = stateOf(row.state);
  const roleId = readNullableUuid(row.roleId);
  if ((state.scope === "role") !== (roleId !== null)) fail();
  return {
    outcome: "loaded",
    buildId: readUuid(row.buildId),
    companyId: readUuid(row.companyId),
    roleId,
    followUpRequestId: readNullableUuid(row.followUpRequestId),
    state,
  };
}

function requestResult(
  value: unknown,
  sent: readonly string[],
): RequestContextFollowUpPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued") {
    const row = readRecord(value, [
      "outcome",
      "requestId",
      "askCodes",
      "outboxEventId",
    ]);
    // The request holds some of the codes it was offered, never one it was not.
    const askCodes = array(row.askCodes, contextFollowUpAsksMaximum).map(
      (code) => readMember(code, sent),
    );
    if (askCodes.length < 1 || new Set(askCodes).size !== askCodes.length)
      fail();
    return {
      outcome: "queued",
      requestId: readUuid(row.requestId),
      askCodes,
      outboxEventId: readUuid(row.outboxEventId),
    };
  }
  if (outcome === "already_queued" || outcome === "already_open") {
    const row = readRecord(value, ["outcome", "requestId"]);
    return { outcome, requestId: readUuid(row.requestId) };
  }
  return {
    outcome: bare(value, [
      "nothing_to_ask",
      "no_active_connection",
      "not_found",
      "not_eligible",
      "superseded",
      "invalid_request",
    ]),
  };
}

function askResult(value: unknown): AskClientAssistantPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued") {
    const row = readRecord(value, ["outcome", "requestId", "outboxEventId"]);
    return {
      outcome: "queued",
      requestId: readUuid(row.requestId),
      outboxEventId: readUuid(row.outboxEventId),
    };
  }
  if (outcome === "already_open") {
    const row = readRecord(value, ["outcome", "requestId"]);
    return { outcome: "already_open", requestId: readUuid(row.requestId) };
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

function memberQuestion(value: unknown): ContextMemberQuestionRecord {
  const row = readRecord(value, [
    "requestId",
    "askId",
    "status",
    "queuedAt",
    "askedByMemberId",
    "questionText",
    "answeredItemCount",
    "lastOutcome",
    "lastReportedAt",
  ]);
  const questionText = row.questionText;
  if (
    questionText !== null &&
    (typeof questionText !== "string" ||
      Array.from(questionText).length < 1 ||
      Array.from(questionText).length > contextMemberQuestionMaximumCharacters)
  )
    fail();
  if ((row.lastOutcome === null) !== (row.lastReportedAt === null)) fail();
  return {
    requestId: readUuid(row.requestId),
    askId: readUuid(row.askId),
    status: readMember(row.status, contextRequestStatuses),
    queuedAt: readTimestampText(row.queuedAt),
    askedByMemberId: readUuid(row.askedByMemberId),
    questionText,
    answeredItemCount: readInteger(row.answeredItemCount, 0),
    lastOutcome: readNullableMember(row.lastOutcome, contextAskOutcomes),
    lastReportedAt:
      row.lastReportedAt === null
        ? null
        : readTimestampText(row.lastReportedAt),
  };
}

function statusResult(value: unknown): LoadContextFollowUpStatusPortResult {
  if (outcomeOf(value) !== "loaded") {
    return {
      outcome: bare(value, ["actor_forbidden", "invalid_request", "not_found"]),
    };
  }
  const row = readRecord(value, ["outcome", "state", "memberQuestions"]);
  return {
    outcome: "loaded",
    state: stateOf(row.state),
    memberQuestions: array(
      row.memberQuestions,
      contextMemberQuestionHistoryMaximum,
    ).map(memberQuestion),
  };
}

/**
 * The doors behind follow-ups: the plan read and the follow-up write for the worker, the question
 * and status doors for the web runtime. Every answer is read by its exact keys and checked against
 * the catalogues, and every failure, whatever PostgreSQL said, becomes the caller's fixed error
 * with no cause attached: a constraint error could quote a Member's question.
 */
export function createClientContextFollowUpRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientContextFollowUpPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadContextFollowUpPlan: (buildId) =>
      run(async () =>
        planResult(
          document(
            await execute`select private.load_context_follow_up_plan(${identifier(buildId)}::uuid)::jsonb as value`,
          ),
        ),
      ),
    requestContextFollowUp: (command) =>
      run(async () => {
        if (
          command.askCodes.length < 1 ||
          command.askCodes.length > contextFollowUpAsksMaximum
        )
          fail();
        const askCodes = [...command.askCodes];
        const answer = document(
          await execute`select private.request_context_follow_up(${identifier(command.buildId)}::uuid, ${askCodes}::text[], ${identifier(command.correlationId)}::uuid)::jsonb as value`,
        );
        return requestResult(answer, askCodes);
      }),
    askClientAssistant: (actor, command) =>
      run(async () => {
        const roleId =
          command.roleId === null ? null : identifier(command.roleId);
        return askResult(
          document(
            await execute`select private.ask_client_assistant(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${roleId}::uuid, ${command.questionText}::text, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
          ),
        );
      }),
    loadContextFollowUpStatus: (actor, command) =>
      run(async () => {
        const roleId =
          command.roleId === null ? null : identifier(command.roleId);
        return statusResult(
          document(
            await execute`select private.load_context_follow_up_status(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${roleId}::uuid)::jsonb as value`,
          ),
        );
      }),
  };
}
