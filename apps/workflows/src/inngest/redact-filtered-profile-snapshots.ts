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

type RedactionBatch = (
  request: Readonly<{ batchSize: number; now: Date }>,
) => Promise<number>;

/**
 * One door's bounded drain: batches until one comes back short, the batch cap or
 * its own deadline. Each door has its own window, so a long backlog on one never
 * keeps the other from running.
 */
async function drainBatches(
  redactBatch: RedactionBatch,
  now: Date,
  monotonicNow: () => number,
) {
  const startedAt = monotonicNow();
  let batches = 0;
  let redacted = 0;
  let drained = false;
  while (
    batches < maximumRedactionBatches &&
    monotonicNow() - startedAt < redactionDeadlineMilliseconds
  ) {
    const count = await redactBatch({ batchSize: redactionBatchSize, now });
    batches += 1;
    redacted += count;
    if (count < redactionBatchSize) {
      drained = true;
      break;
    }
  }
  return Object.freeze({ batches, drained, redacted });
}

/**
 * S1 (PRO-300): redacts a person profile snapshot referenced only by
 * `filtered` (Hidden) sourcing_run_results rows, 30 days after the newest
 * one that referenced it -- never one an eligible result, a candidate
 * evaluation, a candidacy or a person highlight still references. Follows
 * `drainExpiredWebhookPayloads`'s own bounded-batch, bounded-deadline shape
 * exactly.
 *
 * PRO-645: then the second door, which blanks the profile and the quotes of an
 * autonomous judge rejection nobody reviewed in 30 days. It runs after the first
 * in the same step, in its own window, and a failure of either fails the step:
 * both doors are idempotent, so the retry repeats nothing that was done.
 */
export async function drainExpiredFilteredProfileSnapshots(
  database: SourcingProfileRedactionStore,
  now: Date,
  telemetry: FilteredProfileRedactionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  const filtered = await drainBatches(
    (request) => database.redactExpiredFilteredProfileSnapshots(request),
    now,
    monotonicNow,
  );
  const autonomous = await drainBatches(
    (request) => database.redactExpiredAutonomousRejectProfiles(request),
    now,
    monotonicNow,
  );
  telemetry.record({
    autonomousBatches: autonomous.batches,
    autonomousDrained: autonomous.drained,
    autonomousRedacted: autonomous.redacted,
    batches: filtered.batches,
    drained: filtered.drained,
    event: "sourcing_filtered_profile_redaction",
    redacted: filtered.redacted,
    safetyCapReached: !filtered.drained || !autonomous.drained,
  });
  return Object.freeze({
    autonomous,
    batches: filtered.batches,
    drained: filtered.drained,
    redacted: filtered.redacted,
  });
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
