import { sourcingDuplicateDecisionRowsMaximumResultIds } from "@provena/application";
import type {
  SourcingDuplicateDecisionRow,
  SourcingDuplicateDecisionRowsCommand,
  SourcingDuplicateDecisionRowsOutcome,
  SourcingDuplicateDecisionRowsPort,
} from "@provena/application";

/**
 * Adapts `private.load_sourcing_duplicate_decision_rows` to the application
 * port. Every key is checked exactly, so a database revision this adapter was
 * not written for is refused rather than half-read.
 */
export type SourcingDuplicateDecisionRowsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const refusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "invalid_request",
]);

const queryKeys = ["outcome", "rowJson"] as const;
const rowKeys = ["decisionResultId", "decisionRunId", "resultId"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid duplicate decision row identifier.");
  }
  return value;
}

function readRow(
  value: unknown,
  command: SourcingDuplicateDecisionRowsCommand,
): SourcingDuplicateDecisionRow {
  if (!isRecord(value) || !hasExactKeys(value, rowKeys)) {
    throw new Error("Invalid duplicate decision row.");
  }
  const row = Object.freeze({
    decisionResultId: readUuid(value.decisionResultId),
    decisionRunId: readUuid(value.decisionRunId),
    resultId: readUuid(value.resultId),
  });
  // A duplicate is decided on another run's row, never on itself.
  if (
    !command.resultIds.includes(row.resultId) ||
    row.decisionRunId === command.runId ||
    row.decisionResultId === row.resultId
  ) {
    throw new Error("Duplicate decision row names an unexpected result.");
  }
  return row;
}

function isWellFormed(command: SourcingDuplicateDecisionRowsCommand): boolean {
  return (
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.roleId) &&
    canonicalUuidPattern.test(command.runId) &&
    Array.isArray(command.resultIds) &&
    command.resultIds.length <= sourcingDuplicateDecisionRowsMaximumResultIds &&
    command.resultIds.every(
      (resultId) =>
        typeof resultId === "string" && canonicalUuidPattern.test(resultId),
    )
  );
}

export function createSourcingDuplicateDecisionRowsRepository(
  execute: SourcingDuplicateDecisionRowsQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing duplicate decision rows database unavailable."),
): SourcingDuplicateDecisionRowsPort {
  return Object.freeze({
    async loadSourcingDuplicateDecisionRows(
      command: SourcingDuplicateDecisionRowsCommand,
    ): Promise<SourcingDuplicateDecisionRowsOutcome> {
      try {
        if (!isWellFormed(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome, row_json as "rowJson"
          from private.load_sourcing_duplicate_decision_rows(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid, ${command.resultIds}::uuid[])`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Empty duplicate decision rows result.");
        }
        for (const row of rows) {
          if (!isRecord(row) || !hasExactKeys(row, queryKeys)) {
            throw new Error("Invalid duplicate decision rows result shape.");
          }
        }
        const first = rows[0] as Record<string, unknown>;
        if (typeof first.outcome !== "string") {
          throw new Error("Invalid duplicate decision rows outcome.");
        }
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            !refusals.has(first.outcome) ||
            first.rowJson !== null
          ) {
            throw new Error("Invalid duplicate decision rows refusal.");
          }
          return Object.freeze({
            outcome: first.outcome as Exclude<
              SourcingDuplicateDecisionRowsOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (first.rowJson !== null) {
          throw new Error("Duplicate decision rows marker carries a result.");
        }
        const named = rows.slice(1).map((row) => {
          const record = row as Record<string, unknown>;
          if (record.outcome !== "loaded") {
            throw new Error("Invalid duplicate decision rows envelope.");
          }
          return readRow(record.rowJson, command);
        });
        if (new Set(named.map((row) => row.resultId)).size !== named.length) {
          throw new Error("Duplicate decision rows name a result twice.");
        }
        return Object.freeze({
          outcome: "loaded" as const,
          rows: Object.freeze(named),
        });
      } catch {
        throw createError();
      }
    },
  });
}
