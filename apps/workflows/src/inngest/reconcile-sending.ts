import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  reconcileSendingHistory,
  type ReconcileSendingHistorySummary,
  type SendingHistoryCursorStore,
  type SendingHistoryPageProcessor,
  type SendingHistoryResourceKind,
} from "@provena/application";

import { workflowsLogger } from "../observability";

const reconcileRequestedTrigger = Object.freeze({
  event: "provena/sending.reconcile.requested.v1",
});

const runBudgetMilliseconds = 200_000;
const emailEndpointBudget = 20;
const leaseSeconds = 240;
const overlapMilliseconds = 15 * 60_000;
const pageSize = 100;

export type ReconcileSendingDatabase = SendingHistoryCursorStore;

export interface ReconcileSendingDependencies {
  readonly now: () => Date;
  readonly token: () => string;
}

const productionDependencies: ReconcileSendingDependencies = Object.freeze({
  now: () => new Date(),
  token: randomUUID,
});

/**
 * Full-history Sending recovery owner. Provider and database composition are
 * injected so missing provider configuration remains a fail-closed runtime
 * decision rather than an alternate code path in the orchestrator.
 */
export function createReconcileSending(
  inngest: Inngest,
  database: ReconcileSendingDatabase,
  processors: Readonly<
    Record<SendingHistoryResourceKind, SendingHistoryPageProcessor>
  > | null,
  dependencies: ReconcileSendingDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "reconcile-sending-v1",
      name: "Reconcile Sending history",
      retries: 3,
      triggers: [reconcileRequestedTrigger, cron("*/5 * * * *")],
    },
    async ({ step }) => {
      const summary = await step.run(
        "reconcile-complete-history",
        async (): Promise<ReconcileSendingHistorySummary> =>
          reconcileSendingHistory(
            { processors, store: database },
            {
              deadlineMs: runBudgetMilliseconds,
              emailEndpointBudget,
              leaseSeconds,
              now: dependencies.now,
              overlapMs: overlapMilliseconds,
              pageSize,
              token: dependencies.token,
              workerId: "reconcile-sending-v1",
            },
          ),
      );

      await step.run("record-reconcile-sending-summary", () => {
        workflowsLogger.info(
          {
            endpoint_call_count: summary.endpointCalls,
            lease_lost_count: summary.leaseLost,
            observations_persisted_count: summary.observationsPersisted,
            pages_committed_count: summary.pagesCommitted,
            pages_incomplete_count: summary.pagesIncomplete,
            rate_limited: summary.rateLimited,
            resources_claimed_count: summary.resourcesClaimed,
          },
          "reconcile_sending_completed",
        );
        return null;
      });
      return summary;
    },
  );
}
