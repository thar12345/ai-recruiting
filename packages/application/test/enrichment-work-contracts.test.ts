import { describe, expect, it } from "vitest";
import {
  parseClaimEnrichmentAttemptCommand,
  parseClaimEnrichmentAttemptResult,
  parseCompleteEnrichmentAttemptCommand,
  parseEnrichmentAttemptFence,
  parseEnrichmentMetadata,
  parseEnrichmentOutcome,
  parseEnrichmentPolicy,
  parseEnrichmentValue,
  parseEnrichmentWorkState,
  parseFailEnrichmentAttemptCommand,
  parseFailUnadmittedEnrichmentWorkCommand,
  parseFailUnadmittedEnrichmentWorkResult,
  parseHaltEnrichmentBatchCommand,
  parseHaltEnrichmentBatchResult,
  parseRegisterEnrichmentWorkCommand,
  parseRegisterEnrichmentWorkResult,
  parseRetryEnrichmentBatchCommand,
  parseRetryEnrichmentBatchResult,
  parseSettleEnrichmentAttemptResult,
  type EnrichmentWorkState,
} from "../src/index.ts";
import {
  accepted,
  admitted,
  at,
  command,
  ids,
  later,
  policy,
} from "./enrichment-work-support.ts";

describe("stored work and policy boundaries", () => {
  it("accepts provider timeout as a persisted automatic wait reason", () => {
    expect(
      parseEnrichmentWorkState({
        state: "waiting",
        reasonCode: "provider_timeout",
        nextEligibleAt: "2026-09-07T14:01:00.000Z",
      }),
    ).toEqual({
      state: "waiting",
      reasonCode: "provider_timeout",
      nextEligibleAt: "2026-09-07T14:01:00.000Z",
    });
  });

  it("requires canonical lowercase claim and state identities", () => {
    const mixed = "Abcdefab-cdef-4abc-8def-abcdefabcdef";
    expect(
      parseClaimEnrichmentAttemptCommand({ ...command, workItemId: mixed }),
    ).toBeNull();
    expect(
      parseClaimEnrichmentAttemptCommand({
        ...command,
        expectedClaimToken: mixed,
      }),
    ).toBeNull();
    expect(
      parseEnrichmentAttemptFence({ ...admitted().fence, attemptId: mixed }),
    ).toBeNull();
    expect(
      parseEnrichmentWorkState({ state: "completed", contactMethodId: mixed }),
    ).toBeNull();
  });
  const states: EnrichmentWorkState[] = [
    { state: "queued" },
    {
      state: "processing",
      attemptId: ids.attempt,
      claimToken: ids.token,
      leaseExpiresAt: later,
    },
    { state: "waiting", reasonCode: "retry_budget", nextEligibleAt: later },
    { state: "completed", contactMethodId: ids.contact },
    { state: "miss", reasonCode: "work_only" },
    { state: "blocked", reasonCode: "suppressed" },
    { state: "held", reasonCode: "role_inactive" },
    { state: "failed", reasonCode: "ambiguous", nextEligibleAt: null },
    { state: "failed", reasonCode: "retries_exhausted", nextEligibleAt: later },
  ];
  it.each(states)(
    "accepts persisted $state facts without deriving state from time",
    (state) => {
      expect(parseEnrichmentWorkState(state)).toEqual(state);
      expect(
        parseEnrichmentWorkState({ ...state, elapsedMinutes: 999 }),
      ).toBeNull();
    },
  );
  it.each([
    { state: "cancelled" },
    { state: "failed", reasonCode: null, nextEligibleAt: null },
    {
      state: "processing",
      attemptId: null,
      claimToken: ids.token,
      leaseExpiresAt: later,
    },
    {
      state: "processing",
      attemptId: ids.attempt,
      claimToken: null,
      leaseExpiresAt: later,
    },
    { state: "completed", contactMethodId: null },
    { state: "blocked", reasonCode: "email_bounced" },
    { state: "held", reasonCode: "provider_rate_limited" },
    { state: "waiting", reasonCode: "call_gate", nextEligibleAt: null },
    {
      state: "waiting",
      reasonCode: "call_gate",
      nextEligibleAt: "2026-02-30T00:00:00.000Z",
    },
  ])("rejects contradictory or unsupported work facts %#", (state) =>
    expect(parseEnrichmentWorkState(state)).toBeNull(),
  );

  it("reads policy without defaulting missing evidence or confusing credits with money", () => {
    expect(parseEnrichmentPolicy(null)).toBeNull();
    expect(parseEnrichmentPolicy(policy())).toEqual(policy());
    expect(
      parseEnrichmentPolicy({
        ...policy(),
        creditPriceMinor: 0,
        currency: "CAD",
      }),
    ).toMatchObject({ creditPriceMinor: 0, currency: "CAD" });
    expect(
      parseEnrichmentPolicy({ ...policy(), creditPriceMinor: 1 }),
    ).toBeNull();
    expect(parseEnrichmentPolicy({ ...policy(), currency: "USD" })).toBeNull();
  });
  it.each([
    { callSpacingSeconds: 5 },
    { callPermitSeconds: 30 },
    { personCallSpacingSeconds: 59 },
    { retryBudgetAttempts: 0 },
    { retryBudgetHours: Infinity },
    { dispatchRecoveryLimit: -1 },
    { creditPriceMinor: NaN },
    { updatedAt: "yesterday" },
    { currency: "credits" },
  ])("refuses invalid policy evidence %#", (change) =>
    expect(parseEnrichmentPolicy({ ...policy(), ...change })).toBeNull(),
  );
});

describe("command fencing and strict scope", () => {
  it("no-call failure cannot impersonate an attempt or omit the redelivery fence", () => {
    const failure = {
      ...command,
      requestOutboxId: ids.outbox,
      expectedDeliveryOrdinal: 2,
      errorCode: "dispatch_failed",
    };
    expect(parseFailUnadmittedEnrichmentWorkCommand(failure)).toEqual(failure);
    for (const key of [
      "workItemId",
      "expectedGeneration",
      "expectedClaimToken",
      "requestOutboxId",
      "expectedDeliveryOrdinal",
    ]) {
      const missing = { ...failure };
      Reflect.deleteProperty(missing, key);
      expect(parseFailUnadmittedEnrichmentWorkCommand(missing)).toBeNull();
    }
    expect(
      parseFailUnadmittedEnrichmentWorkCommand({
        ...failure,
        attemptId: ids.attempt,
      }),
    ).toBeNull();
    expect(
      parseFailUnadmittedEnrichmentWorkCommand({
        ...failure,
        errorCode: "provider_timeout",
      }),
    ).toBeNull();
    expect(
      parseFailUnadmittedEnrichmentWorkCommand({ ...failure, creditsUsed: 0 }),
    ).toBeNull();
    expect(
      parseFailUnadmittedEnrichmentWorkResult({ outcome: "stale" }),
    ).toEqual({ outcome: "stale" });
  });
  it("registers only an explicit batch/request/generation expectation", () => {
    const request = {
      batchId: ids.batch,
      requestOutboxId: ids.outbox,
      generation: 0,
    };
    expect(parseRegisterEnrichmentWorkCommand(request)).toEqual(request);
    expect(
      parseRegisterEnrichmentWorkCommand({
        ...request,
        memberIds: [ids.membership],
      }),
    ).toBeNull();
    expect(
      parseRegisterEnrichmentWorkCommand({ ...request, generation: -1 }),
    ).toBeNull();
    expect(
      parseRegisterEnrichmentWorkCommand({ ...request, requestOutboxId: null }),
    ).toBeNull();
  });
  it("requires explicit claim token expectation and opaque correlation", () => {
    expect(parseClaimEnrichmentAttemptCommand(command)).toEqual(command);
    expect(
      parseClaimEnrichmentAttemptCommand({
        ...command,
        expectedClaimToken: ids.token,
      }),
    ).toMatchObject({ expectedClaimToken: ids.token });
    const missing = { ...command };
    Reflect.deleteProperty(missing, "expectedClaimToken");
    expect(parseClaimEnrichmentAttemptCommand(missing)).toBeNull();
    expect(
      parseClaimEnrichmentAttemptCommand({
        ...command,
        correlationId: "private@example.test",
      }),
    ).toBeNull();
  });
  it.each([undefined, null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    "refuses an absent or invalid delivery ordinal %#",
    (expectedDeliveryOrdinal) => {
      expect(
        parseClaimEnrichmentAttemptCommand({
          ...command,
          expectedDeliveryOrdinal,
        }),
      ).toBeNull();
    },
  );
  it("requires the delivery ordinal independently of correlation and token", () => {
    const missing = { ...command };
    Reflect.deleteProperty(missing, "expectedDeliveryOrdinal");
    expect(parseClaimEnrichmentAttemptCommand(missing)).toBeNull();
    expect(
      parseClaimEnrichmentAttemptCommand({
        ...command,
        expectedDeliveryOrdinal: Number.MAX_SAFE_INTEGER,
      }),
    ).toMatchObject({ expectedDeliveryOrdinal: Number.MAX_SAFE_INTEGER });
  });
  it("settlement cannot accept arbitrary generic effect keys or lose any fence operand", () => {
    const fence = admitted().fence;
    expect(parseEnrichmentAttemptFence(fence)).toEqual(fence);
    for (const key of ["attemptId", "expectedGeneration", "claimToken"]) {
      const missing = { ...fence };
      Reflect.deleteProperty(missing, key);
      expect(parseEnrichmentAttemptFence(missing)).toBeNull();
    }
    expect(
      parseEnrichmentAttemptFence({
        ...fence,
        scope: "provider_effect:instantly",
      }),
    ).toBeNull();
  });
  it("Retry exposes actor pair and exact generation, with no budget reset or member expansion inputs", () => {
    const retry = {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      batchId: ids.batch,
      expectedGeneration: 0,
      idempotencyKey: "synthetic-retry",
      correlationId: ids.correlation,
    };
    expect(parseRetryEnrichmentBatchCommand(retry)).toEqual(retry);
    for (const change of [
      { actorAuthUserId: null },
      { expectedGeneration: 1.2 },
      { resetBudget: true },
      { membershipIds: [ids.membership] },
      { idempotencyKey: " " },
    ])
      expect(
        parseRetryEnrichmentBatchCommand({ ...retry, ...change }),
      ).toBeNull();
  });
  it("halt accepts only closed account/lifecycle/dispatch reasons", () => {
    const halt = {
      batchId: ids.batch,
      expectedGeneration: 0,
      errorCode: "provider_not_configured",
      correlationId: ids.correlation,
    };
    expect(parseHaltEnrichmentBatchCommand(halt)).toEqual(halt);
    const chargedDiscovery = {
      ...halt,
      errorCode: "provider_discovery_billed",
    };
    expect(parseHaltEnrichmentBatchCommand(chargedDiscovery)).toEqual(
      chargedDiscovery,
    );
    expect(
      parseEnrichmentWorkState({
        state: "held",
        reasonCode: "provider_discovery_billed",
      }),
    ).toEqual({ state: "held", reasonCode: "provider_discovery_billed" });
    expect(
      parseHaltEnrichmentBatchCommand({
        ...halt,
        errorCode: "provider_rate_limited",
      }),
    ).toBeNull();
  });
});

describe("atomic result boundary", () => {
  it("preserves current-response observations and exact safe metadata", () => {
    expect(parseEnrichmentOutcome(accepted())).toEqual(accepted());
    const complete = {
      fence: admitted().fence,
      result: accepted(),
      correlationId: ids.correlation,
    };
    expect(parseCompleteEnrichmentAttemptCommand(complete)).toEqual(complete);
    expect(parseFailEnrichmentAttemptCommand(complete)).toBeNull();
    const failed = {
      ...complete,
      result: {
        outcome: "ambiguous",
        errorCode: "provider_timeout",
        dispatched: true,
        metadata: accepted().metadata,
      },
    };
    expect(parseFailEnrichmentAttemptCommand(failed)).toEqual(failed);
    expect(parseCompleteEnrichmentAttemptCommand(failed)).toBeNull();
  });
  it("uses shared normalization and status coherence, never a claimed verified boolean", () => {
    const value = accepted().value;
    expect(
      parseEnrichmentValue(value)?.personalObservations[0]?.normalizedValue,
    ).toBe("synthetic@example.test");
    const observation = value.personalObservations[0];
    expect(observation).toBeDefined();
    for (const change of [
      { normalizedValue: "other@example.test" },
      { providerStatus: "catch_all" },
      { verification: "invalid" },
      { providerStatus: "raw-secret" },
    ])
      expect(
        parseEnrichmentValue({
          ...value,
          personalObservations: [{ ...observation, ...change }],
        }),
      ).toBeNull();
    expect(
      parseEnrichmentValue({ ...value, unrecognizedStatusCount: 1 }),
    ).toBeNull();
  });
  it.each(["none", "uncertain"])(
    "never stores personal observations for %s identity",
    (identityMatch) => {
      expect(
        parseEnrichmentValue({ ...accepted().value, identityMatch }),
      ).toBeNull();
      const empty = {
        identityMatch,
        personalObservations: [],
        discardedBusinessCount: 0,
        unrecognizedStatusCount: 0,
      };
      expect(parseEnrichmentValue(empty)).toEqual(empty);
      expect(
        parseEnrichmentValue({ ...empty, discardedBusinessCount: 1 }),
      ).toBeNull();
    },
  );
  it("retains observed zero while rejecting malformed billing/reset evidence", () => {
    const unknown = {
      creditsUsed: null,
      requestId: null,
      retryAfterMs: null,
      rateRemaining: null,
    };
    expect(parseEnrichmentMetadata(unknown)).toEqual(unknown);
    expect(
      parseEnrichmentMetadata({
        ...unknown,
        creditsUsed: 0,
        rateRemaining: 0,
        retryAfterMs: 0,
      }),
    ).toMatchObject({ creditsUsed: 0, rateRemaining: 0, retryAfterMs: 0 });
    for (const change of [
      { creditsUsed: -1 },
      { creditsUsed: Infinity },
      { rateRemaining: 0.5 },
      { retryAfterMs: 1_800_000_000_000 },
      { requestId: "private@example.test" },
      { raw: "profile" },
    ])
      expect(parseEnrichmentMetadata({ ...unknown, ...change })).toBeNull();
    expect(
      parseEnrichmentMetadata({ ...unknown, retryAfterMs: 86_400_250 }),
    ).not.toBeNull();
  });
  it("rejects incoherent dispatch evidence and oversized observations", () => {
    expect(
      parseEnrichmentOutcome({ ...accepted(), dispatched: false }),
    ).toBeNull();
    expect(
      parseEnrichmentOutcome({
        outcome: "ambiguous",
        errorCode: "provider_timeout",
        dispatched: false,
        metadata: accepted().metadata,
      }),
    ).toBeNull();
    expect(
      parseEnrichmentValue({
        ...accepted().value,
        personalObservations: Array(51).fill(
          accepted().value.personalObservations[0],
        ),
      }),
    ).toBeNull();
  });
});

describe("database result schemas", () => {
  it("requires complete fresh admission and excludes a permit from reconciliation", () => {
    expect(parseClaimEnrichmentAttemptResult(admitted())).toEqual(admitted());
    expect(
      parseClaimEnrichmentAttemptResult({
        ...admitted(),
        permit: { ...admitted().permit, expiresAt: at },
      }),
    ).toBeNull();
    const resumed = {
      outcome: "reconciliation_required",
      workItemId: ids.work,
      fence: admitted().fence,
    };
    expect(parseClaimEnrichmentAttemptResult(resumed)).toEqual(resumed);
    expect(
      parseClaimEnrichmentAttemptResult({
        ...resumed,
        permit: admitted().permit,
      }),
    ).toBeNull();
  });
  it("distinguishes an atomic resolved state from an unfinished processing owner", () => {
    const waiting = {
      state: "waiting",
      reasonCode: "call_gate",
      nextEligibleAt: later,
    };
    expect(
      parseClaimEnrichmentAttemptResult({
        outcome: "resolved",
        workState: waiting,
      }),
    ).not.toBeNull();
    const processing = {
      state: "processing",
      attemptId: ids.attempt,
      claimToken: ids.token,
      leaseExpiresAt: later,
    };
    expect(
      parseClaimEnrichmentAttemptResult({
        outcome: "resolved",
        workState: processing,
      }),
    ).toBeNull();
    expect(
      parseSettleEnrichmentAttemptResult({
        outcome: "settled",
        workState: processing,
      }),
    ).toBeNull();
    expect(
      parseSettleEnrichmentAttemptResult({
        outcome: "settled",
        workState: { state: "blocked", reasonCode: "suppressed" },
      }),
    ).not.toBeNull();
  });
  it("preserves generation and count evidence without fabricating work for an unavailable request", () => {
    const registered = {
      outcome: "registered",
      batchId: ids.batch,
      requestOutboxId: ids.outbox,
      generation: 0,
      workItemCount: 0,
    };
    expect(parseRegisterEnrichmentWorkResult(registered)).toEqual(registered);
    for (const allContactsReusable of [true, false]) {
      expect(
        parseRegisterEnrichmentWorkResult({
          ...registered,
          allContactsReusable,
        }),
      ).toEqual({ ...registered, allContactsReusable });
    }
    expect(
      parseRegisterEnrichmentWorkResult({
        ...registered,
        allContactsReusable: "true",
      }),
    ).toBeNull();
    expect(
      parseRegisterEnrichmentWorkResult({
        outcome: "unavailable",
        workItemCount: 0,
      }),
    ).toBeNull();
    expect(
      parseRegisterEnrichmentWorkResult({ ...registered, workItemCount: -1 }),
    ).toBeNull();
    expect(
      parseHaltEnrichmentBatchResult({ outcome: "stale_generation" }),
    ).toEqual({ outcome: "stale_generation" });
  });
  it("Retry success needs a new nonempty generation, while recovering and budget waits remain explicit", () => {
    const retry = {
      outcome: "retried",
      batchId: ids.batch,
      generation: 1,
      requestOutboxId: ids.outbox,
      retriedCount: 1,
    };
    expect(parseRetryEnrichmentBatchResult(retry)).toEqual(retry);
    expect(
      parseRetryEnrichmentBatchResult({ ...retry, generation: 0 }),
    ).toBeNull();
    expect(
      parseRetryEnrichmentBatchResult({ ...retry, retriedCount: 0 }),
    ).toBeNull();
    expect(
      parseRetryEnrichmentBatchResult({
        outcome: "unavailable",
        reasonCode: "recovering",
      }),
    ).not.toBeNull();
    expect(
      parseRetryEnrichmentBatchResult({
        outcome: "retry_after",
        nextEligibleAt: later,
      }),
    ).not.toBeNull();
  });
});
