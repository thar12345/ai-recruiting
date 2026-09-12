import {
  parseAdmitSourcingEnrichmentCallResult,
  parseRecoverSourcingEnrichmentWorkResult,
  parseRegisterSourcingEnrichmentWorkResult,
  parseRequestSourcingRunEnrichmentResult,
  parseSettleSourcingEnrichmentCallResult,
  parseSkipSourcingEnrichmentWorkResult,
  type SourcingEnrichmentStore,
} from "@provena/application";

export type SourcingEnrichmentQueryExecutor = (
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
    throw new Error("Invalid enrichment response.");
  return rows[0].result;
}

/** Worker-only Stage-2 enrichment fence. Every answer is parsed against its closed contract. */
export function createSourcingEnrichmentRepository(
  execute: SourcingEnrichmentQueryExecutor,
): SourcingEnrichmentStore {
  return {
    async registerSourcingEnrichmentWork(input) {
      return parseRegisterSourcingEnrichmentWorkResult(
        result(
          await execute`select private.register_sourcing_enrichment_work(
            ${input.sourcingRunId}::uuid,${input.outboxEventId}::uuid,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async skipSourcingEnrichmentWork(input) {
      return parseSkipSourcingEnrichmentWorkResult(
        result(
          await execute`select private.skip_sourcing_enrichment_work(
            ${input.sourcingRunId}::uuid,${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async requestSourcingRunEnrichment(input) {
      return parseRequestSourcingRunEnrichmentResult(
        result(
          await execute`select private.request_sourcing_run_enrichment(
            ${input.sourcingRunId}::uuid,${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async admitSourcingEnrichmentCall(input) {
      return parseAdmitSourcingEnrichmentCallResult(
        result(
          await execute`select private.admit_sourcing_enrichment_call(
            ${input.sourcingRunId}::uuid,${input.includeDevPlatform}::boolean,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async settleSourcingEnrichmentCall(input) {
      return parseSettleSourcingEnrichmentCallResult(
        result(
          await execute`select private.settle_sourcing_enrichment_call(
            ${input.attemptId}::uuid,${input.claimToken}::uuid,
            ${JSON.stringify(input.result)}::jsonb) as result`,
        ),
      );
    },
    async recoverSourcingEnrichmentWork(input) {
      return parseRecoverSourcingEnrichmentWorkResult(
        result(
          await execute`select private.recover_sourcing_enrichment_work(
            ${input.maximumRuns}::integer,${input.correlationId}::uuid) as result`,
        ),
      );
    },
  };
}
