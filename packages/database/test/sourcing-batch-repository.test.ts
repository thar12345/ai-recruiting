import { describe, expect, it, vi } from "vitest";

import {
  createSourcingBatchRepository,
  type SourcingBatchQueryExecutor,
} from "../src/sourcing-batch-repository.js";

const ids = {
  auth: "58000000-0000-4000-8000-000000000001",
  member: "58000000-0000-4000-8000-000000000002",
  role: "58000000-0000-4000-8000-000000000003",
  run: "58000000-0000-4000-8000-000000000004",
  work: "58000000-0000-4000-8000-000000000005",
  correlation: "58000000-0000-4000-8000-000000000006",
  request: "58000000-0000-4000-8000-000000000007",
} as const;

const counts = {
  distinctResults: 3,
  eligible: 2,
  exclusions: {
    duplicate: 1,
    identityConflict: 0,
    recentContact: 0,
    suppressed: 0,
    total: 1,
  },
  limitedEvidence: 1,
  manualReview: 0,
  newlySurfaced: 2,
  quarantined: 0,
  qualified: 1,
  returned: 3,
  scoring: {
    cancelled: 0,
    deadLettered: 0,
    failed: 1,
    pending: 0,
    processing: 0,
    succeeded: 1,
  },
  tier1: 1,
  tier2: 0,
  tier3: 0,
};

function executor(result: unknown) {
  return vi
    .fn<SourcingBatchQueryExecutor>()
    .mockResolvedValue([{ result: { schemaVersion: 1, ...result } }]);
}

describe("Sourcing batch repository", () => {
  it("maps the bounded delivery page and preserves the exact SQL argument order", async () => {
    const execute = executor({
      completionRevision: 1,
      deliveries: [
        {
          correlationId: ids.correlation,
          deliveryOrdinal: 0,
          generation: 1,
          roleId: ids.role,
          sourcingRunId: ids.run,
          workItemId: ids.work,
        },
      ],
      nextWorkItemId: null,
      outcome: "ready",
    });
    await expect(
      createSourcingBatchRepository(execute).loadSourcingEvaluationDeliveryPage(
        {
          afterWorkItemId: null,
          correlationId: ids.correlation,
          expectedCompletionRevision: 1,
          maximumRows: 50,
          sourcingRunId: ids.run,
        },
      ),
    ).resolves.toMatchObject({ outcome: "ready", completionRevision: 1 });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_sourcing_evaluation_delivery_page",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.run,
      1,
      null,
      50,
      ids.correlation,
    ]);
  });

  it("keeps Search milli-credits distinct from scoring milli-USD in progress", async () => {
    const execute = executor({
      outcome: "available",
      progress: {
        completionRevision: 1,
        counts,
        countsProvisional: false,
        costs: {
          scoring: {
            authorizedMilliUsd: 352,
            measuredMilliUsd: 11,
            reservedMilliUsd: 352,
            unknownMaximumMilliUsd: 176,
          },
          search: {
            authorizedMilliCredits: 3000,
            measuredMilliCredits: 2999,
            unknownMaximumMilliCredits: 3000,
          },
        },
        currentReviewable: {
          qualified: 1,
          reviewable: 1,
          suppressedSinceCompletion: 0,
        },
        expansionTrigger: "unavailable",
        generation: 1,
        historicalCompletion: {
          completedAt: "2026-09-09T12:00:00.000Z",
          completionRevision: 1,
          counts,
          countsChecksum: "a".repeat(64),
          kind: "completed",
        },
        progressChecksum: "b".repeat(64),
        roleId: ids.role,
        sourcingRunId: ids.run,
        status: "completed",
      },
    });
    const result = await createSourcingBatchRepository(
      execute,
    ).loadSourcingRunProgress({
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      roleId: ids.role,
      sourcingRunId: ids.run,
    });
    expect(result).toMatchObject({
      outcome: "available",
      progress: {
        costs: {
          scoring: { authorizedMilliUsd: 352 },
          search: { authorizedMilliCredits: 3000 },
        },
      },
    });
  });

  it("maps exact retry authorization and refuses a malformed database UUID", async () => {
    const command = {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      correlationId: ids.correlation,
      expectedCompletionRevision: 1,
      expectedGeneration: 1,
      expectedProgressChecksum: "b".repeat(64),
      expectedQuoteChecksum: "c".repeat(64),
      idempotencyKey: ids.request,
      reason: "Retry missing evaluations.",
      roleId: ids.role,
      sourcingRunId: ids.run,
    } as const;
    await expect(
      createSourcingBatchRepository(
        executor({
          additionalScoringMilliUsd: 176,
          additionalSearchMilliCredits: 0,
          evaluationReplacementCount: 1,
          generation: 1,
          outcome: "authorized",
          searchReplacementAuthorized: false,
          sourcingRunId: ids.run,
        }),
      ).retrySourcingRunMissing(command),
    ).resolves.toMatchObject({ outcome: "authorized" });
    await expect(
      createSourcingBatchRepository(
        executor({
          additionalScoringMilliUsd: 176,
          additionalSearchMilliCredits: 0,
          evaluationReplacementCount: 1,
          generation: 1,
          outcome: "authorized",
          searchReplacementAuthorized: false,
          sourcingRunId: "not-a-uuid",
        }),
      ).retrySourcingRunMissing(command),
    ).rejects.toThrow("Invalid Sourcing retry authorization");
  });

  it("maps bounded recovery without exposing receipt or profile content", async () => {
    const execute = executor({
      deliveryReservations: [],
      receiptRuns: [
        {
          correlationId: ids.correlation,
          generation: 1,
          routeOrdinals: [1],
          sourcingRunId: ids.run,
        },
      ],
      runsExamined: 1,
      workItemsExamined: 0,
    });
    await expect(
      createSourcingBatchRepository(execute).recoverSourcingWork({
        correlationId: ids.correlation,
        runLimit: 10,
        workItemLimit: 20,
      }),
    ).resolves.toEqual({
      deliveryReservations: [],
      receiptRuns: [
        {
          correlationId: ids.correlation,
          generation: 1,
          routeOrdinals: [1],
          sourcingRunId: ids.run,
        },
      ],
      runsExamined: 1,
      workItemsExamined: 0,
    });
  });
});
