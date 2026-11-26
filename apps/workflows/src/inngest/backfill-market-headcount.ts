import { cron, eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterMarketHeadcountBackfill,
  pauseMarketHeadcountBackfillForTheDay,
  runMarketHeadcountBackfillStep,
  type MarketHeadcountBackfillWorkerPort,
  type MarketHeadcountHistoryPort,
} from "@provena/application";
import {
  marketHeadcountBackfillRequestedEnvelopeSchema,
  marketHeadcountBackfillRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const marketHeadcountBackfillRequestedEvent = eventType(
  marketHeadcountBackfillRequestedEventName,
  {
    schema: marketHeadcountBackfillRequestedEnvelopeSchema,
    version: "1",
  },
);

/**
 * Daily at 04:07 UTC, after the market Exa snapshot cron (03:37) has queued the day's
 * lookups. Both spend from the day's one cap, and the backfill's own daily limit
 * leaves the snapshots room under it, but a request that waited for the cap is
 * continued only once the snapshots the day needs hold their share of it.
 */
export const marketHeadcountBackfillSchedule = "CRON_TZ=UTC 7 4 * * *";

/**
 * Each round is one step of at most ten companies and about 200 seconds. Three
 * hundred rounds are three thousand companies, more than one request's scope
 * holds in practice, and with a pacing sleep between rounds stay far below the
 * steps one run may take. A run that still has companies left hands them to the
 * next day instead of stopping with nothing to continue them.
 */
const maximumBatchRounds = 300;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-653. Fetches each tracked market company's Crustdata headcount history
 * once, ever, for a request an operator confirmed or the daily door queued. The
 * event runs one request's job, and the daily cron only asks the database to
 * continue a request that waited for the cap and to queue the automatic request for
 * the companies tracked since the first bulk one.
 *
 * Retries are 3 and cover crashes and a provider that is down. Concurrency is one
 * run at a time, because the account's Crustdata pacing admits one call after
 * another and the database allows one active request. The paid call is fenced in
 * PostgreSQL: the fetch is written with its reservation before the call, so a re-run
 * step never sends a company twice. A call a crash left behind is settled by the
 * next claim as interrupted, charged its reserve and never repeated, and the company
 * is left for an operator.
 *
 * A step claims the job, works at most ten companies and releases it, so the claim
 * token never leaves a step. Step outputs carry identifiers, codes and counts: a
 * company's name, domain, industries and headcount points are reloaded or read from
 * the provider inside the step and never leave it, so none is in an event, a step
 * output or a log.
 */
export function createBackfillMarketHeadcount(
  inngest: Inngest,
  database: MarketHeadcountBackfillWorkerPort,
  history: MarketHeadcountHistoryPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "backfill-market-headcount-v1",
      name: "Backfill market headcount",
      // A failure handler has one SDK attempt, so it waits out a live lease before
      // ending the request: a claimant that finishes during the wait wins, and an
      // abandoned final claim becomes visible as retries exhausted.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-market-headcount-backfill${suffix}`,
              () =>
                deadLetterMarketHeadcountBackfill(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-market-headcount-backfill-lease"
                : `wait-for-market-headcount-backfill-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [
        marketHeadcountBackfillRequestedEvent,
        cron(marketHeadcountBackfillSchedule),
      ],
    },
    async ({ event, step }) => {
      if (event.name !== marketHeadcountBackfillRequestedEventName) {
        return step.run("queue-market-headcount-backfill-runs", async () => {
          const queued = await database.queueMarketHeadcountBackfillRuns();
          workflowsLogger.info(
            {
              automatic_company_count: queued.automaticCompanyCount,
              automatic_request_id: queued.automaticRequestId,
              continued_count: queued.continuedCount,
              outcome: queued.outcome,
            },
            "market_headcount_backfill_runs_queued",
          );
          return {
            automaticCompanyCount: queued.automaticCompanyCount,
            automaticRequestId: queued.automaticRequestId,
            continuedCount: queued.continuedCount,
            outcome: queued.outcome,
          };
        });
      }

      const jobId = event.data.recordId;
      const outboxEventId = event.data.outboxEventId;
      let cursor: string | null = null;

      for (let round = 0; round < maximumBatchRounds; round += 1) {
        const afterMarketCompanyId: string | null = cursor;
        const batch = await step.run(`backfill-batch-${round}`, async () => {
          const result = await runMarketHeadcountBackfillStep(
            { doors: database, history },
            {
              afterMarketCompanyId,
              correlationId: event.data.correlationId,
              jobId,
              outboxEventId,
            },
          );
          if (result.outcome === "busy") {
            if (result.retryAt === null) {
              throw new Error("market_headcount_backfill_busy");
            }
            throw new RetryAfterError(
              "market_headcount_backfill_busy",
              afterLease(result.retryAt),
            );
          }
          workflowsLogger.info(
            {
              companies: result.counts.companies,
              duplicates: result.counts.duplicates,
              failed: result.counts.failed,
              fetched: result.counts.fetched,
              final_status: result.finalStatus,
              identified: result.counts.identified,
              identify_failed: result.counts.identifyFailed,
              job_id: jobId,
              outcome: result.outcome,
              points: result.counts.points,
              points_dropped: result.counts.pointsDropped,
              refused: result.counts.refused,
              round,
              stop_reason: result.stopReason,
              uncertain: result.counts.uncertain,
              unresolved: result.counts.unresolved,
            },
            "market_headcount_backfill_step",
          );
          return result;
        });

        if (batch.outcome === "continue") {
          cursor = batch.cursor;
          continue;
        }
        if (batch.outcome === "sleep") {
          cursor = batch.cursor;
          if (batch.sleepUntil !== null) {
            await step.sleepUntil(
              `wait-for-crustdata-pacing-${round}`,
              new Date(batch.sleepUntil),
            );
          }
          continue;
        }
        return {
          finalStatus: batch.finalStatus,
          jobId,
          outcome: batch.outcome,
          stopReason: batch.stopReason,
        };
      }

      const paused = await step.run(
        "pause-market-headcount-backfill-for-the-day",
        async () => {
          const result = await pauseMarketHeadcountBackfillForTheDay(database, {
            afterMarketCompanyId: cursor,
            jobId,
            outboxEventId,
          });
          if (result.outcome === "busy") {
            throw new RetryAfterError(
              "market_headcount_backfill_busy",
              afterLease(result.retryAt),
            );
          }
          workflowsLogger.info(
            { job_id: jobId, outcome: result.outcome },
            "market_headcount_backfill_paused",
          );
          return result;
        },
      );
      return {
        finalStatus: paused.outcome === "paused" ? paused.finalStatus : null,
        jobId,
        outcome: paused.outcome,
        stopReason: null,
      };
    },
  );
}
