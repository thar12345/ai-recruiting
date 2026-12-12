import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  evaluateMailboxHealthBatch,
  reconcileLinkedInAccounts,
  type LinkedInAccountHealthPort,
  type HeyReachLoginPort,
  syncSendingInfrastructure,
  unavailableCrustCapabilityDiscovery,
  type CrustCapabilityDiscoveryPort,
  type CrustCapabilityDiscoveryProbePort,
  type MailboxHealthEvaluationPort,
  type OperatorAlertPort,
  type SendingInfrastructurePort,
  type SendingSyncCounts,
  type SendingSyncTelemetryEventName,
  type TelemetryRecord,
} from "@provena/application";
import {
  providerIdempotencyFor,
  sendingSyncStoreFor,
  type ProviderEffectStore,
  type SendingSyncDatabaseStore,
} from "@provena/database";

import { workflowsLogger } from "../observability";
import type { EnrichmentDeliveryDatabase } from "./enrichment-delivery";
import { probeEnrichmentConnection } from "./enrichment-connection-probe";
import { recoverEnrichmentDeliveries } from "./enrichment-recovery";

/**
 * The reconcile wake carries no schema, on the same terms as the outbox scan:
 * the function reads PostgreSQL and the provider rather than the event, and
 * the runtime lane invokes it by hand with an empty payload.
 */
const providerReconcileRequestedTrigger = Object.freeze({
  event: "provena/provider.reconcile.requested.v1",
});

const batchSize = 100;

/**
 * The run stops between mailboxes once this much wall time has passed. It
 * sits under the client's 240-second checkpoint limit with room for the last
 * mailbox's configuration, whose warm-up poll can take ten seconds on its own.
 */
const runBudgetMilliseconds = 200_000;

export interface ReconcileProviderDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
  readonly wait: (milliseconds: number) => Promise<void>;
}

export type ReconcileProviderDatabase = OperatorAlertPort &
  ProviderEffectStore &
  SendingSyncDatabaseStore &
  EnrichmentDeliveryDatabase &
  CrustCapabilityDiscoveryProbePort &
  MailboxHealthEvaluationPort;

const productionDependencies: ReconcileProviderDependencies = Object.freeze({
  correlationId: randomUUID,
  now: () => new Date(),
  wait: (milliseconds: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, milliseconds);
    }),
});

const telemetry = {
  record: (name: SendingSyncTelemetryEventName, fields: TelemetryRecord) => {
    workflowsLogger.info(fields, name);
  },
};

/**
 * The provider reconciliation of the sending estate: every fifteen minutes,
 * and on request, probe Instantly, observe every live mailbox, and bring a
 * newly set-up mailbox into Provena's configuration once. Without a
 * enabled execution gate plus configured key the adapter is null and the run
 * records the connection as not configured and touches nothing, which is how
 * local development, provider-free staging, and CI run it.
 */
export function createReconcileProvider(
  inngest: Inngest,
  database: ReconcileProviderDatabase,
  provider: SendingInfrastructurePort | null,
  dependencies: ReconcileProviderDependencies = productionDependencies,
  discovery: CrustCapabilityDiscoveryPort = unavailableCrustCapabilityDiscovery,
  options: Readonly<{
    observeSendingOnly?: boolean;
    linkedInHealth?: Readonly<{
      repository: LinkedInAccountHealthPort;
      provider: Pick<HeyReachLoginPort, "observe"> | null;
      workspaceId: string | undefined;
    }>;
  }> = {},
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "reconcile-provider-v1",
      name: "Reconcile provider state",
      retries: 8,
      triggers: [providerReconcileRequestedTrigger, cron("*/15 * * * *")],
    },
    async ({ step }) => {
      // Independent durable steps: a Crust recovery outage cannot throw into the
      // existing Instantly retry policy, and an Instantly outage cannot starve it.
      const enrichment = await recoverEnrichmentDeliveries(
        database,
        step,
        dependencies.correlationId(),
      );
      // Schedule independently: either provider can checkpoint while the other
      // retries. Only Crust's retained safe settlement can retry, never its HTTP.
      const crustProbe = (async () => {
        const correlation = await step.run(
          "checkpoint-crust-probe-correlation",
          async () => dependencies.correlationId(),
        );
        return probeEnrichmentConnection(
          database,
          discovery,
          step,
          correlation,
          {
            now: dependencies.now,
            createProbeToken: dependencies.correlationId,
          },
        );
      })();
      const sendingProbe = step.run(
        "sync-sending-infrastructure",
        async (): Promise<SendingSyncCounts> => {
          try {
            return await syncSendingInfrastructure(
              {
                observeOnly: options.observeSendingOnly ?? false,
                alerts: database,
                idempotency: providerIdempotencyFor(database),
                provider,
                store: sendingSyncStoreFor(database),
                telemetry,
              },
              {
                batchSize,
                correlationId: dependencies.correlationId(),
                deadlineMs: runBudgetMilliseconds,
                now: dependencies.now,
                wait: dependencies.wait,
              },
            );
          } catch (cause) {
            // The cause may carry driver detail; Inngest persists the message,
            // so the wrapper stays opaque while the cause stays on the object
            // for the process-local logger.
            throw new Error("provider_reconcile_failed", { cause });
          }
        },
      );
      const mailboxHealth = step.run("evaluate-mailbox-health", async () => {
        try {
          return await evaluateMailboxHealthBatch(
            database,
            dependencies.now(),
            batchSize,
          );
        } catch (cause) {
          throw new Error("mailbox_health_evaluation_failed", { cause });
        }
      });
      const linkedInHealth = options.linkedInHealth;
      const linkedInProbe =
        linkedInHealth === undefined
          ? Promise.resolve(null)
          : step.run("observe-linkedin-accounts", () =>
              reconcileLinkedInAccounts(
                linkedInHealth.repository,
                linkedInHealth.provider,
                linkedInHealth.workspaceId,
                () => dependencies.now().getTime(),
              ),
            );
      const [crust, summary, healthOutcomes] = await Promise.all([
        crustProbe,
        sendingProbe,
        mailboxHealth,
        linkedInProbe,
      ]);
      await step.run("record-provider-reconcile-summary", () => {
        workflowsLogger.info(
          { outcome: crust.outcome },
          "enrichment_discovery_completed",
        );
        workflowsLogger.info(
          {
            outcome: enrichment.outcome,
            batches_examined: enrichment.batchesExamined,
            work_items_examined: enrichment.workItemsExamined,
            acknowledged_count: enrichment.acknowledged,
            accepted_ack_unknown_count: enrichment.acceptedAckUnknown,
            stale_count: enrichment.stale,
            unavailable_count: enrichment.unavailable,
          },
          "enrichment_recovery_completed",
        );
        workflowsLogger.info(
          {
            ambiguous_count: summary.ambiguous,
            configured_count: summary.configured,
            failed_count: summary.failed,
            identity_patched_count: summary.identityPatched,
            listed_count: summary.listed,
            observed_count: summary.observed,
            probed_count: summary.probed,
            skipped_count: summary.skipped,
          },
          "provider_reconcile_completed",
        );
        workflowsLogger.info(
          {
            already_halted_count: healthOutcomes.filter(
              ({ outcome }) => outcome === "already_halted",
            ).length,
            evaluated_count: healthOutcomes.length,
            halted_count: healthOutcomes.filter(
              ({ outcome }) => outcome === "halted",
            ).length,
            unknown_count: healthOutcomes.filter(({ outcome }) =>
              [
                "evidence_unavailable",
                "not_found",
                "provider_campaign_unavailable",
              ].includes(outcome),
            ).length,
          },
          "mailbox_health_evaluation_completed",
        );
        return null;
      });
      return summary;
    },
  );
}
