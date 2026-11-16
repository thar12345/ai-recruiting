import type {
  AgentCompanyLookupPort,
  BeginAgentCompanyLookupOutcome,
  RecordAgentCompanyLookupCostOutcome,
} from "@provena/application";

/**
 * Adapts the two worker doors around an agent company lookup to the application
 * port. Each result is read with exact keys and a closed outcome, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Nothing here logs or echoes a row.
 */
export type AgentCompanyLookupQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type Row = Record<string, unknown>;

function onlyRow(value: unknown, keys: readonly string[]): Row {
  if (!Array.isArray(value) || value.length !== 1)
    throw new TypeError("Invalid company lookup result.");
  const row: unknown = value[0];
  if (typeof row !== "object" || row === null || Array.isArray(row))
    throw new TypeError("Invalid company lookup row.");
  const actual = Object.keys(row).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid company lookup fields.");
  return row as Row;
}

function readMember<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined)
    throw new TypeError("Invalid company lookup vocabulary.");
  return found;
}

const beginOutcomes = [
  "admitted",
  "already_dispatched",
  "cap_reached",
  "invalid_request",
  "not_found",
  "stale",
] as const;

function readBegin(value: unknown): BeginAgentCompanyLookupOutcome {
  const row = onlyRow(value, ["dispatchedCount", "outcome"]);
  const outcome = readMember(beginOutcomes, row.outcome);
  const count = row.dispatchedCount;
  const counted =
    outcome === "admitted" ||
    outcome === "already_dispatched" ||
    outcome === "cap_reached";
  if (
    counted
      ? typeof count !== "number" || !Number.isSafeInteger(count) || count < 0
      : count !== null
  )
    throw new TypeError("Invalid company lookup count.");
  return Object.freeze({ outcome });
}

const costOutcomes = [
  "invalid_request",
  "not_found",
  "recorded",
  "unchanged",
] as const;

function readCost(value: unknown): RecordAgentCompanyLookupCostOutcome {
  const row = onlyRow(value, ["outcome"]);
  return Object.freeze({ outcome: readMember(costOutcomes, row.outcome) });
}

export function createAgentCompanyLookupRepository(
  execute: AgentCompanyLookupQueryExecutor,
  createError: () => Error,
): AgentCompanyLookupPort {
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
    beginAgentCompanyLookup: (c) =>
      run(
        () => execute`select outcome, dispatched_count as "dispatchedCount"
          from private.begin_agent_company_lookup(
            ${c.turnId}::uuid, ${c.toolCallId}::uuid)`,
        readBegin,
      ),
    recordAgentCompanyLookupCost: (c) =>
      run(
        () => execute`select outcome
          from private.record_agent_company_lookup_cost(
            ${c.toolCallId}::uuid, ${c.costMicroUsd}::bigint)`,
        readCost,
      ),
  };
}
