import {
  parseAdmitEmployerFactCallResult,
  parseRecoverSourcingEmployerFactsResult,
  parseRegisterEmployerFactRequestsResult,
  parseSettleEmployerFactCallResult,
  parseSourcingRunEmployerFactsSummaryResult,
  type EmployerFactsRecoveryStore,
  type EmployerFactsStore,
  type SourcingRunEmployerFactsReadStore,
} from "@provena/application";

export type EmployerFactsQueryExecutor = (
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
    throw new Error("Invalid employer facts response.");
  return rows[0].result;
}

/** Worker-only employer-facts fence. Every answer is parsed against its closed contract. */
export function createEmployerFactsRepository(
  execute: EmployerFactsQueryExecutor,
): EmployerFactsStore & EmployerFactsRecoveryStore {
  return {
    async registerEmployerFactRequests(input) {
      return parseRegisterEmployerFactRequestsResult(
        result(
          await execute`select private.register_employer_fact_requests(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async admitEmployerFactCall(input) {
      return parseAdmitEmployerFactCallResult(
        result(
          await execute`select private.admit_employer_fact_call(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async settleEmployerFactCall(input) {
      return parseSettleEmployerFactCallResult(
        result(
          await execute`select private.settle_employer_fact_call(
            ${input.attemptId}::uuid,${input.claimToken}::uuid,
            ${JSON.stringify(input.result)}::jsonb) as result`,
        ),
      );
    },
    async recoverSourcingEmployerFacts(input) {
      return parseRecoverSourcingEmployerFactsResult(
        result(
          await execute`select private.recover_sourcing_employer_facts(
            ${input.maximumRuns}::integer,${input.correlationId}::uuid) as result`,
        ),
      );
    },
  };
}

export function createSourcingRunEmployerFactsReadRepository(
  execute: EmployerFactsQueryExecutor,
): SourcingRunEmployerFactsReadStore {
  return {
    async loadSourcingRunEmployerFactsSummary(input) {
      return parseSourcingRunEmployerFactsSummaryResult(
        result(
          await execute`select private.load_sourcing_run_employer_facts_summary(
            ${input.actorMemberId}::uuid,${input.actorAuthUserId}::uuid,
            ${input.roleId}::uuid) as result`,
        ),
      );
    },
  };
}
