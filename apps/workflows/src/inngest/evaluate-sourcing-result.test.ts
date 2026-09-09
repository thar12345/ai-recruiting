// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import { unavailableCandidateScorer } from "@provena/application";
import { testUuid } from "@provena/testkit";

import {
  createEvaluateSourcingResult,
  deadLetterSourcingEvaluation,
  type SourcingResultEvaluationStore,
} from "./evaluate-sourcing-result";

const event = Object.freeze({
  data: Object.freeze({
    schemaVersion: 1 as const,
    sourcingRunId: testUuid(1),
    workItemId: testUuid(2),
    roleId: testUuid(3),
    generation: 1,
    deliveryOrdinal: 7,
    correlationId: testUuid(4),
  }),
  name: "provena/sourcing-result.evaluate.requested.v1" as const,
});

function store(): SourcingResultEvaluationStore {
  return {
    claimSourcingEvaluation: vi.fn(async () => ({
      outcome: "not_found" as const,
    })),
    loadSourcingEvaluationAttemptState: vi.fn(async () => ({
      outcome: "unsettled" as const,
    })),
    loadSourcingEvaluationInput: vi.fn(async () => ({
      outcome: "inactive" as const,
    })),
    markSourcingEvaluationCalling: vi.fn(async () => ({
      outcome: "stale" as const,
    })),
    markSourcingEvaluationDeliveryFailed: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    reconcileSourcingRun: vi.fn(async () => ({
      completionRevision: 1,
      countsChecksum: null,
      outcome: "reconciled" as const,
      status: "evaluating" as const,
    })),
    settleSourcingEvaluation: vi.fn(async () => ({
      outcome: "failed" as const,
    })),
  };
}

describe("sourcing result evaluator", () => {
  it("passes the exact delivery ordinal into admission and returns safe state", async () => {
    const database = store();
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-test", isDev: true }),
      database,
      unavailableCandidateScorer,
      { claimToken: () => testUuid(5), now: () => new Date(0) },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      generation: 1,
      outcome: "inactive",
      runState: "evaluating",
      sourcingRunId: event.data.sourcingRunId,
      workItemId: event.data.workItemId,
    });
    expect(
      database.loadSourcingEvaluationInput,
    ).toHaveBeenCalledExactlyOnceWith({
      correlationId: event.data.correlationId,
      expectedDeliveryOrdinal: 7,
      expectedGeneration: 1,
      workItemId: event.data.workItemId,
    });
    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 2 }],
      retries: 5,
    });
  });

  it("dead-letters by exact ordinal without exposing malformed private data", async () => {
    const database = store();
    await expect(
      deadLetterSourcingEvaluation(database, event.data),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(
      database.markSourcingEvaluationDeliveryFailed,
    ).toHaveBeenCalledExactlyOnceWith({
      correlationId: event.data.correlationId,
      deliveryOrdinal: 7,
      generation: 1,
      roleId: event.data.roleId,
      sourcingRunId: event.data.sourcingRunId,
      workItemId: event.data.workItemId,
    });

    const privateSentinel = "private-profile-sentinel";
    const malformed = await deadLetterSourcingEvaluation(database, {
      profile: privateSentinel,
    });
    expect(malformed).toEqual({ outcome: "invalid_event" });
    expect(JSON.stringify(malformed)).not.toContain(privateSentinel);
  });

  it("wraps private store failures in a fixed workflow error", async () => {
    const database = store();
    vi.mocked(database.loadSourcingEvaluationInput).mockRejectedValue(
      new Error("private-profile-sentinel"),
    );
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-test", isDev: true }),
      database,
      unavailableCandidateScorer,
      { claimToken: () => testUuid(5), now: () => new Date(0) },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });
    expect(JSON.stringify(result.error)).toContain(
      "sourcing_evaluation_unavailable",
    );
    expect(JSON.stringify(result.error)).not.toContain(
      "private-profile-sentinel",
    );
  });
});
