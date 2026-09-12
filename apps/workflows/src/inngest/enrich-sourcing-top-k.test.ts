// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { SourcingPersonEnrichPort } from "@provena/application";
import { testUuid } from "@provena/testkit";

import {
  createEnrichSourcingTopK,
  unavailableSourcingEnrichmentFailure,
  type SourcingEnrichmentWorkerStore,
} from "./enrich-sourcing-top-k";
import {
  recoverSourcingEnrichment,
  type SourcingEnrichmentRecoverySteps,
} from "./sourcing-enrichment-recovery";

const event = Object.freeze({
  data: Object.freeze({
    candidacyId: null,
    causationId: null,
    companyId: testUuid(1),
    correlationId: testUuid(2),
    outboxEventId: testUuid(3),
    recordId: testUuid(4),
    roleId: testUuid(5),
    schemaVersion: 1 as const,
  }),
  name: "provena/sourcing-run.enrich.requested.v1" as const,
});

const counts = Object.freeze({
  calling: 0,
  cancelled: 0,
  failed: 0,
  items: 1,
  loaded: 1,
  notFound: 0,
  pending: 0,
  redacted: 0,
  skipped: 0,
  stage2Registered: 1,
  stage2Unavailable: 0,
});

function calling(attempt: number) {
  return {
    attemptId: testUuid(100 + attempt),
    claimToken: testUuid(200 + attempt),
    expectedProviderPersonId: 4242,
    generation: 1 as const,
    leaseExpiresAt: "2099-01-01T00:02:00.000Z",
    maxCreditsMilli: 1000 as const,
    outcome: "calling" as const,
    phase: "profile" as const,
    profileUrl: "https://www.linkedin.com/in/synthetic-candidate",
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
    workItemId: testUuid(300 + attempt),
  };
}

function store(
  admissions: Awaited<
    ReturnType<SourcingEnrichmentWorkerStore["admitSourcingEnrichmentCall"]>
  >[],
  overrides: Partial<SourcingEnrichmentWorkerStore> = {},
): SourcingEnrichmentWorkerStore {
  const admit =
    vi.fn<SourcingEnrichmentWorkerStore["admitSourcingEnrichmentCall"]>();
  for (const admission of admissions) admit.mockResolvedValueOnce(admission);
  return {
    acknowledgeSourcingEvaluationDelivery: vi.fn(async () => ({
      outcome: "acknowledged" as const,
    })),
    admitSourcingEnrichmentCall: admit,
    loadSourcingEvaluationDeliveryPage: vi.fn(async () => ({
      completionRevision: 2,
      deliveries: [],
      nextWorkItemId: null,
      outcome: "ready" as const,
    })),
    markSourcingEvaluationDeliveryFailed: vi.fn(),
    reconcileSourcingRun: vi.fn(async () => ({
      completionRevision: 2,
      countsChecksum: null,
      outcome: "reconciled" as const,
      status: "evaluating" as const,
    })),
    recoverSourcingEnrichmentWork: vi.fn(),
    requestSourcingRunEnrichment: vi.fn(),
    registerSourcingEnrichmentWork: vi.fn(async () => ({
      completionRevision: 2,
      counts,
      outcome: "registered" as const,
      schemaVersion: 1 as const,
    })),
    reserveSourcingEvaluationDelivery: vi.fn(async (target) => ({
      outcome: "reserved" as const,
      reservation: target,
    })),
    settleSourcingEnrichmentCall: vi.fn(async () => ({
      attemptState: "succeeded" as const,
      itemState: "not_found" as const,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
      stage2: "not_applicable" as const,
    })),
    skipSourcingEnrichmentWork: vi.fn(async () => ({
      counts,
      outcome: "skipped" as const,
      schemaVersion: 1 as const,
    })),
    ...overrides,
  };
}

function provider(): SourcingPersonEnrichPort {
  return {
    enrich: vi.fn(async () => ({
      dispatched: true as const,
      metadata: {
        creditsUsedMilli: 1000,
        privateRequestId: "private-request-id-never-crosses",
        rateRemaining: 14,
        retryAfterMs: null,
      },
      outcome: "accepted" as const,
      value: {
        matchStatus: "not_found" as const,
        personData: null,
        responseBytes: 64,
        responseChecksum: "b".repeat(64),
      },
    })),
    provider: "crust",
  };
}

function workflow(
  workerStore: SourcingEnrichmentWorkerStore,
  runtime: Parameters<typeof createEnrichSourcingTopK>[2],
) {
  return createEnrichSourcingTopK(
    new Inngest({ id: "sourcing-enrichment-test", isDev: true }),
    workerStore,
    runtime,
    { now: () => new Date("2099-01-01T00:00:00.000Z") },
  );
}

describe("Stage-2 enrichment worker", () => {
  it("ends pending work as skipped without a provider when the gate is off", async () => {
    const workerStore = store([]);
    const result = await new InngestTestEngine({
      function: workflow(workerStore, null),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts,
      outcome: "disabled",
      runId: event.data.recordId,
      runState: "evaluating",
    });
    expect(workerStore.skipSourcingEnrichmentWork).toHaveBeenCalledOnce();
    expect(workerStore.registerSourcingEnrichmentWork).not.toHaveBeenCalled();
    expect(workerStore.admitSourcingEnrichmentCall).not.toHaveBeenCalled();
  });

  it("registers, pays one fenced call per step, hands off scoring and reconciles", async () => {
    const workerStore = store([
      calling(1),
      { outcome: "wait", retryAfterMs: 4000, schemaVersion: 1 },
      calling(2),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const port = provider();
    const result = await new InngestTestEngine({
      function: workflow(workerStore, {
        includeDevPlatform: true,
        provider: port,
      }),
      steps: [
        { handler: () => undefined, id: "wait-sourcing-enrichment-0-1-0" },
      ],
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      calls: { settled: 2, skipped: 0, waits: 1 },
      counts,
      evaluationDelivery: "completed",
      outcome: "complete",
      runId: event.data.recordId,
      runState: "evaluating",
    });
    expect(port.enrich).toHaveBeenCalledTimes(2);
    expect(workerStore.admitSourcingEnrichmentCall).toHaveBeenCalledWith({
      correlationId: event.data.correlationId,
      includeDevPlatform: true,
      sourcingRunId: event.data.recordId,
    });
    expect(workerStore.loadSourcingEvaluationDeliveryPage).toHaveBeenCalledWith(
      expect.objectContaining({ expectedCompletionRevision: 2 }),
    );
    expect(JSON.stringify(result.result)).not.toContain(
      "private-request-id-never-crosses",
    );
    expect(JSON.stringify(result.result)).not.toContain("linkedin.com");
  });

  it("stops before any call when the Run is not eligible", async () => {
    const workerStore = store([], {
      registerSourcingEnrichmentWork: vi.fn(async () => ({
        outcome: "not_eligible" as const,
        schemaVersion: 1 as const,
      })),
    });
    const result = await new InngestTestEngine({
      function: workflow(workerStore, {
        includeDevPlatform: false,
        provider: provider(),
      }),
    }).execute({ events: [event] });
    expect(result.result).toEqual({
      outcome: "not_eligible",
      runId: event.data.recordId,
    });
    expect(workerStore.admitSourcingEnrichmentCall).not.toHaveBeenCalled();
  });

  it("keeps failure reporting identifiers-only", () => {
    expect(unavailableSourcingEnrichmentFailure(event.data)).toEqual({
      outcome: "enrichment_unavailable",
      runId: event.data.recordId,
    });
    expect(unavailableSourcingEnrichmentFailure({ bad: true })).toEqual({
      outcome: "enrichment_unavailable",
      runId: null,
    });
  });
});

describe("Stage-2 enrichment recovery", () => {
  it("re-sends each Run's own request with a bucketed identity and never calls a provider", async () => {
    const sent: unknown[] = [];
    const steps: SourcingEnrichmentRecoverySteps = {
      run: async (_id, operation) => operation(),
      sendEvent: async (id, payload) => {
        sent.push([id, payload]);
      },
    };
    const summary = await recoverSourcingEnrichment(
      {
        recoverSourcingEnrichmentWork: vi.fn(async () => ({
          expiredCallingCount: 1,
          outcome: "recovered" as const,
          runs: [
            {
              causationId: null,
              companyId: event.data.companyId,
              completionRevision: 2,
              correlationId: event.data.correlationId,
              outboxEventId: event.data.outboxEventId,
              pendingCount: 3,
              roleId: event.data.roleId,
              sourcingRunId: event.data.recordId,
            },
          ],
          schemaVersion: 1 as const,
        })),
      },
      steps,
      testUuid(9),
      new Date("2099-01-01T00:25:00.000Z"),
    );
    expect(summary).toEqual({
      expiredCallingCount: 1,
      outcome: "completed",
      redelivered: 1,
    });
    const bucket = Math.floor(
      new Date("2099-01-01T00:25:00.000Z").valueOf() / 600_000,
    );
    expect(sent).toEqual([
      [
        "redeliver-sourcing-enrichment-0",
        {
          data: event.data,
          id: `sourcing-enrichment-recovery:${event.data.outboxEventId}:2:${bucket}`,
          name: event.name,
        },
      ],
    ]);
  });

  it("reports unavailable when the database answer is outside the contract", async () => {
    await expect(
      recoverSourcingEnrichment(
        {
          recoverSourcingEnrichmentWork: vi.fn(
            async () => ({ outcome: "recovered" }) as never,
          ),
        },
        { run: async (_id, operation) => operation(), sendEvent: vi.fn() },
        testUuid(9),
        new Date(),
      ),
    ).resolves.toEqual({
      expiredCallingCount: 0,
      outcome: "unavailable",
      redelivered: 0,
    });
  });
});
