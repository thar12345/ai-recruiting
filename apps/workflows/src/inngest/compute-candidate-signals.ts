import {
  computeCandidateSignalsChunk,
  type CandidateSignalsStore,
} from "@provena/application";

/** IDs, counts and closed codes only cross these durable step boundaries. */
export interface CandidateSignalsWorkflowSteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
}

export type CandidateSignalsWorkflowResult = Readonly<{
  computedCount: number;
  insertedCount: number;
  outcome:
    | "completed"
    | "employer_facts_pending"
    | "inactive"
    | "invalid_input"
    | "not_found"
    | "policy_unavailable"
    | "stale";
  replayedCount: number;
  skippedCount: number;
}>;

// A Run holds at most 500 results, so ten 50-row chunks suffice; the extra
// chunk accepts an idempotent completion replay after a lost acknowledgement.
const maximumChunks = 11;

type ChunkStepResult = Readonly<{
  computedCount?: unknown;
  insertedCount?: unknown;
  nextAfterResultId?: unknown;
  outcome?: unknown;
  replayedCount?: unknown;
  skippedCount?: unknown;
}>;

function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new Error("candidate_signals_chunk_invalid");
  return value as number;
}

/**
 * Computes every eligible result's receptivity signals in bounded chunks after
 * employer facts and retrieval probes settle. Employer-fact signals stay
 * unknown when facts were not requested for this Run. While a requested
 * employer fact is still pending the read refuses as `employer_facts_pending`,
 * so no immutable evaluation is written from partial facts.
 */
export async function computePersistedCandidateSignals(
  store: CandidateSignalsStore,
  steps: CandidateSignalsWorkflowSteps,
  command: Readonly<{
    correlationId: string;
    expectedGeneration: number;
    sourcingRunId: string;
  }>,
  options: Readonly<{ includeEmployerFacts: boolean }>,
): Promise<CandidateSignalsWorkflowResult> {
  let afterResultId: string | null = null;
  const totals = {
    computedCount: 0,
    insertedCount: 0,
    replayedCount: 0,
    skippedCount: 0,
  };
  for (let chunk = 0; chunk < maximumChunks; chunk += 1) {
    const cursor: string | null = afterResultId;
    const result = (await steps.run(
      `compute-candidate-signals-${chunk}`,
      async () => {
        const outcome = await computeCandidateSignalsChunk(store, {
          afterResultId: cursor,
          correlationId: command.correlationId,
          expectedGeneration: command.expectedGeneration,
          includeEmployerFacts: options.includeEmployerFacts,
          sourcingRunId: command.sourcingRunId,
        });
        if (outcome.outcome === "unavailable")
          throw new Error("candidate_signals_unavailable");
        return outcome;
      },
    )) as ChunkStepResult;
    if (result.outcome === "advanced" || result.outcome === "completed") {
      totals.computedCount += count(result.computedCount);
      totals.insertedCount += count(result.insertedCount);
      totals.replayedCount += count(result.replayedCount);
      totals.skippedCount += count(result.skippedCount);
      if (result.outcome === "completed")
        return Object.freeze({ ...totals, outcome: "completed" });
      if (
        typeof result.nextAfterResultId !== "string" ||
        result.nextAfterResultId === cursor
      )
        throw new Error("candidate_signals_cursor_invalid");
      afterResultId = result.nextAfterResultId;
      continue;
    }
    if (
      result.outcome === "employer_facts_pending" ||
      result.outcome === "inactive" ||
      result.outcome === "invalid_input" ||
      result.outcome === "not_found" ||
      result.outcome === "policy_unavailable" ||
      result.outcome === "stale"
    )
      return Object.freeze({ ...totals, outcome: result.outcome });
    throw new Error("candidate_signals_chunk_invalid");
  }
  throw new Error("candidate_signals_chunk_bound_exceeded");
}
