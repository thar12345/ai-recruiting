import { cron, type Inngest } from "inngest";

import type { SendingWebhookMaintenanceStore } from "@provena/database";

const redactionBatchSize = 250;

export function createRedactWebhookPayloads(
  inngest: Inngest,
  database: SendingWebhookMaintenanceStore,
  now: () => Date = () => new Date(),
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
      step.run("redact-expired-webhook-payloads", async () => ({
        redacted: await database.redactExpiredSendingWebhookPayloads({
          batchSize: redactionBatchSize,
          now: now(),
        }),
      })),
  );
}
