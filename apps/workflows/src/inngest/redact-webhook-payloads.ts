import { cron, type Inngest } from "inngest";

import type {
  SendingOutboundEvidenceMaintenanceStore,
  SendingWebhookMaintenanceStore,
} from "@provena/database";

import { workflowsLogger } from "../observability";

const redactionBatchSize = 250;
const maximumRedactionBatches = 40;
const redactionDeadlineMilliseconds = 20_000;

export interface WebhookRedactionTelemetry {
  readonly record: (fields: Readonly<Record<string, unknown>>) => void;
}

const productionTelemetry: WebhookRedactionTelemetry = Object.freeze({
  record: (fields: Readonly<Record<string, unknown>>) =>
    workflowsLogger.info(fields, "sending_webhook_redaction"),
});

export async function drainExpiredWebhookPayloads(
  database: SendingWebhookMaintenanceStore &
    SendingOutboundEvidenceMaintenanceStore,
  now: Date,
  telemetry: WebhookRedactionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  const startedAt = monotonicNow();
  let batches = 0;
  let evidenceRedacted = 0;
  let redacted = 0;
  let drained = false;
  while (
    batches < maximumRedactionBatches &&
    monotonicNow() - startedAt < redactionDeadlineMilliseconds
  ) {
    const count = await database.redactExpiredSendingWebhookPayloads({
      batchSize: redactionBatchSize,
      now,
    });
    const evidenceCount = await database.redactExpiredSendingOutboundEvidence({
      batchSize: redactionBatchSize,
      now,
    });
    batches += 1;
    evidenceRedacted += evidenceCount;
    redacted += count;
    if (count < redactionBatchSize && evidenceCount < redactionBatchSize) {
      drained = true;
      break;
    }
  }
  telemetry.record({
    batches,
    drained,
    event: "sending_webhook_redaction",
    evidenceRedacted,
    redacted,
    safetyCapReached: !drained,
  });
  return Object.freeze({ batches, drained, evidenceRedacted, redacted });
}

export function createRedactWebhookPayloads(
  inngest: Inngest,
  database: SendingWebhookMaintenanceStore &
    SendingOutboundEvidenceMaintenanceStore,
  now: () => Date = () => new Date(),
  telemetry: WebhookRedactionTelemetry = productionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "redact-webhook-payloads-v1",
      name: "Redact expired webhook payloads",
      retries: 5,
      triggers: [cron("17 * * * *")],
    },
    async ({ step }) =>
      step.run("redact-expired-webhook-payloads", () =>
        drainExpiredWebhookPayloads(database, now(), telemetry, monotonicNow),
      ),
  );
}
