import { describe, expect, it, vi } from "vitest";

import {
  createSendingReleaseRepository,
  SendingReleaseRepositoryError,
  type SendingReleaseQueryExecutor,
} from "../src/sending-release-repository.ts";

const batchId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const inboxId = "33333333-3333-4333-8333-333333333333";
const connectionId = "44444444-4444-4444-8444-444444444444";
const enrollmentA = "55555555-5555-4555-8555-555555555555";
const enrollmentB = "66666666-6666-4666-8666-666666666666";
const membershipA = "77777777-7777-4777-8777-777777777777";
const membershipB = "88888888-8888-4888-8888-888888888888";
const controlRequestId = "99999999-9999-4999-8999-999999999999";
const claimToken = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const effectClaimToken = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const correlationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const admissionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const credentialSha256 = `sha256:${"d".repeat(64)}`;

function payloadRow(overrides: Record<string, unknown> = {}) {
  return {
    batchId,
    requestHash: "a".repeat(64),
    state: "prepared",
    providerCampaignId: campaignId,
    providerCampaignExternalId: "instantly-campaign-one",
    providerConnectionId: connectionId,
    desiredGeneration: 4,
    sendingInboxId: inboxId,
    ledgerDay: "2026-09-14",
    sequenceEnrollmentId: enrollmentA,
    campaignMembershipId: membershipA,
    normalizedEmail: "a@example.test",
    frozenFirstName: "Sample",
    frozenLastName: null,
    outcome: "not_observed",
    ...overrides,
  };
}

function repository(result: unknown) {
  const execute = vi.fn<SendingReleaseQueryExecutor>(async () => result);
  return { execute, store: createSendingReleaseRepository(execute) };
}

describe("sending release repository", () => {
  it("reloads the canonical terminal not-dispatched member outcome", async () => {
    const { store } = repository([
      payloadRow({ state: "failed", outcome: "not_dispatched" }),
    ]);

    await expect(store.loadReleaseBatch(batchId)).resolves.toMatchObject({
      state: "failed",
      members: [{ outcome: "not_dispatched" }],
    });
  });

  it("refuses an unknown member outcome even on a terminal batch", async () => {
    const { store } = repository([
      payloadRow({ state: "failed", outcome: "probably_unsent" }),
    ]);

    await expect(store.loadReleaseBatch(batchId)).rejects.toMatchObject({
      code: "invalid_result",
    });
  });

  it.each(["1", "2147483648", "9007199254740991"])(
    "loads a release payload bigint generation %s without narrowing it",
    async (generation) => {
      const { execute, store } = repository([
        payloadRow({ desiredGeneration: generation }),
      ]);

      expect((await store.loadReleaseBatch(batchId))?.desiredGeneration).toBe(
        Number(generation),
      );
      // Text gives node-postgres and Prisma the same lossless representation.
      expect(execute.mock.calls[0]?.[0].join("?")).toContain(
        'payload.desired_generation::text as "desiredGeneration"',
      );
    },
  );

  it.each([
    "9007199254740992",
    "0",
    "-1",
    "1.5",
    "1e2",
    " 1",
    "01",
    "invalid",
    null,
  ])(
    "refuses release payload generation %s rather than rounding or coercing it",
    async (generation) => {
      const { store } = repository([
        payloadRow({ desiredGeneration: generation }),
      ]);

      await expect(store.loadReleaseBatch(batchId)).rejects.toMatchObject({
        code: "invalid_result",
      });
    },
  );

  it("strictly maps an admitted effect and binds every SQL argument", async () => {
    const { execute, store } = repository([
      { result: { outcome: "admitted", admissionId } },
    ]);

    await expect(
      store.admitSendingReleaseEffect({
        controlRequestId,
        expectedClaimToken: claimToken,
        expectedClaimGeneration: 3,
        expectedEffectClaimToken: effectClaimToken,
        expectedEffectClaimGeneration: 4,
        providerCredentialSha256: credentialSha256,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "admitted", admissionId });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      controlRequestId,
      claimToken,
      3,
      effectClaimToken,
      4,
      credentialSha256,
      correlationId,
    ]);
  });

  it.each([
    ["authorization_missing", "authorization_missing"],
    ["authorization_expired", "authorization_expired"],
    ["authorization_revoked", "authorization_revoked"],
    ["capability_evidence_expired", "capability_evidence_expired"],
    ["provider_connection_unavailable", "provider_connection_unavailable"],
    ["provider_binding_mismatch", "provider_binding_mismatch"],
    ["operation_not_admitted", "control_unavailable"],
    ["scope_mismatch", "control_unavailable"],
    ["stale_control", "stale_control"],
    ["conflict", "conflict"],
  ] as const)(
    "maps database denial %s without inventing success",
    async (outcome, reason) => {
      const { store } = repository([{ result: { outcome } }]);

      await expect(
        store.admitSendingReleaseEffect({
          controlRequestId,
          expectedClaimToken: claimToken,
          expectedClaimGeneration: 3,
          expectedEffectClaimToken: effectClaimToken,
          expectedEffectClaimGeneration: 4,
          providerCredentialSha256: credentialSha256,
          correlationId,
        }),
      ).resolves.toEqual({ outcome: "denied", reason });
    },
  );

  it.each([
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
  ] as const)(
    "preserves known late contact policy denial %s",
    async (reason) => {
      const { store } = repository([
        { result: { schemaVersion: 1, outcome: "denied", reason } },
      ]);
      await expect(
        store.admitSendingReleaseEffect({
          controlRequestId,
          expectedClaimToken: claimToken,
          expectedClaimGeneration: 3,
          expectedEffectClaimToken: effectClaimToken,
          expectedEffectClaimGeneration: 4,
          providerCredentialSha256: credentialSha256,
          correlationId,
        }),
      ).resolves.toEqual({ outcome: "denied", reason });
    },
  );

  it.each([
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
  ] as const)("preserves fresh safety policy reason %s", async (reason) => {
    const { store } = repository([{ reason }]);
    await expect(store.checkReleaseSafety({ batchId })).resolves.toEqual({
      reason,
    });
  });

  it("fails closed on an unknown admission result", async () => {
    const { store } = repository([{ result: { outcome: "surprise" } }]);

    await expect(
      store.admitSendingReleaseEffect({
        controlRequestId,
        expectedClaimToken: claimToken,
        expectedClaimGeneration: 3,
        expectedEffectClaimToken: effectClaimToken,
        expectedEffectClaimGeneration: 4,
        providerCredentialSha256: credentialSha256,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
  });

  it.each([
    [
      "a statement timeout through the Prisma adapter",
      {
        code: "P2010",
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "57014",
              originalMessage: "canceling statement due to statement timeout",
            },
          },
        },
      },
    ],
    ["a cancelled statement", { code: "57014" }],
    ["the driver's read timeout", new Error("Query read timeout")],
  ])("reports %s during admission as a timeout", async (_name, failure) => {
    const execute = vi.fn<SendingReleaseQueryExecutor>(async () => {
      throw failure;
    });
    const store = createSendingReleaseRepository(execute);

    await expect(
      store.admitSendingReleaseEffect({
        controlRequestId,
        expectedClaimToken: claimToken,
        expectedClaimGeneration: 3,
        expectedEffectClaimToken: effectClaimToken,
        expectedEffectClaimGeneration: 4,
        providerCredentialSha256: credentialSha256,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "unavailable", cause: "database_timeout" });
  });

  it("keeps any other admission failure an opaque query failure", async () => {
    const execute = vi.fn<SendingReleaseQueryExecutor>(async () => {
      throw Object.assign(new Error("synthetic"), { code: "40001" });
    });
    const store = createSendingReleaseRepository(execute);

    await expect(
      store.admitSendingReleaseEffect({
        controlRequestId,
        expectedClaimToken: claimToken,
        expectedClaimGeneration: 3,
        expectedEffectClaimToken: effectClaimToken,
        expectedEffectClaimGeneration: 4,
        providerCredentialSha256: credentialSha256,
        correlationId,
      }),
    ).rejects.toEqual(new SendingReleaseRepositoryError("query_failed"));
  });

  it("folds the repeated payload header into one batch with its members", async () => {
    const { store } = repository([
      payloadRow(),
      payloadRow({
        sequenceEnrollmentId: enrollmentB,
        campaignMembershipId: membershipB,
        normalizedEmail: "b@example.test",
        frozenFirstName: "Other",
        frozenLastName: "Person",
        outcome: "accepted",
      }),
    ]);

    const batch = await store.loadReleaseBatch(batchId);

    expect(batch).toEqual({
      batchId,
      requestHash: "a".repeat(64),
      providerCampaignId: campaignId,
      providerCampaignExternalId: "instantly-campaign-one",
      providerConnectionId: connectionId,
      sendingInboxId: inboxId,
      ledgerDay: "2026-09-14",
      state: "prepared",
      desiredGeneration: 4,
      members: [
        {
          sequenceEnrollmentId: enrollmentA,
          campaignMembershipId: membershipA,
          normalizedEmail: "a@example.test",
          frozenFirstName: "Sample",
          frozenLastName: null,
          outcome: "not_observed",
        },
        {
          sequenceEnrollmentId: enrollmentB,
          campaignMembershipId: membershipB,
          normalizedEmail: "b@example.test",
          frozenFirstName: "Other",
          frozenLastName: "Person",
          outcome: "accepted",
        },
      ],
    });
  });

  it("reads an empty payload as a batch that does not exist", async () => {
    const { store } = repository([]);
    expect(await store.loadReleaseBatch(batchId)).toBeNull();
  });

  it("reduces a Date ledger day to the stored day rather than a local one", async () => {
    // A `date` column arrives either way depending on the driver path. Reading
    // it through a local calendar would move a batch's debit to another day,
    // and the ledger day is what that day's allowance is spent against.
    //
    // Both ends of the day are asserted so the pair discriminates whichever way
    // the runner's zone is offset: the first instant moves backwards under a
    // negative offset, the second forwards under a positive one. Under exactly
    // UTC neither moves, so this pair cannot catch that mistake there.
    const early = repository([
      payloadRow({ ledgerDay: new Date("2026-09-14T00:30:00Z") }),
    ]);
    const late = repository([
      payloadRow({ ledgerDay: new Date("2026-09-14T23:30:00Z") }),
    ]);

    expect((await early.store.loadReleaseBatch(batchId))?.ledgerDay).toBe(
      "2026-09-14",
    );
    expect((await late.store.loadReleaseBatch(batchId))?.ledgerDay).toBe(
      "2026-09-14",
    );
  });

  it("refuses a settlement token it does not recognise", async () => {
    // The worker branches on these to decide whether a paid mutation happens,
    // so an unknown token is refused rather than passed on as a string.
    const { store } = repository([
      { sequenceEnrollmentId: enrollmentA, outcome: "probably_fine" },
    ]);

    await expect(
      store.settlePendingEnrollments({
        releaseBatchId: batchId,
        evidenceKind: "complete_listing",
        listingComplete: true,
        items: [],
        correlationId: connectionId,
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
  });

  describe.each([
    ["controlOrdinal", 'enqueued.control_ordinal::text as "controlOrdinal"'],
    ["ownerGeneration", 'claimed.owner_generation::text as "ownerGeneration"'],
    [
      "effectGeneration",
      'claimed.effect_generation::text as "effectGeneration"',
    ],
  ] as const)("bigint control field %s", (field, projection) => {
    function control(generation: string | null) {
      const loaded = repository([
        {
          outcome: field === "controlOrdinal" ? "enqueued" : "claimed",
          mode: "perform",
          ownerToken: claimToken,
          ownerGeneration: "1",
          effectToken: effectClaimToken,
          effectGeneration: "1",
          expiresAt: new Date("2026-09-14T15:05:00Z"),
          [field]: generation,
        },
      ]);
      return {
        ...loaded,
        invoke: () =>
          field === "controlOrdinal"
            ? loaded.store.enqueueLeadsAddControl({
                requestId: controlRequestId,
                providerCampaignId: campaignId,
                batchId,
                requestHash: "a".repeat(64),
                desiredGeneration: 1,
              })
            : loaded.store.claimLeadsAddControl({
                requestId: controlRequestId,
                ownerToken: claimToken,
                effectToken: effectClaimToken,
                leaseSeconds: 120,
              }),
      };
    }

    it.each(["1", "2147483648", "9007199254740991"])(
      "retains the exact database bigint %s",
      async (generation) => {
        const { invoke, execute } = control(generation);
        await expect(invoke()).resolves.toMatchObject({
          [field]: Number(generation),
        });
        expect(execute.mock.calls[0]?.[0].join("?")).toContain(projection);
      },
    );

    it.each(["9007199254740992", "0", "-1", "1.5", "1e2", " 1", "01"])(
      "refuses the inexact or invalid database bigint %s",
      async (generation) => {
        await expect(control(generation).invoke()).rejects.toMatchObject({
          code: "invalid_result",
        });
      },
    );
  });

  it("refuses a claim that arrives without its fence", async () => {
    const { store } = repository([
      {
        outcome: "claimed",
        mode: "perform",
        ownerToken: null,
        ownerGeneration: 1,
        effectToken: connectionId,
        effectGeneration: 1,
        expiresAt: new Date("2026-09-14T15:05:00Z"),
      },
    ]);

    // A claim without a presentable fence would let a call be made under a
    // fence the settlement could never present.
    await expect(
      store.claimLeadsAddControl({
        requestId: batchId,
        ownerToken: campaignId,
        effectToken: connectionId,
        leaseSeconds: 120,
      }),
    ).rejects.toBeInstanceOf(SendingReleaseRepositoryError);
  });

  it("passes a non-claim outcome through without inventing a fence", async () => {
    const { store } = repository([
      {
        outcome: "predecessor_unresolved",
        mode: null,
        ownerToken: null,
        ownerGeneration: null,
        effectToken: null,
        effectGeneration: null,
        expiresAt: null,
      },
    ]);

    expect(
      await store.claimLeadsAddControl({
        requestId: batchId,
        ownerToken: campaignId,
        effectToken: connectionId,
        leaseSeconds: 120,
      }),
    ).toEqual({ outcome: "predecessor_unresolved" });
  });

  it("carries the stored resolution for a completed control", async () => {
    const { store } = repository([
      {
        outcome: "completed",
        mode: null,
        ownerToken: null,
        ownerGeneration: null,
        effectToken: null,
        effectGeneration: null,
        expiresAt: null,
        resolution: "ambiguous",
      },
    ]);

    await expect(
      store.claimLeadsAddControl({
        requestId: batchId,
        ownerToken: campaignId,
        effectToken: connectionId,
        leaseSeconds: 120,
      }),
    ).resolves.toEqual({ outcome: "completed", resolution: "ambiguous" });
  });

  it("parses a fenced retry release outcome", async () => {
    const { store } = repository([{ outcome: "released" }]);

    await expect(
      store.retryLeadsAddControl({
        requestId: batchId,
        ownerToken: campaignId,
        ownerGeneration: 2,
        effectToken: connectionId,
        effectGeneration: 3,
      }),
    ).resolves.toEqual({ outcome: "released" });
  });

  it.each(["settled", "stale", "missing"] as const)(
    "settles typed non-dispatch under the exact fences as %s",
    async (outcome) => {
      const { execute, store } = repository([{ outcome }]);

      await expect(
        store.settleNotDispatchedLeadsAdd({
          requestId: batchId,
          ownerToken: campaignId,
          ownerGeneration: 2,
          effectToken: connectionId,
          effectGeneration: 3,
          releaseBatchId: inboxId,
        }),
      ).resolves.toEqual({ outcome });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        batchId,
        campaignId,
        2,
        connectionId,
        3,
        inboxId,
      ]);
    },
  );

  it("refuses an unknown typed non-dispatch settlement outcome", async () => {
    const { store } = repository([{ outcome: "released" }]);

    await expect(
      store.settleNotDispatchedLeadsAdd({
        requestId: batchId,
        ownerToken: campaignId,
        ownerGeneration: 2,
        effectToken: connectionId,
        effectGeneration: 3,
        releaseBatchId: inboxId,
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
  });

  it.each([
    "conflict",
    "invalid_request",
    "permanent",
    "unauthorized",
    "unknown",
  ] as const)(
    "passes terminal provider kind %s to atomic settlement",
    async (kind) => {
      const { execute, store } = repository([{ outcome: "settled" }]);

      await expect(
        store.settleTerminalLeadsAddFailure({
          requestId: batchId,
          ownerToken: campaignId,
          ownerGeneration: 2,
          effectToken: connectionId,
          effectGeneration: 3,
          releaseBatchId: batchId,
          kind,
          errorCode: "provider_definite_rejection",
        }),
      ).resolves.toEqual({ outcome: "settled" });
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it("parses atomic control and member settlement together", async () => {
    const { store } = repository([
      {
        outcome: "settled",
        projection: "current",
        settlements: [
          { sequenceEnrollmentId: enrollmentA, outcome: "accepted" },
        ],
      },
    ]);

    await expect(
      store.settleLeadsAddBatch({
        requestId: batchId,
        ownerToken: campaignId,
        ownerGeneration: 2,
        effectToken: connectionId,
        effectGeneration: 3,
        resolution: "confirmed",
        reason: "readback",
        externalId: null,
        releaseBatchId: batchId,
        evidenceKind: "complete_listing",
        listingComplete: true,
        items: [],
        correlationId: inboxId,
      }),
    ).resolves.toEqual({
      outcome: "settled",
      projection: "current",
      settled: [{ sequenceEnrollmentId: enrollmentA, outcome: "accepted" }],
    });
  });

  it("refuses a bad input before it runs any query", async () => {
    const { execute, store } = repository([]);

    await expect(store.loadReleaseBatch("not-a-uuid")).rejects.toMatchObject({
      code: "invalid_input",
    });
    // The point of the separate code: a caller retrying an outage must not
    // retry a rejected input.
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports a failing query separately from a bad result", async () => {
    const execute = vi.fn(async () => {
      throw new Error("connection reset");
    });
    const store = createSendingReleaseRepository(execute);

    await expect(store.listOpenReleaseBatches(10)).rejects.toMatchObject({
      code: "query_failed",
    });
  });

  it("carries the database keyset cursor on release discovery rows", async () => {
    const observedAt = new Date("2026-09-14T14:00:00Z");
    const campaigns = repository([
      {
        providerCampaignId: campaignId,
        sendingInboxId: inboxId,
        desiredGeneration: "2147483648",
        scanObservedAt: null,
      },
    ]);
    const batches = repository([
      {
        batchId,
        providerCampaignId: campaignId,
        sendingInboxId: inboxId,
        state: "prepared",
        unsettledCount: 2,
        scanObservedAt: observedAt,
      },
    ]);

    await expect(campaigns.store.listReleaseCampaigns(50)).resolves.toEqual([
      expect.objectContaining({
        desiredGeneration: 2_147_483_648,
        scanCursor: { observedAt: null, id: campaignId },
      }),
    ]);
    expect(campaigns.execute.mock.calls[0]?.[0].join("?")).toContain(
      'listed.desired_generation::text as "desiredGeneration"',
    );
    await expect(batches.store.listOpenReleaseBatches(50)).resolves.toEqual([
      expect.objectContaining({
        scanCursor: { observedAt: observedAt.toISOString(), id: batchId },
      }),
    ]);
  });

  it("refuses a bigint generation outside JavaScript's exact integer range", async () => {
    const { store } = repository([
      {
        providerCampaignId: campaignId,
        sendingInboxId: inboxId,
        desiredGeneration: "9007199254740992",
        scanObservedAt: null,
      },
    ]);

    await expect(store.listReleaseCampaigns(1)).rejects.toMatchObject({
      code: "invalid_result",
    });
  });

  it("keeps an unmeasured capacity null rather than collapsing it to zero", async () => {
    // The ledger keeps its counts nullable so "no room left" and "we cannot
    // prove what has been sent" stay different facts. Zero here would let an
    // unmeasured day be planned against as an empty one.
    const execute = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce([
        {
          providerCampaignId: campaignId,
          sendingInboxId: inboxId,
          ledgerDay: "2026-09-14",
          outstandingCount: 3,
          queuedCount: 0,
          remainingCapacity: null,
          authorizationState: "confirmed",
          openingState: "day_evidence_incomplete",
        },
      ])
      .mockResolvedValueOnce([]);
    const store = createSendingReleaseRepository(execute);

    const opening = await store.loadReleaseOpening(campaignId);

    expect(opening?.remainingCapacity).toBeNull();
    expect(opening?.openingState).toBe("day_evidence_incomplete");
    expect(opening?.outstandingFollowUps).toBe(3);
  });

  it("reads an unconfirmed authorization as unauthorized", async () => {
    const execute = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce([
        {
          providerCampaignId: campaignId,
          sendingInboxId: inboxId,
          ledgerDay: "2026-09-14",
          outstandingCount: 0,
          queuedCount: 2,
          remainingCapacity: 10,
          authorizationState: "pending",
          openingState: "day_not_authorized",
        },
      ])
      .mockResolvedValueOnce([{ campaignMembershipId: membershipA }]);
    const store = createSendingReleaseRepository(execute);

    const opening = await store.loadReleaseOpening(campaignId);

    // Anything but `confirmed` is not authorization; an absent one is never
    // read as satisfied.
    expect(opening?.dayAuthorized).toBe(false);
    expect(opening?.candidateMemberIds).toEqual([membershipA]);
  });

  it("reads a missing opening as no opening", async () => {
    const { store } = repository([]);
    expect(await store.loadReleaseOpening(campaignId)).toBeNull();
  });
});
