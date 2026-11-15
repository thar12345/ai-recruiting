import {
  proposalConfirmTiers,
  proposalSettleStatuses,
  proposedActionStatuses,
} from "@provena/application";
import type {
  AgentJsonObject,
  AgentJsonValue,
  AgentProposalCardPort,
  AgentProposalCreationPort,
  AgentProposedActionState,
  CreateAgentProposedActionResult,
  DismissAgentProposedActionResult,
  LoadAgentProposedActionResult,
  ProposedActionStatus,
} from "@provena/application";
import type {
  AgentProposalConfirmationPort,
  BeginAgentProposedActionResult,
  LoadAgentProposedActionOriginResult,
  SettleAgentProposedActionResult,
} from "@provena/application/agent-proposal-confirmation";

/**
 * Adapts the protected proposed action doors to the application ports. Every
 * result is read with exact keys and closed outcomes, so a database revision
 * this adapter was not written for is refused instead of half-read. Nothing
 * here logs or echoes a payload, a display or a result.
 */
export type AgentProposedActionQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;
const tokenPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const itemKeyPattern = /^[a-z0-9_-]{1,64}$/u;
const maximumJsonDepth = 64;

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: unknown, keys: readonly string[]): Row {
  if (!isRecord(value)) throw new TypeError("Invalid proposed action row.");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid proposed action fields.");
  return value;
}

function onlyRow(value: unknown, keys: readonly string[]): Row {
  if (!Array.isArray(value) || value.length !== 1)
    throw new TypeError("Invalid proposed action result.");
  return exactKeys(value[0], keys);
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value))
    throw new TypeError("Invalid proposed action identifier.");
  return value;
}

function readText(value: unknown): string {
  if (typeof value !== "string")
    throw new TypeError("Invalid proposed action text.");
  return value;
}

function readToken(value: unknown): string {
  if (typeof value !== "string" || !tokenPattern.test(value))
    throw new TypeError("Invalid proposed action token.");
  return value;
}

function readSha256(value: unknown): string {
  if (typeof value !== "string" || !sha256Pattern.test(value))
    throw new TypeError("Invalid proposed action hash.");
  return value;
}

function readInteger(value: unknown, minimum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    throw new TypeError("Invalid proposed action number.");
  return value;
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw new TypeError("Invalid proposed action flag.");
  return value;
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) && typeof value !== "string")
    throw new TypeError("Invalid proposed action timestamp.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TypeError("Invalid proposed action timestamp.");
  return date;
}

function readLockVersion(value: unknown): string {
  if (typeof value !== "string" || !lockVersionPattern.test(value))
    throw new TypeError("Invalid proposed action version.");
  return value;
}

function readJson(value: unknown, depth = 0): AgentJsonValue {
  if (depth > maximumJsonDepth)
    throw new TypeError("Invalid proposed action payload.");
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("Invalid proposed action payload.");
    return value;
  }
  if (Array.isArray(value))
    return value.map((entry) => readJson(entry, depth + 1));
  if (!isRecord(value)) throw new TypeError("Invalid proposed action payload.");
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      readJson(entry, depth + 1),
    ]),
  );
}

function readJsonObject(value: unknown): AgentJsonObject {
  if (!isRecord(value)) throw new TypeError("Invalid proposed action payload.");
  return readJson(value) as AgentJsonObject;
}

function readMember<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined)
    throw new TypeError("Invalid proposed action vocabulary.");
  return found;
}

function nullable<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === null ? null : read(value);
}

function allNull(row: Row, keys: readonly string[]): void {
  if (keys.some((key) => row[key] !== null))
    throw new TypeError("Invalid proposed action refusal.");
}

function refusal<Outcome extends string>(
  outcomes: readonly Outcome[],
  value: unknown,
): Outcome {
  const found = outcomes.find((candidate) => candidate === value);
  if (found === undefined)
    throw new TypeError("Invalid proposed action outcome.");
  return found;
}

function readStatus(value: unknown): ProposedActionStatus {
  return readMember(proposedActionStatuses, value);
}

const actorRefusals = [
  "actor_forbidden",
  "invalid_request",
  "not_found",
] as const;

// ---------------------------------------------------------------------------
// Door readers
// ---------------------------------------------------------------------------

const createKeys = [
  "expiresAt",
  "outcome",
  "payloadSha256",
  "proposalId",
] as const;
const createRefusals = [
  ...actorRefusals,
  "idempotency_conflict",
  "stale",
] as const;

function readCreate(value: unknown): CreateAgentProposedActionResult {
  const row = onlyRow(value, createKeys);
  if (row.outcome === "created" || row.outcome === "replayed")
    return Object.freeze({
      expiresAt: readDate(row.expiresAt),
      outcome: row.outcome,
      payloadSha256: readSha256(row.payloadSha256),
      proposalId: readUuid(row.proposalId),
    });
  const outcome = refusal(createRefusals, row.outcome);
  allNull(row, ["expiresAt", "payloadSha256", "proposalId"]);
  return Object.freeze({ outcome });
}

const beginKeys = [
  "confirmedAt",
  "outcome",
  "outcomeCode",
  "payloadJson",
  "resultJson",
  "status",
  "toolName",
  "toolVersion",
] as const;
const beginOpenRefusals = [
  "conversation_archived",
  "expired",
  "in_progress",
  "stale",
] as const;

function readBegin(value: unknown): BeginAgentProposedActionResult {
  const row = onlyRow(value, beginKeys);
  if (row.outcome === "begun") {
    if (row.status !== "confirming")
      throw new TypeError("Invalid proposed action status.");
    allNull(row, ["outcomeCode", "resultJson"]);
    return Object.freeze({
      confirmedAt: readDate(row.confirmedAt),
      outcome: "begun",
      payload: readJsonObject(row.payloadJson),
      toolName: readText(row.toolName),
      toolVersion: readInteger(row.toolVersion, 1),
    });
  }
  if (row.outcome === "replayed" || row.outcome === "already_settled") {
    allNull(row, ["payloadJson"]);
    return Object.freeze({
      confirmedAt: nullable(row.confirmedAt, readDate),
      outcome: row.outcome,
      outcomeCode: nullable(row.outcomeCode, readToken),
      result: nullable(row.resultJson, readJsonObject),
      status: readStatus(row.status),
    });
  }
  if (beginOpenRefusals.some((candidate) => candidate === row.outcome)) {
    allNull(row, ["payloadJson", "outcomeCode", "resultJson"]);
    return Object.freeze({
      outcome: refusal(beginOpenRefusals, row.outcome),
      status: nullable(row.status, readStatus),
    });
  }
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(
    row,
    beginKeys.filter((key) => key !== "outcome"),
  );
  return Object.freeze({ outcome });
}

const settleKeys = ["outcome", "status"] as const;

function readSettle(value: unknown): SettleAgentProposedActionResult {
  const row = onlyRow(value, settleKeys);
  if (row.outcome === "settled")
    return Object.freeze({
      outcome: "settled",
      status: readMember(proposalSettleStatuses, row.status),
    });
  if (row.outcome === "stale")
    return Object.freeze({
      outcome: "stale",
      status: nullable(row.status, readStatus),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["status"]);
  return Object.freeze({ outcome });
}

const dismissKeys = ["lockVersion", "outcome", "status"] as const;
const dismissOutcomes = [
  "already_settled",
  "conflict",
  "dismissed",
  "expired",
  "in_progress",
] as const;

function readDismiss(value: unknown): DismissAgentProposedActionResult {
  const row = onlyRow(value, dismissKeys);
  if (dismissOutcomes.some((candidate) => candidate === row.outcome))
    return Object.freeze({
      lockVersion: readLockVersion(row.lockVersion),
      outcome: refusal(dismissOutcomes, row.outcome),
      status: readStatus(row.status),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["lockVersion", "status"]);
  return Object.freeze({ outcome });
}

const loadKeys = ["outcome", "proposalJson"] as const;
const stateKeys = [
  "canConfirm",
  "conversationId",
  "excludedItemKeys",
  "expiresAt",
  "items",
  "lockVersion",
  "outcomeCode",
  "payloadSha256",
  "proposalId",
  "result",
  "serverNow",
  "status",
  "tier",
  "toolName",
  "toolVersion",
] as const;

function readItemKey(value: unknown): string {
  if (typeof value !== "string" || !itemKeyPattern.test(value))
    throw new TypeError("Invalid proposed action item key.");
  return value;
}

function readList<T>(value: unknown, read: (entry: unknown) => T): T[] {
  if (!Array.isArray(value))
    throw new TypeError("Invalid proposed action list.");
  return value.map(read);
}

function readState(value: unknown): AgentProposedActionState {
  const state = exactKeys(value, stateKeys);
  return Object.freeze({
    canConfirm: readBoolean(state.canConfirm),
    conversationId: readUuid(state.conversationId),
    excludedItemKeys: Object.freeze(
      readList(state.excludedItemKeys, readItemKey),
    ),
    expiresAt: readDate(state.expiresAt),
    items: Object.freeze(
      readList(state.items, (entry) =>
        Object.freeze({ key: readItemKey(exactKeys(entry, ["key"]).key) }),
      ),
    ),
    lockVersion: readLockVersion(state.lockVersion),
    outcomeCode: nullable(state.outcomeCode, readToken),
    payloadSha256: readSha256(state.payloadSha256),
    proposalId: readUuid(state.proposalId),
    result: nullable(state.result, readJsonObject),
    serverNow: readDate(state.serverNow),
    status: readStatus(state.status),
    tier: readMember(proposalConfirmTiers, state.tier),
    toolName: readText(state.toolName),
    toolVersion: readInteger(state.toolVersion, 1),
  });
}

function readLoad(value: unknown): LoadAgentProposedActionResult {
  const row = onlyRow(value, loadKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      proposal: readState(row.proposalJson),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["proposalJson"]);
  return Object.freeze({ outcome });
}

const originKeys = ["outcome", "originJson"] as const;
const originFields = ["conversationId", "toolCallId", "turnId"] as const;

function readOrigin(value: unknown): LoadAgentProposedActionOriginResult {
  const row = onlyRow(value, originKeys);
  if (row.outcome === "loaded") {
    const origin = exactKeys(row.originJson, originFields);
    return Object.freeze({
      origin: Object.freeze({
        conversationId: readUuid(origin.conversationId),
        toolCallId: readUuid(origin.toolCallId),
        turnId: readUuid(origin.turnId),
      }),
      outcome: "loaded",
    });
  }
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["originJson"]);
  return Object.freeze({ outcome });
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

type Combined = AgentProposalCreationPort &
  AgentProposalConfirmationPort &
  AgentProposalCardPort;

export function createAgentProposedActionRepository(
  execute: AgentProposedActionQueryExecutor,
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

  return {
    createAgentProposedAction: (c) =>
      run(
        () => execute`select outcome, proposal_id as "proposalId",
          proposal_sha256 as "payloadSha256",
          proposal_expires_at as "expiresAt"
          from private.create_agent_proposed_action(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.turnId}::uuid, ${c.runnerToken}::uuid, ${c.toolCallId}::uuid,
            ${c.tier}::text, ${JSON.stringify(c.payloadJson)}::jsonb,
            ${JSON.stringify(c.displayJson)}::jsonb,
            ${JSON.stringify(c.bindingsJson)}::jsonb)`,
        readCreate,
      ),
    beginAgentProposedAction: (c) =>
      run(
        () => execute`select outcome, proposal_status as "status",
          proposal_tool_name as "toolName",
          proposal_tool_version as "toolVersion",
          confirmed_payload_json as "payloadJson",
          proposal_confirmed_at as "confirmedAt",
          proposal_outcome_code as "outcomeCode",
          proposal_result_json as "resultJson"
          from private.begin_agent_proposed_action(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.proposalId}::uuid, ${c.expectedPayloadSha256}::text,
            ${[...c.excludedItemKeys]}::text[], ${c.confirmKey}::uuid)`,
        readBegin,
      ),
    loadAgentProposedActionOrigin: (c) =>
      run(
        () => execute`select outcome, origin_json as "originJson"
          from private.load_agent_proposed_action_origin(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.proposalId}::uuid)`,
        readOrigin,
      ),
    settleAgentProposedAction: (c) =>
      run(
        () => execute`select outcome, proposal_status as "status"
          from private.settle_agent_proposed_action(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.proposalId}::uuid, ${c.confirmKey}::uuid, ${c.status}::text,
            ${c.outcomeCode}::text,
            ${c.result === null ? null : JSON.stringify(c.result)}::jsonb,
            ${c.correlationId}::uuid)`,
        readSettle,
      ),
    loadAgentProposedAction: (c) =>
      run(
        () => execute`select outcome, proposal_json as "proposalJson"
          from private.load_agent_proposed_action(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.proposalId}::uuid)`,
        readLoad,
      ),
    dismissAgentProposedAction: (c) =>
      run(
        () => execute`select outcome, proposal_status as "status",
          proposal_lock_version::text as "lockVersion"
          from private.dismiss_agent_proposed_action(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.proposalId}::uuid, ${c.expectedLockVersion}::bigint,
            ${c.correlationId}::uuid)`,
        readDismiss,
      ),
  };
}
