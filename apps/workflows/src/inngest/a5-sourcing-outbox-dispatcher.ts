import { createHash, randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  dispatchOutboxBatch,
  type DispatchOutboxBatchResult,
  type OperatorAlertPort,
  type OutboxDispatchPort,
  type OutboxEventPublisherPort,
} from "@provena/application";
import { a5SourcingOutboxEventNames } from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { createOutboxPublisher } from "./outbox-publisher";

const outboxScanRequestedTrigger = Object.freeze({
  event: "provena/outbox.scan.requested.v1",
});

const batchSize = 50;
const leaseSeconds = 300;
const runBudgetMilliseconds = 200_000;

export interface A5SourcingOutboxDispatcherDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
  readonly publisher?: OutboxEventPublisherPort;
}

export type A5SourcingOutboxDispatchSummary = Readonly<{
  claimLostCount: number;
  claimedCount: number;
  deadLetteredCount: number;
  publishedCount: number;
  retryScheduledCount: number;
}>;

const productionDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

const emptySummary: A5SourcingOutboxDispatchSummary = Object.freeze({
  claimLostCount: 0,
  claimedCount: 0,
  deadLetteredCount: 0,
  publishedCount: 0,
  retryScheduledCount: 0,
});

function safeWorkerId(runId: string): string {
  return `inngest:a5:${createHash("sha256").update(runId).digest("hex").slice(0, 28)}`;
}

function addBatch(
  summary: A5SourcingOutboxDispatchSummary,
  result: DispatchOutboxBatchResult,
): A5SourcingOutboxDispatchSummary {
  const count = (
    value: DispatchOutboxBatchResult["outcomes"][number]["outcome"],
  ): number =>
    result.outcomes.filter(({ outcome }) => outcome === value).length;
  return Object.freeze({
    claimLostCount: summary.claimLostCount + count("claim_lost"),
    claimedCount: summary.claimedCount + result.outcomes.length,
    deadLetteredCount: summary.deadLetteredCount + count("dead_lettered"),
    publishedCount: summary.publishedCount + count("published"),
    retryScheduledCount: summary.retryScheduledCount + count("retry_scheduled"),
  });
}

/** A5's exact sourcing event lane, disjoint from all earlier dispatchers. */
export function createA5SourcingOutboxDispatcher(
  inngest: Inngest,
  database: OutboxDispatchPort & OperatorAlertPort,
  dependencies: A5SourcingOutboxDispatcherDependencies = productionDependencies,
) {
  const publisher = dependencies.publisher ?? createOutboxPublisher(inngest);
  const ports = { alerts: database, dispatch: database, publisher };

  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-a5-sourcing-outbox-v1",
      name: "Dispatch A5 sourcing outbox events",
      retries: 8,
      triggers: [outboxScanRequestedTrigger, cron("*/1 * * * *")],
    },
    async ({ runId, step }) => {
      const summary = await step.run(
        "dispatch-a5-sourcing-outbox-batch",
        async () => {
          const workerId = safeWorkerId(runId);
          const startedAt = dependencies.now();
          let totals = emptySummary;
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
                eventTypes: a5SourcingOutboxEventNames,
                leaseSeconds,
                now,
                workerId,
              });
              totals = addBatch(totals, result);
              if (result.outcomes.length === 0) break;
            }
          } catch {
            throw new Error("a5_sourcing_outbox_dispatch_failed");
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
          retry_scheduled_count: summary.retryScheduledCount,
        },
        "a5_sourcing_outbox_dispatch_completed",
      );
      return summary;
    },
  );
}
