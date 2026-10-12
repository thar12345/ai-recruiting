import { cron, type Inngest } from "inngest";

import type { SourcingLabelSampleStore } from "@provena/database";

import { workflowsLogger } from "../observability";

const drawBatchSize = 25;
const labelSamplesPerKind = 5;
const maximumDrawBatches = 40;
const drawDeadlineMilliseconds = 20_000;

export interface SourcingLabelSampleDrawTelemetry {
  readonly record: (fields: Readonly<Record<string, unknown>>) => void;
}

const productionTelemetry: SourcingLabelSampleDrawTelemetry = Object.freeze({
  record: (fields: Readonly<Record<string, unknown>>) =>
    workflowsLogger.info(fields, "sourcing_label_sample_draw"),
});

/**
 * PRO-350: draws the calibration sample (up to five rows per kind) for every
 * completed sourcing run that has none yet. Recruiters only label candidates
 * that passed the code filters, so this is the only way hidden and near-miss
 * rows reach a label. Follows `drainExpiredFilteredProfileSnapshots`'s bounded
 * batch and deadline shape. The door stamps each run it reaches, so a replay
 * or a retry writes nothing twice; telemetry carries counts only.
 */
export async function drainSourcingLabelSampleDraws(
  database: SourcingLabelSampleStore,
  now: Date,
  telemetry: SourcingLabelSampleDrawTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  const startedAt = monotonicNow();
  let batches = 0;
  let runsDrawn = 0;
  let samplesDrawn = 0;
  let drained = false;
  while (
    batches < maximumDrawBatches &&
    monotonicNow() - startedAt < drawDeadlineMilliseconds
  ) {
    const batch = await database.drawSourcingLabelSamples({
      batchSize: drawBatchSize,
      now,
      perKind: labelSamplesPerKind,
    });
    batches += 1;
    runsDrawn += batch.runsDrawn;
    samplesDrawn += batch.samplesDrawn;
    if (batch.runsDrawn < drawBatchSize) {
      drained = true;
      break;
    }
  }
  telemetry.record({
    batches,
    drained,
    event: "sourcing_label_sample_draw",
    runsDrawn,
    safetyCapReached: !drained,
    samplesDrawn,
  });
  return Object.freeze({ batches, drained, runsDrawn, samplesDrawn });
}

/**
 * Concurrency 1: one sweeper at a time; the door's `for update skip locked`
 * is the second guard. Retries 5: the work is database-only and replay-safe,
 * the same policy as `redact-filtered-profile-snapshots-v1`.
 */
export function createDrawSourcingLabelSamples(
  inngest: Inngest,
  database: SourcingLabelSampleStore,
  now: () => Date = () => new Date(),
  telemetry: SourcingLabelSampleDrawTelemetry = productionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "draw-sourcing-label-samples-v1",
      name: "Draw calibration label samples for completed sourcing runs",
      retries: 5,
      triggers: [cron("41 * * * *")],
    },
    async ({ step }) =>
      step.run("draw-sourcing-label-samples", () =>
        drainSourcingLabelSampleDraws(database, now(), telemetry, monotonicNow),
      ),
  );
}
