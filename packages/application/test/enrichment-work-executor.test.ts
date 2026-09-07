import { describe, expect, it, vi } from "vitest";
import {
  executeEnrichmentWork,
  type ContactEnrichmentOutcome,
  type ContactEnrichmentPort,
  type EnrichmentWorkPort,
} from "../src/index.ts";
import {
  accepted,
  admitted,
  at,
  command,
  ids,
} from "./enrichment-work-support.ts";

function fixture() {
  const claim = vi
    .fn<EnrichmentWorkPort["claimEnrichmentAttempt"]>()
    .mockResolvedValue(admitted());
  const complete = vi
    .fn<EnrichmentWorkPort["completeEnrichmentAttempt"]>()
    .mockResolvedValue({
      outcome: "settled",
      workState: { state: "completed", contactMethodId: ids.contact },
    });
  const fail = vi
    .fn<EnrichmentWorkPort["failEnrichmentAttempt"]>()
    .mockResolvedValue({
      outcome: "settled",
      workState: {
        state: "failed",
        reasonCode: "ambiguous",
        nextEligibleAt: null,
      },
    });
  const enrich = vi
    .fn<ContactEnrichmentPort["enrich"]>()
    .mockResolvedValue(accepted());
  const work = {
    claimEnrichmentAttempt: claim,
    completeEnrichmentAttempt: complete,
    failEnrichmentAttempt: fail,
  };
  const provider: ContactEnrichmentPort = { provider: "crust", enrich };
  const now = vi.fn(() => new Date(at));
  return {
    claim,
    complete,
    fail,
    enrich,
    now,
    run: () => executeEnrichmentWork({ work, provider }, command, { now }),
    work,
    provider,
  };
}

describe("completion-delegating enrichment executor", () => {
  it("claims, calls once outside the claim, and delegates the full result through one atomic settlement", async () => {
    const f = fixture();
    const result = await f.run();
    expect(f.claim).toHaveBeenCalledExactlyOnceWith(command);
    expect(f.enrich).toHaveBeenCalledExactlyOnceWith(
      { profileUrl: admitted().profileUrl },
      {
        correlationId: ids.correlation,
        deadline: new Date("2026-09-07T14:00:30.000Z"),
      },
    );
    expect(f.complete).toHaveBeenCalledExactlyOnceWith({
      fence: admitted().fence,
      result: accepted(),
      correlationId: ids.correlation,
    });
    expect(f.fail).not.toHaveBeenCalled();
    expect(f.claim.mock.invocationCallOrder[0]).toBeLessThan(
      f.enrich.mock.invocationCallOrder[0] ?? 0,
    );
    expect(f.enrich.mock.invocationCallOrder[0]).toBeLessThan(
      f.complete.mock.invocationCallOrder[0] ?? 0,
    );
    expect(result).toEqual({
      outcome: "settled",
      workState: { state: "completed", contactMethodId: ids.contact },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /profileUrl|linkedin|example\.test|synthetic-request|personalObservations|creditsUsed/,
    );
  });
  it.each([
    { outcome: "stale" as const },
    { outcome: "not_found" as const },
    { outcome: "unavailable" as const },
    {
      outcome: "resolved" as const,
      workState: {
        state: "waiting" as const,
        reasonCode: "call_gate" as const,
        nextEligibleAt: "2026-09-07T14:01:00.000Z",
      },
    },
    {
      outcome: "resolved" as const,
      workState: { state: "completed" as const, contactMethodId: ids.contact },
    },
    {
      outcome: "resolved" as const,
      workState: {
        state: "blocked" as const,
        reasonCode: "suppressed" as const,
      },
    },
    {
      outcome: "resolved" as const,
      workState: {
        state: "held" as const,
        reasonCode: "role_inactive" as const,
      },
    },
    {
      outcome: "resolved" as const,
      workState: {
        state: "failed" as const,
        reasonCode: "retries_exhausted" as const,
        nextEligibleAt: "2026-09-08T14:00:00.000Z",
      },
    },
  ])(
    "no-call $outcome never invokes the provider or synthesizes settlement",
    async (claim) => {
      const f = fixture();
      f.claim.mockResolvedValue(claim);
      expect(await f.run()).toEqual(claim);
      expect(f.enrich).not.toHaveBeenCalled();
      expect(f.complete).not.toHaveBeenCalled();
      expect(f.fail).not.toHaveBeenCalled();
    },
  );
  it("never turns resumed evidence into a fresh call or releases an ambiguous generic claim", async () => {
    const f = fixture();
    const resumed = {
      outcome: "reconciliation_required" as const,
      workItemId: ids.work,
      fence: admitted().fence,
    };
    f.claim.mockResolvedValue(resumed);
    expect(await f.run()).toEqual(resumed);
    expect(f.enrich).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.fail).not.toHaveBeenCalled();
  });
  it.each([
    "2026-09-07T13:59:59.999Z", // no future permit booking
    "2026-09-07T14:00:10.000Z", // deadline would touch expiry
    "2026-09-07T14:00:39.999Z", // too little remaining time
    "2026-09-07T14:00:40.000Z", // expired
    "invalid", // no trustworthy clock evidence
  ])(
    "refuses dispatch with insufficient or invalid permit time %s",
    async (time) => {
      const f = fixture();
      f.now.mockReturnValue(new Date(time));
      await f.run();
      expect(f.enrich).not.toHaveBeenCalled();
      expect(f.complete).not.toHaveBeenCalled();
      expect(f.fail).toHaveBeenCalledExactlyOnceWith({
        fence: admitted().fence,
        correlationId: ids.correlation,
        result: {
          outcome: "failed",
          errorCode: "provider_timeout",
          dispatched: false,
          metadata: {
            creditsUsed: null,
            requestId: null,
            retryAfterMs: null,
            rateRemaining: null,
          },
        },
      });
    },
  );
  it("permits a delayed start only while a full 30-second deadline stays before expiry", async () => {
    const f = fixture();
    f.now.mockReturnValue(new Date("2026-09-07T14:00:09.999Z"));
    await f.run();
    expect(f.enrich.mock.calls[0]?.[1].deadline.toISOString()).toBe(
      "2026-09-07T14:00:39.999Z",
    );
  });
  it.each([
    { workItemId: ids.batch },
    { fence: { ...admitted().fence, expectedGeneration: 1 } },
  ])("refuses misassociated admission %#", async (change) => {
    const f = fixture();
    f.claim.mockResolvedValue({ ...admitted(), ...change });
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(f.enrich).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.fail).not.toHaveBeenCalled();
  });
  it("fails closed before the store for malformed command scope", async () => {
    const f = fixture();
    expect(
      await executeEnrichmentWork(
        { work: f.work, provider: f.provider },
        { ...command, expectedGeneration: NaN },
        { now: f.now },
      ),
    ).toEqual({ outcome: "unavailable" });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.enrich).not.toHaveBeenCalled();
  });
  it("a thrown provider call is ambiguous, retains unknown billing and is never retried here", async () => {
    const f = fixture();
    f.enrich.mockRejectedValue(new Error("secret provider payload"));
    const result = await f.run();
    expect(f.enrich).toHaveBeenCalledTimes(1);
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.fail.mock.calls[0]?.[0].result).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      dispatched: true,
      metadata: {
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      },
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it.each<ContactEnrichmentOutcome>([
    {
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: {
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      },
    },
    {
      outcome: "failed",
      errorCode: "provider_rate_limited",
      dispatched: true,
      metadata: {
        creditsUsed: 0,
        requestId: "synthetic-rate",
        retryAfterMs: 1250,
        rateRemaining: 0,
      },
    },
    {
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      dispatched: true,
      metadata: {
        creditsUsed: 2,
        requestId: "synthetic-timeout",
        retryAfterMs: null,
        rateRemaining: null,
      },
    },
  ])(
    "delegates $outcome and safe cost/reset evidence without selecting retry policy",
    async (result) => {
      const f = fixture();
      f.enrich.mockResolvedValue(result);
      await f.run();
      expect(f.fail.mock.calls[0]?.[0].result).toEqual(result);
      expect(f.enrich).toHaveBeenCalledTimes(1);
      expect(f.complete).not.toHaveBeenCalled();
    },
  );
  it("discards malformed sensitive data but retains separately valid cost evidence", async () => {
    const f = fixture();
    const invalid = accepted();
    // Simulate a broken runtime adapter without weakening the production port type.
    Object.defineProperty(invalid.value, "identityMatch", {
      value: "uncertain",
    });
    f.enrich.mockResolvedValue(invalid);
    await f.run();
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.fail.mock.calls[0]?.[0].result).toEqual({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      dispatched: true,
      metadata: accepted().metadata,
    });
  });
  it("a meanwhile-suppressed membership uses the database's settlement and is never locally re-enabled", async () => {
    const f = fixture();
    f.complete.mockResolvedValue({
      outcome: "settled",
      workState: { state: "blocked", reasonCode: "suppressed" },
    });
    expect(await f.run()).toEqual({
      outcome: "settled",
      workState: { state: "blocked", reasonCode: "suppressed" },
    });
    expect(f.complete).toHaveBeenCalledTimes(1);
    expect(f.fail).not.toHaveBeenCalled();
  });
  it("a malformed metadata field does not erase independent credits or cooldown evidence", async () => {
    const f = fixture();
    f.enrich.mockResolvedValue({
      ...accepted(),
      metadata: {
        creditsUsed: 0,
        requestId: "private@example.test",
        retryAfterMs: 1250,
        rateRemaining: 0,
      },
    });
    await f.run();
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.fail.mock.calls[0]?.[0].result).toEqual({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      dispatched: true,
      metadata: {
        creditsUsed: 0,
        requestId: null,
        retryAfterMs: 1250,
        rateRemaining: 0,
      },
    });
  });
  it("stale token completion remains a no-op result", async () => {
    const f = fixture();
    f.complete.mockResolvedValue({ outcome: "stale" });
    expect(await f.run()).toEqual({ outcome: "stale" });
    expect(f.fail).not.toHaveBeenCalled();
  });
  it("unknown database commit propagates without a compensating failure or another provider call", async () => {
    const f = fixture();
    f.complete.mockRejectedValue(new Error("commit acknowledgement lost"));
    await expect(f.run()).rejects.toThrow("commit acknowledgement lost");
    expect(f.enrich).toHaveBeenCalledTimes(1);
    expect(f.fail).not.toHaveBeenCalled();
    // A subsequent run re-enters the durable claim, not the old admitted receipt.
    f.claim.mockResolvedValue({
      outcome: "reconciliation_required",
      workItemId: ids.work,
      fence: admitted().fence,
    });
    expect(await f.run()).toMatchObject({ outcome: "reconciliation_required" });
    expect(f.enrich).toHaveBeenCalledTimes(1);
  });
  it("malformed settlement results cannot leak a provider response into step output", async () => {
    const f = fixture();
    const result = {
      outcome: "settled" as const,
      workState: { state: "completed" as const, contactMethodId: ids.contact },
    };
    Object.defineProperty(result, "profileUrl", {
      value: admitted().profileUrl,
      enumerable: true,
    });
    f.complete.mockResolvedValue(result);
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(f.fail).not.toHaveBeenCalled();
  });
});
