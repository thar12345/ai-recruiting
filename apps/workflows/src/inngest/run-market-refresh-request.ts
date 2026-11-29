import { eventType, type Inngest } from "inngest";

import {
  deadLetterMarketRefreshRequest,
  type MarketRefreshWorkerPort,
  type MarketSignalPort,
} from "@provena/application";
import {
  marketRefreshRequestedEnvelopeSchema,
  marketRefreshRequestedEventName,
} from "@provena/contracts";
import {
  isMarketRefreshPhaseDone,
  type MarketRefreshStatus,
  type MarketRefreshTrigger,
} from "@provena/domain";

import { workflowsLogger } from "../observability";
import { runMarketSignalRecomputePass } from "./market-signal-recompute-pass";

export const marketRefreshRequestedEvent = eventType(
  marketRefreshRequestedEventName,
  { schema: marketRefreshRequestedEnvelopeSchema, version: "1" },
);

type MarketRefreshStore = MarketRefreshWorkerPort & MarketSignalPort;

export interface RunMarketRefreshRequestOptions {
  /** `MARKET_REFRESH_ENABLED` and the Exa key: whether a manual run may queue any snapshot. */
  readonly refreshAvailable: boolean;
  /** The refresh gate and the OpenAI key: whether a manual run may ask for the day's news. */
  readonly newsAvailable: boolean;
}

/**
 * A manual run queues its snapshots in batches of 250: 2,000 companies, the policy's top limit, are 8
 * batches. The loop has three times that many calls, because a step that is retried after its door
 * committed queues the next batch under the same call and the loop must still reach the end.
 */
const snapshotBatchSize = 250;
const maximumSnapshotCalls = 24;
/** A manual run looks every minute for up to two hours, which is the longest a manual run lives. */
const manualPollRounds = 120;
const manualPoll = "60s";
/** The scheduled run is watched every ten minutes until the day's work ends or its deadline passes. */
const scheduledPollRounds = 150;
const scheduledPoll = "600s";

type ProgressStep = Readonly<{
  deadlinePassed: boolean;
  done: boolean;
  gone: boolean;
}>;

/**
 * PRO-753. Runs one market refresh and records what it did, for both triggers.
 *
 * A manual run is a Member's request. The function claims it, queues the snapshots of the companies
 * the day has not taken through the tracker's own jobs (`refresh-market-company-v1`), waits for them,
 * asks once for the day's news if it has not been asked, waits for those tasks, and runs the daily
 * scoring pass as the 03:37 cron runs it. Every paid call is the existing jobs' own and goes through
 * their reservations under the tracker's cap: this function calls no provider and never has a budget.
 * Without the refresh gate it settles the run `configuration_unavailable`, queues nothing and spends
 * nothing; without the news gate the news part is recorded as unavailable and the rest runs.
 *
 * The scheduled run is opened by the 03:37 cron, which queues and scores itself. This function only
 * watches: it waits, every ten minutes, until the day's snapshot queue and news are stamped and every
 * job and task the day has is finished, or the run's deadline passes, then settles the row.
 *
 * A run is closed by whichever comes first of this function and the deadline: a run past its deadline
 * is settled `deadline_passed`, and one the database already closed answers `unchanged`. Retries are 3
 * and concurrency is 1; a step is idempotent, because the claim, the queues, the poll and the settle
 * each answer a repeat with what the first call recorded. When the retries run out the run is
 * dead-lettered: it fails with `retries_exhausted`, and the changes it made stay.
 *
 * The worst case is 24 queue calls, 120 polls with their sleeps for each part, the scoring pass's 200
 * pages and a few more, under the 1,000 steps one run may take. A step result, a log line and an event
 * carry identifiers, codes and counts only: no company, no figure and no Member.
 */
export function createRunMarketRefreshRequest(
  inngest: Inngest,
  database: MarketRefreshStore,
  options: RunMarketRefreshRequestOptions,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "run-market-refresh-request-v1",
      name: "Run a market refresh and record what it changed",
      onFailure: async ({ event, step }) =>
        step.run("dead-letter-market-refresh-request", () =>
          deadLetterMarketRefreshRequest(database, event.data.event.data),
        ),
      retries: 3,
      triggers: [marketRefreshRequestedEvent],
    },
    async ({ event, step }) => {
      const jobRunId = event.data.recordId;

      const claim = await step.run("claim-market-refresh-request", async () => {
        const result = await database.claimMarketRefreshRequest(jobRunId);
        workflowsLogger.info(
          {
            job_run_id: jobRunId,
            outcome: result.outcome,
            trigger: result.outcome === "claimed" ? result.trigger : null,
          },
          "market_refresh_claimed",
        );
        return result.outcome === "claimed"
          ? { outcome: result.outcome, trigger: result.trigger }
          : { outcome: result.outcome, trigger: null };
      });
      if (claim.outcome !== "claimed") {
        return {
          jobRunId,
          outcome: claim.outcome,
          status: null,
          trigger: null,
        };
      }
      const trigger: MarketRefreshTrigger = claim.trigger;

      /**
       * Reads what the run still waits for, as one step. The phase is done when the domain says so, and
       * the loop ends early when the deadline has passed or a door has already closed the run.
       */
      const waitFor = async (
        phase: "snapshots" | "news" | "scheduled",
        stepNames: Readonly<{ read: string; wait: string }>,
        rounds: number,
        pause: string,
      ): Promise<ProgressStep> => {
        let last: ProgressStep = {
          deadlinePassed: false,
          done: false,
          gone: false,
        };
        for (let round = 0; round < rounds; round += 1) {
          last = await step.run(`${stepNames.read}-${round}`, async () => {
            const progress =
              await database.readMarketRefreshRequestProgress(jobRunId);
            if (progress.outcome !== "read") {
              workflowsLogger.info(
                {
                  job_run_id: jobRunId,
                  outcome: progress.outcome,
                  phase,
                  trigger,
                },
                "market_refresh_progress",
              );
              return { deadlinePassed: false, done: false, gone: true };
            }
            workflowsLogger.info(
              {
                job_run_id: jobRunId,
                outcome: progress.outcome,
                pending_news_tasks: progress.pendingNewsTasks,
                pending_snapshot_jobs: progress.pendingSnapshotJobs,
                phase,
                trigger,
              },
              "market_refresh_progress",
            );
            return {
              deadlinePassed: progress.deadlinePassed,
              done: isMarketRefreshPhaseDone(
                progress,
                phase,
                options.newsAvailable,
              ),
              gone: progress.status !== "running",
            };
          });
          if (last.done || last.deadlinePassed || last.gone) return last;
          if (round + 1 < rounds) {
            await step.sleep(`${stepNames.wait}-${round}`, pause);
          }
        }
        return last;
      };

      const settle = async (
        failureCode: "configuration_unavailable" | "deadline_passed" | null,
      ): Promise<{ outcome: string; status: MarketRefreshStatus | null }> =>
        step.run("settle-market-refresh-request", async () => {
          const result = await database.settleMarketRefreshRequest(
            jobRunId,
            failureCode,
          );
          const status = "status" in result ? result.status : null;
          workflowsLogger.info(
            {
              failure_code: failureCode,
              job_run_id: jobRunId,
              outcome: result.outcome,
              status,
              trigger,
            },
            "market_refresh_settled",
          );
          return { outcome: result.outcome, status };
        });

      if (trigger === "scheduled") {
        const watched = await waitFor(
          "scheduled",
          {
            read: "read-market-refresh-progress-scheduled",
            wait: "wait-for-scheduled-market-refresh",
          },
          scheduledPollRounds,
          scheduledPoll,
        );
        const settled = await settle(
          watched.done || watched.gone ? null : "deadline_passed",
        );
        return {
          jobRunId,
          outcome: settled.outcome,
          status: settled.status,
          trigger,
        };
      }

      if (!options.refreshAvailable) {
        const settled = await settle("configuration_unavailable");
        return {
          jobRunId,
          outcome: settled.outcome,
          status: settled.status,
          trigger,
        };
      }

      let snapshotQueueFinished = false;
      for (let call = 0; call < maximumSnapshotCalls; call += 1) {
        const queued = await step.run(
          `queue-market-refresh-snapshots-${call}`,
          async () => {
            const result = await database.queueMarketRefreshSnapshots(
              jobRunId,
              snapshotBatchSize,
            );
            const counts =
              result.outcome === "queued"
                ? {
                    capDeferredCount: result.capDeferredCount,
                    hasMore: result.hasMore,
                    queuedCount: result.queuedCount,
                  }
                : { capDeferredCount: 0, hasMore: false, queuedCount: 0 };
            workflowsLogger.info(
              {
                call,
                cap_deferred_count: counts.capDeferredCount,
                has_more: counts.hasMore,
                job_run_id: jobRunId,
                outcome: result.outcome,
                queued_count: counts.queuedCount,
              },
              "market_refresh_snapshots_queued",
            );
            return { ...counts, outcome: result.outcome };
          },
        );
        if (
          queued.outcome === "stale" ||
          queued.outcome === "invalid_request"
        ) {
          return { jobRunId, outcome: queued.outcome, status: null, trigger };
        }
        if (queued.outcome !== "queued" || !queued.hasMore) {
          snapshotQueueFinished = true;
          break;
        }
      }
      if (!snapshotQueueFinished) {
        // The queue never stamped itself finished, so the run would wait for it until its deadline.
        // Failing here dead-letters the run now, as retries_exhausted, with what it already queued.
        throw new Error("market_refresh_snapshot_queue_unfinished");
      }

      const snapshots = await waitFor(
        "snapshots",
        {
          read: "read-market-refresh-progress-snapshots",
          wait: "wait-for-market-refresh-snapshots",
        },
        manualPollRounds,
        manualPoll,
      );

      // A run another door closed, or one past its deadline, asks for no news and runs no pass: the
      // settle below records what it is.
      let stopped = snapshots.gone || snapshots.deadlinePassed;
      let deadlinePassed = snapshots.deadlinePassed;
      if (!stopped) {
        const news = await step.run("queue-market-refresh-news", async () => {
          const result = await database.queueMarketRefreshNews(
            jobRunId,
            event.data.correlationId,
            options.newsAvailable,
          );
          const counts =
            result.outcome === "stale"
              ? { companyTasks: 0, industryTasks: 0 }
              : {
                  companyTasks: result.companyTasks,
                  industryTasks: result.industryTasks,
                };
          workflowsLogger.info(
            {
              company_tasks: counts.companyTasks,
              industry_tasks: counts.industryTasks,
              job_run_id: jobRunId,
              outcome: result.outcome,
            },
            "market_refresh_news_queued",
          );
          return { outcome: result.outcome };
        });
        stopped = news.outcome === "stale";
      }
      if (!stopped) {
        const tasks = await waitFor(
          "news",
          {
            read: "read-market-refresh-progress-news",
            wait: "wait-for-market-refresh-news",
          },
          manualPollRounds,
          manualPoll,
        );
        stopped = tasks.gone || tasks.deadlinePassed;
        deadlinePassed = deadlinePassed || tasks.deadlinePassed;
      }
      if (!stopped) {
        await runMarketSignalRecomputePass(step, database, "manual-");
      }

      const settled = await settle(deadlinePassed ? "deadline_passed" : null);
      return {
        jobRunId,
        outcome: settled.outcome,
        status: settled.status,
        trigger,
      };
    },
  );
}
