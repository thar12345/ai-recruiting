import {
  parseLoadCandidateSignalInputsResult,
  parseSettleCandidateSignalEvaluationsResult,
  type CandidateSignalsStore,
} from "@provena/application";

export type CandidateSignalsQueryExecutor = (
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
    throw new Error("Invalid candidate signals response.");
  return rows[0].result;
}

/** Worker-only receptivity signal reads and settlement, parsed against closed contracts. */
export function createCandidateSignalsRepository(
  execute: CandidateSignalsQueryExecutor,
): CandidateSignalsStore {
  return {
    async loadCandidateSignalInputs(input) {
      return parseLoadCandidateSignalInputsResult(
        result(
          await execute`select private.load_candidate_signal_inputs(
            ${input.sourcingRunId}::uuid,${input.expectedGeneration}::bigint,
            ${input.afterResultId}::uuid,${input.maximumRows}::integer,
            ${input.includeEmployerFacts}::boolean,${input.correlationId}::uuid
          ) as result`,
        ),
      );
    },
    async settleCandidateSignalEvaluations(input) {
      return parseSettleCandidateSignalEvaluationsResult(
        result(
          await execute`select private.settle_candidate_signal_evaluations(
            ${JSON.stringify(input)}::jsonb
          ) as result`,
        ),
      );
    },
  };
}
