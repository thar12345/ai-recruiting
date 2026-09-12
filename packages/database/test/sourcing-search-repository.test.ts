import { describe, expect, it, vi } from "vitest";

import {
  createSourcingSearchRepository,
  type SourcingSearchQueryExecutor,
} from "../src/sourcing-search-repository.js";

const ids = Object.freeze({
  attempt: "00000000-0000-4000-8000-000000000201",
  authorization: "00000000-0000-4000-8000-000000000202",
  auth: "00000000-0000-4000-8000-000000000203",
  claim: "00000000-0000-4000-8000-000000000204",
  company: "00000000-0000-4000-8000-000000000205",
  correlation: "00000000-0000-4000-8000-000000000206",
  idempotency: "00000000-0000-4000-8000-000000000207",
  job: "00000000-0000-4000-8000-000000000208",
  member: "00000000-0000-4000-8000-000000000209",
  outbox: "00000000-0000-4000-8000-000000000210",
  permit: "00000000-0000-4000-8000-000000000211",
  role: "00000000-0000-4000-8000-000000000212",
  run: "00000000-0000-4000-8000-000000000213",
});

function executor(value: Record<string, unknown>) {
  return vi
    .fn<SourcingSearchQueryExecutor>()
    .mockResolvedValue([{ result: { schemaVersion: 1, ...value } }]);
}

describe("Sourcing Search repository", () => {
  it("registers the workflow against the completion-aware contract", async () => {
    const execute = executor({
      completionRevision: 1,
      generation: 1,
      outcome: "registered",
    });
    await expect(
      createSourcingSearchRepository(execute).registerSourcingRunWorkflow({
        correlationId: ids.correlation,
        expectedCompanyId: ids.company,
        expectedRoleId: ids.role,
        outboxEventId: ids.outbox,
        sourcingRunId: ids.run,
        workflowRunId: "synthetic-workflow-run",
      }),
    ).resolves.toEqual({
      completionRevision: 1,
      generation: 1,
      outcome: "registered",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.register_sourcing_run_workflow_v2",
    );
  });

  it("maps a fenced reservation without weakening its exact identity", async () => {
    const execute = executor({
      attemptNumber: 1,
      fence: {
        attemptId: ids.attempt,
        claimToken: ids.claim,
        expectedGeneration: 1,
        jobRunId: ids.job,
        permitId: ids.permit,
        runId: ids.run,
      },
      leaseExpiresAt: "2026-09-08T23:59:00.000Z",
      maxCreditsMilli: 3_000,
      outcome: "reserved",
      request: { fields: [], filters: {}, limit: 100, sorts: [] },
      requestHash: "a".repeat(64),
    });
    await expect(
      createSourcingSearchRepository(execute).reserveSourcingSearchAttempt({
        correlationId: ids.correlation,
        expectedGeneration: 1,
        routeOrdinal: 2,
        sourcingRunId: ids.run,
      }),
    ).resolves.toMatchObject({
      attemptNumber: 1,
      fence: { attemptId: ids.attempt, routeOrdinal: 2, runId: ids.run },
      outcome: "reserved",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.reserve_sourcing_search_attempt",
    );
    expect(execute.mock.calls[0]?.[3]).toBe(2);
  });

  it("serializes normalized settlement and maps only bounded counts", async () => {
    const execute = executor({
      acceptedCount: 1,
      outcome: "receipt_stored",
      quarantinedCount: 1,
    });
    const repository = createSourcingSearchRepository(execute);
    await expect(
      repository.settleSourcingSearchAttempt({
        correlationId: ids.correlation,
        fence: {
          attemptId: ids.attempt,
          claimToken: ids.claim,
          expectedGeneration: 1,
          jobRunId: ids.job,
          permitId: ids.permit,
          routeOrdinal: 1,
          runId: ids.run,
        },
        result: {
          dispatched: true,
          errorCode: "provider_response_malformed",
          metadata: {
            creditsUsedMilli: 1_750,
            privateRequestId: "private-malformed-request",
            rateRemaining: null,
            retryAfterMs: null,
          },
          outcome: "failed",
        },
      }),
    ).resolves.toEqual({
      acceptedCount: 1,
      outcome: "receipt_stored",
      quarantinedCount: 1,
    });
    expect(execute.mock.calls[0]?.[5]).toBe(1);
    expect(execute.mock.calls[0]?.[9]).toContain('"creditsUsedMilli":1750');
    expect(execute.mock.calls[0]?.[9]).toContain(
      '"privateRequestId":"private-malformed-request"',
    );
  });

  it("returns immutable server-priced replacement authorization evidence", async () => {
    const execute = executor({
      authorizationId: ids.authorization,
      maximumCreditsMilli: 3_000,
      outcome: "authorized",
      sourcingRunId: ids.run,
    });
    await expect(
      createSourcingSearchRepository(
        execute,
      ).authorizeSourcingSearchReplacement({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        correlationId: ids.correlation,
        expectedGeneration: 1,
        idempotencyKey: ids.idempotency,
        predecessorAttemptId: ids.attempt,
        reason: "Provider settlement remained ambiguous.",
        sourcingRunId: ids.run,
      }),
    ).resolves.toEqual({
      authorizationId: ids.authorization,
      maximumCreditsMilli: 3_000,
      outcome: "authorized",
      sourcingRunId: ids.run,
    });
  });

  it("maps content-free receipt progress and rejects inconsistent counts", async () => {
    const good = executor({
      ingestedCount: 35,
      nextOrdinal: 40,
      outcome: "ready",
      quarantinedCount: 5,
      returnedCount: 100,
    });
    await expect(
      createSourcingSearchRepository(good).loadSourcingSearchReceipt({
        correlationId: ids.correlation,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: ids.run,
      }),
    ).resolves.toEqual({
      ingestedCount: 35,
      nextOrdinal: 40,
      outcome: "ready",
      quarantinedCount: 5,
      returnedCount: 100,
    });

    const bad = executor({
      ingestedCount: 35,
      nextOrdinal: 39,
      outcome: "completed",
      quarantinedCount: 5,
      returnedCount: 40,
    });
    await expect(
      createSourcingSearchRepository(bad).loadSourcingSearchReceipt({
        correlationId: ids.correlation,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: ids.run,
      }),
    ).rejects.toThrow("Invalid Sourcing Search progress result");
  });

  it("enforces the database chunk bound through the exact SQL call", async () => {
    const execute = executor({
      ingestedCount: 45,
      nextOrdinal: 50,
      outcome: "advanced",
      quarantinedCount: 5,
      returnedCount: 100,
    });
    await createSourcingSearchRepository(
      execute,
    ).ingestSourcingSearchReceiptChunk({
      correlationId: ids.correlation,
      expectedGeneration: 1,
      maximumRows: 50,
      routeOrdinal: 3,
      sourcingRunId: ids.run,
    });
    expect(execute.mock.calls[0]?.[3]).toBe(3);
    expect(execute.mock.calls[0]?.[4]).toBe(50);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.ingest_sourcing_search_receipt_chunk",
    );
  });

  it("reads a bounded route plan and refuses an impossible route count", async () => {
    const command = {
      correlationId: ids.correlation,
      expectedGeneration: 1,
      sourcingRunId: ids.run,
    };
    await expect(
      createSourcingSearchRepository(
        executor({ cohortRouteOrdinals: [2], outcome: "ready", routeCount: 3 }),
      ).loadSourcingRunRoutePlan(command),
    ).resolves.toEqual({
      cohortRouteOrdinals: [2],
      outcome: "ready",
      routeCount: 3,
    });
    for (const cohortRouteOrdinals of [[3], [1, 1], [2, 1], undefined]) {
      await expect(
        createSourcingSearchRepository(
          executor({ cohortRouteOrdinals, outcome: "ready", routeCount: 3 }),
        ).loadSourcingRunRoutePlan(command),
      ).rejects.toThrow("Invalid Sourcing Run route plan");
    }
    await expect(
      createSourcingSearchRepository(
        executor({ cohortRouteOrdinals: [], outcome: "ready", routeCount: 5 }),
      ).loadSourcingRunRoutePlan(command),
    ).rejects.toThrow("Invalid Sourcing Run route plan");
    await expect(
      createSourcingSearchRepository(
        executor({ outcome: "stale" }),
      ).loadSourcingRunRoutePlan(command),
    ).resolves.toEqual({ outcome: "stale" });
  });

  it("finishes route retrieval with closed outcomes only", async () => {
    const command = {
      correlationId: ids.correlation,
      expectedGeneration: 1,
      sourcingRunId: ids.run,
    };
    const execute = executor({
      completedRouteCount: 2,
      failedRouteCount: 1,
      outcome: "evaluating",
    });
    await expect(
      createSourcingSearchRepository(execute).finishSourcingRunRouteRetrieval(
        command,
      ),
    ).resolves.toEqual({
      completedRouteCount: 2,
      failedRouteCount: 1,
      outcome: "evaluating",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.finish_sourcing_run_route_retrieval",
    );
    await expect(
      createSourcingSearchRepository(
        executor({ outcome: "surprise" }),
      ).finishSourcingRunRouteRetrieval(command),
    ).rejects.toThrow("Invalid Sourcing Search database outcome");
  });
});
