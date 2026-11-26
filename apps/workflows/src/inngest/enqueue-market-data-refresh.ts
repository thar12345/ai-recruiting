import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enqueueMarketDataRefresh,
  recomputeMarketSignalBatch,
  type MarketDataRefreshPort,
  type MarketSignalPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

export interface EnqueueMarketDataRefreshDependencies {
  readonly correlationId: () => string;
}

const productionDependencies: EnqueueMarketDataRefreshDependencies =
  Object.freeze({ correlationId: randomUUID });

/**
 * Daily at 03:37 UTC, so the new UTC day's cap exists, and before the Crustdata
 * headcount backfill, which shares the day's cap and reserves its own share of it
 * only after this queue has taken what the lookups need.
 */
export const marketDataRefreshSchedule = "CRON_TZ=UTC 37 3 * * *";

/**
 * Each call queues at most this many companies, and the daily door says when it has
 * more. Thirty calls are 7,500 companies, more than the $50 cap pays for at the
 * lookup reserve, so the day's queue always ends within them.
 */
const batchSize = 250;
const maximumBatches = 30;

/**
 * The signals of at most 5,000 companies are evaluated in one run: 200 steps of 25. A
 * company the run did not reach is picked up by the next one, because a company is due until
 * it is scored for the day, and the run says how many are left.
 */
const recomputePageSize = 25;
const maximumRecomputePages = 200;

/**
 * PRO-654, PRO-655. The daily producer of the market company lookups, and the daily
 * evaluation of every market company's signals and openness score.
 *
 * The queue asks the database to settle the dormancy pass once and to queue one job and
 * one ids-only event for each tracked company the rest of the day's cap pays for, oldest
 * snapshot first, and the dispatcher and `refresh-market-company-v1` do the rest. It sends
 * nothing to Exa. Without `MARKET_REFRESH_ENABLED` and the Exa key the queue part answers
 * `configuration_unavailable` without calling its door: no dormancy pass, no job, no spend.
 *
 * The evaluation runs after the queue and whether or not the queue ran. It calls no provider
 * and spends nothing: it reads the stored headcount points, funding and signals, works out
 * which signals are live and the score in the domain, and writes them through the apply door,
 * one company at a time in pages of 25. A signal a rule says has ended, or that has faded
 * under the policy's current fade months, is lost here, so a fade is applied by this daily
 * pass and no SQL evaluates it.
 *
 * Retries are 3 and one run at a time. The queue door locks the day's run row, so a retry or
 * a second run the same day queues only what is missing and answers `already_enqueued` once
 * the day is done, and a company already scored today is not read again. A step's output is
 * counts, a day and a code, and the cursor of a page is a market company id.
 */
export function createEnqueueMarketDataRefresh(
  inngest: Inngest,
  database: MarketDataRefreshPort & MarketSignalPort,
  available: boolean,
  dependencies: EnqueueMarketDataRefreshDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "enqueue-market-data-refresh-v1",
      name: "Enqueue the daily market company lookups",
      retries: 3,
      triggers: [cron(marketDataRefreshSchedule)],
    },
    async ({ step }) => {
      let queuedCount = 0;
      let capDeferredCount = 0;
      let revivedCount = 0;
      let dormantedCount = 0;
      let trackingOutcome: "settled" | "already_settled" | null = null;
      let outcome:
        | "queued"
        | "already_enqueued"
        | "invalid_request"
        | "configuration_unavailable" = "configuration_unavailable";
      let hasMore = false;

      if (available) {
        outcome = "invalid_request";
        const correlationId = await step.run("create-correlation-id", () =>
          dependencies.correlationId(),
        );

        for (let call = 0; call < maximumBatches; call += 1) {
          const batch = await step.run(
            `enqueue-market-data-refresh-${call}`,
            async () => {
              const result = await enqueueMarketDataRefresh(database, {
                batchSize,
                correlationId,
              });
              const counts =
                result.outcome === "queued"
                  ? {
                      capDeferredCount: result.capDeferredCount,
                      dormantedCount: result.dormantedCount,
                      hasMore: result.hasMore,
                      queuedCount: result.queuedCount,
                      revivedCount: result.revivedCount,
                      trackingOutcome: result.trackingOutcome,
                    }
                  : {
                      capDeferredCount: 0,
                      dormantedCount: 0,
                      hasMore: false,
                      queuedCount: 0,
                      revivedCount: 0,
                      trackingOutcome: null,
                    };
              workflowsLogger.info(
                {
                  call,
                  cap_deferred_count: counts.capDeferredCount,
                  dormanted_count: counts.dormantedCount,
                  has_more: counts.hasMore,
                  outcome: result.outcome,
                  queued_count: counts.queuedCount,
                  revived_count: counts.revivedCount,
                  tracking_outcome: counts.trackingOutcome,
                },
                "market_data_refresh_queued",
              );
              return { ...counts, outcome: result.outcome };
            },
          );

          outcome = batch.outcome;
          queuedCount += batch.queuedCount;
          capDeferredCount += batch.capDeferredCount;
          revivedCount += batch.revivedCount;
          dormantedCount += batch.dormantedCount;
          trackingOutcome = trackingOutcome ?? batch.trackingOutcome;
          hasMore = batch.hasMore;
          if (!batch.hasMore) break;
        }
      } else {
        await step.run("market-data-refresh-unavailable", () => {
          workflowsLogger.info(
            { outcome: "configuration_unavailable" },
            "market_data_refresh_unavailable",
          );
          return { outcome: "configuration_unavailable" as const };
        });
      }

      let scored = 0;
      let gained = 0;
      let lost = 0;
      let stale = 0;
      let expired = 0;
      let refused = 0;
      let vestingNoDepth = 0;
      let after: string | null = null;
      for (let page = 0; page < maximumRecomputePages; page += 1) {
        const cursor: string | null = after;
        const result = await step.run(
          `recompute-market-signals-${page}`,
          async () => {
            const batch = await recomputeMarketSignalBatch(database, {
              after: cursor,
              limit: recomputePageSize,
            });
            workflowsLogger.info(
              {
                expired: batch.expired,
                gained: batch.gained,
                has_more: batch.hasMore,
                lost: batch.lost,
                page,
                refused: batch.refused,
                remaining_count: batch.remainingCount,
                scored: batch.scored,
                stale: batch.stale,
                vesting_no_depth: batch.vestingNoDepth,
              },
              "market_signals_recomputed",
            );
            return batch;
          },
        );
        scored += result.scored;
        gained += result.gained;
        lost += result.lost;
        stale += result.stale;
        expired += result.expired;
        refused += result.refused;
        vestingNoDepth += result.vestingNoDepth;
        after = result.nextAfter;
        if (!result.hasMore) break;
      }
      const unscoredRemaining = await step.run(
        "count-unscored-market-signals",
        async () => {
          const rest = await database.readMarketSignalInputs({
            afterId: null,
            limit: 1,
            marketCompanyId: null,
          });
          if (rest.outcome !== "read") {
            throw new Error("market_signal_recompute_read_refused");
          }
          return rest.remainingCount;
        },
      );

      return {
        capDeferredCount,
        dormantedCount,
        expired,
        gained,
        hasMore,
        lost,
        outcome,
        queuedCount,
        refused,
        revivedCount,
        scored,
        stale,
        trackingOutcome,
        unscoredRemaining,
        vestingNoDepth,
      };
    },
  );
}
