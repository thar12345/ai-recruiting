import { createHash, randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  dispatchOutboxBatch,
  type DispatchOutboxBatchResult,
  type OperatorAlertPort,
  type OutboxDispatchPort,
  type OutboxEventPublisherPort,
} from "@provena/application";
import { genericOutboxEventNames } from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { createOutboxPublisher } from "./outbox-publisher";

/**
 * The scan wake carries no schema on purpose: the dispatcher reads PostgreSQL
 * rather than the event, and the SDK validates a manual invocation (the
 * runbook and the runtime lane) against the event trigger's schema, which the
 * invocation metadata could never satisfy.
 */
const outboxScanRequestedTrigger = Object.freeze({
  event: "provena/outbox.scan.requested.v1",
});

const batchSize = 50;
const leaseSeconds = 300;

/**
 * A run keeps claiming batches until the outbox is empty or this much wall
 * time has passed, whichever comes first. The budget sits under the client's
 * 240-second checkpoint limit and the 300-second lease, so a run that stops
 * here leaves nothing leased beyond its own lifetime; the next minute's cron
 * takes the remainder.
 */
const runBudgetMilliseconds = 200_000;

export interface OutboxDispatcherDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
  readonly publisher?: OutboxEventPublisherPort;
}

export type OutboxDispatchSummary = Readonly<{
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

const emptySummary: OutboxDispatchSummary = Object.freeze({
  claimLostCount: 0,
  claimedCount: 0,
  deadLetteredCount: 0,
  publishedCount: 0,
  retryScheduledCount: 0,
});

function safeWorkerId(runId: string): string {
  return `inngest:${createHash("sha256").update(runId).digest("hex").slice(0, 32)}`;
}

function addBatch(
  summary: OutboxDispatchSummary,
  result: DispatchOutboxBatchResult,
): OutboxDispatchSummary {
  const count = (
    value: DispatchOutboxBatchResult["outcomes"][number]["outcome"],
  ) => result.outcomes.filter(({ outcome }) => outcome === value).length;
  return Object.freeze({
    claimLostCount: summary.claimLostCount + count("claim_lost"),
    claimedCount: summary.claimedCount + result.outcomes.length,
    deadLetteredCount: summary.deadLetteredCount + count("dead_lettered"),
    publishedCount: summary.publishedCount + count("published"),
    retryScheduledCount: summary.retryScheduledCount + count("retry_scheduled"),
  });
}

function logOutcomes(result: DispatchOutboxBatchResult): void {
  for (const row of result.outcomes) {
    workflowsLogger.info(
      {
        error_code: row.reasonCode,
        event_name: row.eventType,
        outbox_event_id: row.eventId,
        outcome: row.outcome,
      },
      "outbox_event_dispatched",
    );
  }
}

/**
 * The B-owned dispatcher of ADR 0005: every registered event outside the
 * capability-owned A2/A3 set is claimed, validated, and published here.
 * Ownership is partitioned in `@provena/contracts` so callers cannot overlap.
 */
export function createOutboxDispatcher(
  inngest: Inngest,
  database: OutboxDispatchPort & OperatorAlertPort,
  dependencies: OutboxDispatcherDependencies = productionDependencies,
) {
  const publisher = dependencies.publisher ?? createOutboxPublisher(inngest);
  const ports = { alerts: database, dispatch: database, publisher };
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-outbox-v1",
      name: "Dispatch outbox events",
      retries: 8,
      triggers: [outboxScanRequestedTrigger, cron("*/1 * * * *")],
    },
    async ({ runId, step }) => {
      const summary = await step.run("dispatch-outbox-batch", async () => {
        const workerId = safeWorkerId(runId);
        const startedAt = dependencies.now();
        let totals = emptySummary;
        try {
          for (;;) {
            const now = dependencies.now();
            if (now.getTime() - startedAt.getTime() >= runBudgetMilliseconds) {
              break;
            }
            const result = await dispatchOutboxBatch(ports, {
              batchSize,
              claimToken: dependencies.claimToken(),
              eventTypes: genericOutboxEventNames,
              leaseSeconds,
              now,
              workerId,
            });
            logOutcomes(result);
            totals = addBatch(totals, result);
            if (result.outcomes.length === 0) {
              break;
            }
          }
        } catch (cause) {
          // The cause may carry driver detail; Inngest persists the message,
          // so the wrapper stays opaque while the cause stays on the object
          // for the process-local logger.
          throw new Error("outbox_dispatch_failed", { cause });
        }
        return totals;
      });
      workflowsLogger.info(
        {
          claim_lost_count: summary.claimLostCount,
          claimed_count: summary.claimedCount,
          dead_lettered_count: summary.deadLetteredCount,
          published_count: summary.publishedCount,
          retry_scheduled_count: summary.retryScheduledCount,
        },
        "outbox_dispatch_completed",
      );
      return summary;
    },
  );
}
