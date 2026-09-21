import { eventType, type Inngest } from "inngest";

import {
  runSourcingJudgementBatchWithRetries,
  type RunSourcingJudgementBatchOutcome,
  type SourcingProfileJudgePort,
  type SourcingRunEvaluationPort,
} from "@provena/application";
import { sourcingRunEvaluationRequestedEnvelopeSchema } from "@provena/contracts";

export const sourcingRunEvaluationRequestedEvent = eventType(
  "provena/sourcing-run.evaluation.requested.v1",
  { schema: sourcingRunEvaluationRequestedEnvelopeSchema, version: "1" },
);

/** Batches score in waves of this many, concurrently within a wave. */
const batchWaveSize = 4;

/** A batch settling unscored for either of these means the remaining
 * batches would almost certainly fail identically -- there is no point
 * spending more provider calls (or more credits) finding that out one batch
 * at a time. */
const shortCircuitFailureCodes: ReadonlySet<string> = new Set([
  "configuration_unavailable",
  "provider_credits_exhausted",
]);

const unexpectedBatchFailure: RunSourcingJudgementBatchOutcome = Object.freeze({
  errorCode: "provider_unknown_failure" as const,
  outcome: "unscored" as const,
  retryable: false,
});

/**
 * The sole writer this job type's failure ever reaches: whatever batches
 * already scored are already paid for and persisted, so a retries-exhausted
 * evaluation is finalized as completed rather than left stuck evaluating,
 * exactly like the F13 branch `request_sourcing_run`'s own lazy recovery
 * takes for a stalled evaluation job.
 */
export async function finalizeSourcingRunEvaluationAfterFailure(
  database: Pick<SourcingRunEvaluationPort, "finalizeSourcingRunEvaluation">,
  eventData: unknown,
) {
  const original =
    sourcingRunEvaluationRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({
      eligibleCount: null,
      outcome: "not_found" as const,
      runId: null,
      scoredCount: null,
    });
  }
  return database.finalizeSourcingRunEvaluation(original.data.recordId);
}

/**
 * F13 (PRO-263). Scores a run's eligible rows against its judgement
 * criteria in bounded batches of twenty-five, waves of four concurrently,
 * then rewrites match_score/match_rank once and completes the run.
 *
 * Every batch's own provider call and its bounded local retries happen
 * inside that one `score-judgement-batch-${i}` step (`runSourcingJudgementBatchWithRetries`),
 * never by Inngest re-invoking the whole function: a step here never throws
 * for an expected outcome, so `retries: 3` exists only to recover a genuine
 * crash in `begin-judgement` or `finalize-judgement` -- memoization means a
 * batch that already scored is never re-billed on such a retry.
 */
export function createEvaluateSourcingRun(
  inngest: Inngest,
  database: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "evaluate-sourcing-run-v1",
      name: "Score a Role's sourcing run against its judgement criteria",
      onFailure: async ({ event, step }) => {
        return step.run("finalize-judgement-after-failure", () =>
          finalizeSourcingRunEvaluationAfterFailure(
            database,
            event.data.event.data,
          ),
        );
      },
      retries: 3,
      triggers: [sourcingRunEvaluationRequestedEvent],
    },
    async ({ event, step }) => {
      const jobId = event.data.recordId;

      const begin = await step.run("begin-judgement", () =>
        database.beginSourcingRunEvaluation(jobId),
      );

      if (begin.outcome !== "claimed") {
        // already_settled: a replay of this event after the job already
        // finished. not_found/stale: nothing this worker can do -- the run
        // moved on (or never existed) through another path.
        return Object.freeze({ outcome: begin.outcome });
      }

      let shortCircuited = false;
      for (
        let waveStart = 0;
        waveStart < begin.batchCount && !shortCircuited;
        waveStart += batchWaveSize
      ) {
        const waveBatchIndexes = Array.from(
          { length: Math.min(batchWaveSize, begin.batchCount - waveStart) },
          (_, offset) => waveStart + offset,
        );
        const waveResults = await Promise.all(
          waveBatchIndexes.map((batchIndex) =>
            step
              .run(`score-judgement-batch-${batchIndex}`, () =>
                runSourcingJudgementBatchWithRetries(
                  database,
                  judge,
                  jobId,
                  batchIndex,
                ),
              )
              // A crash this step's own logic never anticipated must not
              // abort sibling batches already in flight in this wave; the
              // batch is simply left unscored on its code score.
              .catch(() => unexpectedBatchFailure),
          ),
        );
        if (
          waveResults.some(
            (result) =>
              result.outcome === "unscored" &&
              shortCircuitFailureCodes.has(result.errorCode),
          )
        ) {
          shortCircuited = true;
        }
      }

      return step.run("finalize-judgement", () =>
        database.finalizeSourcingRunEvaluation(jobId),
      );
    },
  );
}
