import { randomUUID } from "node:crypto";

import {
  processSlackInboxBatch,
  type ProcessSlackInboxSummary,
  type SlackInboxProcessingStore,
  type SlackThreadCapturePorts,
  type TelemetryRecord,
} from "@provena/application";
import { webhookProcessRequestedEnvelopeSchema } from "@provena/contracts";
import { cron, NonRetriableError, type Inngest } from "inngest";

import { workflowsLogger } from "../observability";

const processRequestedEventName = "provena/webhook.process.requested.v1";
/**
 * The same wake the Instantly processor consumes. The wake carries no
 * provider and its envelope is strict, so both processors wake on every
 * delivery; the provider-filtered six-argument claim is the discriminator,
 * and a wake for the other provider claims an empty batch and exits, exactly
 * as the minute cron does when nothing is due.
 */
const processRequestedTrigger = Object.freeze({
  event: processRequestedEventName,
});
const claimBatchSize = 10;
const claimLeaseSeconds = 300;
const workerId = "process-slack-inbox-v1";

export const processSlackInboxRetries = 8;
export const processSlackInboxConcurrency = 4;

export interface ProcessSlackInboxDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
}

export interface ProcessSlackInboxTelemetry {
  readonly record: (fields: TelemetryRecord) => void;
}

const productionDependencies: ProcessSlackInboxDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

const productionTelemetry: ProcessSlackInboxTelemetry = Object.freeze({
  record: (fields: TelemetryRecord) =>
    workflowsLogger.info(fields, "slack_inbox_delivery"),
});

export function createProcessSlackInbox(
  inngest: Inngest,
  database: SlackInboxProcessingStore,
  dependencies: ProcessSlackInboxDependencies = productionDependencies,
  telemetry: ProcessSlackInboxTelemetry = productionTelemetry,
  capture?: SlackThreadCapturePorts,
) {
  return inngest.createFunction(
    {
      concurrency: processSlackInboxConcurrency,
      id: workerId,
      name: "Process Slack inbox",
      retries: processSlackInboxRetries,
      triggers: [processRequestedTrigger, cron("*/1 * * * *")],
    },
    async ({ event, step }): Promise<ProcessSlackInboxSummary> => {
      if (event.name === processRequestedEventName) {
        const parsed = webhookProcessRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success) {
          throw new NonRetriableError("slack_process_event_invalid");
        }
      }
      return step.run("process-slack-inbox-batch", () =>
        processSlackInboxBatch(
          database,
          {
            batchSize: claimBatchSize,
            claimToken: dependencies.claimToken(),
            leaseSeconds: claimLeaseSeconds,
            now: dependencies.now(),
            workerId,
          },
          telemetry.record,
          capture,
        ),
      );
    },
  );
}
