import {
  parseAdmitSourcingSignalProbeCallResult,
  parseRegisterSourcingSignalProbesResult,
  parseSettleSourcingSignalProbeCallResult,
  type SourcingSignalProbeStore,
} from "@provena/application";

export type SourcingSignalProbeQueryExecutor = (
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
    throw new Error("Invalid signal probe response.");
  return rows[0].result;
}

/** Worker-only signal probe fence. Every answer is parsed against its closed contract. */
export function createSourcingSignalProbeRepository(
  execute: SourcingSignalProbeQueryExecutor,
): SourcingSignalProbeStore {
  return {
    async registerSourcingSignalProbes(input) {
      return parseRegisterSourcingSignalProbesResult(
        result(
          await execute`select private.register_sourcing_signal_probes(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async admitSourcingSignalProbeCall(input) {
      return parseAdmitSourcingSignalProbeCallResult(
        result(
          await execute`select private.admit_sourcing_signal_probe_call(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async settleSourcingSignalProbeCall(input) {
      return parseSettleSourcingSignalProbeCallResult(
        result(
          await execute`select private.settle_sourcing_signal_probe_call(
            ${input.attemptId}::uuid,${input.claimToken}::uuid,
            ${JSON.stringify(input.result)}::jsonb) as result`,
        ),
      );
    },
  };
}
