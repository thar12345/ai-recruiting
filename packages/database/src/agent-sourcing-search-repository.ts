import {
  agentSourcingSearchRefusals,
  type AgentSourcingSearchPort,
  type SaveAgentSourcingSearchPortOutcome,
} from "@provena/application";

/**
 * Adapts the protected door that saves an agent chat's search version to the
 * application port. The result is read with exact keys and closed outcomes, so
 * a database revision this adapter was not written for is refused instead of
 * half-read. Nothing here logs or echoes a row or the spec.
 */
export type AgentSourcingSearchQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type Row = Record<string, unknown>;

const keys = [
  "lockVersion",
  "outcome",
  "strategyId",
  "versionId",
  "versionNumber",
] as const;

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value))
    throw new TypeError("Invalid search identifier.");
  return value;
}

function readInteger(value: unknown, minimum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    throw new TypeError("Invalid search number.");
  return value;
}

function readLock(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "string" && /^(0|[1-9]\d*)$/u.test(value))
    return BigInt(value);
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
  throw new TypeError("Invalid search lock version.");
}

function readOutcome(value: unknown): SaveAgentSourcingSearchPortOutcome {
  if (!Array.isArray(value) || value.length !== 1)
    throw new TypeError("Invalid search result.");
  const row: unknown = value[0];
  if (typeof row !== "object" || row === null || Array.isArray(row))
    throw new TypeError("Invalid search row.");
  const fields = row as Row;
  const actual = Object.keys(fields).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid search fields.");

  if (fields.outcome === "saved" || fields.outcome === "replayed") {
    return Object.freeze({
      lockVersion: readLock(fields.lockVersion),
      outcome: fields.outcome,
      strategyId: readUuid(fields.strategyId),
      versionId: readUuid(fields.versionId),
      versionNumber: readInteger(fields.versionNumber, 1),
    });
  }
  const refusal = agentSourcingSearchRefusals.find(
    (candidate) => candidate === fields.outcome,
  );
  if (
    refusal === undefined ||
    fields.strategyId !== null ||
    fields.versionId !== null ||
    fields.versionNumber !== null ||
    fields.lockVersion !== null
  )
    throw new TypeError("Invalid search refusal.");
  return Object.freeze({ outcome: refusal });
}

export function createAgentSourcingSearchRepository(
  execute: AgentSourcingSearchQueryExecutor,
  createError: () => Error,
): AgentSourcingSearchPort {
  return {
    saveAgentSourcingSearch: async (c) => {
      try {
        return readOutcome(
          await execute`select outcome, strategy_id as "strategyId",
            version_id as "versionId", version_number as "versionNumber",
            lock_version as "lockVersion"
            from private.save_agent_sourcing_search(
              ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
              ${c.conversationId}::uuid, ${c.toolCallId}::uuid,
              ${c.roleId}::uuid, ${c.briefId}::uuid,
              ${c.briefVersionNumber}::integer, ${JSON.stringify(c.spec)}::jsonb,
              ${c.promptText}::text, ${c.filtersDisplayText}::text,
              ${c.criteriaDisplayText}::text, ${c.correlationId}::uuid)`,
        );
      } catch {
        throw createError();
      }
    },
  };
}
