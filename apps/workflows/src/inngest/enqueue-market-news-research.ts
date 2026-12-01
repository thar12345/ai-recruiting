import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enqueueMarketNewsResearch,
  type MarketNewsEnqueuePort,
  type MarketRefreshWorkerPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

export interface EnqueueMarketNewsResearchDependencies {
  readonly correlationId: () => string;
}

const productionDependencies: EnqueueMarketNewsResearchDependencies =
  Object.freeze({ correlationId: randomUUID });

/**
 * Daily at 05:13 UTC, after the 03:37 company lookups, the headcount backfill that follows them
 * and the evaluation of every company's signals, so the openness scores that rank today's
 * companies are today's.
 */
export const marketNewsResearchSchedule = "CRON_TZ=UTC 13 5 * * *";

/**
 * A manual refresh that is running keeps the cron waiting: it sleeps a minute at a time, at most 160
 * times, which is longer than the 135 minutes a manual run can hold the day.
 */
const maximumWaitAttempts = 160;
const wait = "60s";

/**
 * PRO-656. The daily producer of the market news research tasks. It asks the database to choose
 * the day's subjects once, at most the policy's industry limit plus its top-company count, and to
 * queue one task, one job and one ids-only event for each: `research-market-news-v1` and the
 * dispatcher do the rest. It calls no provider and spends nothing, and with no active prompt the
 * door queues nothing and says so.
 *
 * Without `MARKET_REFRESH_ENABLED` and the OpenAI key the function answers
 * `configuration_unavailable` without calling its door: no subject is chosen, no task is queued
 * and the day is not stamped, so turning the gate on later the same day still queues the day.
 *
 * PRO-753. A manual refresh may ask for the day's news before this cron does, and then the door
 * answers `already_enqueued` here. While a manual refresh is running the cron waits for it, a minute
 * at a time, so the two never queue the day together; a scheduled run does not make it wait, and a
 * run past its deadline is not active. Without the gate it does not look at all.
 *
 * Retries are 3 and one run at a time. The door locks the day's run row and stamps it, so a retry
 * or a second run the same day answers `already_enqueued`. A step's output is counts, a day and
 * a code.
 */
export function createEnqueueMarketNewsResearch(
  inngest: Inngest,
  database: MarketNewsEnqueuePort &
    Pick<MarketRefreshWorkerPort, "loadActiveMarketRefresh">,
  available: boolean,
  dependencies: EnqueueMarketNewsResearchDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "enqueue-market-news-research-v1",
      name: "Enqueue the daily market news research",
      retries: 3,
      triggers: [cron(marketNewsResearchSchedule)],
    },
    async ({ step }) => {
      if (!available) {
        await step.run("market-news-research-unavailable", () => {
          workflowsLogger.info(
            { outcome: "configuration_unavailable" },
            "market_news_research_unavailable",
          );
          return { outcome: "configuration_unavailable" as const };
        });
        return {
          companyTasks: 0,
          industryTasks: 0,
          outcome: "configuration_unavailable" as const,
        };
      }

      for (let attempt = 0; attempt < maximumWaitAttempts; attempt += 1) {
        const active = await step.run(
          `check-active-market-refresh-${attempt}`,
          async () => {
            const result = await database.loadActiveMarketRefresh();
            const manual =
              result.outcome === "active" && result.trigger === "manual";
            workflowsLogger.info(
              { attempt, manual_running: manual, outcome: result.outcome },
              "market_news_research_checked_refresh",
            );
            return { manual };
          },
        );
        if (!active.manual) break;
        await step.sleep(`wait-for-manual-market-refresh-${attempt}`, wait);
      }

      const correlationId = await step.run("create-correlation-id", () =>
        dependencies.correlationId(),
      );
      return step.run("enqueue-market-news-research", async () => {
        const result = await enqueueMarketNewsResearch(database, {
          correlationId,
        });
        const counts =
          result.outcome === "invalid_request"
            ? { companyTasks: 0, industryTasks: 0 }
            : {
                companyTasks: result.companyTasks,
                industryTasks: result.industryTasks,
              };
        workflowsLogger.info(
          {
            company_tasks: counts.companyTasks,
            industry_tasks: counts.industryTasks,
            outcome: result.outcome,
          },
          "market_news_research_queued",
        );
        return { ...counts, outcome: result.outcome };
      });
    },
  );
}
