import { createHash, randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  dispatchOutboxBatch,
  type DispatchOutboxBatchResult,
  type OperatorAlertPort,
  type OutboxDispatchPort,
  type OutboxEventPublisherPort,
  type StrategyRecoveryStore,
} from "@provena/application";
import { a4StrategyOutboxEventNames } from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { createOutboxPublisher } from "./outbox-publisher";

const outboxScanRequestedTrigger = Object.freeze({
  event: "provena/outbox.scan.requested.v1",
});

const batchSize = 50;
const leaseSeconds = 300;
const recoveryLimit = 25;
const runBudgetMilliseconds = 200_000;

export interface A4StrategyOutboxDispatcherDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
  readonly publisher?: OutboxEventPublisherPort;
}

export type A4StrategyOutboxDispatchSummary = Readonly<{
  claimLostCount: number;
  claimedCount: number;
  deadLetteredCount: number;
  publishedCount: number;
  recoveredCount: number;
  retryScheduledCount: number;
}>;

const productionDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

const emptySummary: A4StrategyOutboxDispatchSummary = Object.freeze({
  claimLostCount: 0,
  claimedCount: 0,
  deadLetteredCount: 0,
  publishedCount: 0,
  recoveredCount: 0,
  retryScheduledCount: 0,
});

function safeWorkerId(runId: string): string {
  return `inngest:a4:${createHash("sha256").update(runId).digest("hex").slice(0, 28)}`;
}

function addBatch(
  summary: A4StrategyOutboxDispatchSummary,
  result: DispatchOutboxBatchResult,
): A4StrategyOutboxDispatchSummary {
  const count = (
    value: DispatchOutboxBatchResult["outcomes"][number]["outcome"],
  ): number =>
    result.outcomes.filter(({ outcome }) => outcome === value).length;
  return Object.freeze({
    claimLostCount: summary.claimLostCount + count("claim_lost"),
    claimedCount: summary.claimedCount + result.outcomes.length,
    deadLetteredCount: summary.deadLetteredCount + count("dead_lettered"),
    publishedCount: summary.publishedCount + count("published"),
    recoveredCount: summary.recoveredCount,
    retryScheduledCount: summary.retryScheduledCount + count("retry_scheduled"),
  });
}

/** A4's exact event lane, separate from the generic, A2, and A3 dispatchers. */
export function createA4StrategyOutboxDispatcher(
  inngest: Inngest,
  database: OutboxDispatchPort & OperatorAlertPort & StrategyRecoveryStore,
  dependencies: A4StrategyOutboxDispatcherDependencies = productionDependencies,
) {
  const publisher = dependencies.publisher ?? createOutboxPublisher(inngest);
  const ports = { alerts: database, dispatch: database, publisher };

  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-a4-strategy-outbox-v1",
      name: "Dispatch A4 Strategy outbox events",
      retries: 8,
      triggers: [outboxScanRequestedTrigger, cron("*/1 * * * *")],
    },
    async ({ runId, step }) => {
      const recovered = await step.run("recover-a4-strategy-work", async () => {
        try {
          return await database.recoverStrategyWork(recoveryLimit);
        } catch {
          throw new Error("a4_strategy_recovery_failed");
        }
      });
      const summary = await step.run(
        "dispatch-a4-strategy-outbox-batch",
        async () => {
          const workerId = safeWorkerId(runId);
          const startedAt = dependencies.now();
          let totals: A4StrategyOutboxDispatchSummary = Object.freeze({
            ...emptySummary,
            recoveredCount: recovered.length,
          });
          try {
            for (;;) {
              const now = dependencies.now();
              if (
                now.getTime() - startedAt.getTime() >=
                runBudgetMilliseconds
              ) {
                break;
              }
              const result = await dispatchOutboxBatch(ports, {
                batchSize,
                claimToken: dependencies.claimToken(),
                eventTypes: a4StrategyOutboxEventNames,
                leaseSeconds,
                now,
                workerId,
              });
              totals = addBatch(totals, result);
              if (result.outcomes.length === 0) break;
            }
          } catch {
            // Inngest serializes nested Error causes into durable run data. A
            // database/driver error may contain private values, so only this
            // controlled code may cross the step boundary.
            throw new Error("a4_strategy_outbox_dispatch_failed");
          }
          return totals;
        },
      );
      workflowsLogger.info(
        {
          claim_lost_count: summary.claimLostCount,
          claimed_count: summary.claimedCount,
          dead_lettered_count: summary.deadLetteredCount,
          published_count: summary.publishedCount,
          recovered_count: summary.recoveredCount,
          retry_scheduled_count: summary.retryScheduledCount,
        },
        "a4_strategy_outbox_dispatch_completed",
      );
      return summary;
    },
  );
}
