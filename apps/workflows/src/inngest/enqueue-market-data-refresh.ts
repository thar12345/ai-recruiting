import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enqueueMarketDataRefresh,
  type MarketDataRefreshPort,
  type MarketRefreshWorkerPort,
  type MarketSignalPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";
import { runMarketSignalRecomputePass } from "./market-signal-recompute-pass";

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
 * A manual refresh that is running keeps the cron waiting: it sleeps a minute at a time, at most 160
 * times, which is longer than the 135 minutes a manual run can hold the day. If the wait still runs out,
 * the cron stops waiting, leaves the day's scheduled run unopened and carries on with the queue and the
 * scoring pass, so a day's work is never lost to a manual run.
 */
const maximumOpenAttempts = 160;
const openWait = "60s";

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
 * The evaluation runs after the queue and whether or not the queue ran, as the shared
 * `runMarketSignalRecomputePass` a manual refresh runs too. It calls no provider and spends nothing.
 *
 * PRO-753. When the refresh is available the cron first opens the day's scheduled run, which records
 * what it did and changed. A manual refresh that is still running keeps the cron waiting, a minute at
 * a time, until it ends or its deadline closes it, or the wait runs out and the cron goes on without a
 * recorded run; the cron's own timing, order and spend rules are otherwise unchanged. The database
 * refuses a new manual request from 03:37 UTC until the day's scheduled run is open, so a manual run
 * cannot start under the cron. The run's own function watches the day's work and settles the row.
 *
 * Retries are 3 and one run at a time. The queue door locks the day's run row, so a retry or
 * a second run the same day queues only what is missing and answers `already_enqueued` once
 * the day is done, and a company already scored today is not read again. A step's output is
 * counts, a day and a code, and the cursor of a page is a market company id.
 */
export function createEnqueueMarketDataRefresh(
  inngest: Inngest,
  database: MarketDataRefreshPort &
    Pick<MarketRefreshWorkerPort, "openScheduledMarketRefresh"> &
    MarketSignalPort,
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

        for (let attempt = 0; ; attempt += 1) {
          const opened = await step.run(
            `open-scheduled-market-refresh-${attempt}`,
            async () => {
              const result =
                await database.openScheduledMarketRefresh(correlationId);
              workflowsLogger.info(
                { attempt, outcome: result.outcome },
                "market_refresh_opened",
              );
              if (result.outcome === "invalid_request") {
                throw new Error("market_refresh_open_invalid");
              }
              return { outcome: result.outcome };
            },
          );
          if (opened.outcome !== "manual_running") break;
          if (attempt + 1 >= maximumOpenAttempts) {
            // The day's queue and the scoring pass must never be skipped because a manual run held the
            // day: the run is left unopened and the cron does what it did before the record existed.
            await step.run("abandon-opening-scheduled-market-refresh", () => {
              workflowsLogger.warn(
                { attempts: attempt + 1, outcome: opened.outcome },
                "market_refresh_open_abandoned",
              );
              return { outcome: "open_abandoned" as const };
            });
            break;
          }
          await step.sleep(
            `wait-for-manual-market-refresh-${attempt}`,
            openWait,
          );
        }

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

      const pass = await runMarketSignalRecomputePass(step, database, "");

      return {
        capDeferredCount,
        dormantedCount,
        expired: pass.expired,
        gained: pass.gained,
        hasMore,
        lost: pass.lost,
        outcome,
        queuedCount,
        refused: pass.refused,
        revivedCount,
        scored: pass.scored,
        stale: pass.stale,
        trackingOutcome,
        unscoredRemaining: pass.unscoredRemaining,
        vestingNoDepth: pass.vestingNoDepth,
      };
    },
  );
}
