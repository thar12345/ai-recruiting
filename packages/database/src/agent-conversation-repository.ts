import {
  agentConversationVisibilities,
  agentFocusSources,
  agentMessageAuthors,
  agentMessageStatuses,
  agentTitleSources,
  agentToolCallStatuses,
  agentToolPersonalData,
  agentToolTiers,
  agentTurnAuditVias,
  agentTurnErrorCodes,
  agentTurnStatuses,
} from "@provena/application";
import type {
  AgentConversationCursor,
  AgentConversationDetail,
  AgentConversationHead,
  AgentConversationItem,
  AgentConversationListItem,
  AgentConversationPage,
  AgentConversationPort,
  AgentJsonObject,
  AgentJsonValue,
  AgentTurnAuditAction,
  AgentTurnAuditPort,
  AgentTurnContext,
  AgentTurnContextHistoryTurn,
  AgentTurnContextMessage,
  AgentTurnContextToolCall,
  AgentTurnRunnerPort,
  AgentTurnSummary,
  ArchiveAgentConversationResult,
  BeginAgentToolCallResult,
  CompleteAgentTurnResult,
  FailAgentTurnResult,
  FindAgentConversationForRoleResult,
  ListAgentConversationsResult,
  LoadAgentConversationHeadResult,
  LoadAgentConversationResult,
  LoadAgentTurnAuditResult,
  LoadAgentTurnContextResult,
  LoadAgentTurnControlResult,
  MarkAgentConversationViewedResult,
  RecordAgentTurnStepResult,
  RenameAgentConversationResult,
  RequestAgentTurnResult,
  RestoreAgentConversationResult,
  SetAgentConversationFocusResult,
  SetAgentConversationVisibilityResult,
  SettleAgentToolCallResult,
  StopAgentTurnResult,
} from "@provena/application";
import { aiRunCostArguments } from "./ai-run-cost.ts";

/**
 * Worker-only retention sweep of agent chat: the daily cron calls it in
 * batches and reports only the counts it returns.
 */
export interface AgentTranscriptRedactionStore {
  readonly redactExpiredAgentTranscripts: (
    request: Readonly<{ batchSize: number; now: Date }>,
  ) => Promise<
    Readonly<{ providerStatesCleared: number; toolCallsRedacted: number }>
  >;
}

/**
 * Adapts the protected agent conversation doors to the application ports. Every
 * result is read with exact keys and closed outcomes, so a database revision
 * this adapter was not written for is refused instead of half-read. Nothing
 * here logs or echoes message text, tool payloads or provider state.
 */
export type AgentConversationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;
const maximumJsonDepth = 64;

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: unknown, keys: readonly string[]): Row {
  if (!isRecord(value)) throw new TypeError("Invalid agent conversation row.");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid agent conversation fields.");
  return value;
}

function onlyRow(value: unknown, keys: readonly string[]): Row {
  if (!Array.isArray(value) || value.length !== 1)
    throw new TypeError("Invalid agent conversation result.");
  return exactKeys(value[0], keys);
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value))
    throw new TypeError("Invalid agent conversation identifier.");
  return value;
}

function readText(value: unknown): string {
  if (typeof value !== "string")
    throw new TypeError("Invalid agent conversation text.");
  return value;
}

function readInteger(value: unknown, minimum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    throw new TypeError("Invalid agent conversation number.");
  return value;
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw new TypeError("Invalid agent conversation flag.");
  return value;
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) && typeof value !== "string")
    throw new TypeError("Invalid agent conversation timestamp.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TypeError("Invalid agent conversation timestamp.");
  return date;
}

function readLockVersion(value: unknown): string {
  if (typeof value !== "string" || !lockVersionPattern.test(value))
    throw new TypeError("Invalid agent conversation version.");
  return value;
}

function readJson(value: unknown, depth = 0): AgentJsonValue {
  if (depth > maximumJsonDepth)
    throw new TypeError("Invalid agent conversation payload.");
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("Invalid agent conversation payload.");
    return value;
  }
  if (Array.isArray(value))
    return value.map((entry) => readJson(entry, depth + 1));
  if (!isRecord(value))
    throw new TypeError("Invalid agent conversation payload.");
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      readJson(entry, depth + 1),
    ]),
  );
}

function readMember<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined)
    throw new TypeError("Invalid agent conversation vocabulary.");
  return found;
}

function nullable<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === null ? null : read(value);
}

function allNull(row: Row, keys: readonly string[]): void {
  if (keys.some((key) => row[key] !== null))
    throw new TypeError("Invalid agent conversation refusal.");
}

function refusal<Outcome extends string>(
  outcomes: readonly Outcome[],
  value: unknown,
): Outcome {
  const found = outcomes.find((candidate) => candidate === value);
  if (found === undefined)
    throw new TypeError("Invalid agent conversation outcome.");
  return found;
}

const actorRefusals = [
  "actor_forbidden",
  "invalid_request",
  "not_found",
] as const;
const runnerRefusals = [...actorRefusals, "stale"] as const;

// ---------------------------------------------------------------------------
// Turn door readers
// ---------------------------------------------------------------------------

const requestKeys = [
  "outcome",
  "conversationId",
  "turnId",
  "turnSequence",
  "turnStatus",
  "runnerToken",
  "leaseExpiresAt",
  "promptVersionId",
  "provider",
  "model",
  "reasoningEffort",
  "promptTemplate",
] as const;
const requestRefusals = [
  "actor_forbidden",
  "conversation_archived",
  "focus_not_found",
  "idempotency_conflict",
  "invalid_request",
  "member_rate_limited",
  "member_turn_limit",
  "not_found",
  "prompt_unavailable",
  "retry_not_allowed",
  "turn_in_progress",
] as const;

function readRequest(value: unknown): RequestAgentTurnResult {
  const row = onlyRow(value, requestKeys);
  if (row.outcome === "started")
    return Object.freeze({
      outcome: "started",
      conversationId: readUuid(row.conversationId),
      turnId: readUuid(row.turnId),
      turnSequence: readInteger(row.turnSequence, 1),
      runnerToken: readUuid(row.runnerToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt),
      prompt: Object.freeze({
        versionId: readUuid(row.promptVersionId),
        provider: readText(row.provider),
        model: readText(row.model),
        reasoningEffort: nullable(row.reasoningEffort, readText),
        template: readText(row.promptTemplate),
      }),
    });
  if (row.outcome === "replayed") {
    allNull(row, [
      "runnerToken",
      "leaseExpiresAt",
      "promptVersionId",
      "provider",
      "model",
      "reasoningEffort",
      "promptTemplate",
    ]);
    return Object.freeze({
      outcome: "replayed",
      conversationId: readUuid(row.conversationId),
      turnId: readUuid(row.turnId),
      turnSequence: readInteger(row.turnSequence, 1),
      turnStatus: readMember(agentTurnStatuses, row.turnStatus),
    });
  }
  const outcome = refusal(requestRefusals, row.outcome);
  allNull(
    row,
    requestKeys.filter((key) => key !== "outcome"),
  );
  return Object.freeze({ outcome });
}

const stepKeys = ["outcome", "messageId", "messageOrdinal"] as const;

function readStep(value: unknown): RecordAgentTurnStepResult {
  const row = onlyRow(value, stepKeys);
  if (row.outcome === "recorded")
    return Object.freeze({
      outcome: "recorded",
      messageId: readUuid(row.messageId),
      messageOrdinal: readInteger(row.messageOrdinal, 1),
    });
  const outcome = refusal(
    [...runnerRefusals, "limit_reached"] as const,
    row.outcome,
  );
  allNull(row, ["messageId", "messageOrdinal"]);
  return Object.freeze({ outcome });
}

const beginKeys = [
  "outcome",
  "toolCallId",
  "toolCallOrdinal",
  "toolCallStatus",
] as const;

function readBegin(value: unknown): BeginAgentToolCallResult {
  const row = onlyRow(value, beginKeys);
  if (row.outcome === "begun" || row.outcome === "replayed")
    return Object.freeze({
      outcome: row.outcome,
      toolCallId: readUuid(row.toolCallId),
      toolCallOrdinal: readInteger(row.toolCallOrdinal, 1),
      toolCallStatus: readMember(agentToolCallStatuses, row.toolCallStatus),
    });
  const outcome = refusal(
    [...runnerRefusals, "idempotency_conflict", "limit_reached"] as const,
    row.outcome,
  );
  allNull(row, ["toolCallId", "toolCallOrdinal", "toolCallStatus"]);
  return Object.freeze({ outcome });
}

const settleKeys = ["outcome", "toolCallId", "toolCallStatus"] as const;

function readSettle(value: unknown): SettleAgentToolCallResult {
  const row = onlyRow(value, settleKeys);
  if (row.outcome === "settled" || row.outcome === "already_settled")
    return Object.freeze({
      outcome: row.outcome,
      toolCallId: readUuid(row.toolCallId),
      toolCallStatus: readMember(agentToolCallStatuses, row.toolCallStatus),
    });
  const outcome = refusal(runnerRefusals, row.outcome);
  allNull(row, ["toolCallId", "toolCallStatus"]);
  return Object.freeze({ outcome });
}

const turnStatusKeys = ["outcome", "turnStatus"] as const;

function readComplete(value: unknown): CompleteAgentTurnResult {
  const row = onlyRow(value, turnStatusKeys);
  if (row.outcome === "completed") {
    if (row.turnStatus !== "succeeded")
      throw new TypeError("Invalid agent conversation status.");
    return Object.freeze({ outcome: "completed" });
  }
  const outcome = refusal(
    [...runnerRefusals, "tool_call_open"] as const,
    row.outcome,
  );
  allNull(row, ["turnStatus"]);
  return Object.freeze({ outcome });
}

function readFail(value: unknown): FailAgentTurnResult {
  const row = onlyRow(value, turnStatusKeys);
  if (row.outcome === "failed") {
    if (row.turnStatus !== "failed")
      throw new TypeError("Invalid agent conversation status.");
    return Object.freeze({ outcome: "failed" });
  }
  const outcome = refusal(runnerRefusals, row.outcome);
  allNull(row, ["turnStatus"]);
  return Object.freeze({ outcome });
}

function readStop(value: unknown): StopAgentTurnResult {
  const row = onlyRow(value, turnStatusKeys);
  if (
    row.outcome === "stopped" ||
    row.outcome === "already_stopped" ||
    row.outcome === "already_settled"
  )
    return Object.freeze({
      outcome: row.outcome,
      turnStatus: readMember(agentTurnStatuses, row.turnStatus),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["turnStatus"]);
  return Object.freeze({ outcome });
}

const controlKeys = ["outcome", "leaseExpiresAt"] as const;

function readControl(value: unknown): LoadAgentTurnControlResult {
  const row = onlyRow(value, controlKeys);
  if (row.outcome === "running")
    return Object.freeze({
      outcome: "running",
      leaseExpiresAt: readDate(row.leaseExpiresAt),
    });
  const outcome = refusal([...runnerRefusals, "stopped"] as const, row.outcome);
  allNull(row, ["leaseExpiresAt"]);
  return Object.freeze({ outcome });
}

const contextResultKeys = ["outcome", "contextJson"] as const;
const contextKeys = [
  "conversation",
  "history",
  "member",
  "systemNotes",
  "turn",
] as const;
const systemNoteKeys = ["ordinal", "text"] as const;
const contextConversationKeys = [
  "companyId",
  "companyName",
  "id",
  "roleId",
  "roleTitle",
] as const;
const contextTurnKeys = [
  "id",
  "memberText",
  "retryOfTurnId",
  "sequence",
] as const;
const contextHistoryKeys = [
  "full",
  "items",
  "memberText",
  "sequence",
  "status",
  "turnId",
] as const;
const contextMessageKeys = [
  "author",
  "kind",
  "ordinal",
  "providerState",
  "status",
  "stepIndex",
  "text",
] as const;
const contextToolKeys = [
  "input",
  "kind",
  "modelResult",
  "ordinal",
  "outcomeReason",
  "providerCallId",
  "resultKind",
  "status",
  "toolName",
] as const;

function readJsonObject(value: unknown): AgentJsonObject {
  if (!isRecord(value))
    throw new TypeError("Invalid agent conversation payload.");
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, readJson(entry, 1)]),
  );
}

function readContextItem(
  value: unknown,
  full: boolean,
): AgentTurnContextMessage | AgentTurnContextToolCall {
  if (!isRecord(value)) throw new TypeError("Invalid agent conversation row.");
  if (value.kind === "message") {
    const row = exactKeys(value, contextMessageKeys);
    if (row.author !== "assistant")
      throw new TypeError("Invalid agent conversation author.");
    const providerState = nullable(row.providerState, readJson);
    if (!full && providerState !== null)
      throw new TypeError("Invalid agent conversation payload.");
    return Object.freeze({
      kind: "message",
      ordinal: readInteger(row.ordinal, 1),
      author: "assistant",
      text: readText(row.text),
      stepIndex: readInteger(row.stepIndex, 0),
      status: readMember(agentMessageStatuses, row.status),
      providerState,
    });
  }
  const row = exactKeys(value, contextToolKeys);
  if (row.kind !== "tool_call")
    throw new TypeError("Invalid agent conversation item.");
  const input = nullable(row.input, readJsonObject);
  const modelResult = nullable(row.modelResult, readJson);
  if (!full && (input !== null || modelResult !== null))
    throw new TypeError("Invalid agent conversation payload.");
  return Object.freeze({
    kind: "tool_call",
    ordinal: readInteger(row.ordinal, 1),
    providerCallId: readText(row.providerCallId),
    toolName: readText(row.toolName),
    status: readMember(agentToolCallStatuses, row.status),
    outcomeReason: nullable(row.outcomeReason, readText),
    resultKind: nullable(row.resultKind, readText),
    input,
    modelResult,
  });
}

function readContextHistoryTurn(value: unknown): AgentTurnContextHistoryTurn {
  const row = exactKeys(value, contextHistoryKeys);
  const full = readBoolean(row.full);
  const items = readArray(row.items).map((item) => readContextItem(item, full));
  for (let index = 1; index < items.length; index += 1) {
    if ((items[index]?.ordinal ?? 0) <= (items[index - 1]?.ordinal ?? 0))
      throw new TypeError("Invalid agent conversation order.");
  }
  return Object.freeze({
    turnId: readUuid(row.turnId),
    sequence: readInteger(row.sequence, 1),
    status: readMember(agentTurnStatuses, row.status),
    full,
    memberText: readText(row.memberText),
    items: Object.freeze(items),
  });
}

function readContext(value: unknown): AgentTurnContext {
  const row = exactKeys(value, contextKeys);
  const conversation = exactKeys(row.conversation, contextConversationKeys);
  const member = exactKeys(row.member, ["displayName"]);
  const turn = exactKeys(row.turn, contextTurnKeys);
  const history = readArray(row.history).map(readContextHistoryTurn);
  for (let index = 1; index < history.length; index += 1) {
    if ((history[index]?.sequence ?? 0) >= (history[index - 1]?.sequence ?? 0))
      throw new TypeError("Invalid agent conversation order.");
  }
  const systemNotes = readArray(row.systemNotes).map((entry) => {
    const note = exactKeys(entry, systemNoteKeys);
    return Object.freeze({
      ordinal: readInteger(note.ordinal, 1),
      text: readText(note.text),
    });
  });
  for (let index = 1; index < systemNotes.length; index += 1) {
    if (
      (systemNotes[index]?.ordinal ?? 0) <=
      (systemNotes[index - 1]?.ordinal ?? 0)
    )
      throw new TypeError("Invalid agent conversation order.");
  }
  return Object.freeze({
    conversation: Object.freeze({
      id: readUuid(conversation.id),
      companyId: nullable(conversation.companyId, readUuid),
      companyName: nullable(conversation.companyName, readText),
      roleId: nullable(conversation.roleId, readUuid),
      roleTitle: nullable(conversation.roleTitle, readText),
    }),
    member: Object.freeze({
      displayName: nullable(member.displayName, readText),
    }),
    turn: Object.freeze({
      id: readUuid(turn.id),
      sequence: readInteger(turn.sequence, 1),
      retryOfTurnId: nullable(turn.retryOfTurnId, readUuid),
      memberText: readText(turn.memberText),
    }),
    history: Object.freeze(history),
    systemNotes: Object.freeze(systemNotes),
  });
}

function readContextResult(value: unknown): LoadAgentTurnContextResult {
  const row = onlyRow(value, contextResultKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      context: readContext(row.contextJson),
    });
  const outcome = refusal([...runnerRefusals, "stopped"] as const, row.outcome);
  allNull(row, ["contextJson"]);
  return Object.freeze({ outcome });
}

// ---------------------------------------------------------------------------
// Conversation door readers
// ---------------------------------------------------------------------------

const conversationKeys = [
  "archivedAt",
  "companyId",
  "createdAt",
  "focusSource",
  "id",
  "isOwner",
  "lastActivityAt",
  "lockVersion",
  "roleId",
  "title",
  "titleSource",
  "visibility",
] as const;
const turnKeys = [
  "completedAt",
  "errorCode",
  "id",
  "retryOfTurnId",
  "sequence",
  "startedAt",
  "status",
  "stepCount",
  "toolCallCount",
] as const;
const messageItemKeys = [
  "author",
  "createdAt",
  "display",
  "id",
  "kind",
  "ordinal",
  "status",
  "stepIndex",
  "text",
  "turnId",
] as const;
const toolItemKeys = [
  "checkedPersonIds",
  "completedAt",
  "id",
  "kind",
  "ordinal",
  "outcomeReason",
  "personalData",
  "redactedAt",
  "result",
  "resultKind",
  "startedAt",
  "status",
  "suppressedPersonIds",
  "tier",
  "toolName",
  "toolVersion",
  "turnId",
] as const;
const maximumCheckedPeople = 500;
const pageKeys = ["conversation", "hasMore", "items", "turns"] as const;

function readConversation(value: unknown): AgentConversationDetail {
  const row = exactKeys(value, conversationKeys);
  return Object.freeze({
    id: readUuid(row.id),
    title: nullable(row.title, readText),
    titleSource: nullable(row.titleSource, (source) =>
      readMember(agentTitleSources, source),
    ),
    companyId: nullable(row.companyId, readUuid),
    roleId: nullable(row.roleId, readUuid),
    focusSource: nullable(row.focusSource, (source) =>
      readMember(agentFocusSources, source),
    ),
    visibility: readMember(agentConversationVisibilities, row.visibility),
    archivedAt: nullable(row.archivedAt, readDate),
    lastActivityAt: readDate(row.lastActivityAt),
    createdAt: readDate(row.createdAt),
    lockVersion: readLockVersion(row.lockVersion),
    isOwner: readBoolean(row.isOwner),
  });
}

function readTurn(value: unknown): AgentTurnSummary {
  const row = exactKeys(value, turnKeys);
  return Object.freeze({
    id: readUuid(row.id),
    sequence: readInteger(row.sequence, 1),
    status: readMember(agentTurnStatuses, row.status),
    errorCode: nullable(row.errorCode, (code) =>
      readMember(agentTurnErrorCodes, code),
    ),
    retryOfTurnId: nullable(row.retryOfTurnId, readUuid),
    stepCount: readInteger(row.stepCount, 0),
    toolCallCount: readInteger(row.toolCallCount, 0),
    startedAt: readDate(row.startedAt),
    completedAt: nullable(row.completedAt, readDate),
  });
}

function readItem(value: unknown): AgentConversationItem {
  if (!isRecord(value)) throw new TypeError("Invalid agent conversation row.");
  if (value.kind === "message") {
    const row = exactKeys(value, messageItemKeys);
    return Object.freeze({
      kind: "message",
      ordinal: readInteger(row.ordinal, 1),
      id: readUuid(row.id),
      turnId: readUuid(row.turnId),
      author: readMember(agentMessageAuthors, row.author),
      text: readText(row.text),
      status: readMember(agentMessageStatuses, row.status),
      stepIndex: nullable(row.stepIndex, (index) => readInteger(index, 0)),
      display: nullable(row.display, readJson),
      createdAt: readDate(row.createdAt),
    });
  }
  const row = exactKeys(value, toolItemKeys);
  if (row.kind !== "tool_call")
    throw new TypeError("Invalid agent conversation item.");
  const personalData = readMember(agentToolPersonalData, row.personalData);
  const redactedAt = nullable(row.redactedAt, readDate);
  const result = nullable(row.result, readJson);
  const checkedPersonIds = readPersonIds(row.checkedPersonIds);
  const suppressedPersonIds = readPersonIds(row.suppressedPersonIds);
  // A redacted call shows no result and checked nobody, and a call without
  // personal data is never redacted and names nobody. A suppression flag names
  // only a person that was checked. A payload that says otherwise is refused
  // instead of drawn.
  if (
    (redactedAt !== null &&
      (result !== null ||
        checkedPersonIds.length > 0 ||
        suppressedPersonIds.length > 0)) ||
    (personalData === "none" &&
      (redactedAt !== null ||
        checkedPersonIds.length > 0 ||
        suppressedPersonIds.length > 0)) ||
    suppressedPersonIds.some((id) => !checkedPersonIds.includes(id))
  )
    throw new TypeError("Invalid agent conversation redaction.");
  return Object.freeze({
    kind: "tool_call",
    ordinal: readInteger(row.ordinal, 1),
    id: readUuid(row.id),
    turnId: readUuid(row.turnId),
    toolName: readText(row.toolName),
    toolVersion: readInteger(row.toolVersion, 1),
    tier: readMember(agentToolTiers, row.tier),
    status: readMember(agentToolCallStatuses, row.status),
    outcomeReason: nullable(row.outcomeReason, readText),
    personalData,
    resultKind: nullable(row.resultKind, readText),
    result,
    redactedAt,
    checkedPersonIds,
    suppressedPersonIds,
    startedAt: readDate(row.startedAt),
    completedAt: nullable(row.completedAt, readDate),
  });
}

function readPersonIds(value: unknown): readonly string[] {
  const ids = readArray(value).map(readUuid);
  if (ids.length > maximumCheckedPeople || new Set(ids).size !== ids.length)
    throw new TypeError("Invalid agent conversation people.");
  return Object.freeze(ids);
}

function readArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value))
    throw new TypeError("Invalid agent conversation list.");
  return value;
}

function readPage(value: unknown): AgentConversationPage {
  const row = exactKeys(value, pageKeys);
  const items = readArray(row.items).map(readItem);
  for (let index = 1; index < items.length; index += 1) {
    if ((items[index]?.ordinal ?? 0) <= (items[index - 1]?.ordinal ?? 0))
      throw new TypeError("Invalid agent conversation order.");
  }
  return Object.freeze({
    conversation: readConversation(row.conversation),
    turns: Object.freeze(readArray(row.turns).map(readTurn)),
    items: Object.freeze(items),
    hasMore: readBoolean(row.hasMore),
  });
}

const loadKeys = ["outcome", "conversationJson"] as const;

function readLoad(value: unknown): LoadAgentConversationResult {
  const row = onlyRow(value, loadKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      page: readPage(row.conversationJson),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["conversationJson"]);
  return Object.freeze({ outcome });
}

const listItemKeys = [
  "archivedAt",
  "companyId",
  "createdAt",
  "hasRunningTurn",
  "id",
  "lastActivityAt",
  "lockVersion",
  "roleId",
  "title",
  "titleSource",
  "unread",
  "visibility",
] as const;
const listKeys = ["hasMore", "items", "nextCursor"] as const;
const cursorKeys = ["id", "lastActivityAt"] as const;

function readListItem(value: unknown): AgentConversationListItem {
  const row = exactKeys(value, listItemKeys);
  return Object.freeze({
    id: readUuid(row.id),
    title: nullable(row.title, readText),
    titleSource: nullable(row.titleSource, (source) =>
      readMember(agentTitleSources, source),
    ),
    companyId: nullable(row.companyId, readUuid),
    roleId: nullable(row.roleId, readUuid),
    visibility: readMember(agentConversationVisibilities, row.visibility),
    archivedAt: nullable(row.archivedAt, readDate),
    lastActivityAt: readDate(row.lastActivityAt),
    createdAt: readDate(row.createdAt),
    lockVersion: readLockVersion(row.lockVersion),
    unread: readBoolean(row.unread),
    hasRunningTurn: readBoolean(row.hasRunningTurn),
  });
}

function readCursor(value: unknown): AgentConversationCursor {
  const row = exactKeys(value, cursorKeys);
  readDate(row.lastActivityAt);
  return Object.freeze({
    id: readUuid(row.id),
    lastActivityAt: readText(row.lastActivityAt),
  });
}

const listResultKeys = ["outcome", "conversationsJson"] as const;

function readList(value: unknown): ListAgentConversationsResult {
  const row = onlyRow(value, listResultKeys);
  if (row.outcome === "loaded") {
    const list = exactKeys(row.conversationsJson, listKeys);
    const hasMore = readBoolean(list.hasMore);
    const nextCursor = nullable(list.nextCursor, readCursor);
    if (hasMore !== (nextCursor !== null))
      throw new TypeError("Invalid agent conversation cursor.");
    return Object.freeze({
      outcome: "loaded",
      items: Object.freeze(readArray(list.items).map(readListItem)),
      hasMore,
      nextCursor,
    });
  }
  const outcome = refusal(
    ["actor_forbidden", "invalid_request"] as const,
    row.outcome,
  );
  allNull(row, ["conversationsJson"]);
  return Object.freeze({ outcome });
}

const renameKeys = ["outcome", "lockVersion", "title", "titleSource"] as const;
const renameOutcomes = [
  "renamed",
  "unchanged",
  "title_locked",
  "conflict",
] as const;

function readRename(value: unknown): RenameAgentConversationResult {
  const row = onlyRow(value, renameKeys);
  const written = renameOutcomes.find((outcome) => outcome === row.outcome);
  if (written !== undefined)
    return Object.freeze({
      outcome: written,
      lockVersion: readLockVersion(row.lockVersion),
      title: nullable(row.title, readText),
      titleSource: nullable(row.titleSource, (source) =>
        readMember(agentTitleSources, source),
      ),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["lockVersion", "title", "titleSource"]);
  return Object.freeze({ outcome });
}

const versionKeys = ["outcome", "lockVersion"] as const;

type Versioned<Written extends string> =
  | Readonly<{ lockVersion: string; outcome: Written }>
  | Readonly<{ outcome: (typeof actorRefusals)[number] }>;

function readVersioned<Written extends string>(
  written: readonly Written[],
  value: unknown,
): Versioned<Written> {
  const row = onlyRow(value, versionKeys);
  const found = written.find((outcome) => outcome === row.outcome);
  if (found !== undefined)
    return Object.freeze({
      outcome: found,
      lockVersion: readLockVersion(row.lockVersion),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["lockVersion"]);
  return Object.freeze({ outcome });
}

const viewedKeys = ["outcome", "lastViewedAt"] as const;

function readViewed(value: unknown): MarkAgentConversationViewedResult {
  const row = onlyRow(value, viewedKeys);
  if (row.outcome === "viewed")
    return Object.freeze({
      outcome: "viewed",
      lastViewedAt: readDate(row.lastViewedAt),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["lastViewedAt"]);
  return Object.freeze({ outcome });
}

const headKeys = [
  "archivedAt",
  "companyId",
  "focusSource",
  "id",
  "lockVersion",
  "roleId",
  "title",
  "titleSource",
  "visibility",
] as const;

function readHead(value: unknown): AgentConversationHead {
  const row = exactKeys(value, headKeys);
  return Object.freeze({
    id: readUuid(row.id),
    title: nullable(row.title, readText),
    titleSource: nullable(row.titleSource, (source) =>
      readMember(agentTitleSources, source),
    ),
    companyId: nullable(row.companyId, readUuid),
    roleId: nullable(row.roleId, readUuid),
    focusSource: nullable(row.focusSource, (source) =>
      readMember(agentFocusSources, source),
    ),
    visibility: readMember(agentConversationVisibilities, row.visibility),
    archivedAt: nullable(row.archivedAt, readDate),
    lockVersion: readLockVersion(row.lockVersion),
  });
}

function readLoadHead(value: unknown): LoadAgentConversationHeadResult {
  const row = onlyRow(value, loadKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      head: readHead(row.conversationJson),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["conversationJson"]);
  return Object.freeze({ outcome });
}

const findForRoleKeys = ["outcome", "conversationId"] as const;
const findForRoleRefusals = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
] as const;

function readFindForRole(value: unknown): FindAgentConversationForRoleResult {
  const row = onlyRow(value, findForRoleKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      conversationId: nullable(row.conversationId, readUuid),
    });
  const outcome = refusal(findForRoleRefusals, row.outcome);
  allNull(row, ["conversationId"]);
  return Object.freeze({ outcome });
}

const redactionKeys = ["clearedProviderStates", "redactedToolCalls"] as const;

function readRedaction(
  value: unknown,
  batchSize: number,
): Readonly<{ providerStatesCleared: number; toolCallsRedacted: number }> {
  const row = onlyRow(value, redactionKeys);
  const toolCallsRedacted = readInteger(row.redactedToolCalls, 0);
  const providerStatesCleared = readInteger(row.clearedProviderStates, 0);
  if (toolCallsRedacted > batchSize || providerStatesCleared > batchSize)
    throw new TypeError("Invalid agent transcript redaction result.");
  return Object.freeze({ providerStatesCleared, toolCallsRedacted });
}

const auditKeys = ["outcome", "actionsJson"] as const;
const auditActionKeys = [
  "action",
  "occurredAt",
  "proposedActionId",
  "resourceId",
  "resourceType",
  "toolCallId",
  "via",
] as const;

function readAuditAction(value: unknown): AgentTurnAuditAction {
  const row = exactKeys(value, auditActionKeys);
  const via = readMember(agentTurnAuditVias, row.via);
  const proposedActionId = nullable(row.proposedActionId, readUuid);
  // The door reads a row through its proposal exactly when it names one.
  if ((via === "proposal") !== (proposedActionId !== null))
    throw new TypeError("Invalid agent conversation audit row.");
  return Object.freeze({
    action: readText(row.action),
    occurredAt: readDate(row.occurredAt),
    proposedActionId,
    resourceId: nullable(row.resourceId, readUuid),
    resourceType: readText(row.resourceType),
    toolCallId: nullable(row.toolCallId, readUuid),
    via,
  });
}

function readTurnAudit(value: unknown): LoadAgentTurnAuditResult {
  const row = onlyRow(value, auditKeys);
  if (row.outcome === "loaded") {
    if (!Array.isArray(row.actionsJson))
      throw new TypeError("Invalid agent conversation audit list.");
    return Object.freeze({
      outcome: "loaded",
      actions: Object.freeze(row.actionsJson.map(readAuditAction)),
    });
  }
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["actionsJson"]);
  return Object.freeze({ outcome });
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

type Combined = AgentTurnRunnerPort &
  AgentConversationPort &
  AgentTranscriptRedactionStore &
  AgentTurnAuditPort;

export function createAgentConversationRepository(
  execute: AgentConversationQueryExecutor,
  createError: () => Error,
): Combined {
  const run = async <T>(
    query: () => Promise<unknown>,
    read: (value: unknown) => T,
  ): Promise<T> => {
    try {
      return read(await query());
    } catch {
      throw createError();
    }
  };
  const json = (value: AgentJsonValue | null): string | null =>
    value === null ? null : JSON.stringify(value);

  return {
    requestAgentTurn: (c) =>
      run(
        () => execute`select outcome,
          conversation_id as "conversationId", turn_id as "turnId",
          turn_sequence as "turnSequence", turn_status as "turnStatus",
          runner_token as "runnerToken", lease_expires_at as "leaseExpiresAt",
          prompt_version_id as "promptVersionId", provider, model,
          reasoning_effort as "reasoningEffort", prompt_template as "promptTemplate"
          from private.request_agent_turn(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.messageText}::text,
            ${c.focusCompanyId}::uuid, ${c.focusRoleId}::uuid,
            ${c.idempotencyKey}::uuid, ${c.retryOfTurnId}::uuid,
            ${c.correlationId}::uuid)`,
        readRequest,
      ),
    recordAgentTurnStep: (c) => {
      // A cost the door cannot record is sent as no status, which it refuses.
      const cost = aiRunCostArguments(c.cost);
      return run(
        () => execute`select outcome, message_id as "messageId",
          message_ordinal as "messageOrdinal"
          from private.record_agent_turn_step(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid, ${c.stepIndex}::integer,
            ${c.assistantText}::text, ${json(c.displayJson)}::jsonb,
            ${json(c.providerStateJson)}::jsonb, ${c.inputTokens}::integer,
            ${c.outputTokens}::integer, ${cost?.costMicroUsd ?? null}::bigint,
            ${c.final}::boolean, ${cost?.status ?? null}::text)`,
        readStep,
      );
    },
    beginAgentToolCall: (c) =>
      run(
        () => execute`select outcome, tool_call_id as "toolCallId",
          tool_call_ordinal as "toolCallOrdinal", tool_call_status as "toolCallStatus"
          from private.begin_agent_tool_call(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid, ${c.toolCallId}::uuid,
            ${c.providerCallId}::text, ${c.toolName}::text,
            ${c.toolVersion}::integer, ${c.tier}::text, ${c.personalData}::text,
            ${JSON.stringify(c.inputJson)}::jsonb)`,
        readBegin,
      ),
    settleAgentToolCall: (c) =>
      run(
        () => execute`select outcome, tool_call_id as "toolCallId",
          tool_call_status as "toolCallStatus"
          from private.settle_agent_tool_call(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid, ${c.toolCallId}::uuid,
            ${c.status}::text, ${c.outcomeReason}::text, ${c.resultKind}::text,
            ${json(c.resultJson)}::jsonb, ${json(c.modelResultJson)}::jsonb,
            ${[...c.subjectPersonIds]}::uuid[])`,
        readSettle,
      ),
    completeAgentTurn: (c) =>
      run(
        () => execute`select outcome, turn_status as "turnStatus"
          from private.complete_agent_turn(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid)`,
        readComplete,
      ),
    failAgentTurn: (c) =>
      run(
        () => execute`select outcome, turn_status as "turnStatus"
          from private.fail_agent_turn(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid, ${c.errorCode}::text)`,
        readFail,
      ),
    loadAgentTurnControl: (c) =>
      run(
        () => execute`select outcome, lease_expires_at as "leaseExpiresAt"
          from private.load_agent_turn_control(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid)`,
        readControl,
      ),
    loadAgentTurnContext: (c) =>
      run(
        () => execute`select outcome, context_json as "contextJson"
          from private.load_agent_turn_context(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid, ${c.fullTurns}::integer,
            ${c.maxTurns}::integer)`,
        readContextResult,
      ),
    stopAgentTurn: (c) =>
      run(
        () => execute`select outcome, turn_status as "turnStatus"
          from private.stop_agent_turn(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.correlationId}::uuid)`,
        readStop,
      ),
    loadAgentConversation: (c) =>
      run(
        () => execute`select outcome, conversation_json as "conversationJson"
          from private.load_agent_conversation(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.beforeOrdinal}::integer,
            ${c.limit}::integer)`,
        readLoad,
      ),
    loadAgentConversationHead: (c) =>
      run(
        () => execute`select outcome, conversation_json as "conversationJson"
          from private.load_agent_conversation_head(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid)`,
        readLoadHead,
      ),
    findAgentConversationForRole: (c) =>
      run(
        () => execute`select outcome, conversation_id as "conversationId"
          from private.find_agent_conversation_for_role(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.roleId}::uuid)`,
        readFindForRole,
      ),
    loadAgentTurnAudit: (c) =>
      run(
        () => execute`select outcome, actions_json as "actionsJson"
          from private.load_agent_turn_audit(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid)`,
        readTurnAudit,
      ),
    listAgentConversations: (c) =>
      run(
        () => execute`select outcome, conversations_json as "conversationsJson"
          from private.list_agent_conversations(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.view}::text, ${c.query}::text,
            ${c.before?.lastActivityAt ?? null}::timestamptz,
            ${c.before?.id ?? null}::uuid, ${c.limit}::integer)`,
        readList,
      ),
    renameAgentConversation: (c) =>
      run(
        () => execute`select outcome, lock_version::text as "lockVersion",
          title, title_source as "titleSource"
          from private.rename_agent_conversation(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.expectedLockVersion}::bigint,
            ${c.title}::text, ${c.source}::text, ${c.correlationId}::uuid)`,
        readRename,
      ),
    archiveAgentConversation: (c) =>
      run(
        () => execute`select outcome, lock_version::text as "lockVersion"
          from private.archive_agent_conversation(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.expectedLockVersion}::bigint,
            ${c.correlationId}::uuid)`,
        (value): ArchiveAgentConversationResult =>
          readVersioned(
            ["archived", "already_archived", "turn_in_progress", "conflict"],
            value,
          ),
      ),
    restoreAgentConversation: (c) =>
      run(
        () => execute`select outcome, lock_version::text as "lockVersion"
          from private.restore_agent_conversation(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.expectedLockVersion}::bigint,
            ${c.correlationId}::uuid)`,
        (value): RestoreAgentConversationResult =>
          readVersioned(["restored", "not_archived", "conflict"], value),
      ),
    setAgentConversationFocus: (c) =>
      run(
        () => execute`select outcome, lock_version::text as "lockVersion"
          from private.set_agent_conversation_focus(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.expectedLockVersion}::bigint,
            ${c.companyId}::uuid, ${c.roleId}::uuid, ${c.source}::text,
            ${c.correlationId}::uuid)`,
        (value): SetAgentConversationFocusResult =>
          readVersioned(
            ["focused", "unchanged", "focus_not_found", "conflict"],
            value,
          ),
      ),
    markAgentConversationViewed: (c) =>
      run(
        () => execute`select outcome, last_viewed_at as "lastViewedAt"
          from private.mark_agent_conversation_viewed(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid)`,
        readViewed,
      ),
    redactExpiredAgentTranscripts: async (request) => {
      if (
        !Number.isInteger(request.batchSize) ||
        request.batchSize < 1 ||
        request.batchSize > 250 ||
        !(request.now instanceof Date) ||
        Number.isNaN(request.now.getTime())
      )
        throw createError();
      return run(
        () => execute`select redacted_tool_calls as "redactedToolCalls",
          cleared_provider_states as "clearedProviderStates"
          from private.redact_expired_agent_transcripts(
            ${request.batchSize}::pg_catalog.int4,
            ${request.now}::pg_catalog.timestamptz)`,
        (value) => readRedaction(value, request.batchSize),
      );
    },
    setAgentConversationVisibility: (c) =>
      run(
        () => execute`select outcome, lock_version::text as "lockVersion"
          from private.set_agent_conversation_visibility(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.expectedLockVersion}::bigint,
            ${c.visibility}::text, ${c.correlationId}::uuid)`,
        (value): SetAgentConversationVisibilityResult =>
          readVersioned(["updated", "unchanged", "conflict"], value),
      ),
  };
}
