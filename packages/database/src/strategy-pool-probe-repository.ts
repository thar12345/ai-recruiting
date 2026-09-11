import {
  parseStrategyPoolProbeAdmission,
  parseStrategyPoolProbeBasis,
  parseStrategyPoolProbeSettlement,
  type StrategyPoolProbeStore,
} from "@provena/application";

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
    throw new Error("Invalid Strategy pool probe response.");
  return rows[0].result;
}

/** Worker-only protected doors; the web runtime never receives these grants. */
export function createStrategyPoolProbeRepository(
  execute: StrategyExecutionQueryExecutor,
): StrategyPoolProbeStore {
  return {
    async loadStrategyPoolProbeBasis(input) {
      return parseStrategyPoolProbeBasis(
        result(
          await execute`select private.load_strategy_pool_probe_basis(
        ${input.actorMemberId}::uuid,${input.actorAuthUserId}::uuid,
        ${input.roleId}::uuid,${input.strategyVersionId}::uuid) as result`,
        ),
      );
    },
    async admitStrategyPoolProbe(input) {
      return parseStrategyPoolProbeAdmission(
        result(
          await execute`select private.admit_strategy_pool_probe(
        ${input.actorMemberId}::uuid,${input.actorAuthUserId}::uuid,
        ${input.roleId}::uuid,${input.strategyVersionId}::uuid,
        ${input.routeId}::text,${input.asOfDateUtc}::text,${input.compilerId}::text,
        ${input.mappingContractId}::text,${input.filterHash}::text,${input.requestHash}::text,
        ${input.claimToken}::uuid,${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async settleStrategyPoolProbe(input) {
      return parseStrategyPoolProbeSettlement(
        result(
          await execute`select private.settle_strategy_pool_probe(
        ${input.probeId}::uuid,${input.attemptId}::uuid,${input.claimToken}::uuid,
        ${JSON.stringify(input.observation)}::jsonb) as result`,
        ),
      );
    },
  };
}
