import { describe, expect, it, vi } from "vitest";
import {
  type ContactEnrichmentOutcome,
  type EnrichmentPolicy,
} from "@provena/application";
import { createEnrichmentRecoveryRepository } from "../src/enrichment-recovery-repository.ts";
import {
  createEnrichmentWorkRepository,
  createRetryEnrichmentBatchRepository,
} from "../src/enrichment-work-repository.ts";
import {
  EnrichmentRepositoryError,
  type EnrichmentQueryExecutor,
} from "../src/enrichment-repository-values.ts";

const ids = {
  batch: "10000000-0000-4000-8000-000000000001",
  work: "10000000-0000-4000-8000-000000000002",
  attempt: "10000000-0000-4000-8000-000000000003",
  token: "10000000-0000-4000-8000-000000000004",
  permit: "10000000-0000-4000-8000-000000000005",
  member: "10000000-0000-4000-8000-000000000006",
  auth: "10000000-0000-4000-8000-000000000007",
  company: "10000000-0000-4000-8000-000000000008",
  role: "10000000-0000-4000-8000-000000000009",
  outbox: "10000000-0000-4000-8000-000000000010",
  correlation: "10000000-0000-4000-8000-000000000011",
  membership: "10000000-0000-4000-8000-000000000012",
  contact: "10000000-0000-4000-8000-000000000013",
};
const at = "2026-09-07T14:00:00.000Z";
const profile = "https://www.linkedin.com/in/synthetic-candidate";
const fence = {
  attemptId: ids.attempt,
  expectedGeneration: 0,
  claimToken: ids.token,
};
const metadata = {
  creditsUsed: null,
  requestId: null,
  retryAfterMs: null,
  rateRemaining: null,
};
const success: Extract<ContactEnrichmentOutcome, { outcome: "accepted" }> = {
  outcome: "accepted",
  dispatched: true,
  metadata,
  value: {
    identityMatch: "matched",
    discardedBusinessCount: 0,
    unrecognizedStatusCount: 0,
    personalObservations: [
      {
        emailAddress: "synthetic@example.test",
        normalizedValue: "synthetic@example.test",
        providerStatus: "deliverable",
        verification: "verified",
      },
    ],
  },
};
const failure: Exclude<ContactEnrichmentOutcome, { outcome: "accepted" }> = {
  outcome: "ambiguous",
  dispatched: true,
  errorCode: "provider_timeout",
  metadata,
};
const register = {
  batchId: ids.batch,
  generation: 0,
  requestOutboxId: ids.outbox,
};
const claim = {
  workItemId: ids.work,
  expectedGeneration: 0,
  expectedDeliveryOrdinal: 0,
  expectedClaimToken: null,
  correlationId: ids.correlation,
};
const finish = { fence, result: success, correlationId: ids.correlation };
const fail = { fence, result: failure, correlationId: ids.correlation };
const noCall = {
  ...claim,
  requestOutboxId: ids.outbox,
  expectedDeliveryOrdinal: 3,
  errorCode: "dispatch_failed" as const,
};
const halt = {
  batchId: ids.batch,
  expectedGeneration: 0,
  errorCode: "provider_not_entitled" as const,
  correlationId: ids.correlation,
};
const retry = {
  batchId: ids.batch,
  expectedGeneration: 0,
  actorMemberId: ids.member,
  actorAuthUserId: ids.auth,
  correlationId: ids.correlation,
  idempotencyKey: "retry-synthetic-1",
};
const intent = {
  batchId: ids.batch,
  generation: 0,
  requestOutboxId: ids.outbox,
  eventType: "provena/publication.enrich.requested.v1",
  aggregateType: "campaign_publication_batch",
  aggregateId: ids.batch,
  idempotencyKey: `publication.enrich.requested.v1:${ids.batch}`,
  retryIdempotencyKey: null,
  envelope: {
    schemaVersion: 1,
    recordId: ids.batch,
    outboxEventId: ids.outbox,
    companyId: ids.company,
    roleId: ids.role,
    candidacyId: null,
    causationId: null,
    correlationId: ids.correlation,
  },
};
const child = {
  kind: "child" as const,
  workItemId: ids.work,
  membershipId: ids.membership,
  generation: 0,
  requestOutboxId: ids.outbox,
};
const parent = { kind: "parent" as const, ...register };
const reservation = {
  target: child,
  deliveryOrdinal: 2,
  correlationId: ids.correlation,
};
const delivery = {
  target: child,
  expectedDeliveryOrdinal: 2,
  correlationId: ids.correlation,
};
const read = { batchId: ids.batch, requestOutboxId: ids.outbox };
const list = { ...register, afterWorkItemId: null, limit: 1 };
const page = {
  outcome: "available",
  ...register,
  items: [child],
  nextWorkItemId: ids.work,
};
const policy: EnrichmentPolicy = {
  reuseFreshnessDays: 90,
  pendingSlowAfterMinutes: 15,
  retryBudgetAttempts: 5,
  retryBudgetHours: 24,
  attemptLeaseMinutes: 10,
  callSpacingSeconds: 6,
  callPermitSeconds: 40,
  personCallSpacingSeconds: 60,
  dispatchRecoveryLimit: 2,
  dispatchRecoveryAfterMinutes: 15,
  creditPriceMinor: null,
  currency: null,
  updatedByMemberId: null,
  updatedAt: at,
};

type Case = Readonly<{
  name: string;
  run: (execute: EnrichmentQueryExecutor) => Promise<unknown>;
  invalid: ((execute: EnrichmentQueryExecutor) => Promise<unknown>) | null;
  response: unknown;
  parameters: readonly unknown[];
}>;
const extra = { rawPayload: "private payload must never reach SQL" };
const cases: readonly Case[] = [
  {
    name: "register_enrichment_work",
    run: (e) =>
      createEnrichmentWorkRepository(e).registerEnrichmentWork(register),
    invalid: (e) =>
      createEnrichmentWorkRepository(e).registerEnrichmentWork({
        ...register,
        ...extra,
      }),
    response: { outcome: "registered", ...register, workItemCount: 1 },
    parameters: [ids.batch, ids.outbox, 0],
  },
  {
    name: "claim_enrichment_attempt",
    run: (e) => createEnrichmentWorkRepository(e).claimEnrichmentAttempt(claim),
    invalid: (e) =>
      createEnrichmentWorkRepository(e).claimEnrichmentAttempt({
        ...claim,
        ...extra,
      }),
    response: {
      outcome: "admitted",
      workItemId: ids.work,
      fence,
      profileUrl: profile,
      permit: {
        permitId: ids.permit,
        acquiredAt: at,
        expiresAt: "2026-09-07T14:00:40.000Z",
      },
    },
    parameters: [ids.work, 0, 0, null, ids.correlation],
  },
  {
    name: "complete_enrichment_attempt",
    run: (e) =>
      createEnrichmentWorkRepository(e).completeEnrichmentAttempt(finish),
    invalid: (e) =>
      createEnrichmentWorkRepository(e).completeEnrichmentAttempt({
        ...finish,
        ...extra,
      }),
    response: {
      outcome: "settled",
      workState: { state: "completed", contactMethodId: ids.contact },
    },
    parameters: [
      ids.attempt,
      0,
      ids.token,
      JSON.stringify(success),
      ids.correlation,
    ],
  },
  {
    name: "fail_enrichment_attempt",
    run: (e) => createEnrichmentWorkRepository(e).failEnrichmentAttempt(fail),
    invalid: (e) =>
      createEnrichmentWorkRepository(e).failEnrichmentAttempt({
        ...fail,
        ...extra,
      }),
    response: {
      outcome: "settled",
      workState: {
        state: "failed",
        reasonCode: "ambiguous",
        nextEligibleAt: null,
      },
    },
    parameters: [
      ids.attempt,
      0,
      ids.token,
      JSON.stringify(failure),
      ids.correlation,
    ],
  },
  {
    name: "fail_unadmitted_enrichment_work",
    run: (e) =>
      createEnrichmentWorkRepository(e).failUnadmittedEnrichmentWork(noCall),
    invalid: (e) =>
      createEnrichmentWorkRepository(e).failUnadmittedEnrichmentWork({
        ...noCall,
        ...extra,
      }),
    response: { outcome: "failed" },
    parameters: [
      ids.work,
      0,
      null,
      ids.outbox,
      3,
      "dispatch_failed",
      ids.correlation,
    ],
  },
  {
    name: "halt_enrichment_batch",
    run: (e) => createEnrichmentWorkRepository(e).haltEnrichmentBatch(halt),
    invalid: (e) =>
      createEnrichmentWorkRepository(e).haltEnrichmentBatch({
        ...halt,
        ...extra,
      }),
    response: { outcome: "halted" },
    parameters: [ids.batch, 0, "provider_not_entitled", ids.correlation],
  },
  {
    name: "current_enrichment_policy",
    run: (e) => createEnrichmentWorkRepository(e).currentEnrichmentPolicy(),
    invalid: null,
    response: policy,
    parameters: [],
  },
  {
    name: "retry_enrichment_batch",
    run: (e) =>
      createRetryEnrichmentBatchRepository(e).retryEnrichmentBatch(retry),
    invalid: (e) =>
      createRetryEnrichmentBatchRepository(e).retryEnrichmentBatch({
        ...retry,
        ...extra,
      }),
    response: {
      outcome: "retried",
      batchId: ids.batch,
      generation: 1,
      requestOutboxId: ids.outbox,
      retriedCount: 1,
    },
    parameters: [
      ids.member,
      ids.auth,
      ids.batch,
      0,
      retry.idempotencyKey,
      ids.correlation,
    ],
  },
  {
    name: "load_enrichment_intent",
    run: (e) =>
      createEnrichmentRecoveryRepository(e).loadEnrichmentIntent(read),
    invalid: (e) =>
      createEnrichmentRecoveryRepository(e).loadEnrichmentIntent({
        ...read,
        ...extra,
      }),
    response: { outcome: "available", intent },
    parameters: [ids.batch, ids.outbox],
  },
  {
    name: "list_enrichment_work",
    run: (e) => createEnrichmentRecoveryRepository(e).listEnrichmentWork(list),
    invalid: (e) =>
      createEnrichmentRecoveryRepository(e).listEnrichmentWork({
        ...list,
        ...extra,
      }),
    response: page,
    parameters: [ids.batch, ids.outbox, 0, null, 1],
  },
  {
    name: "recover_enrichment_work",
    run: (e) =>
      createEnrichmentRecoveryRepository(e).recoverEnrichmentWork({
        batchLimit: 1,
        workItemLimit: 1,
        correlationId: ids.correlation,
      }),
    invalid: (e) =>
      createEnrichmentRecoveryRepository(e).recoverEnrichmentWork({
        batchLimit: 0,
        workItemLimit: 1,
        correlationId: ids.correlation,
      }),
    response: {
      batchesExamined: 1,
      workItemsExamined: 1,
      parentDeliveries: [{ ...reservation, target: parent }],
      childDeliveries: [reservation],
    },
    parameters: [1, 1, ids.correlation],
  },
  {
    name: "reserve_enrichment_delivery",
    run: (e) =>
      createEnrichmentRecoveryRepository(e).reserveEnrichmentDelivery(delivery),
    invalid: (e) =>
      createEnrichmentRecoveryRepository(e).reserveEnrichmentDelivery({
        ...delivery,
        ...extra,
      }),
    response: { outcome: "reserved", reservation },
    parameters: [JSON.stringify(child), 2, ids.correlation],
  },
  {
    name: "acknowledge_enrichment_delivery",
    run: (e) =>
      createEnrichmentRecoveryRepository(e).acknowledgeEnrichmentDelivery(
        delivery,
      ),
    invalid: (e) =>
      createEnrichmentRecoveryRepository(e).acknowledgeEnrichmentDelivery({
        ...delivery,
        ...extra,
      }),
    response: { outcome: "acknowledged" },
    parameters: [JSON.stringify(child), 2, ids.correlation],
  },
];

describe.each(cases)("enrichment repository $name", (fixture) => {
  it("uses one fixed protected function with parameter-bound values", async () => {
    const execute = vi
      .fn<EnrichmentQueryExecutor>()
      .mockResolvedValue([{ result: fixture.response }]);
    await expect(fixture.run(execute)).resolves.toEqual(fixture.response);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      `private.${fixture.name}(`,
    );
    // JSONB has no object-key order; every scalar, array order and field still matches.
    const jsonParameter = (value: unknown): unknown =>
      typeof value === "string" && value.startsWith("{")
        ? JSON.parse(value)
        : value;
    expect(execute.mock.calls[0]?.slice(1).map(jsonParameter)).toEqual(
      fixture.parameters.map(jsonParameter),
    );
    expect(execute.mock.calls[0]?.[0].join("?")).not.toContain(
      "synthetic@example.test",
    );
  });
  if (fixture.invalid !== null)
    it("refuses malformed input without a query", async () => {
      const execute = vi.fn<EnrichmentQueryExecutor>();
      await expect(fixture.invalid?.(execute)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(execute).not.toHaveBeenCalled();
    });
  it.each([
    { rows: [] },
    { rows: [{ result: {} }] },
    { rows: [{ result: fixture.response, raw: profile }] },
    { rows: [{ result: fixture.response }, { result: fixture.response }] },
  ])(
    "refuses malformed or non-singleton database rows %#",
    async ({ rows }) => {
      const execute = vi.fn<EnrichmentQueryExecutor>().mockResolvedValue(rows);
      await expect(fixture.run(execute)).rejects.toMatchObject({
        code: "invalid_result",
      });
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    { code: "40001" },
    { code: "40P01" },
    new Error(`commit unknown: ${profile}`),
  ])(
    "never automatically repeats a command after an error %#",
    async (error) => {
      const execute = vi.fn<EnrichmentQueryExecutor>().mockRejectedValue(error);
      await expect(fixture.run(execute)).rejects.toMatchObject({
        code: "query_failed",
      });
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );
});

describe("enrichment result association and privacy", () => {
  it("rejects mixed-case identifiers and cursors before querying", async () => {
    const mixed = "Abcdefab-cdef-4abc-8def-abcdefabcdef";
    const execute = vi.fn<EnrichmentQueryExecutor>();
    await expect(
      createEnrichmentWorkRepository(execute).registerEnrichmentWork({
        ...register,
        batchId: mixed,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      createEnrichmentRecoveryRepository(execute).loadEnrichmentIntent({
        ...read,
        requestOutboxId: mixed,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      createEnrichmentRecoveryRepository(execute).listEnrichmentWork({
        ...list,
        afterWorkItemId: mixed,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });
  it("does not promote foreign work/generation receipts into admission", async () => {
    for (const response of [
      { outcome: "reconciliation_required", workItemId: ids.role, fence },
      {
        outcome: "reconciliation_required",
        workItemId: ids.work,
        fence: { ...fence, expectedGeneration: 1 },
      },
    ]) {
      const execute = vi
        .fn<EnrichmentQueryExecutor>()
        .mockResolvedValue([{ result: response }]);
      await expect(
        createEnrichmentWorkRepository(execute).claimEnrichmentAttempt(claim),
      ).rejects.toMatchObject({ code: "invalid_result" });
    }
  });
  it("refuses a coherent but foreign canonical intent", async () => {
    const execute = vi
      .fn<EnrichmentQueryExecutor>()
      .mockResolvedValue([{ result: { outcome: "available", intent } }]);
    await expect(
      createEnrichmentRecoveryRepository(execute).loadEnrichmentIntent({
        batchId: ids.role,
        requestOutboxId: ids.outbox,
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
  });
  it("refuses a page from before the cursor or a different current generation", async () => {
    const execute = vi
      .fn<EnrichmentQueryExecutor>()
      .mockResolvedValue([{ result: page }]);
    await expect(
      createEnrichmentRecoveryRepository(execute).listEnrichmentWork({
        ...list,
        afterWorkItemId: ids.work,
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
    await expect(
      createEnrichmentRecoveryRepository(execute).listEnrichmentWork({
        ...list,
        generation: 1,
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
  });
  it("refuses a reservation for a different delivery ordinal or membership", async () => {
    for (const changed of [
      { ...reservation, deliveryOrdinal: 3 },
      { ...reservation, target: { ...child, membershipId: ids.role } },
    ]) {
      const execute = vi
        .fn<EnrichmentQueryExecutor>()
        .mockResolvedValue([
          { result: { outcome: "reserved", reservation: changed } },
        ]);
      await expect(
        createEnrichmentRecoveryRepository(execute).reserveEnrichmentDelivery(
          delivery,
        ),
      ).rejects.toMatchObject({ code: "invalid_result" });
    }
  });
  it("keeps absent policy separate from a malformed policy and unknown price", async () => {
    const execute = vi
      .fn<EnrichmentQueryExecutor>()
      .mockResolvedValue([{ result: null }]);
    await expect(
      createEnrichmentWorkRepository(execute).currentEnrichmentPolicy(),
    ).resolves.toBeNull();
    execute.mockResolvedValue([{ result: { ...policy, creditPriceMinor: 0 } }]);
    await expect(
      createEnrichmentWorkRepository(execute).currentEnrichmentPolicy(),
    ).rejects.toMatchObject({ code: "invalid_result" });
    execute.mockResolvedValue([{ result: policy }]);
    await expect(
      createEnrichmentWorkRepository(execute).currentEnrichmentPolicy(),
    ).resolves.toMatchObject({ creditPriceMinor: null, currency: null });
  });
  it("does not leak a query's sensitive diagnostics or attach a cause", async () => {
    const execute = vi
      .fn<EnrichmentQueryExecutor>()
      .mockRejectedValue(
        new Error(`private email synthetic@example.test and ${profile}`),
      );
    try {
      await createEnrichmentWorkRepository(execute).completeEnrichmentAttempt(
        finish,
      );
      expect.fail("expected a sanitized failure");
    } catch (error) {
      expect(error).toBeInstanceOf(EnrichmentRepositoryError);
      expect(String(error)).toBe(
        "EnrichmentRepositoryError: Enrichment repository failure: query_failed.",
      );
      expect(error).not.toHaveProperty("cause");
      expect(JSON.stringify(error)).not.toContain("synthetic@example.test");
    }
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("never exposes Retry from the worker-only work repository", () => {
    expect(
      createEnrichmentWorkRepository(vi.fn<EnrichmentQueryExecutor>()),
    ).not.toHaveProperty("retryEnrichmentBatch");
  });
});
