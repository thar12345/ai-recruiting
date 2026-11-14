import {
  agentJobWatchFailureCodes,
  agentJobWatchStates,
  type AgentJobWatch,
  type AgentJobWatchPort,
  type AgentWaitingPack,
  type ListAgentWaitingJobsResult,
  type LoadAgentJobWatchesResult,
} from "@provena/application";

/**
 * Adapts the protected job watch reads to the application port. Every result is
 * read with exact keys and closed outcomes, so a database revision this adapter
 * was not written for is refused instead of half-read. A watch holds ids,
 * tokens, counts and times; nothing here logs or echoes a row.
 */
export type AgentJobWatchQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: unknown, keys: readonly string[]): Row {
  if (!isRecord(value)) throw new TypeError("Invalid job watch row.");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid job watch fields.");
  return value;
}

function onlyRow(value: unknown, keys: readonly string[]): Row {
  if (!Array.isArray(value) || value.length !== 1)
    throw new TypeError("Invalid job watch result.");
  return exactKeys(value[0], keys);
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value))
    throw new TypeError("Invalid job watch identifier.");
  return value;
}

function readText(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Invalid job watch text.");
  return value;
}

function readInteger(value: unknown, minimum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    throw new TypeError("Invalid job watch number.");
  return value;
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) && typeof value !== "string")
    throw new TypeError("Invalid job watch timestamp.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TypeError("Invalid job watch timestamp.");
  return date;
}

function readMember<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new TypeError("Invalid job watch vocabulary.");
  return found;
}

function nullable<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === null ? null : read(value);
}

function allNull(row: Row, keys: readonly string[]): void {
  if (keys.some((key) => row[key] !== null))
    throw new TypeError("Invalid job watch refusal.");
}

function refusal<Outcome extends string>(
  outcomes: readonly Outcome[],
  value: unknown,
): Outcome {
  const found = outcomes.find((candidate) => candidate === value);
  if (found === undefined) throw new TypeError("Invalid job watch outcome.");
  return found;
}

function readList<T>(value: unknown, read: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new TypeError("Invalid job watch list.");
  return value.map(read);
}

const nonNegative = (value: unknown) => readInteger(value, 0);

const watchKeys = [
  "costCapMicroUsd",
  "costMicroUsd",
  "failureCode",
  "matchCount",
  "nearMissCount",
  "roleId",
  "runId",
  "runNumber",
  "scannedCount",
  "settledAt",
  "state",
  "toolCallId",
  "watchId",
] as const;

function readWatch(value: unknown): AgentJobWatch {
  const watch = exactKeys(value, watchKeys);
  return Object.freeze({
    costCapMicroUsd: nullable(watch.costCapMicroUsd, nonNegative),
    costMicroUsd: nullable(watch.costMicroUsd, nonNegative),
    failureCode: nullable(watch.failureCode, (code) =>
      readMember(agentJobWatchFailureCodes, code),
    ),
    matchCount: nullable(watch.matchCount, nonNegative),
    nearMissCount: nullable(watch.nearMissCount, nonNegative),
    roleId: nullable(watch.roleId, readUuid),
    runId: readUuid(watch.runId),
    runNumber: nullable(watch.runNumber, (number) => readInteger(number, 1)),
    scannedCount: nullable(watch.scannedCount, nonNegative),
    settledAt: nullable(watch.settledAt, readDate),
    state: readMember(agentJobWatchStates, watch.state),
    toolCallId: readUuid(watch.toolCallId),
    watchId: readUuid(watch.watchId),
  });
}

const actorRefusals = [
  "actor_forbidden",
  "invalid_request",
  "not_found",
] as const;
const listRefusals = ["actor_forbidden", "invalid_request"] as const;

const loadKeys = ["outcome", "watchesJson"] as const;

function readLoad(value: unknown): LoadAgentJobWatchesResult {
  const row = onlyRow(value, loadKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      watches: Object.freeze(readList(row.watchesJson, readWatch)),
    });
  const outcome = refusal(actorRefusals, row.outcome);
  allNull(row, ["watchesJson"]);
  return Object.freeze({ outcome });
}

const packKeys = [
  "companyName",
  "conversationId",
  "conversationTitle",
  "matchCount",
  "roleId",
  "roleTitle",
  "runNumber",
  "settledAt",
  "watchId",
] as const;

function readPack(value: unknown): AgentWaitingPack {
  const pack = exactKeys(value, packKeys);
  return Object.freeze({
    companyName: readText(pack.companyName),
    conversationId: readUuid(pack.conversationId),
    conversationTitle: nullable(pack.conversationTitle, readText),
    matchCount: nullable(pack.matchCount, nonNegative),
    roleId: readUuid(pack.roleId),
    roleTitle: readText(pack.roleTitle),
    runNumber: readInteger(pack.runNumber, 1),
    settledAt: readDate(pack.settledAt),
    watchId: readUuid(pack.watchId),
  });
}

const listKeys = ["itemsJson", "outcome"] as const;

function readWaitingList(value: unknown): ListAgentWaitingJobsResult {
  const row = onlyRow(value, listKeys);
  if (row.outcome === "loaded")
    return Object.freeze({
      outcome: "loaded",
      packs: Object.freeze(readList(row.itemsJson, readPack)),
    });
  const outcome = refusal(listRefusals, row.outcome);
  allNull(row, ["itemsJson"]);
  return Object.freeze({ outcome });
}

export function createAgentJobWatchRepository(
  execute: AgentJobWatchQueryExecutor,
  createError: () => Error,
): AgentJobWatchPort {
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
    loadAgentJobWatches: (c) =>
      run(
        () => execute`select outcome, watches_json as "watchesJson"
          from private.load_agent_job_watches(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid)`,
        readLoad,
      ),
    listAgentWaitingJobs: (c) =>
      run(
        () => execute`select outcome, items_json as "itemsJson"
          from private.list_agent_waiting_jobs(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.limit}::integer)`,
        readWaitingList,
      ),
  };
}
