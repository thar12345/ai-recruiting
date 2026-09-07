import { describe, expect, it, vi } from "vitest";

import {
  failEnrichmentMemberDelivery,
  runEnrichmentMember,
  type ContactEnrichmentPort,
  type EnrichmentDeliveryCommand,
  type EnrichmentMemberStore,
} from "../src/index.ts";
import { accepted, admitted, at, ids } from "./enrichment-work-support.ts";

const delivery: EnrichmentDeliveryCommand = {
  target: {
    kind: "child",
    workItemId: ids.work,
    membershipId: ids.membership,
    generation: 0,
    requestOutboxId: ids.outbox,
  },
  expectedDeliveryOrdinal: 2,
  correlationId: ids.correlation,
};
const privateCanary =
  "https://www.linkedin.com/in/private-canary private+address@example.test";
function fixture() {
  const store = {
    acknowledgeEnrichmentDelivery: vi
      .fn<EnrichmentMemberStore["acknowledgeEnrichmentDelivery"]>()
      .mockResolvedValue({ outcome: "acknowledged" }),
    claimEnrichmentAttempt: vi
      .fn<EnrichmentMemberStore["claimEnrichmentAttempt"]>()
      .mockResolvedValue(admitted()),
    completeEnrichmentAttempt: vi
      .fn<EnrichmentMemberStore["completeEnrichmentAttempt"]>()
      .mockResolvedValue({
        outcome: "settled",
        workState: { state: "completed", contactMethodId: ids.contact },
      }),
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
    .mockResolvedValue(accepted());
  const provider: ContactEnrichmentPort = { provider: "crust", enrich };
  const now = vi.fn(() => new Date(at));
  return {
    store,
    enrich,
    provider,
    now,
    run: (input: unknown = delivery) =>
      runEnrichmentMember({ store, provider }, input, { now }),
  };
}

describe("sensitive member operation", () => {
  it("proves the complete delivery identity before fresh admission and returns no provider data", async () => {
    const f = fixture();
    expect(await f.run()).toEqual({
      outcome: "settled",
      workState: { state: "completed", contactMethodId: ids.contact },
    });
    expect(
      f.store.acknowledgeEnrichmentDelivery,
    ).toHaveBeenCalledExactlyOnceWith(delivery);
    expect(f.store.claimEnrichmentAttempt).toHaveBeenCalledExactlyOnceWith({
      workItemId: ids.work,
      expectedGeneration: 0,
      expectedDeliveryOrdinal: delivery.expectedDeliveryOrdinal,
      expectedClaimToken: null,
      correlationId: ids.correlation,
    });
    expect(
      f.store.acknowledgeEnrichmentDelivery.mock.invocationCallOrder[0],
    ).toBeLessThan(
      f.store.claimEnrichmentAttempt.mock.invocationCallOrder[0] ?? 0,
    );
    expect(f.enrich).toHaveBeenCalledTimes(1);
  });

  it("allows the original parent acknowledgement to have already committed", async () => {
    const f = fixture();
    f.store.acknowledgeEnrichmentDelivery.mockResolvedValue({
      outcome: "replayed",
    });
    expect(await f.run()).toMatchObject({ outcome: "settled" });
    expect(f.enrich).toHaveBeenCalledTimes(1);
  });

  it("does not use a stale target, request or ordinal as admission authority", async () => {
    const f = fixture();
    f.store.acknowledgeEnrichmentDelivery.mockResolvedValue({
      outcome: "stale",
    });
    expect(await f.run()).toEqual({ outcome: "stale" });
    expect(f.store.claimEnrichmentAttempt).not.toHaveBeenCalled();
    expect(f.enrich).not.toHaveBeenCalled();
  });

  it("cannot claim a successor recovered between acknowledgement and locked admission", async () => {
    const f = fixture();
    let currentOrdinal = delivery.expectedDeliveryOrdinal;
    let recoveryCount = 1;
    let lastClaimedOrdinal: number | null = null;
    const enteredClaim = Promise.withResolvers<void>();
    const releaseClaim = Promise.withResolvers<void>();
    f.store.claimEnrichmentAttempt.mockImplementation(async (command) => {
      enteredClaim.resolve();
      await releaseClaim.promise;
      // Model the required M4 check under its work lock. Actual lock/barrier
      // enforcement is independently tested by M4's SQL suite, not by this fake.
      if (command.expectedDeliveryOrdinal !== currentOrdinal)
        return { outcome: "stale" };
      lastClaimedOrdinal = currentOrdinal;
      recoveryCount = 0;
      return admitted();
    });
    const result = f.run();
    await enteredClaim.promise;
    expect(f.store.acknowledgeEnrichmentDelivery).toHaveBeenCalledTimes(1);
    currentOrdinal += 1;
    recoveryCount += 1;
    releaseClaim.resolve();
    expect(await result).toEqual({ outcome: "stale" });
    expect(f.store.claimEnrichmentAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedDeliveryOrdinal: delivery.expectedDeliveryOrdinal,
      }),
    );
    expect(lastClaimedOrdinal).toBeNull();
    expect(recoveryCount).toBe(2);
    expect(f.enrich).not.toHaveBeenCalled();
    expect(f.store.completeEnrichmentAttempt).not.toHaveBeenCalled();
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {
      ...delivery,
      target: {
        kind: "parent",
        batchId: ids.batch,
        generation: 0,
        requestOutboxId: ids.outbox,
      },
    },
    { ...delivery, profileUrl: privateCanary },
    { ...delivery, expectedDeliveryOrdinal: -1 },
  ])("refuses malformed or parent work before ports: %j", async (input) => {
    const f = fixture();
    expect(await f.run(input)).toEqual({ outcome: "unavailable" });
    expect(f.store.acknowledgeEnrichmentDelivery).not.toHaveBeenCalled();
  });

  it.each([
    "acknowledgeEnrichmentDelivery",
    "claimEnrichmentAttempt",
    "completeEnrichmentAttempt",
  ] as const)(
    "redacts a thrown %s error without issuing another settlement",
    async (method) => {
      const f = fixture();
      f.store[method].mockRejectedValue(new Error(privateCanary));
      const result = await f.run();
      expect(result).toEqual({ outcome: "unavailable" });
      expect(JSON.stringify(result)).not.toContain(privateCanary);
      expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
      expect(f.store.failUnadmittedEnrichmentWork).not.toHaveBeenCalled();
    },
  );

  it("refuses expanded acknowledgement receipts before admission", async () => {
    const f = fixture();
    f.store.acknowledgeEnrichmentDelivery.mockResolvedValue(
      Object.assign(
        { outcome: "acknowledged" as const },
        { detail: privateCanary },
      ),
    );
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(f.enrich).not.toHaveBeenCalled();
  });

  it("discards reconciliation fences without interpreting them as permission to call", async () => {
    const f = fixture();
    f.store.claimEnrichmentAttempt.mockResolvedValue({
      outcome: "reconciliation_required",
      workItemId: ids.work,
      fence: admitted().fence,
    });
    expect(await f.run()).toEqual({ outcome: "reconciliation_required" });
    expect(f.enrich).not.toHaveBeenCalled();
  });

  it("a late permit is settled as no-dispatch timeout inside the same operation", async () => {
    const f = fixture();
    f.now.mockReturnValue(new Date("2026-09-07T14:00:15.000Z"));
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

  it("a lost provider answer records ambiguity rather than retrying the provider", async () => {
    const f = fixture();
    f.enrich.mockRejectedValue(new Error(privateCanary));
    expect(await f.run()).toEqual({
      outcome: "settled",
      workState: {
        state: "failed",
        reasonCode: "ambiguous",
        nextEligibleAt: null,
      },
    });
    expect(f.enrich).toHaveBeenCalledTimes(1);
    expect(f.store.failEnrichmentAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          outcome: "ambiguous",
          dispatched: true,
        }),
      }),
    );
  });
});

describe("exact no-call failure callback", () => {
  it("checks the original delivery before writing a no-attempt failure", async () => {
    const f = fixture();
    expect(await failEnrichmentMemberDelivery(f.store, delivery)).toEqual({
      outcome: "failed",
    });
    expect(
      f.store.failUnadmittedEnrichmentWork,
    ).toHaveBeenCalledExactlyOnceWith({
      workItemId: ids.work,
      expectedGeneration: 0,
      expectedClaimToken: null,
      requestOutboxId: ids.outbox,
      expectedDeliveryOrdinal: 2,
      errorCode: "dispatch_failed",
      correlationId: ids.correlation,
    });
    expect(f.store.claimEnrichmentAttempt).not.toHaveBeenCalled();
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
    expect(f.enrich).not.toHaveBeenCalled();
  });

  it("a callback for an older ordinal cannot close newer work", async () => {
    const f = fixture();
    f.store.acknowledgeEnrichmentDelivery.mockResolvedValue({
      outcome: "stale",
    });
    expect(await failEnrichmentMemberDelivery(f.store, delivery)).toEqual({
      outcome: "stale",
    });
    expect(f.store.failUnadmittedEnrichmentWork).not.toHaveBeenCalled();
  });

  it("processing or admitted work remains with exact M4 recovery", async () => {
    const f = fixture();
    f.store.failUnadmittedEnrichmentWork.mockResolvedValue({
      outcome: "stale",
    });
    expect(await failEnrichmentMemberDelivery(f.store, delivery)).toEqual({
      outcome: "stale",
    });
    expect(f.store.failEnrichmentAttempt).not.toHaveBeenCalled();
    expect(f.enrich).not.toHaveBeenCalled();
  });

  it.each([
    "acknowledgeEnrichmentDelivery",
    "failUnadmittedEnrichmentWork",
  ] as const)("redacts callback %s failure", async (method) => {
    const f = fixture();
    f.store[method].mockRejectedValue(new Error(privateCanary));
    expect(await failEnrichmentMemberDelivery(f.store, delivery)).toEqual({
      outcome: "unavailable",
    });
  });
});
