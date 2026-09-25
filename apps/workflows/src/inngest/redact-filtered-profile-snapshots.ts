import { cron, type Inngest } from "inngest";

import type { SourcingProfileRedactionStore } from "@provena/database";

import { workflowsLogger } from "../observability";

const redactionBatchSize = 250;
const maximumRedactionBatches = 40;
const redactionDeadlineMilliseconds = 20_000;

export interface FilteredProfileRedactionTelemetry {
  readonly record: (fields: Readonly<Record<string, unknown>>) => void;
}

const productionTelemetry: FilteredProfileRedactionTelemetry = Object.freeze({
  record: (fields: Readonly<Record<string, unknown>>) =>
    workflowsLogger.info(fields, "sourcing_filtered_profile_redaction"),
});

/**
 * S1 (PRO-300): redacts a person profile snapshot referenced only by
 * `filtered` (Hidden) sourcing_run_results rows, 30 days after the newest
 * one that referenced it -- never one an eligible result, a candidate
 * evaluation, a candidacy or a person highlight still references. Follows
 * `drainExpiredWebhookPayloads`'s own bounded-batch, bounded-deadline shape
 * exactly.
 */
export async function drainExpiredFilteredProfileSnapshots(
  database: SourcingProfileRedactionStore,
  now: Date,
  telemetry: FilteredProfileRedactionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  const startedAt = monotonicNow();
  let batches = 0;
  let redacted = 0;
  let drained = false;
  while (
    batches < maximumRedactionBatches &&
    monotonicNow() - startedAt < redactionDeadlineMilliseconds
  ) {
    const count = await database.redactExpiredFilteredProfileSnapshots({
      batchSize: redactionBatchSize,
      now,
    });
    batches += 1;
    redacted += count;
    if (count < redactionBatchSize) {
      drained = true;
      break;
    }
  }
  telemetry.record({
    batches,
    drained,
    event: "sourcing_filtered_profile_redaction",
    redacted,
    safetyCapReached: !drained,
  });
  return Object.freeze({ batches, drained, redacted });
}

export function createRedactFilteredProfileSnapshots(
  inngest: Inngest,
  database: SourcingProfileRedactionStore,
  now: () => Date = () => new Date(),
  telemetry: FilteredProfileRedactionTelemetry = productionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "redact-filtered-profile-snapshots-v1",
      name: "Redact expired filtered sourcing profile snapshots",
      retries: 5,
      triggers: [cron("23 * * * *")],
    },
    async ({ step }) =>
      step.run("redact-expired-filtered-profile-snapshots", () =>
        drainExpiredFilteredProfileSnapshots(
          database,
          now(),
          telemetry,
          monotonicNow,
        ),
      ),
  );
}
