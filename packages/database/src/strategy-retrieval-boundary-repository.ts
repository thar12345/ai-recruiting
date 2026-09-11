import {
  parseStrategyLocationRuleCoverage,
  type StrategyLocationRuleCoverageStore,
} from "@provena/application";

import type { StrategyExecutionQueryExecutor } from "./strategy-execution-repository.ts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Active-Member-pair-checked read of the current version's location coverage. */
export function createStrategyRetrievalBoundaryRepository(
  execute: StrategyExecutionQueryExecutor,
  createError: () => Error = () =>
    new Error("Strategy retrieval boundary database unavailable."),
): StrategyLocationRuleCoverageStore {
  return {
    async loadStrategyLocationRuleCoverage(input) {
      try {
        if (
          !uuidPattern.test(input.actorMemberId) ||
          !uuidPattern.test(input.actorAuthUserId) ||
          !uuidPattern.test(input.roleId)
        )
          throw new Error("Invalid Strategy location coverage input.");
        const rows = await execute`
          select private.load_strategy_location_rule_coverage(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid
          ) as result
        `;
        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          rows[0] === null ||
          typeof rows[0] !== "object" ||
          Object.keys(rows[0]).length !== 1 ||
          !("result" in rows[0])
        )
          throw new Error("Invalid Strategy location coverage result.");
        return parseStrategyLocationRuleCoverage(rows[0].result);
      } catch {
        throw createError();
      }
    },
  };
}
