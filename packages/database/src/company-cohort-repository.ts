import {
  parseAdmitCompanyCohortCallResult,
  parseAdmitCompanyCohortPersonProbeResult,
  parseAllocateSourcingRunRoutesResult,
  parseRefuseCompanyCohortRouteResult,
  parseSettleCompanyCohortCallResult,
  type CompanyCohortPersonPoolStore,
  type CompanyCohortStore,
} from "@provena/application";

export type CompanyCohortQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

function result(rows: unknown): unknown {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    rows[0] === null ||
    typeof rows[0] !== "object" ||
    Object.keys(rows[0]).length !== 1 ||
    !("result" in rows[0])
  )
    throw new Error("Invalid company cohort response.");
  return rows[0].result;
}

/** Worker-only company cohort fence. Every answer is parsed against its closed contract. */
export function createCompanyCohortRepository(
  execute: CompanyCohortQueryExecutor,
): CompanyCohortStore &
  Omit<CompanyCohortPersonPoolStore, "settleStrategyPoolProbe"> {
  const repository: CompanyCohortStore &
    Omit<CompanyCohortPersonPoolStore, "settleStrategyPoolProbe"> = {
    async admitCompanyCohortPersonProbe(input) {
      return parseAdmitCompanyCohortPersonProbeResult(
        result(
          await execute`select private.admit_company_cohort_person_probe(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.routeOrdinal}::integer,${input.claimToken}::uuid,
            ${input.correlationId}::uuid,${input.scope}::text) as result`,
        ),
      );
    },
    async allocateSourcingRunRoutes(input) {
      return parseAllocateSourcingRunRoutesResult(
        result(
          await execute`select private.allocate_sourcing_run_routes(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async admitCompanyCohortCall(input) {
      return parseAdmitCompanyCohortCallResult(
        result(
          await execute`select private.admit_company_cohort_call(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.routeOrdinal}::integer,${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async settleCompanyCohortCall(input) {
      return parseSettleCompanyCohortCallResult(
        result(
          await execute`select private.settle_company_cohort_call(
            ${input.attemptId}::uuid,${input.claimToken}::uuid,
            ${JSON.stringify(input.result)}::jsonb) as result`,
        ),
      );
    },
    async refuseCompanyCohortRoute(input) {
      return parseRefuseCompanyCohortRouteResult(
        result(
          await execute`select private.refuse_company_cohort_route(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.routeOrdinal}::integer,${input.refusalCode}::text,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
  };
  return Object.freeze(repository);
}
