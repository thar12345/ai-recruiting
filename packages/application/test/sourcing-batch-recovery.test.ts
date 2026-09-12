import { describe, expect, it, vi } from "vitest";

import {
  cancelSourcingRun,
  closeSourcingRunWithFailures,
  loadSourcingRunRetryQuote,
  parseLoadSourcingEvaluationDeliveryPageResult,
  parseRecoverSourcingWorkResult,
  parseSourcingEvaluationDeliveryTarget,
  retrySourcingRunMissing,
  sourcingEvaluationDeliveryId,
  type SourcingEvaluationDeliveryTarget,
  type SourcingRunControlStore,
  type SourcingRunRetryQuoteStore,
} from "../src/index.ts";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000001",
  correlation: "00000000-0000-4000-8000-000000000002",
  member: "00000000-0000-4000-8000-000000000003",
  role: "00000000-0000-4000-8000-000000000004",
  run: "00000000-0000-4000-8000-000000000005",
  work: "00000000-0000-4000-8000-000000000006",
  idempotency: "00000000-0000-4000-8000-000000000007",
});

const target: SourcingEvaluationDeliveryTarget = Object.freeze({
  correlationId: ids.correlation,
  deliveryOrdinal: 0,
  generation: 1,
  roleId: ids.role,
  sourcingRunId: ids.run,
  workItemId: ids.work,
});

describe("sourcing evaluation delivery and recovery contracts", () => {
  it("accepts only an exact identifiers-only target with stable identity", () => {
    expect(parseSourcingEvaluationDeliveryTarget(target)).toEqual(target);
    expect(sourcingEvaluationDeliveryId(target)).toBe(
      `sourcing-evaluation:${ids.work}:1:0`,
    );
    expect(
      parseSourcingEvaluationDeliveryTarget({
        ...target,
        profile: { email: "private@example.test" },
      }),
    ).toBeNull();
  });

  it("rejects duplicate or oversized delivery pages", () => {
    expect(
      parseLoadSourcingEvaluationDeliveryPageResult({
        completionRevision: 1,
        deliveries: [target, target],
        nextWorkItemId: null,
        outcome: "ready",
      }),
    ).toBeNull();
    expect(
      parseLoadSourcingEvaluationDeliveryPageResult({
        completionRevision: 0,
        deliveries: [],
        nextWorkItemId: null,
        outcome: "ready",
      }),
    ).toBeNull();
  });

  it("parses only bounded recovery inventory without private content", () => {
    expect(
      parseRecoverSourcingWorkResult({
        deliveryReservations: [target],
        receiptRuns: [
          {
            correlationId: ids.correlation,
            generation: 1,
            routeOrdinals: [0, 2],
            sourcingRunId: ids.run,
          },
        ],
        runsExamined: 1,
        workItemsExamined: 1,
      }),
    ).not.toBeNull();
    for (const routeOrdinals of [[2, 0], [0, 0], [4], [0, 1, 2, 3, 3]]) {
      expect(
        parseRecoverSourcingWorkResult({
          deliveryReservations: [],
          receiptRuns: [
            {
              correlationId: ids.correlation,
              generation: 1,
              routeOrdinals,
              sourcingRunId: ids.run,
            },
          ],
          runsExamined: 1,
          workItemsExamined: 0,
        }),
      ).toBeNull();
    }
    expect(
      parseRecoverSourcingWorkResult({
        deliveryReservations: [],
        profile: "private sentinel",
        receiptRuns: [],
        runsExamined: 0,
        workItemsExamined: 0,
      }),
    ).toBeNull();
  });
});

describe("sourcing Run recovery controls", () => {
  const base = Object.freeze({
    actorAuthUserId: ids.auth,
    actorMemberId: ids.member,
    correlationId: ids.correlation,
    expectedCompletionRevision: 1,
    expectedGeneration: 1,
    expectedProgressChecksum: "a".repeat(64),
    idempotencyKey: ids.idempotency,
    reason: "  Retry\n only missing work  ",
    roleId: ids.role,
    sourcingRunId: ids.run,
  });

  it("requests a server-priced quote with no client-supplied budget", async () => {
    const load = vi
      .fn<SourcingRunRetryQuoteStore["loadSourcingRunRetryQuote"]>()
      .mockResolvedValue({
        outcome: "available",
        quote: {
          additionalScoringMilliUsd: 352,
          additionalSearchMilliCredits: 0,
          evaluationReplacementCount: 2,
          expectedCompletionRevision: 1,
          expectedGeneration: 1,
          progressChecksum: "a".repeat(64),
          quoteChecksum: "b".repeat(64),
          retainedUnknownScoringMilliUsd: 176,
          retainedUnknownSearchMilliCredits: 0,
          searchReplacementRequired: false,
          sourcingRunId: ids.run,
        },
      });
    await expect(
      loadSourcingRunRetryQuote(
        { loadSourcingRunRetryQuote: load },
        {
          actorAuthUserId: ids.auth,
          actorMemberId: ids.member,
          expectedCompletionRevision: 1,
          expectedGeneration: 1,
          expectedProgressChecksum: "a".repeat(64),
          roleId: ids.role,
          sourcingRunId: ids.run,
        },
      ),
    ).resolves.toMatchObject({ outcome: "available" });
    expect(load.mock.calls[0]?.[0]).not.toHaveProperty("maximumCredits");
  });

  it("normalizes the reason and pins retry to exact quote and progress", async () => {
    const retry = vi
      .fn<SourcingRunControlStore["retrySourcingRunMissing"]>()
      .mockResolvedValue({
        additionalScoringMilliUsd: 352,
        additionalSearchMilliCredits: 0,
        evaluationReplacementCount: 2,
        generation: 2,
        outcome: "authorized",
        searchReplacementAuthorized: false,
        sourcingRunId: ids.run,
      });
    await expect(
      retrySourcingRunMissing(
        { retrySourcingRunMissing: retry },
        { ...base, expectedQuoteChecksum: "b".repeat(64) },
      ),
    ).resolves.toMatchObject({ outcome: "authorized" });
    expect(retry.mock.calls[0]?.[0]).toMatchObject({
      expectedCompletionRevision: 1,
      expectedGeneration: 1,
      expectedProgressChecksum: "a".repeat(64),
      expectedQuoteChecksum: "b".repeat(64),
      reason: "Retry only missing work",
    });
  });

  it("refuses an unpinned cancellation before calling the store", async () => {
    const cancel = vi.fn<SourcingRunControlStore["cancelSourcingRun"]>();
    await expect(
      cancelSourcingRun(
        { cancelSourcingRun: cancel },
        { ...base, expectedProgressChecksum: "not-a-checksum" },
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("closes partial results against the exact immutable progress fence", async () => {
    const close = vi
      .fn<SourcingRunControlStore["closeSourcingRunWithFailures"]>()
      .mockResolvedValue({
        completionRevision: 1,
        outcome: "closed",
        sourcingRunId: ids.run,
        status: "failed",
      });
    await expect(
      closeSourcingRunWithFailures(
        { closeSourcingRunWithFailures: close },
        base,
      ),
    ).resolves.toMatchObject({ outcome: "closed", status: "failed" });
    expect(close.mock.calls[0]?.[0]).toMatchObject({
      expectedCompletionRevision: 1,
      expectedGeneration: 1,
      expectedProgressChecksum: "a".repeat(64),
      idempotencyKey: ids.idempotency,
    });
  });
});
