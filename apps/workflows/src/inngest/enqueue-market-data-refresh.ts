import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enqueueMarketDataRefresh,
  type MarketDataRefreshPort,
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
 * PRO-654. The daily producer of the market company lookups. It asks the database to
 * settle the dormancy pass once and to queue one job and one ids-only event for each
 * tracked company the rest of the day's cap pays for, oldest snapshot first, and the
 * dispatcher and `refresh-market-company-v1` do the rest. It sends nothing to Exa.
 *
 * Retries are 3 and one run at a time. The door locks the day's run row, so a retry
 * or a second run the same day queues only what is missing and answers
 * `already_enqueued` once the day is done. Without `MARKET_REFRESH_ENABLED` and the
 * Exa key it returns `configuration_unavailable` before any door is called: no
 * dormancy pass, no job, no spend. A step's output is counts, a day and a code.
 */
export function createEnqueueMarketDataRefresh(
  inngest: Inngest,
  database: MarketDataRefreshPort,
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
      if (!available) {
        workflowsLogger.info(
          { outcome: "configuration_unavailable" },
          "market_data_refresh_unavailable",
        );
        return { outcome: "configuration_unavailable" as const };
      }

      const correlationId = await step.run("create-correlation-id", () =>
        dependencies.correlationId(),
      );
      let queuedCount = 0;
      let capDeferredCount = 0;
      let revivedCount = 0;
      let dormantedCount = 0;
      let trackingOutcome: "settled" | "already_settled" | null = null;
      let outcome: "queued" | "already_enqueued" | "invalid_request" =
        "invalid_request";
      let hasMore = false;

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

      return {
        capDeferredCount,
        dormantedCount,
        hasMore,
        outcome,
        queuedCount,
        revivedCount,
        trackingOutcome,
      };
    },
  );
}
