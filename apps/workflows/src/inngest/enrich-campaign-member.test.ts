// @vitest-environment node

import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type {
  ClaimEnrichmentAttemptResult,
  ContactEnrichmentOutcome,
  ContactEnrichmentPort,
  EnrichmentMemberStore,
  EnrichmentSettledWorkState,
} from "@provena/application";
import {
  campaignMemberEnrichmentRequestedEventName,
  type CampaignMemberEnrichmentRequested,
} from "@provena/contracts";
import { testUuid } from "@provena/testkit";

import {
  createEnrichCampaignMember,
  deadLetterEnrichmentMember,
  enrichmentMemberMaximumCycles,
} from "./enrich-campaign-member";

const start = Date.parse("2026-09-07T14:00:00.000Z");
const data: CampaignMemberEnrichmentRequested = {
  schemaVersion: 1,
  workItemId: testUuid(0xce04),
  membershipId: testUuid(0xce05),
  generation: 2,
  requestOutboxId: testUuid(0xce06),
  deliveryOrdinal: 3,
  correlationId: testUuid(0xce07),
};
const profile = "https://www.linkedin.com/in/synthetic-private-member";
const address = "synthetic.private@example.test";
const token = testUuid(0xce08);
const contactId = testUuid(0xce09);
const metadata = {
  creditsUsed: 1,
  requestId: "synthetic-private-receipt",
  retryAfterMs: null,
  rateRemaining: 8,
};
const accepted: ContactEnrichmentOutcome = {
  outcome: "accepted",
  dispatched: true,
  metadata,
  value: {
    identityMatch: "matched",
    discardedBusinessCount: 0,
    unrecognizedStatusCount: 0,
    personalObservations: [
      {
        emailAddress: address,
        normalizedValue: address,
        providerStatus: "deliverable",
        verification: "verified",
      },
    ],
  },
};
const completed: EnrichmentSettledWorkState = {
  state: "completed",
  contactMethodId: contactId,
};

/** These fakes implement returned M4 decisions, never a second admission policy. */
function fixture(event: CampaignMemberEnrichmentRequested = data) {
  let milliseconds = start;
  const now = () => new Date(milliseconds);
  const admitted = (): ClaimEnrichmentAttemptResult => ({
    outcome: "admitted",
    workItemId: event.workItemId,
    fence: {
      attemptId: testUuid(0xce10),
      expectedGeneration: event.generation,
      claimToken: token,
    },
    permit: {
      permitId: testUuid(0xce11),
      acquiredAt: now().toISOString(),
      expiresAt: new Date(milliseconds + 40_000).toISOString(),
    },
    profileUrl: profile,
  });
  const waiting = (
    reasonCode: Extract<
      EnrichmentSettledWorkState,
      { state: "waiting" }
    >["reasonCode"] = "provider_cooldown",
  ): EnrichmentSettledWorkState => ({
    state: "waiting",
    reasonCode,
    nextEligibleAt: new Date(milliseconds + 60_000).toISOString(),
  });
  const store = {
    acknowledgeEnrichmentDelivery: vi
      .fn<EnrichmentMemberStore["acknowledgeEnrichmentDelivery"]>()
      .mockResolvedValue({ outcome: "acknowledged" }),
    claimEnrichmentAttempt: vi
      .fn<EnrichmentMemberStore["claimEnrichmentAttempt"]>()
      .mockImplementation(async () => admitted()),
    completeEnrichmentAttempt: vi
      .fn<EnrichmentMemberStore["completeEnrichmentAttempt"]>()
      .mockResolvedValue({ outcome: "settled", workState: completed }),
    failEnrichmentAttempt: vi
      .fn<EnrichmentMemberStore["failEnrichmentAttempt"]>()
      .mockResolvedValue({
        outcome: "settled",
        workState: {
          state: "failed",
          reasonCode: "ambiguous",
          nextEligibleAt: null,
        },
      }),
    failUnadmittedEnrichmentWork: vi
      .fn<EnrichmentMemberStore["failUnadmittedEnrichmentWork"]>()
      .mockResolvedValue({ outcome: "failed" }),
  } satisfies EnrichmentMemberStore;
  const enrich = vi
    .fn<ContactEnrichmentPort["enrich"]>()
    .mockResolvedValue(accepted);
  const provider: ContactEnrichmentPort = { provider: "crust", enrich };
  const fn = createEnrichCampaignMember(
    new Inngest({ id: "enrichment-member-test", isDev: true }),
    store,
    provider,
    { now },
  );
  const stepResults: unknown[] = [];
  const stepNames = new Set<string>();
  const stepErrors: unknown[] = [];
  const slept: string[] = [];
  async function run(eventData: unknown = event) {
    return new InngestTestEngine({
      function: fn,
      events: [
        { name: campaignMemberEnrichmentRequestedEventName, data: eventData },
      ],
      // The engine skips wall-clock sleeps. Advance only the injected clock at
      // each real sleep boundary; every sensitive step still executes normally.
      steps: Array.from(
        { length: enrichmentMemberMaximumCycles - 1 },
        (_, cycle) => ({
          id: `wait-for-enrichment-admission-${cycle}`,
          handler: () => {
            milliseconds += 60_000;
            slept.push(now().toISOString());
          },
        }),
      ),
      transformCtx: (ctx) => {
        const mocked = mockCtx(ctx);
        const original = mocked.step.run;
        const capturing: typeof original = Object.assign(
          (
            id: Parameters<typeof original>[0],
            handler: Parameters<typeof original>[1],
          ) => {
            stepNames.add(typeof id === "string" ? id : id.id);
            return original(id, async () => {
              try {
                const result = await handler();
                stepResults.push(result);
                return result;
              } catch (error) {
                stepErrors.push(error);
                throw error;
              }
            });
          },
          original,
        );
        return { ...mocked, step: { ...mocked.step, run: capturing } };
      },
    }).execute();
  }
  return {
    store,
    enrich,
    fn,
    now,
    admitted,
    waiting,
    run,
    stepResults,
    stepNames,
    stepErrors,
    slept,
  };
}

describe("campaign member enrichment workflow", () => {
  it("declares global/per-work concurrency, bounded retries and the shared IDs-only trigger", () => {
    expect(fixture().fn.opts).toMatchObject({
      id: "enrich-campaign-member-v1",
      concurrency: [{ limit: 2 }, { key: "event.data.workItemId", limit: 1 }],
      retries: 5,
      triggers: [{ event: campaignMemberEnrichmentRequestedEventName }],
    });
  });

  it("keeps association, claim, one fetch and atomic completion in one sensitive step", async () => {
    const f = fixture();
    const { result, error } = await f.run();
    expect(error).toBeUndefined();
    expect(result).toEqual({ outcome: "settled", workState: completed });
    expect(f.enrich).toHaveBeenCalledExactlyOnceWith(
      { profileUrl: profile },
      { correlationId: data.correlationId, deadline: new Date(start + 30_000) },
    );
    expect(
      f.store.acknowledgeEnrichmentDelivery,
    ).toHaveBeenCalledExactlyOnceWith({
      target: {
        kind: "child",
        workItemId: data.workItemId,
        membershipId: data.membershipId,
        generation: data.generation,
        requestOutboxId: data.requestOutboxId,
      },
      expectedDeliveryOrdinal: data.deliveryOrdinal,
      correlationId: data.correlationId,
    });
    expect(f.store.completeEnrichmentAttempt).toHaveBeenCalledExactlyOnceWith({
      fence: {
        attemptId: testUuid(0xce10),
        expectedGeneration: data.generation,
        claimToken: token,
      },
      result: accepted,
      correlationId: data.correlationId,
    });
    expect(f.stepResults).toEqual([result]);
    const history = JSON.stringify({ result, steps: f.stepResults });
    for (const secret of [profile, address, token, metadata.requestId])
      expect(history).not.toContain(secret);
    expect([...f.stepNames]).toEqual(["enrich-and-settle-member-0"]);
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
  });

  it.each([
    { state: "completed", contactMethodId: contactId },
    { state: "miss", reasonCode: "not_found" },
    { state: "miss", reasonCode: "work_only" },
    { state: "blocked", reasonCode: "suppressed" },
    { state: "held", reasonCode: "role_inactive" },
    { state: "held", reasonCode: "provider_not_configured" },
  ] satisfies EnrichmentSettledWorkState[])(
    "does not dispatch a resolved %j decision",
    async (workState) => {
      const f = fixture();
      f.store.claimEnrichmentAttempt.mockResolvedValue({
        outcome: "resolved",
        workState,
      });
      expect((await f.run()).result).toEqual({
        outcome: "resolved",
        workState,
      });
      expect(f.enrich).not.toHaveBeenCalled();
      expect(f.store.completeEnrichmentAttempt).not.toHaveBeenCalled();
    },
  );

  it.each([
    "retry_budget",
    "person_spacing",
    "person_in_flight",
    "call_gate",
    "provider_cooldown",
    "publication_order",
  ] as const)(
    "sleeps on persisted %s, then obtains a fresh admission",
    async (reason) => {
      const f = fixture();
      f.store.claimEnrichmentAttempt.mockResolvedValueOnce({
        outcome: "resolved",
        workState: f.waiting(reason),
      });
      const { result, ctx } = await f.run();
      expect(result).toEqual({ outcome: "settled", workState: completed });
      expect(f.store.claimEnrichmentAttempt).toHaveBeenCalledTimes(2);
      expect(f.store.acknowledgeEnrichmentDelivery).toHaveBeenCalledTimes(2);
      for (const [command] of f.store.claimEnrichmentAttempt.mock.calls)
        expect(command).toMatchObject({
          expectedClaimToken: null,
          expectedDeliveryOrdinal: data.deliveryOrdinal,
        });
      expect(f.enrich).toHaveBeenCalledExactlyOnceWith(
        { profileUrl: profile },
        {
          correlationId: data.correlationId,
          deadline: new Date(start + 90_000),
        },
      );
      expect(ctx.step.sleepUntil).toHaveBeenCalledWith(
        "wait-for-enrichment-admission-0",
        new Date(start + 60_000),
      );
      expect([...f.stepNames]).toEqual([
        "enrich-and-settle-member-0",
        "enrich-and-settle-member-1",
      ]);
    },
  );

  it.each(["provider_rate_limited", "provider_unavailable"] as const)(
    "uses durable %s settlement as the wait authority, with no SDK retry",
    async (errorCode) => {
      const f = fixture();
      f.enrich.mockResolvedValueOnce({
        outcome: "failed",
        errorCode,
        dispatched: true,
        metadata: { ...metadata, retryAfterMs: 60_000 },
      });
      f.store.failEnrichmentAttempt.mockResolvedValueOnce({
        outcome: "settled",
        workState: f.waiting(errorCode),
      });
      expect((await f.run()).result).toEqual({
        outcome: "settled",
        workState: completed,
      });
      expect(f.enrich).toHaveBeenCalledTimes(2);
      expect(f.store.claimEnrichmentAttempt).toHaveBeenCalledTimes(2);
      expect(f.slept).toHaveLength(1);
      expect(f.store.failEnrichmentAttempt).toHaveBeenCalledTimes(1);
      expect(f.store.completeEnrichmentAttempt).toHaveBeenCalledTimes(1);
    },
  );

  it("never turns a second ambiguous settlement into a third call", async () => {
    const f = fixture();
    f.enrich.mockRejectedValue(new Error(`${profile} ${address}`));
    f.store.failEnrichmentAttempt.mockResolvedValueOnce({
      outcome: "settled",
      workState: f.waiting("provider_unavailable"),
    });
    expect((await f.run()).result).toEqual({
      outcome: "settled",
      workState: {
        state: "failed",
        reasonCode: "ambiguous",
        nextEligibleAt: null,
      },
    });
    expect(f.enrich).toHaveBeenCalledTimes(2);
    expect(f.store.claimEnrichmentAttempt).toHaveBeenCalledTimes(2);
    expect(f.store.completeEnrichmentAttempt).not.toHaveBeenCalled();
    expect(JSON.stringify(f.stepResults)).not.toContain(address);
  });

  it.each([
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
  ] as const)(
    "persists the exact %s account halt without a retry",
    async (errorCode) => {
      const f = fixture();
      const workState: EnrichmentSettledWorkState = {
        state: "held",
        reasonCode: errorCode,
      };
      f.enrich.mockResolvedValue({
        outcome: "failed",
        errorCode,
        dispatched: true,
        metadata,
      });
      f.store.failEnrichmentAttempt.mockResolvedValue({
        outcome: "settled",
        workState,
      });
      expect((await f.run()).result).toEqual({ outcome: "settled", workState });
      expect(f.store.failEnrichmentAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          result: { outcome: "failed", errorCode, dispatched: true, metadata },
        }),
      );
      expect(f.enrich).toHaveBeenCalledTimes(1);
      expect(f.slept).toHaveLength(0);
    },
  );

  it.each(["provider_invalid_request", "provider_response_malformed"] as const)(
    "retains the %s terminal result and cost without repeating it",
    async (errorCode) => {
      const f = fixture();
      const workState: EnrichmentSettledWorkState = {
        state: "failed",
        reasonCode: errorCode,
        nextEligibleAt: null,
      };
      f.enrich.mockResolvedValue({
        outcome: "failed",
        errorCode,
        dispatched: true,
        metadata,
      });
      f.store.failEnrichmentAttempt.mockResolvedValue({
        outcome: "settled",
        workState,
      });
      expect((await f.run()).result).toEqual({ outcome: "settled", workState });
      expect(f.store.failEnrichmentAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          result: { outcome: "failed", errorCode, dispatched: true, metadata },
        }),
      );
      expect(f.enrich).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(f.stepResults)).not.toContain(metadata.requestId);
    },
  );

  it("a personal-email miss completes through the atomic command and does not fetch again", async () => {
    const f = fixture();
    f.enrich.mockResolvedValue({
      ...accepted,
      value: {
        identityMatch: "matched",
        personalObservations: [],
        discardedBusinessCount: 1,
        unrecognizedStatusCount: 0,
      },
    });
    f.store.completeEnrichmentAttempt.mockResolvedValue({
      outcome: "settled",
      workState: { state: "miss", reasonCode: "work_only" },
    });
    expect((await f.run()).result).toEqual({
      outcome: "settled",
      workState: { state: "miss", reasonCode: "work_only" },
    });
    expect(f.enrich).toHaveBeenCalledTimes(1);
    expect(f.store.completeEnrichmentAttempt).toHaveBeenCalledTimes(1);
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
  });

  it("does not reuse an expired permit when the sensitive step starts late", async () => {
    const f = fixture();
    const receipt = f.admitted();
    if (receipt.outcome !== "admitted") throw new Error("fixture_shape");
    f.store.claimEnrichmentAttempt.mockResolvedValue({
      ...receipt,
      permit: {
        ...receipt.permit,
        acquiredAt: new Date(start - 20_000).toISOString(),
        expiresAt: new Date(start + 20_000).toISOString(),
      },
    });
    await f.run();
    expect(f.enrich).not.toHaveBeenCalled();
    expect(f.store.failEnrichmentAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          errorCode: "provider_timeout",
          dispatched: false,
        }),
      }),
    );
  });

  it("returns controlled reconciliation with no persisted fence or provider call", async () => {
    const f = fixture();
    f.store.claimEnrichmentAttempt.mockResolvedValue({
      outcome: "reconciliation_required",
      workItemId: data.workItemId,
      fence: {
        attemptId: testUuid(0xce10),
        expectedGeneration: data.generation,
        claimToken: token,
      },
    });
    expect((await f.run()).result).toEqual({
      outcome: "reconciliation_required",
    });
    expect(f.enrich).not.toHaveBeenCalled();
    expect(JSON.stringify(f.stepResults)).not.toContain(token);
  });

  it.each(["stale", "not_found"] as const)(
    "does not retry a %s claim",
    async (outcome) => {
      const f = fixture();
      f.store.claimEnrichmentAttempt.mockResolvedValue({ outcome });
      expect((await f.run()).result).toEqual({ outcome });
      expect(f.enrich).not.toHaveBeenCalled();
      expect(f.slept).toHaveLength(0);
    },
  );

  it.each([
    "acknowledgeEnrichmentDelivery",
    "claimEnrichmentAttempt",
    "completeEnrichmentAttempt",
  ] as const)(
    "throws a fixed error inside the step when %s is uncertain",
    async (method) => {
      const f = fixture();
      f.store[method].mockRejectedValue(new Error(`${profile} ${address}`));
      const { error } = await f.run();
      expect(error).toMatchObject({ message: "enrichment_member_unavailable" });
      expect(f.stepErrors).toHaveLength(1);
      expect(f.stepErrors[0]).toEqual(
        new Error("enrichment_member_unavailable"),
      );
      expect(f.stepResults).toEqual([]);
      expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
      expect(f.store.failUnadmittedEnrichmentWork).not.toHaveBeenCalled();
    },
  );

  it("a lost committed answer re-enters admission and cannot repeat the paid call", async () => {
    const f = fixture();
    f.store.completeEnrichmentAttempt.mockImplementationOnce(async () => {
      f.store.claimEnrichmentAttempt.mockResolvedValue({
        outcome: "resolved",
        workState: completed,
      });
      throw new Error(address);
    });
    expect((await f.run()).error).toMatchObject({
      message: "enrichment_member_unavailable",
    });
    expect((await f.run()).result).toEqual({
      outcome: "resolved",
      workState: completed,
    });
    expect(f.enrich).toHaveBeenCalledTimes(1);
    expect(f.store.completeEnrichmentAttempt).toHaveBeenCalledTimes(1);
  });

  it("an unsettled possible call is fenced on re-entry and leaves another member's completion intact", async () => {
    const f = fixture();
    const unrelated = fixture({
      ...data,
      workItemId: testUuid(0xce20),
      membershipId: testUuid(0xce21),
    });
    expect((await unrelated.run()).result).toEqual({
      outcome: "settled",
      workState: completed,
    });
    f.store.completeEnrichmentAttempt.mockImplementationOnce(async () => {
      f.store.claimEnrichmentAttempt.mockResolvedValue({ outcome: "stale" });
      throw new Error(address);
    });
    expect((await f.run()).error).toMatchObject({
      message: "enrichment_member_unavailable",
    });
    expect((await f.run()).result).toEqual({ outcome: "stale" });
    expect(f.enrich).toHaveBeenCalledTimes(1);
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
    expect(f.store.failUnadmittedEnrichmentWork).not.toHaveBeenCalled();
    expect(unrelated.store.completeEnrichmentAttempt).toHaveBeenCalledTimes(1);
    expect(unrelated.store.failEnrichmentAttempt).not.toHaveBeenCalled();
  });

  it.each(["acknowledged", "replayed"] as const)(
    "defers after 32 claimed waits with %s delivery, without any terminal or paid write",
    async (outcome) => {
      const f = fixture();
      f.store.acknowledgeEnrichmentDelivery.mockResolvedValue({ outcome });
      f.store.claimEnrichmentAttempt.mockImplementation(async () => ({
        outcome: "resolved",
        workState: f.waiting(),
      }));
      const { result } = await f.run();
      expect(result).toEqual({
        outcome: "deferred",
        workItemId: data.workItemId,
        generation: data.generation,
        nextEligibleAt: new Date(start + 32 * 60_000).toISOString(),
      });
      expect(f.store.claimEnrichmentAttempt).toHaveBeenCalledTimes(32);
      expect(f.slept).toHaveLength(31);
      expect(f.stepResults).toHaveLength(32);
      expect(f.store.failUnadmittedEnrichmentWork).not.toHaveBeenCalled();
      expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
      expect(f.store.completeEnrichmentAttempt).not.toHaveBeenCalled();
      expect(f.enrich).not.toHaveBeenCalled();
      // There is deliberately no local ordinal, recovery count, or paid budget
      // mutation. M4 suite40 must prove this persisted claimed wait is discoverable
      // and its successor ordinal does not spend the lost-fanout allowance.
      for (const [command] of f.store.acknowledgeEnrichmentDelivery.mock.calls)
        expect(command.expectedDeliveryOrdinal).toBe(data.deliveryOrdinal);
    },
  );

  it("rejects malformed or sensitive event fields before any database operation", async () => {
    const f = fixture();
    const { error } = await f.run({ ...data, profileUrl: profile });
    expect(error).toMatchObject({ name: "EventValidationError" });
    expect(JSON.stringify(error)).not.toContain(profile);
    expect(f.store.acknowledgeEnrichmentDelivery).not.toHaveBeenCalled();
    expect(f.enrich).not.toHaveBeenCalled();
  });
});

describe("member delivery failure callback", () => {
  it("is registered and only marks exact unadmitted transport failure", async () => {
    const f = fixture();
    expect(typeof f.fn.opts.onFailure).toBe("function");
    expect(await deadLetterEnrichmentMember(f.store, data)).toEqual({
      outcome: "failed",
    });
    expect(
      f.store.failUnadmittedEnrichmentWork,
    ).toHaveBeenCalledExactlyOnceWith({
      workItemId: data.workItemId,
      expectedGeneration: data.generation,
      expectedClaimToken: null,
      requestOutboxId: data.requestOutboxId,
      expectedDeliveryOrdinal: data.deliveryOrdinal,
      errorCode: "dispatch_failed",
      correlationId: data.correlationId,
    });
    expect(f.enrich).not.toHaveBeenCalled();
  });

  it("cannot fail a stale generation, request, membership or delivery", async () => {
    const f = fixture();
    f.store.acknowledgeEnrichmentDelivery.mockResolvedValue({
      outcome: "stale",
    });
    expect(await deadLetterEnrichmentMember(f.store, data)).toEqual({
      outcome: "stale",
    });
    expect(f.store.failUnadmittedEnrichmentWork).not.toHaveBeenCalled();
  });

  it("leaves a current processing or paid owner to recovery", async () => {
    const f = fixture();
    f.store.failUnadmittedEnrichmentWork.mockResolvedValue({
      outcome: "stale",
    });
    expect(await deadLetterEnrichmentMember(f.store, data)).toEqual({
      outcome: "stale",
    });
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
  });

  it("redacts a callback driver error and refuses invalid envelopes", async () => {
    const f = fixture();
    f.store.failUnadmittedEnrichmentWork.mockRejectedValue(new Error(address));
    await expect(deadLetterEnrichmentMember(f.store, data)).rejects.toThrow(
      "enrichment_member_failure_unavailable",
    );
    f.store.acknowledgeEnrichmentDelivery.mockClear();
    expect(
      await deadLetterEnrichmentMember(f.store, { ...data, generation: -1 }),
    ).toEqual({ outcome: "invalid_event" });
    expect(f.store.acknowledgeEnrichmentDelivery).not.toHaveBeenCalled();
  });
});
