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
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_refused",
]);

const unexpectedBatchFailure: RunSourcingJudgementBatchOutcome = Object.freeze({
  errorCode: "provider_unknown_failure" as const,
  outcome: "unscored" as const,
  retryable: false,
});

/**
 * Failure may only complete a run with exact evaluation coverage. An
 * incomplete run remains failed with its saved valid candidate evidence.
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
 * Scores a run's eligible rows against its judgement criteria in bounded
 * batches of twenty-five, waves of four concurrently. Finalization completes
 * only with exact evaluation coverage; otherwise it retains valid evidence
 * and marks the run failed for an explicit missing-only repair.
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
        let final = await step.run("finalize-judgement-after-failure", () =>
          finalizeSourcingRunEvaluationAfterFailure(
            database,
            event.data.event.data,
          ),
        );
        for (let wait = 0; final.outcome === "busy" && wait < 2; wait += 1) {
          await step.sleep(`wait-for-judgement-claim-${wait}`, "125s");
          final = await step.run(`finalize-judgement-after-claim-${wait}`, () =>
            finalizeSourcingRunEvaluationAfterFailure(
              database,
              event.data.event.data,
            ),
          );
        }
        return final;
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
              // An unexpected crash must not abort sibling batches already
              // in flight. Finalization waits for any live claim to expire.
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

      let final = await step.run("finalize-judgement", () =>
        database.finalizeSourcingRunEvaluation(jobId),
      );
      for (let wait = 0; final.outcome === "busy" && wait < 2; wait += 1) {
        await step.sleep(`wait-for-judgement-claim-${wait}`, "125s");
        final = await step.run(`finalize-judgement-after-claim-${wait}`, () =>
          database.finalizeSourcingRunEvaluation(jobId),
        );
      }
      if (final.outcome === "busy") {
        throw new Error("sourcing_evaluation_claim_busy");
      }
      return final;
    },
  );
}
