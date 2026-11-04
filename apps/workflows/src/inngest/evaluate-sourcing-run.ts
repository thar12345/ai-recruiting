import { eventType, type Inngest } from "inngest";

import {
  runSourcingJudgementBatch,
  sourcingJudgementBatchMaxAttempts,
  type CompanyFactsStorePort,
  type RunSourcingJudgementBatchOutcome,
  type SourcingEvidenceWarningSink,
  type SourcingProfileJudgePort,
  type SourcingRunEvaluationPort,
} from "@provena/application";
import { sourcingRunEvaluationRequestedEnvelopeSchema } from "@provena/contracts";

export const sourcingRunEvaluationRequestedEvent = eventType(
  "provena/sourcing-run.evaluation.requested.v1",
  { schema: sourcingRunEvaluationRequestedEnvelopeSchema, version: "1" },
);

/** Batches score in waves of this many, concurrently within a wave. The
 * function's step concurrency (4 per Role) is what lets a wave overlap. */
const batchWaveSize = 4;

/**
 * The wait before a batch's next attempt: 30 seconds per attempt already spent
 * after a rate limit, so a per-minute token limit has time to reset before the
 * batch's last attempt, and 5 seconds per attempt after any other retryable
 * failure. The judge reports no retry-after hint, so the wait is fixed. It is
 * a sleep step, not time inside an attempt, so no batch claim or lease is held.
 */
export function judgementRetryBackoff(
  errorCode: string,
  attemptsSpent: number,
): string {
  return `${(errorCode === "provider_rate_limited" ? 30 : 5) * attemptsSpent}s`;
}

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
 * batches cut by input length (at most twenty-five rows). Batches run in
 * waves of four concurrent steps. Finalization completes only with exact
 * evaluation coverage; otherwise it retains valid evidence and marks the run
 * failed for an explicit missing-only repair. A scan that paused on
 * provisional matches and found fewer judged matches than requested finalizes
 * as `scan_resumed`: the run went back to running under a new scan job, which
 * is a finished outcome here, not a retry or a failure.
 *
 * Concurrency: Inngest's `limit` caps concurrent STEPS of a function, not
 * runs, so 4 per Role and 8 overall lets one evaluation run a whole wave and
 * two Roles' waves overlap. That is an estimated 64,000 input tokens in flight
 * at most (eight batches of up to 32,000 characters, about four characters a
 * token). The judge adapter retries nothing itself, so a rate limit surfaces
 * as one retryable batch attempt, and `judgementRetryBackoff` spaces the next
 * attempt. Two evaluations of one Role (a LinkedIn import beside a search) may
 * interleave their steps. The database keeps that safe: a batch claim locks
 * the job, run and batch rows, answers `busy` while a lease is live and fences
 * a settle on its claim token; a stopped or superseded run answers `stale`
 * (`run_active` for a repair); and a settle takes a per-Role advisory lock
 * before it admits anyone, so two settles of one Role run in turn (pgTAP 159,
 * 233 and 265).
 *
 * Each provider attempt is its own `score-judgement-batch-${i}-attempt-${n}`
 * step, so one attempt may use the judge's whole provider timeout without the
 * three attempts of a batch sharing a single step's duration budget. The
 * database owns the attempt budget: the claim door refuses a fourth attempt.
 * A step here never throws for an expected outcome, so `retries: 3` exists
 * only to recover a genuine crash in `begin-judgement` or `finalize-judgement`
 * -- memoization means a batch that already scored is never re-billed on such
 * a retry.
 *
 * `companyFacts`, when given, is read for the description of each judged
 * person's current employer; without it the judge reads none.
 */
export function createEvaluateSourcingRun(
  inngest: Inngest,
  database: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
  companyFacts?: Pick<CompanyFactsStorePort, "loadCompanyFacts">,
  warn?: SourcingEvidenceWarningSink,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 8 }, { key: "event.data.roleId", limit: 4 }],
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

      const scoreBatch = async (
        batchIndex: number,
      ): Promise<RunSourcingJudgementBatchOutcome> => {
        let last: RunSourcingJudgementBatchOutcome = unexpectedBatchFailure;
        for (
          let attempt = 1;
          attempt <= sourcingJudgementBatchMaxAttempts;
          attempt += 1
        ) {
          last = await step.run(
            `score-judgement-batch-${batchIndex}-attempt-${attempt}`,
            () =>
              runSourcingJudgementBatch(
                database,
                judge,
                jobId,
                batchIndex,
                companyFacts,
                warn,
              ),
          );
          if (last.outcome !== "unscored" || !last.retryable) return last;
          if (attempt < sourcingJudgementBatchMaxAttempts) {
            await step.sleep(
              `backoff-judgement-batch-${batchIndex}-attempt-${attempt}`,
              judgementRetryBackoff(last.errorCode, attempt),
            );
          }
        }
        return last;
      };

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
            scoreBatch(batchIndex)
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
