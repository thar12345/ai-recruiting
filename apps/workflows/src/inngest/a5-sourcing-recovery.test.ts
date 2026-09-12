// @vitest-environment node

import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import { testUuid } from "@provena/testkit";

import {
  createRecoverA5Sourcing,
  recoverA5SourcingWork,
  type A5SourcingRecoveryStore,
} from "./a5-sourcing-recovery";

const runId = testUuid(1);
const roleId = testUuid(2);
const correlationId = testUuid(3);
const targets = [4, 5].map((seed) => ({
  correlationId,
  deliveryOrdinal: 1,
  generation: 1,
  roleId,
  sourcingRunId: runId,
  workItemId: testUuid(seed),
}));

function store(): A5SourcingRecoveryStore {
  return {
    acknowledgeSourcingEvaluationDelivery: vi.fn(async () => ({
      outcome: "acknowledged" as const,
    })),
    ingestSourcingSearchReceiptChunk: vi.fn(async () => ({
      ingestedCount: 1,
      nextOrdinal: 1,
      outcome: "completed" as const,
      quarantinedCount: 0,
      returnedCount: 1,
    })),
    loadSourcingEvaluationDeliveryPage: vi.fn(async () => ({
      outcome: "unavailable" as const,
    })),
    loadSourcingSearchReceipt: vi.fn(async () => ({
      ingestedCount: 1,
      nextOrdinal: 1,
      outcome: "completed" as const,
      quarantinedCount: 0,
      returnedCount: 1,
    })),
    markSourcingEvaluationDeliveryFailed: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    recoverSourcingWork: vi.fn(async () => ({
      deliveryReservations: targets,
      receiptRuns: [
        {
          correlationId,
          generation: 1,
          routeOrdinals: [],
          sourcingRunId: runId,
        },
      ],
      runsExamined: 1,
      workItemsExamined: 2,
    })),
    reconcileSourcingRun: vi.fn(async () => ({
      completionRevision: 1,
      countsChecksum: null,
      outcome: "reconciled" as const,
      status: "evaluating" as const,
    })),
    reserveSourcingEvaluationDelivery: vi.fn(async (target) => ({
      outcome: "reserved" as const,
      reservation: target,
    })),
    surfaceSourcingRunResults: vi.fn(async () => ({
      advancedCount: 1,
      eligibleCount: 1,
      evaluationWorkCount: 1,
      excludedCount: 0,
      outcome: "completed" as const,
      remainingCount: 0,
      schemaVersion: 1 as const,
      sourcingRunId: runId,
    })),
  };
}

describe("A5 sourcing recovery", () => {
  it("resumes persisted receipt work and does not let one delivery starve another", async () => {
    const database = store();
    const steps = {
      run: vi.fn(async (_id: string, operation: () => Promise<unknown>) =>
        operation(),
      ),
      sendEvent: vi
        .fn()
        .mockRejectedValueOnce(new Error("transport unavailable"))
        .mockResolvedValue(undefined),
    };

    await expect(
      recoverA5SourcingWork(database, steps, correlationId),
    ).resolves.toEqual({
      accepted: 0,
      acceptedAckUnknown: 0,
      acknowledged: 1,
      outcome: "completed",
      receiptRunsResumed: 1,
      runsExamined: 1,
      runsReconciled: 1,
      stale: 0,
      terminal: 0,
      unavailable: 1,
      workItemsExamined: 2,
    });
    expect(database.recoverSourcingWork).toHaveBeenCalledExactlyOnceWith({
      correlationId,
      runLimit: 100,
      workItemLimit: 100,
    });
    expect(database.ingestSourcingSearchReceiptChunk).not.toHaveBeenCalled();
    expect(steps.sendEvent).toHaveBeenCalledTimes(2);
  });

  it("has its own bounded recovery schedule and retry policy", () => {
    const fn = createRecoverA5Sourcing(
      new Inngest({ id: "a5-recovery-test", isDev: true }),
      store(),
      { correlationId: () => correlationId },
    );
    expect(fn.opts).toMatchObject({ concurrency: 1, retries: 8 });
    expect(fn.opts.triggers).toHaveLength(2);
  });
});
