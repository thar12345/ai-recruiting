import type { StrategyIndexedPreflightStore } from "@provena/application";
import { parseStrategyIndexedPreflightAdmission } from "@provena/application";
import type { StrategyExecutionQueryExecutor } from "./strategy-execution-repository.ts";

function result(rows: unknown): unknown {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    rows[0] === null ||
    typeof rows[0] !== "object" ||
    Object.keys(rows[0]).length !== 1 ||
    !("result" in rows[0])
  )
    throw new Error("Invalid indexed preflight response.");
  return rows[0].result;
}
export function createStrategyIndexedPreflightRepository(
  execute: StrategyExecutionQueryExecutor,
): StrategyIndexedPreflightStore {
  return {
    async admitStrategyIndexedPreflight(input) {
      return parseStrategyIndexedPreflightAdmission(
        result(
          await execute`select private.admit_strategy_indexed_preflight(
        ${input.actorMemberId}::uuid,${input.actorAuthUserId}::uuid,${input.roleId}::uuid,
        ${input.strategyVersionId}::uuid,${input.claimToken}::uuid,${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async settleStrategyIndexedPreflight(input) {
      const value = result(
        await execute`select private.settle_strategy_indexed_preflight(
        ${input.checkId}::uuid,${input.claimToken}::uuid,${JSON.stringify(input.observation)}::jsonb) as result`,
      );
      if (value !== "recorded" && value !== "stale")
        throw new Error("Invalid indexed preflight settlement.");
      return value;
    },
  };
}
