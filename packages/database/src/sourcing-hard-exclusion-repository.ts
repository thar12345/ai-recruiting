import {
  parseSourcingRunHardExclusionCheck,
  type SourcingRunHardExclusionStore,
} from "@provena/application";

import type { StrategyExecutionQueryExecutor } from "./strategy-execution-repository.ts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Active-Member-pair-checked read of one Run's Strategy hard exclusions. */
export function createSourcingRunHardExclusionRepository(
  execute: StrategyExecutionQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing Run hard-exclusion database unavailable."),
): SourcingRunHardExclusionStore {
  return {
    async loadSourcingRunHardExclusions(input) {
      try {
        if (
          !uuidPattern.test(input.actorMemberId) ||
          !uuidPattern.test(input.actorAuthUserId) ||
          !uuidPattern.test(input.roleId) ||
          !uuidPattern.test(input.sourcingRunId)
        )
          throw new Error("Invalid Sourcing Run hard-exclusion input.");
        const rows = await execute`
          select private.load_sourcing_run_hard_exclusions(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${input.sourcingRunId}::pg_catalog.uuid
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
          throw new Error("Invalid Sourcing Run hard-exclusion result.");
        return parseSourcingRunHardExclusionCheck(rows[0].result);
      } catch {
        throw createError();
      }
    },
  };
}
