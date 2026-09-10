import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  recoverReplyHandoffs,
  ensureSendingWebhookSubscription,
  type OperatorAlertPort,
  type ProviderIdempotencyPort,
  reconcileSendingHistory,
  type ReconcileSendingHistorySummary,
  type RecoverReplyHandoffsResult,
  type ReplyHandoffRecoveryStorePort,
  type SendingHistoryCursorStore,
  type SendingHistoryPageProcessor,
  type SendingHistoryResourceKind,
  type SendingWebhookRecoveryStore,
} from "@provena/application";

import { workflowsLogger } from "../observability";
import type { SendingWebhookRecoveryRuntime } from "../lib/sending-history";

const reconcileRequestedTrigger = Object.freeze({
  event: "provena/sending.reconcile.requested.v1",
});

const runBudgetMilliseconds = 200_000;
const emailEndpointBudget = 20;
const leaseSeconds = 240;
const overlapMilliseconds = 15 * 60_000;
const pageSize = 100;

export type ReconcileSendingDatabase = SendingHistoryCursorStore;
export type ReconcileSendingWebhookPorts = Readonly<{
  alerts: OperatorAlertPort;
  idempotency: ProviderIdempotencyPort;
  store: SendingWebhookRecoveryStore;
}>;
export type ReconcileSendingRecoveryDatabase = ReplyHandoffRecoveryStorePort;

export type ReconcileSendingSummary = ReconcileSendingHistorySummary &
  Readonly<{
    replyHandoffsExhausted: number;
    replyHandoffsQueued: number;
    replyHandoffsScanned: number;
  }>;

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
  recoveryDatabase: ReconcileSendingRecoveryDatabase | null,
  dependencies: ReconcileSendingDependencies = productionDependencies,
  webhookRuntime: SendingWebhookRecoveryRuntime | null = null,
  webhookPorts: ReconcileSendingWebhookPorts | null = null,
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
      const webhookSummary = await step.run(
        "ensure-instantly-webhooks",
        async () => {
          if (webhookRuntime === null || webhookPorts === null) {
            return Object.freeze({ examined: 0, incomplete: true });
          }
          const candidates = await webhookPorts.store.listConnections(100);
          let incomplete = false;
          for (const candidate of candidates) {
            const result = await ensureSendingWebhookSubscription(
              {
                alerts: webhookPorts.alerts,
                idempotency: webhookPorts.idempotency,
                provider: webhookRuntime.provider,
                store: webhookPorts.store,
              },
              {
                bearerSecret: webhookRuntime.bearerSecret,
                candidate,
                correlationId: dependencies.token(),
                maxPages: 10,
                now: dependencies.now(),
                pageSize: 100,
                targetUrl: `${webhookRuntime.workflowsOrigin}/api/webhooks/instantly/${candidate.publicId}`,
              },
            );
            if (result.outcome === "incomplete" || result.outcome === "retry") {
              incomplete = true;
            }
          }
          return Object.freeze({ examined: candidates.length, incomplete });
        },
      );
      const replyHandoffs = await step.run(
        "recover-pending-reply-handoffs",
        async (): Promise<RecoverReplyHandoffsResult> =>
          recoveryDatabase === null
            ? Object.freeze({ exhausted: 0, queued: 0, scanned: 0 })
            : recoverReplyHandoffs(recoveryDatabase, {
                now: dependencies.now(),
              }),
      );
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
            reply_handoffs_exhausted_count: replyHandoffs.exhausted,
            reply_handoffs_queued_count: replyHandoffs.queued,
            reply_handoffs_scanned_count: replyHandoffs.scanned,
            resources_claimed_count: summary.resourcesClaimed,
            webhook_connection_count: webhookSummary.examined,
            webhook_incomplete: webhookSummary.incomplete,
          },
          "reconcile_sending_completed",
        );
        return null;
      });
      return Object.freeze({
        ...summary,
        replyHandoffsExhausted: replyHandoffs.exhausted,
        replyHandoffsQueued: replyHandoffs.queued,
        replyHandoffsScanned: replyHandoffs.scanned,
      }) satisfies ReconcileSendingSummary;
    },
  );
}
