// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import {
  buildStrategyPoolProbeRequest,
  unavailableEmployerFacts,
  unavailableProfessionalSearch,
  unavailableSourcingSignalProbe,
  type CompanyCohortStore,
  type ProfessionalSearchPort,
  type ProfessionalSearchRequest,
} from "@provena/application";
import {
  candidateSignalPolicyV1,
  crustCompanyCohortSearchRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  type SourcingRunRouteAllocationReason,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";
import { testUuid } from "@provena/testkit";

import {
  createExecuteSourcingRun,
  fanOutPersistedSourcingEvaluations,
  type SourcingRunExecutionStore,
  unavailableSourcingExecutionFailure,
} from "./execute-sourcing-run";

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
  name: "provena/sourcing-run.execute.requested.v1" as const,
});

const request: ProfessionalSearchRequest = {
  fields: [...sourcingProfessionalSearchProjectionV1],
  filters: {
    conditions: [
      {
        conditions: [
          {
            field: "basic_profile.location.country" as const,
            type: "in" as const,
            value: ["Canada"],
          },
        ],
        op: "and" as const,
      },
    ],
    op: "and" as const,
  },
  limit: 120,
  sorts: [
    {
      field: "crustdata_person_id" as const,
      order: "asc" as const,
    },
  ],
};

function store(
  overrides: Partial<SourcingRunExecutionStore> = {},
): SourcingRunExecutionStore {
  return {
    registerSourcingRunWorkflow: vi.fn(async () => ({
      completionRevision: 1,
      generation: 1,
      outcome: "registered" as const,
    })),
    loadSourcingRunRoutePlan: vi.fn(async () => ({
      cohortRouteOrdinals: [] as number[],
      outcome: "ready" as const,
      routeCount: 1,
    })),
    admitCompanyCohortCall: vi.fn(),
    settleCompanyCohortCall: vi.fn(),
    refuseCompanyCohortRoute: vi.fn(async () => ({
      outcome: "refused" as const,
      schemaVersion: 1 as const,
    })),
    finishSourcingRunRouteRetrieval: vi.fn(async () => ({
      completedRouteCount: 1,
      failedRouteCount: 0,
      outcome: "evaluating" as const,
    })),
    reserveSourcingSearchAttempt: vi.fn(async ({ routeOrdinal }) => ({
      attemptNumber: 1,
      fence: {
        attemptId: testUuid(6),
        claimToken: "test-claim-token-00000001",
        expectedGeneration: 1,
        jobRunId: testUuid(7),
        permitId: testUuid(8),
        routeOrdinal,
        runId: event.data.recordId,
      },
      leaseExpiresAt: "2099-01-01T00:10:00.000Z",
      maxCreditsMilli: 3_600,
      outcome: "reserved" as const,
      request,
      requestHash: "a".repeat(64),
    })),
    markSourcingSearchAttemptCalling: vi.fn(async () => ({
      outcome: "calling" as const,
    })),
    settleSourcingSearchAttempt: vi.fn(async () => ({
      acceptedCount: 120,
      outcome: "receipt_stored" as const,
      quarantinedCount: 0,
    })),
    loadSourcingSearchReceipt: vi.fn(async () => ({
      ingestedCount: 0,
      nextOrdinal: 0,
      outcome: "ready" as const,
      quarantinedCount: 0,
      returnedCount: 120,
    })),
    ingestSourcingSearchReceiptChunk: vi
      .fn()
      .mockResolvedValueOnce({
        ingestedCount: 50,
        nextOrdinal: 50,
        outcome: "advanced" as const,
        quarantinedCount: 0,
        returnedCount: 120,
      })
      .mockResolvedValueOnce({
        ingestedCount: 100,
        nextOrdinal: 100,
        outcome: "advanced" as const,
        quarantinedCount: 0,
        returnedCount: 120,
      })
      .mockResolvedValue({
        ingestedCount: 119,
        nextOrdinal: 120,
        outcome: "completed" as const,
        quarantinedCount: 1,
        returnedCount: 120,
      }),
    surfaceSourcingRunResults: vi.fn(async () => ({
      advancedCount: 20,
      eligibleCount: 80,
      evaluationWorkCount: 80,
      excludedCount: 40,
      outcome: "completed" as const,
      remainingCount: 0,
      schemaVersion: 1 as const,
      sourcingRunId: event.data.recordId,
    })),
    loadSourcingEvaluationDeliveryPage: vi.fn(async () => ({
      completionRevision: 1,
      deliveries: [],
      nextWorkItemId: null,
      outcome: "ready" as const,
    })),
    reserveSourcingEvaluationDelivery: vi.fn(async (target) => ({
      outcome: "reserved" as const,
      reservation: target,
    })),
    acknowledgeSourcingEvaluationDelivery: vi.fn(async () => ({
      outcome: "acknowledged" as const,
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
    loadCandidateSignalInputs: vi.fn(async () => ({
      asOfDateUtc: "2099-01-01",
      companyEvents: "unavailable" as const,
      employerFacts: "not_requested" as const,
      generation: 1,
      items: [],
      nextAfterResultId: null,
      outcome: "ready" as const,
      policy: {
        checksum: candidateSignalPolicyV1.checksum,
        content: candidateSignalPolicyV1.content,
        id: candidateSignalPolicyV1.id,
        versionNumber: candidateSignalPolicyV1.versionNumber,
      },
      retrievalFlags: "not_requested" as const,
      roleTitle: "Synthetic Software Engineer",
      schemaVersion: 1 as const,
      sourcingRunId: event.data.recordId,
    })),
    settleCandidateSignalEvaluations: vi.fn(async () => ({
      insertedCount: 0,
      outcome: "settled" as const,
      replayedCount: 0,
      schemaVersion: 1 as const,
      skippedCount: 0,
    })),
    requestSourcingRunEnrichment: vi.fn(async () => ({
      outcome: "not_ready" as const,
      schemaVersion: 1 as const,
    })),
    ...overrides,
  };
}

function provider(privateSentinel = "private-request-id-never-crosses") {
  return {
    provider: "crust" as const,
    search: vi.fn(async () => ({
      dispatched: true as const,
      metadata: {
        creditsUsedMilli: 4_000,
        privateRequestId: privateSentinel,
        rateRemaining: 17,
        retryAfterMs: null,
      },
      outcome: "accepted" as const,
      value: {
        cursorState: "more_available" as const,
        nextCursor: "private-cursor-never-crosses",
        profiles: Array.from({ length: 120 }, (_, index) => ({
          crustdata_person_id: index + 1,
          email: "unsolicited@example.test",
        })),
        responseBytes: 12_000,
        responseChecksum: "b".repeat(64),
        totalCount: 900,
      },
    })),
  } satisfies ProfessionalSearchPort;
}

function workflow(
  executionStore: SourcingRunExecutionStore,
  professionalSearch: ProfessionalSearchPort,
) {
  return createExecuteSourcingRun(
    new Inngest({ id: "sourcing-run-test", isDev: true }),
    executionStore,
    professionalSearch,
    { now: () => new Date("2099-01-01T00:00:00.000Z") },
  );
}

describe("sourcing Run executor", () => {
  it("dispatches once and ingests only the durable receipt in 50-row chunks", async () => {
    const executionStore = store();
    const professionalSearch = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      advancedCount: 20,
      eligibleCount: 80,
      evaluationWorkCount: 80,
      evaluationDeliveryCount: 0,
      evaluationDeliveries: {
        accepted: 0,
        acceptedAckUnknown: 0,
        acknowledged: 0,
        stale: 0,
        terminal: 0,
        unavailable: 0,
      },
      excludedCount: 40,
      ingestedCount: 119,
      outcome: "completed",
      quarantinedCount: 1,
      remainingCount: 0,
      returnedCount: 120,
      runId: event.data.recordId,
      runState: "evaluating",
      candidateSignals: {
        computedCount: 0,
        insertedCount: 0,
        outcome: "completed",
        replayedCount: 0,
        skippedCount: 0,
      },
    });
    expect(professionalSearch.search).toHaveBeenCalledTimes(1);
    expect(
      executionStore.ingestSourcingSearchReceiptChunk,
    ).toHaveBeenCalledTimes(3);
    const ingestCommand = {
      correlationId: event.data.correlationId,
      expectedGeneration: 1,
      maximumRows: 50,
      routeOrdinal: 0,
      sourcingRunId: event.data.recordId,
    };
    expect(
      vi.mocked(executionStore.ingestSourcingSearchReceiptChunk).mock.calls,
    ).toEqual([[ingestCommand], [ingestCommand], [ingestCommand]]);
    // A Run without named routes keeps its historical step names.
    expect(vi.mocked(result.ctx.step.run).mock.calls.map(([id]) => id)).toEqual(
      expect.arrayContaining([
        "execute-fenced-sourcing-search-0",
        "load-sourcing-search-receipt-0",
        "ingest-sourcing-search-receipt-0-0",
      ]),
    );
    expect(
      executionStore.finishSourcingRunRouteRetrieval,
    ).not.toHaveBeenCalled();
    const serializedStepOutputs = JSON.stringify(
      Object.fromEntries(
        await Promise.all(
          Object.entries(result.state).map(async ([name, output]) => [
            name,
            await output,
          ]),
        ),
      ),
    );
    expect(
      JSON.stringify({
        error: result.error ?? null,
        result: result.result,
        stepOutputs: serializedStepOutputs,
      }),
    ).not.toMatch(
      /private-request-id-never-crosses|private-cursor-never-crosses|unsolicited@example\.test/,
    );
    expect(workflow(executionStore, professionalSearch).opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      retries: 5,
    });
  });

  it("reloads a committed receipt after lost acknowledgement without dispatching again", async () => {
    const executionStore = store({
      reserveSourcingSearchAttempt: vi.fn(async () => ({
        outcome: "already_reserved" as const,
      })),
      loadSourcingSearchReceipt: vi.fn(async () => ({
        ingestedCount: 118,
        nextOrdinal: 120,
        outcome: "completed" as const,
        quarantinedCount: 2,
        returnedCount: 120,
      })),
    });
    const professionalSearch = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      advancedCount: 20,
      eligibleCount: 80,
      evaluationWorkCount: 80,
      evaluationDeliveryCount: 0,
      evaluationDeliveries: {
        accepted: 0,
        acceptedAckUnknown: 0,
        acknowledged: 0,
        stale: 0,
        terminal: 0,
        unavailable: 0,
      },
      excludedCount: 40,
      ingestedCount: 118,
      outcome: "completed",
      quarantinedCount: 2,
      remainingCount: 0,
      returnedCount: 120,
      runId: event.data.recordId,
      runState: "evaluating",
      candidateSignals: {
        computedCount: 0,
        insertedCount: 0,
        outcome: "completed",
        replayedCount: 0,
        skippedCount: 0,
      },
    });
    expect(professionalSearch.search).not.toHaveBeenCalled();
    expect(
      executionStore.ingestSourcingSearchReceiptChunk,
    ).not.toHaveBeenCalled();
  });

  it("surfaces only durable references in bounded idempotent chunks", async () => {
    const executionStore = store({
      reserveSourcingSearchAttempt: vi.fn(async () => ({
        outcome: "already_reserved" as const,
      })),
      loadSourcingSearchReceipt: vi.fn(async () => ({
        ingestedCount: 120,
        nextOrdinal: 120,
        outcome: "completed" as const,
        quarantinedCount: 0,
        returnedCount: 120,
      })),
      surfaceSourcingRunResults: vi
        .fn()
        .mockResolvedValueOnce({
          advancedCount: 50,
          eligibleCount: 25,
          evaluationWorkCount: 25,
          excludedCount: 25,
          outcome: "advanced" as const,
          remainingCount: 70,
          schemaVersion: 1 as const,
          sourcingRunId: event.data.recordId,
        })
        .mockResolvedValueOnce({
          advancedCount: 50,
          eligibleCount: 45,
          evaluationWorkCount: 45,
          excludedCount: 75,
          outcome: "completed" as const,
          remainingCount: 0,
          schemaVersion: 1 as const,
          sourcingRunId: event.data.recordId,
        }),
    });
    const professionalSearch = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      advancedCount: 50,
      eligibleCount: 45,
      evaluationWorkCount: 45,
      excludedCount: 75,
      outcome: "completed",
      remainingCount: 0,
    });
    expect(professionalSearch.search).not.toHaveBeenCalled();
    expect(executionStore.surfaceSourcingRunResults).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(executionStore.surfaceSourcingRunResults).mock.calls,
    ).toEqual([
      [
        {
          correlationId: event.data.correlationId,
          expectedGeneration: 1,
          maximumRows: 50,
          sourcingRunId: event.data.recordId,
        },
      ],
      [
        {
          correlationId: event.data.correlationId,
          expectedGeneration: 1,
          maximumRows: 50,
          sourcingRunId: event.data.recordId,
        },
      ],
    ]);
  });

  it("waits out a pre-dispatch crash and admits only one safe successor call", async () => {
    const executionStore = store();
    vi.mocked(executionStore.reserveSourcingSearchAttempt)
      .mockResolvedValueOnce({ outcome: "already_reserved" })
      .mockResolvedValueOnce({
        attemptNumber: 2,
        fence: {
          attemptId: testUuid(9),
          claimToken: "test-claim-token-00000002",
          expectedGeneration: 1,
          jobRunId: testUuid(7),
          permitId: testUuid(10),
          routeOrdinal: 0,
          runId: event.data.recordId,
        },
        leaseExpiresAt: "2099-01-01T00:10:00.000Z",
        maxCreditsMilli: 3_600,
        outcome: "reserved",
        request,
        requestHash: "a".repeat(64),
      });
    vi.mocked(executionStore.loadSourcingSearchReceipt)
      .mockResolvedValueOnce({ outcome: "pending" })
      .mockResolvedValueOnce({
        ingestedCount: 0,
        nextOrdinal: 0,
        outcome: "ready",
        quarantinedCount: 0,
        returnedCount: 120,
      });
    vi.mocked(
      executionStore.ingestSourcingSearchReceiptChunk,
    ).mockResolvedValue({
      ingestedCount: 120,
      nextOrdinal: 120,
      outcome: "completed",
      quarantinedCount: 0,
      returnedCount: 120,
    });
    const professionalSearch = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
      steps: [
        {
          handler: () => undefined,
          id: "wait-for-sourcing-search-reconciliation-0",
        },
      ],
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      ingestedCount: 120,
      outcome: "completed",
    });
    expect(executionStore.reserveSourcingSearchAttempt).toHaveBeenCalledTimes(
      2,
    );
    expect(professionalSearch.search).toHaveBeenCalledTimes(1);
    expect(result.ctx.step.sleep).toHaveBeenCalledExactlyOnceWith(
      "wait-for-sourcing-search-reconciliation-0",
      "125s",
    );
  });

  it("sleeps through shared Crust pacing and re-enters the same admission", async () => {
    let settled = false;
    const executionStore = store({
      settleSourcingSearchAttempt: vi.fn(async () => {
        settled = true;
        return {
          acceptedCount: 120,
          outcome: "receipt_stored" as const,
          quarantinedCount: 0,
        };
      }),
      // Nothing is reserved during a wait, so no receipt exists until the
      // admitted call settles.
      loadSourcingSearchReceipt: vi.fn(async () =>
        settled
          ? {
              ingestedCount: 0,
              nextOrdinal: 0,
              outcome: "ready" as const,
              quarantinedCount: 0,
              returnedCount: 120,
            }
          : { outcome: "pending" as const },
      ),
    });
    vi.mocked(executionStore.reserveSourcingSearchAttempt)
      .mockResolvedValueOnce({ outcome: "rate_wait" })
      .mockResolvedValueOnce({ outcome: "endpoint_busy" });
    const professionalSearch = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
      steps: [0, 1].map((wait) => ({
        handler: () => undefined,
        id: `wait-for-sourcing-search-pacing-0-${wait}`,
      })),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      ingestedCount: 119,
      outcome: "completed",
    });
    expect(executionStore.reserveSourcingSearchAttempt).toHaveBeenCalledTimes(
      3,
    );
    expect(professionalSearch.search).toHaveBeenCalledTimes(1);
    expect(vi.mocked(result.ctx.step.sleep).mock.calls).toEqual([
      ["wait-for-sourcing-search-pacing-0-0", "5s"],
      ["wait-for-sourcing-search-pacing-0-1", "5s"],
    ]);
    expect(
      vi.mocked(result.ctx.step.run).mock.calls.map(([id]) => String(id)),
    ).toEqual(
      expect.arrayContaining([
        "execute-fenced-sourcing-search-0",
        "execute-fenced-sourcing-search-0-paced-0",
        "execute-fenced-sourcing-search-0-paced-1",
      ]),
    );
  });

  it("stops with the closed rate wait after its bounded pacing waits", async () => {
    const executionStore = store({
      reserveSourcingSearchAttempt: vi.fn(async () => ({
        outcome: "rate_wait" as const,
      })),
      loadSourcingSearchReceipt: vi.fn(async () => ({
        outcome: "pending" as const,
      })),
    });
    const professionalSearch = provider();
    const waits = Array.from({ length: 8 }, (_, wait) => wait);
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
      steps: waits.map((wait) => ({
        handler: () => undefined,
        id: `wait-for-sourcing-search-pacing-0-${wait}`,
      })),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "rate_wait",
      runId: event.data.recordId,
    });
    expect(professionalSearch.search).not.toHaveBeenCalled();
    expect(executionStore.reserveSourcingSearchAttempt).toHaveBeenCalledTimes(
      9,
    );
    expect(
      vi
        .mocked(result.ctx.step.sleep)
        .mock.calls.map(([, duration]) => duration),
    ).toEqual(["5s", "5s", "15s", "30s", "65s", "125s", "125s", "125s"]);
  });

  it("settles missing production configuration before dispatch and returns a closed code", async () => {
    const executionStore = store({
      settleSourcingSearchAttempt: vi.fn(async ({ result }) => ({
        outcome:
          result.outcome === "failed" && !result.dispatched
            ? ("failed_before_dispatch" as const)
            : ("unknown" as const),
      })),
      loadSourcingSearchReceipt: vi.fn(async () => ({
        outcome: "pending" as const,
      })),
    });
    const result = await new InngestTestEngine({
      function: workflow(executionStore, unavailableProfessionalSearch),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "failed_before_dispatch",
      runId: event.data.recordId,
    });
    expect(
      executionStore.ingestSourcingSearchReceiptChunk,
    ).not.toHaveBeenCalled();
  });

  it.each(["refused", "unknown"] as const)(
    "reconciles a %s Search settlement into a retryable partial Run",
    async (outcome) => {
      const executionStore = store({
        settleSourcingSearchAttempt: vi.fn(async () => ({ outcome })),
        loadSourcingSearchReceipt: vi.fn(async () => ({
          outcome: "pending" as const,
        })),
        reconcileSourcingRun: vi.fn(async () => ({
          completionRevision: 1,
          countsChecksum: null,
          outcome: "reconciled" as const,
          status: "partially_completed" as const,
        })),
      });
      const result = await new InngestTestEngine({
        function: workflow(executionStore, provider()),
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        outcome,
        runId: event.data.recordId,
        runState: "partially_completed",
      });
      expect(
        executionStore.reconcileSourcingRun,
      ).toHaveBeenCalledExactlyOnceWith({
        correlationId: event.data.correlationId,
        sourcingRunId: event.data.recordId,
      });
      expect(
        executionStore.ingestSourcingSearchReceiptChunk,
      ).not.toHaveBeenCalled();
    },
  );

  it("retrieves every named route once, keeps a refused route and surfaces after the last route", async () => {
    const receipts = new Map([
      [0, 60],
      [2, 40],
    ]);
    const executionStore = store({
      loadSourcingRunRoutePlan: vi.fn(async () => ({
        cohortRouteOrdinals: [] as number[],
        outcome: "ready" as const,
        routeCount: 3,
      })),
      settleSourcingSearchAttempt: vi.fn(async ({ fence }) =>
        fence.routeOrdinal === 1
          ? { outcome: "refused" as const }
          : {
              acceptedCount: receipts.get(fence.routeOrdinal) ?? 0,
              outcome: "receipt_stored" as const,
              quarantinedCount: 0,
            },
      ),
      loadSourcingSearchReceipt: vi.fn(async ({ routeOrdinal }) =>
        routeOrdinal === 1
          ? { outcome: "pending" as const }
          : {
              ingestedCount: 0,
              nextOrdinal: 0,
              outcome: "ready" as const,
              quarantinedCount: 0,
              returnedCount: receipts.get(routeOrdinal) ?? 0,
            },
      ),
      ingestSourcingSearchReceiptChunk: vi.fn(async ({ routeOrdinal }) => ({
        ingestedCount: (receipts.get(routeOrdinal) ?? 0) - 1,
        nextOrdinal: receipts.get(routeOrdinal) ?? 0,
        outcome: "completed" as const,
        quarantinedCount: 1,
        returnedCount: receipts.get(routeOrdinal) ?? 0,
      })),
      finishSourcingRunRouteRetrieval: vi.fn(async () => ({
        completedRouteCount: 2,
        failedRouteCount: 1,
        outcome: "evaluating" as const,
      })),
      reconcileSourcingRun: vi.fn(async () => ({
        completionRevision: 1,
        countsChecksum: null,
        outcome: "reconciled" as const,
        status: "partially_completed" as const,
      })),
    });
    const professionalSearch = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failedRouteCount: 1,
      ingestedCount: 98,
      outcome: "completed",
      quarantinedCount: 2,
      returnedCount: 100,
      routeCount: 3,
      runState: "partially_completed",
    });
    expect(professionalSearch.search).toHaveBeenCalledTimes(3);
    expect(
      vi
        .mocked(executionStore.reserveSourcingSearchAttempt)
        .mock.calls.map(([command]) => command.routeOrdinal),
    ).toEqual([0, 1, 2]);
    expect(
      vi
        .mocked(executionStore.ingestSourcingSearchReceiptChunk)
        .mock.calls.map(([command]) => command.routeOrdinal),
    ).toEqual([0, 2]);
    expect(
      executionStore.finishSourcingRunRouteRetrieval,
    ).toHaveBeenCalledOnce();
    const steps = vi
      .mocked(result.ctx.step.run)
      .mock.calls.map(([id]) => String(id));
    expect(steps).toEqual(
      expect.arrayContaining([
        "load-sourcing-run-route-plan",
        "execute-fenced-sourcing-search-0",
        "execute-fenced-sourcing-search-r1-0",
        "execute-fenced-sourcing-search-r2-0",
        "ingest-sourcing-search-receipt-r2-0-0",
        "finish-sourcing-run-route-retrieval",
        "surface-sourcing-run-results-0",
      ]),
    );
    expect(steps.indexOf("finish-sourcing-run-route-retrieval")).toBeLessThan(
      steps.indexOf("surface-sourcing-run-results-0"),
    );
    expect(executionStore.surfaceSourcingRunResults).toHaveBeenCalledOnce();
  });

  it("dispatches a ranked route's exact-pool query and settles each row's Search fit", async () => {
    const query = "Staff Software Engineer distributed systems";
    const rankedRequest: ProfessionalSearchRequest = {
      fields: [...sourcingProfessionalSearchProjectionV1, "fit"],
      filters: request.filters,
      limit: 100,
      mode: "exact",
      search: { mode: "hybrid", query },
    };
    const reserve = store().reserveSourcingSearchAttempt;
    const executionStore = store({
      loadSourcingRunRoutePlan: vi.fn(async () => ({
        cohortRouteOrdinals: [],
        outcome: "ready" as const,
        routeCount: 2,
      })),
      reserveSourcingSearchAttempt: vi.fn(async (command) => {
        const reservation = await reserve(command);
        return command.routeOrdinal === 1 && reservation.outcome === "reserved"
          ? { ...reservation, request: rankedRequest }
          : reservation;
      }),
      finishSourcingRunRouteRetrieval: vi.fn(async () => ({
        completedRouteCount: 2,
        failedRouteCount: 0,
        outcome: "evaluating" as const,
      })),
    });
    const base = provider();
    const tiers = ["strong", "possible", "weak"] as const;
    const professionalSearch = {
      provider: "crust" as const,
      search: vi.fn(async (searchRequest: ProfessionalSearchRequest) => {
        const outcome = await base.search();
        return "search" in searchRequest
          ? {
              ...outcome,
              value: {
                ...outcome.value,
                profiles: outcome.value.profiles
                  .slice(0, tiers.length)
                  .map((profile, index) => ({ ...profile, fit: tiers[index] })),
                totalCount: 14_070,
              },
            }
          : outcome;
      }),
    } satisfies ProfessionalSearchPort;

    const result = await new InngestTestEngine({
      function: workflow(executionStore, professionalSearch),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    const dispatched = professionalSearch.search.mock.calls.map(
      ([searchRequest]) => searchRequest,
    );
    expect(
      dispatched.map((searchRequest) => "search" in searchRequest),
    ).toEqual([false, true]);
    expect(dispatched[1]).toMatchObject({
      limit: 100,
      mode: "exact",
      search: { mode: "hybrid", query },
    });
    expect(dispatched[1]).not.toHaveProperty("sorts");

    const settledProfiles = (routeOrdinal: number) => {
      const command = vi
        .mocked(executionStore.settleSourcingSearchAttempt)
        .mock.calls.map(([settlement]) => settlement)
        .find((settlement) => settlement.fence.routeOrdinal === routeOrdinal);
      if (command?.result.outcome !== "accepted")
        throw new Error("Expected an accepted settlement");
      return command.result.value.profiles;
    };
    expect(settledProfiles(1).map((profile) => profile.retrievalFit)).toEqual([
      ...tiers,
    ]);
    expect(settledProfiles(0)[0]).not.toHaveProperty("retrievalFit");
    // The tier crosses only into durable settlement, never a step result.
    expect(JSON.stringify(result.result)).not.toMatch(/strong|possible|weak/u);
  });

  it("reconciles once when every named route is refused", async () => {
    const executionStore = store({
      loadSourcingRunRoutePlan: vi.fn(async () => ({
        cohortRouteOrdinals: [] as number[],
        outcome: "ready" as const,
        routeCount: 2,
      })),
      settleSourcingSearchAttempt: vi.fn(async () => ({
        outcome: "unknown" as const,
      })),
      loadSourcingSearchReceipt: vi.fn(async () => ({
        outcome: "pending" as const,
      })),
      reconcileSourcingRun: vi.fn(async () => ({
        completionRevision: 1,
        countsChecksum: null,
        outcome: "reconciled" as const,
        status: "partially_completed" as const,
      })),
    });
    const result = await new InngestTestEngine({
      function: workflow(executionStore, provider()),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "unknown",
      runId: event.data.recordId,
      runState: "partially_completed",
    });
    expect(executionStore.reconcileSourcingRun).toHaveBeenCalledOnce();
    expect(
      executionStore.finishSourcingRunRouteRetrieval,
    ).not.toHaveBeenCalled();
    expect(executionStore.surfaceSourcingRunResults).not.toHaveBeenCalled();
  });

  describe("company cohort routes", () => {
    const companyCohortRequest = crustCompanyCohortSearchRequestSchema.parse({
      fields: [
        "crustdata_company_id",
        "basic_info.name",
        "headcount.total",
        "headcount.growth_percent",
        "funding.last_round_type",
        "funding.last_fundraise_date",
        "revenue.acquisition_status",
      ],
      filters: {
        conditions: [
          {
            conditions: [
              { field: "basic_info.name", type: "in", value: ["Synthetic"] },
            ],
            op: "or",
          },
        ],
        op: "and",
      },
      limit: 2,
      sorts: [
        { field: "headcount.total", order: "desc" },
        { field: "crustdata_company_id", order: "asc" },
      ],
    });

    function routedStore(
      cohort: Partial<SourcingRunExecutionStore>,
      receipts = new Map([
        [0, 60],
        [1, 40],
      ]),
    ) {
      return store({
        loadSourcingRunRoutePlan: vi.fn(async () => ({
          cohortRouteOrdinals: [1],
          outcome: "ready" as const,
          routeCount: 2,
        })),
        settleSourcingSearchAttempt: vi.fn(async ({ fence }) => ({
          acceptedCount: receipts.get(fence.routeOrdinal) ?? 0,
          outcome: "receipt_stored" as const,
          quarantinedCount: 0,
        })),
        loadSourcingSearchReceipt: vi.fn(async ({ routeOrdinal }) => ({
          ingestedCount: 0,
          nextOrdinal: 0,
          outcome: "ready" as const,
          quarantinedCount: 0,
          returnedCount: receipts.get(routeOrdinal) ?? 0,
        })),
        ingestSourcingSearchReceiptChunk: vi.fn(async ({ routeOrdinal }) => ({
          ingestedCount: receipts.get(routeOrdinal) ?? 0,
          nextOrdinal: receipts.get(routeOrdinal) ?? 0,
          outcome: "completed" as const,
          quarantinedCount: 0,
          returnedCount: receipts.get(routeOrdinal) ?? 0,
        })),
        finishSourcingRunRouteRetrieval: vi.fn(async () => ({
          completedRouteCount: 2,
          failedRouteCount: 0,
          outcome: "evaluating" as const,
        })),
        ...cohort,
      });
    }

    function cohortProvider(companyCount: number) {
      return {
        provider: "crust" as const,
        searchCompanyCohort: vi.fn(async () => ({
          dispatched: true as const,
          metadata: {
            creditsUsedMilli: companyCount * 30,
            privateRequestId: "private-company-request-never-crosses",
            rateRemaining: 20,
            retryAfterMs: null,
          },
          outcome: "accepted" as const,
          value: {
            observations: Array.from({ length: companyCount }, (_, index) => ({
              acquisitionStatus: null,
              companyName: `Synthetic Company ${index + 1}`,
              headcountGrowth12mBp: null,
              headcountGrowth1mBp: null,
              headcountGrowth3mBp: null,
              headcountGrowth6mBp: -1200,
              headcountTotal: 400,
              lastFundingRoundType: null,
              lastFundraiseOn: null,
              providerCompanyId: 900_000 + index,
            })),
            responseBytes: 900,
            responseChecksum: "c".repeat(64),
            totalCount: companyCount,
          },
        })),
      };
    }

    function cohortWorkflow(
      executionStore: SourcingRunExecutionStore,
      professionalSearch: ProfessionalSearchPort,
      runtime: Parameters<typeof createExecuteSourcingRun>[6],
    ) {
      return createExecuteSourcingRun(
        new Inngest({ id: "sourcing-run-test", isDev: true }),
        executionStore,
        professionalSearch,
        { now: () => new Date("2099-01-01T00:00:00.000Z") },
        null,
        null,
        runtime,
      );
    }

    function allocated(
      routes: readonly (readonly [
        plannedLimit: number,
        effectiveLimit: number,
        reason: SourcingRunRouteAllocationReason,
        personPoolTotal: number | null,
      ])[],
    ) {
      return {
        outcome: "allocated" as const,
        routes: routes.map(
          ([plannedLimit, effectiveLimit, reason, personPoolTotal], index) => ({
            cohortPoolTotal: null,
            effectiveLimit,
            emptyPoolCause: null,
            minimumLimit: 10,
            personPoolTotal,
            plannedLimit,
            reason,
            routeOrdinal: index,
          }),
        ),
        schemaVersion: 1 as const,
        unabsorbedCount: 0,
      };
    }

    function resolvedCohortStore(companyCount: number) {
      return {
        admitCompanyCohortCall: vi.fn(async () => ({
          attemptId: testUuid(20),
          claimToken: testUuid(21),
          leaseExpiresAt: "2099-01-01T00:02:00.000Z",
          maxCreditsMilli: 60,
          outcome: "calling" as const,
          request: companyCohortRequest,
          requestHash: "0".repeat(64),
          routeOrdinal: 1,
          schemaVersion: 1 as const,
        })),
        settleCompanyCohortCall: vi.fn(async () => ({
          attemptState: "succeeded" as const,
          cohortOutcome: "resolved" as const,
          companyCount,
          outcome: "settled" as const,
          schemaVersion: 1 as const,
        })),
        refuseCompanyCohortRoute: vi.fn(),
        admitCompanyCohortPersonProbe: vi.fn(),
        settleStrategyPoolProbe: vi.fn(),
        allocateSourcingRunRoutes: vi.fn(async () =>
          allocated([
            [60, 60, "unchanged", null],
            [40, 40, "unchanged", null],
          ]),
        ),
      };
    }

    // The frozen person request of a cohort that resolved two companies: the
    // route template's root group, then the recently-left cohort condition.
    const cohortPersonFilters = {
      conditions: [
        {
          conditions: [
            {
              field: "experience.employment_details.current.title",
              type: "in",
              value: ["Software Engineer"],
            },
          ],
          op: "or",
        },
        {
          conditions: [
            {
              field: "experience.employment_details.past.company_id",
              type: "in",
              value: [900_000, 900_001],
            },
            {
              field: "experience.employment_details.end_date",
              type: "=>",
              value: "2098-01-01",
            },
          ],
          op: "and",
        },
      ],
      op: "and",
    } as const;

    async function requestHash() {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(
          canonicalStrategyJson({
            apiVersion: "2025-11-01",
            request: companyCohortRequest,
          }),
        ),
      );
      return Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
    }

    it("resolves every cohort and freezes route limits before any person Search", async () => {
      const cohortStore = {
        ...resolvedCohortStore(2),
        admitCompanyCohortCall: vi.fn(async () => ({
          attemptId: testUuid(20),
          claimToken: testUuid(21),
          leaseExpiresAt: "2099-01-01T00:02:00.000Z",
          maxCreditsMilli: 60,
          outcome: "calling" as const,
          request: companyCohortRequest,
          requestHash: await requestHash(),
          routeOrdinal: 1,
          schemaVersion: 1 as const,
        })),
        settleCompanyCohortCall: vi.fn<
          CompanyCohortStore["settleCompanyCohortCall"]
        >(async () => ({
          attemptState: "succeeded" as const,
          cohortOutcome: "resolved" as const,
          companyCount: 2,
          outcome: "settled" as const,
          schemaVersion: 1 as const,
        })),
      };
      const executionStore = routedStore({});
      const professionalSearch = provider();
      const companies = cohortProvider(2);
      const result = await new InngestTestEngine({
        function: cohortWorkflow(executionStore, professionalSearch, {
          personPoolProbe: null,
          provider: companies,
          store: cohortStore,
        }),
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({
        failedRouteCount: 0,
        outcome: "completed",
        returnedCount: 100,
        routeCount: 2,
      });
      expect(companies.searchCompanyCohort).toHaveBeenCalledOnce();
      expect(cohortStore.admitCompanyCohortCall).toHaveBeenCalledWith({
        correlationId: event.data.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 1,
        sourcingRunId: event.data.recordId,
      });
      const settled = vi.mocked(cohortStore.settleCompanyCohortCall).mock
        .calls[0]?.[0];
      expect(settled?.result).toMatchObject({
        creditsUsedMilli: 60,
        outcome: "accepted",
        totalCount: 2,
      });
      expect(professionalSearch.search).toHaveBeenCalledTimes(2);
      expect(cohortStore.allocateSourcingRunRoutes).toHaveBeenCalledWith({
        correlationId: event.data.correlationId,
        expectedGeneration: 1,
        sourcingRunId: event.data.recordId,
      });
      const steps = vi
        .mocked(result.ctx.step.run)
        .mock.calls.map(([id]) => String(id));
      // Without a probe port a resolved cohort stays uncounted at its limit.
      expect(steps).not.toContain("probe-company-cohort-person-pool-r1");
      expect(steps.indexOf("resolve-company-cohort-r1")).toBeLessThan(
        steps.indexOf("allocate-sourcing-run-routes"),
      );
      expect(steps.indexOf("allocate-sourcing-run-routes")).toBeLessThan(
        steps.indexOf("execute-fenced-sourcing-search-0"),
      );
      expect(steps.indexOf("execute-fenced-sourcing-search-0")).toBeLessThan(
        steps.indexOf("execute-fenced-sourcing-search-r1-0"),
      );
      expect(JSON.stringify(result.result)).not.toMatch(
        /Synthetic Company|900000|private-company-request/u,
      );
    });

    it("counts a resolved cohort's narrowed person pool and gives an empty pool's share to the other route", async () => {
      const probe = await buildStrategyPoolProbeRequest({
        compilerId: "strategy-crustdata-compiler-v3",
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
        wireFilter: cohortPersonFilters as never,
      });
      // The database builds the cohort-only request from the frozen cohort
      // condition alone; the worker only re-derives its identity.
      const cohortOnly = await buildStrategyPoolProbeRequest({
        compilerId: "strategy-crustdata-compiler-v3",
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
        wireFilter: {
          conditions: [cohortPersonFilters.conditions[1]],
          op: "and",
        } as never,
      });
      const cohortStore = {
        ...resolvedCohortStore(6),
        admitCompanyCohortPersonProbe: vi.fn(
          async (input: {
            claimToken: string;
            routeOrdinal: number;
            scope: "narrowed" | "cohort_only";
          }) => ({
            attemptId: testUuid(input.scope === "narrowed" ? 30 : 32),
            claimToken: input.claimToken,
            compilerId: "strategy-crustdata-compiler-v3" as const,
            mappingContractId:
              "crust-person-search-2025-11-01.strategy-filters-v3" as const,
            outcome: "admitted" as const,
            probeId: testUuid(input.scope === "narrowed" ? 31 : 33),
            request:
              input.scope === "narrowed" ? probe.request : cohortOnly.request,
            requestHash:
              input.scope === "narrowed"
                ? probe.requestHash
                : cohortOnly.requestHash,
            routeOrdinal: input.routeOrdinal,
            schemaVersion: 1 as const,
          }),
        ),
        settleStrategyPoolProbe: vi.fn(
          async (input: { observation: { totalCount: number | null } }) => ({
            observedAt: "2099-01-01T00:00:00.000Z",
            outcome: "recorded" as const,
            status: "succeeded" as const,
            totalCount: input.observation.totalCount,
          }),
        ),
        allocateSourcingRunRoutes: vi.fn(async () =>
          allocated([
            [60, 100, "received_share", null],
            [40, 0, "released_empty_pool", 0],
          ]),
        ),
      };
      const personPoolProbe = {
        probe: vi.fn(async (request: unknown) => ({
          creditsUsedMilli: 30,
          providerDispatched: true,
          providerErrorCode: null,
          providerOutcome: "accepted" as const,
          providerRequestId: "private-probe-request-never-crosses",
          retryAfterMs: null,
          totalCount: request === cohortOnly.request ? 57 : 0,
          usageOutcome: "known" as const,
        })),
      };
      const executionStore = routedStore({
        loadSourcingSearchReceipt: vi.fn(async () => ({
          ingestedCount: 0,
          nextOrdinal: 0,
          outcome: "ready" as const,
          quarantinedCount: 0,
          returnedCount: 100,
        })),
        ingestSourcingSearchReceiptChunk: vi.fn(async () => ({
          ingestedCount: 100,
          nextOrdinal: 100,
          outcome: "completed" as const,
          quarantinedCount: 0,
          returnedCount: 100,
        })),
        finishSourcingRunRouteRetrieval: vi.fn(async () => ({
          completedRouteCount: 1,
          failedRouteCount: 0,
          outcome: "evaluating" as const,
        })),
      });
      const professionalSearch = provider();
      const result = await new InngestTestEngine({
        function: cohortWorkflow(executionStore, professionalSearch, {
          personPoolProbe,
          provider: cohortProvider(6),
          store: cohortStore,
        }),
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({
        failedRouteCount: 0,
        outcome: "completed",
        releasedRouteCount: 1,
        returnedCount: 100,
        routeCount: 2,
      });
      // The narrowed count, then the cohort condition alone that splits why it
      // was empty; each is its own fenced count settled against its own fence.
      expect(personPoolProbe.probe).toHaveBeenCalledTimes(2);
      expect(personPoolProbe.probe).toHaveBeenNthCalledWith(1, probe.request);
      expect(personPoolProbe.probe).toHaveBeenNthCalledWith(
        2,
        cohortOnly.request,
      );
      expect(
        vi
          .mocked(cohortStore.admitCompanyCohortPersonProbe)
          .mock.calls.map(([input]) => [input.routeOrdinal, input.scope]),
      ).toEqual([
        [1, "narrowed"],
        [1, "cohort_only"],
      ]);
      expect(cohortStore.settleStrategyPoolProbe).toHaveBeenCalledTimes(2);
      expect(professionalSearch.search).toHaveBeenCalledOnce();
      expect(
        vi
          .mocked(executionStore.reserveSourcingSearchAttempt)
          .mock.calls.map(([command]) => command.routeOrdinal),
      ).toEqual([0]);
      const steps = vi
        .mocked(result.ctx.step.run)
        .mock.calls.map(([id]) => String(id));
      expect(steps.indexOf("resolve-company-cohort-r1")).toBeLessThan(
        steps.indexOf("probe-company-cohort-person-pool-r1"),
      );
      expect(steps.indexOf("probe-company-cohort-person-pool-r1")).toBeLessThan(
        steps.indexOf("probe-company-cohort-only-person-pool-r1"),
      );
      expect(
        steps.indexOf("probe-company-cohort-only-person-pool-r1"),
      ).toBeLessThan(steps.indexOf("allocate-sourcing-run-routes"));
      expect(steps.indexOf("allocate-sourcing-run-routes")).toBeLessThan(
        steps.indexOf("execute-fenced-sourcing-search-0"),
      );
      expect(JSON.stringify(result.result)).not.toMatch(
        /private-probe-request|900000|Synthetic Company/u,
      );
    });

    it("waits out the shared Search permit before counting a cohort's person pool", async () => {
      const cohortStore = {
        ...resolvedCohortStore(2),
        admitCompanyCohortPersonProbe: vi
          .fn()
          .mockResolvedValueOnce({
            outcome: "wait" as const,
            retryAfterMs: 2_000,
            schemaVersion: 1 as const,
          })
          .mockResolvedValue({
            outcome: "measured" as const,
            schemaVersion: 1 as const,
            totalCount: 900,
          }),
      };
      const personPoolProbe = { probe: vi.fn() };
      const executionStore = routedStore({});
      const result = await new InngestTestEngine({
        function: cohortWorkflow(executionStore, provider(), {
          personPoolProbe,
          provider: cohortProvider(2),
          store: cohortStore,
        }),
        steps: [
          {
            handler: () => undefined,
            id: "wait-for-company-cohort-person-pool-r1-0",
          },
        ],
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      // The wait, the settled narrowed count, then the cause admission, which
      // answers from the database without a provider call.
      expect(cohortStore.admitCompanyCohortPersonProbe).toHaveBeenCalledTimes(
        3,
      );
      expect(
        vi
          .mocked(cohortStore.admitCompanyCohortPersonProbe)
          .mock.calls.at(-1)?.[0],
      ).toMatchObject({ routeOrdinal: 1, scope: "cohort_only" });
      expect(personPoolProbe.probe).not.toHaveBeenCalled();
      expect(
        vi.mocked(result.ctx.step.sleep).mock.calls.map(([id]) => String(id)),
      ).toContain("wait-for-company-cohort-person-pool-r1-0");
      expect(cohortStore.allocateSourcingRunRoutes).toHaveBeenCalledOnce();
      expect(result.result).toMatchObject({
        failedRouteCount: 0,
        outcome: "completed",
        routeCount: 2,
      });
    });

    it("releases an empty cohort's share without a person Search or a route failure", async () => {
      const cohortStore = {
        ...resolvedCohortStore(0),
        admitCompanyCohortCall: vi.fn(async () => ({
          attemptId: testUuid(20),
          claimToken: testUuid(21),
          leaseExpiresAt: "2099-01-01T00:02:00.000Z",
          maxCreditsMilli: 60,
          outcome: "calling" as const,
          request: companyCohortRequest,
          requestHash: await requestHash(),
          routeOrdinal: 1,
          schemaVersion: 1 as const,
        })),
        settleCompanyCohortCall: vi.fn(async () => ({
          attemptState: "succeeded" as const,
          cohortOutcome: "empty" as const,
          companyCount: 0,
          outcome: "settled" as const,
          schemaVersion: 1 as const,
        })),
        allocateSourcingRunRoutes: vi.fn(async () =>
          allocated([
            [60, 100, "received_share", null],
            [40, 0, "released_empty_cohort", null],
          ]),
        ),
      };
      const executionStore = routedStore({
        finishSourcingRunRouteRetrieval: vi.fn(async () => ({
          completedRouteCount: 1,
          failedRouteCount: 0,
          outcome: "evaluating" as const,
        })),
      });
      const professionalSearch = provider();
      const personPoolProbe = { probe: vi.fn() };
      const result = await new InngestTestEngine({
        function: cohortWorkflow(executionStore, professionalSearch, {
          personPoolProbe,
          provider: cohortProvider(0),
          store: cohortStore,
        }),
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({
        failedRouteCount: 0,
        outcome: "completed",
        releasedRouteCount: 1,
        returnedCount: 60,
        routeCount: 2,
      });
      expect(cohortStore.admitCompanyCohortPersonProbe).not.toHaveBeenCalled();
      expect(personPoolProbe.probe).not.toHaveBeenCalled();
      expect(professionalSearch.search).toHaveBeenCalledOnce();
      expect(
        vi
          .mocked(executionStore.reserveSourcingSearchAttempt)
          .mock.calls.map(([command]) => command.routeOrdinal),
      ).toEqual([0]);
      expect(
        executionStore.finishSourcingRunRouteRetrieval,
      ).toHaveBeenCalledOnce();
    });

    it("refuses the route without a provider call when the gate is off", async () => {
      const executionStore = routedStore({});
      const professionalSearch = provider();
      const result = await new InngestTestEngine({
        function: cohortWorkflow(executionStore, professionalSearch, null),
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      expect(executionStore.refuseCompanyCohortRoute).toHaveBeenCalledWith({
        correlationId: event.data.correlationId,
        expectedGeneration: 1,
        refusalCode: "capability_disabled",
        routeOrdinal: 1,
        sourcingRunId: event.data.recordId,
      });
      expect(executionStore.admitCompanyCohortCall).not.toHaveBeenCalled();
      expect(professionalSearch.search).toHaveBeenCalledOnce();
      expect(result.result).toMatchObject({ failedRouteCount: 1 });
    });

    it("reconciles when the only route's cohort refuses", async () => {
      const executionStore = store({
        loadSourcingRunRoutePlan: vi.fn(async () => ({
          cohortRouteOrdinals: [0],
          outcome: "ready" as const,
          routeCount: 1,
        })),
        reconcileSourcingRun: vi.fn(async () => ({
          completionRevision: 1,
          countsChecksum: null,
          outcome: "reconciled" as const,
          status: "partially_completed" as const,
        })),
      });
      const professionalSearch = provider();
      const result = await new InngestTestEngine({
        function: cohortWorkflow(executionStore, professionalSearch, {
          personPoolProbe: null,
          provider: cohortProvider(1),
          store: {
            admitCompanyCohortCall: vi.fn(async () => ({
              outcome: "capability_unavailable" as const,
              schemaVersion: 1 as const,
            })),
            settleCompanyCohortCall: vi.fn(),
            refuseCompanyCohortRoute: vi.fn(),
            admitCompanyCohortPersonProbe: vi.fn(),
            settleStrategyPoolProbe: vi.fn(),
            allocateSourcingRunRoutes: vi.fn(),
          },
        }),
      }).execute({ events: [event] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        outcome: "refused",
        runId: event.data.recordId,
        runState: "partially_completed",
      });
      expect(executionStore.refuseCompanyCohortRoute).toHaveBeenCalledWith(
        expect.objectContaining({ refusalCode: "capability_unavailable" }),
      );
      expect(professionalSearch.search).not.toHaveBeenCalled();
      expect(executionStore.surfaceSourcingRunResults).not.toHaveBeenCalled();
    });
  });

  it("computes signals only after employer facts and the retrieval probe settle", async () => {
    const executionStore = store();
    const employerFactsStore = {
      admitEmployerFactCall: vi.fn(),
      registerEmployerFactRequests: vi.fn(async () => ({
        outcome: "inactive" as const,
        schemaVersion: 1 as const,
      })),
      settleEmployerFactCall: vi.fn(),
    };
    const signalProbeStore = {
      admitSourcingSignalProbeCall: vi.fn(),
      registerSourcingSignalProbes: vi.fn(async () => ({
        outcome: "inactive" as const,
        schemaVersion: 1 as const,
      })),
      settleSourcingSignalProbeCall: vi.fn(),
    };
    const result = await new InngestTestEngine({
      function: createExecuteSourcingRun(
        new Inngest({ id: "sourcing-run-test", isDev: true }),
        executionStore,
        provider(),
        { now: () => new Date("2099-01-01T00:00:00.000Z") },
        { provider: unavailableEmployerFacts, store: employerFactsStore },
        { provider: unavailableSourcingSignalProbe, store: signalProbeStore },
      ),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    const stepIds = vi
      .mocked(result.ctx.step.run)
      .mock.calls.map(([id]) => (typeof id === "string" ? id : id.id));
    const positions = [
      "reconcile-sourcing-run-after-fanout",
      "register-employer-fact-requests",
      "register-sourcing-signal-probes",
      "compute-candidate-signals-0",
      "request-sourcing-run-enrichment",
    ].map((id) => stepIds.indexOf(id));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((left, right) => left - right)).toEqual(
      positions,
    );
    expect(executionStore.loadCandidateSignalInputs).toHaveBeenCalledWith(
      expect.objectContaining({ includeEmployerFacts: true }),
    );
    expect(executionStore.requestSourcingRunEnrichment).toHaveBeenCalledWith({
      correlationId: event.data.correlationId,
      sourcingRunId: event.data.recordId,
    });
    expect(result.result).toMatchObject({
      candidateSignals: { outcome: "completed" },
      employerFacts: { outcome: "inactive" },
      signalProbes: { outcome: "inactive" },
    });
  });

  it("leaves signals and the enrichment request to recovery while employer facts are pending", async () => {
    const executionStore = store({
      loadCandidateSignalInputs: vi.fn(async () => ({
        outcome: "employer_facts_pending" as const,
        schemaVersion: 1 as const,
      })),
    });
    // Admission refuses without closing the requests, so they stay pending.
    const employerFactsStore = {
      admitEmployerFactCall: vi.fn(async () => ({
        outcome: "capability_unavailable" as const,
        schemaVersion: 1 as const,
      })),
      registerEmployerFactRequests: vi.fn(async () => ({
        counts: {
          cachedCount: 0,
          employerCount: 3,
          enrichLoadedCount: 0,
          enrichRequestedCount: 0,
          factsLoadedCount: 0,
          failedCount: 0,
          notFoundCount: 0,
          pendingCount: 3,
          skippedBudgetCount: 0,
        },
        outcome: "registered" as const,
        schemaVersion: 1 as const,
      })),
      settleEmployerFactCall: vi.fn(),
    };
    const result = await new InngestTestEngine({
      function: createExecuteSourcingRun(
        new Inngest({ id: "sourcing-run-test", isDev: true }),
        executionStore,
        provider(),
        { now: () => new Date("2099-01-01T00:00:00.000Z") },
        { provider: unavailableEmployerFacts, store: employerFactsStore },
      ),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    const stepIds = vi
      .mocked(result.ctx.step.run)
      .mock.calls.map(([id]) => (typeof id === "string" ? id : id.id));
    expect(stepIds).toContain("compute-candidate-signals-0");
    expect(stepIds).not.toContain("request-sourcing-run-enrichment");
    expect(employerFactsStore.admitEmployerFactCall).toHaveBeenCalledTimes(1);
    expect(
      executionStore.settleCandidateSignalEvaluations,
    ).not.toHaveBeenCalled();
    expect(executionStore.requestSourcingRunEnrichment).not.toHaveBeenCalled();
    expect(result.result).toMatchObject({
      candidateSignals: { outcome: "employer_facts_pending" },
      employerFacts: { outcome: "capability_unavailable" },
    });
  });

  it("fans a 300-result batch out in six persisted pages of at most fifty", async () => {
    const targets = Array.from({ length: 300 }, (_, index) => ({
      correlationId: event.data.correlationId,
      deliveryOrdinal: 0,
      generation: 1,
      roleId: event.data.roleId,
      sourcingRunId: event.data.recordId,
      workItemId: testUuid(100 + index),
    }));
    let page = 0;
    const executionStore = store({
      loadSourcingEvaluationDeliveryPage: vi.fn(async () => {
        const deliveries = targets.slice(page * 50, page * 50 + 50);
        page += 1;
        return {
          completionRevision: 1,
          deliveries,
          nextWorkItemId:
            page < 6 ? (deliveries.at(-1)?.workItemId ?? null) : null,
          outcome: "ready" as const,
        };
      }),
    });
    const sendEvent = vi.fn(async () => undefined);
    const steps = {
      run: vi.fn(async (_id: string, operation: () => Promise<unknown>) =>
        operation(),
      ),
      sendEvent,
    };

    await expect(
      fanOutPersistedSourcingEvaluations(executionStore, steps, {
        completionRevision: 1,
        correlationId: event.data.correlationId,
        roleId: event.data.roleId,
        sourcingRunId: event.data.recordId,
      }),
    ).resolves.toMatchObject({
      counts: { acknowledged: 300, unavailable: 0 },
      deliveredCount: 300,
      outcome: "completed",
    });
    expect(
      executionStore.loadSourcingEvaluationDeliveryPage,
    ).toHaveBeenCalledTimes(6);
    expect(sendEvent).toHaveBeenCalledTimes(300);
    expect(
      vi
        .mocked(executionStore.loadSourcingEvaluationDeliveryPage)
        .mock.calls.every(([command]) => command.maximumRows === 50),
    ).toBe(true);
  });

  it("keeps malformed failure payloads content-free", () => {
    const privateSentinel = "private-profile-value-must-not-persist";

    expect(
      unavailableSourcingExecutionFailure({ profile: privateSentinel }),
    ).toEqual({ outcome: "executor_unavailable", runId: null });
    expect(
      JSON.stringify(
        unavailableSourcingExecutionFailure({ profile: privateSentinel }),
      ),
    ).not.toContain(privateSentinel);
  });
});
