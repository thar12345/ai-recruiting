import {
  describeOutreachSendRequest,
  executeProviderEffect,
  providerEffectFollowUp,
  providerEffectTelemetry,
  raiseProviderEffectAlert,
  type ExecuteProviderEffectResult,
  type OutreachSendRequest,
  type ProviderCallContext,
  type ProviderEffectAttempt,
} from "@provena/application";
import {
  deriveProviderEffectIdentity,
  type ProviderEffectFingerprint,
} from "@provena/domain";
import { beforeEach, describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  FakeOutreachSendProvider,
  InMemoryProviderIdempotency,
  RecordingOperatorAlerts,
  syntheticPersonalData,
  TestClock,
  testUuid,
} from "../src/index.js";

const start = new Date("2026-08-31T12:00:00.000Z");
const subjectId = testUuid(11);

const fingerprint: ProviderEffectFingerprint = Object.freeze({
  effectName: "send_sequence_step",
  subjectId,
  provider: "instantly",
});

/**
 * A synthetic send seeded with values that would match every personal-data
 * detector if any of them reached an event, a log, or a trace.
 */
const sendRequest: OutreachSendRequest = Object.freeze({
  body: syntheticPersonalData.messageBody,
  candidacyId: testUuid(12),
  personId: testUuid(13),
  recipient: Object.freeze({
    emailAddress: syntheticPersonalData.emailAddress,
    kind: "email",
  }),
  subject: "A staff engineering role",
});

describe("executeProviderEffect", () => {
  let clock: TestClock;
  let idempotency: InMemoryProviderIdempotency;
  let provider: FakeOutreachSendProvider;

  beforeEach(() => {
    clock = new TestClock(start);
    idempotency = new InMemoryProviderIdempotency();
    provider = new FakeOutreachSendProvider(
      "instantly",
      () => idempotency.transactionOpen,
    );
  });

  function context(): ProviderCallContext {
    const identity = deriveProviderEffectIdentity(fingerprint);
    if (!identity.ok) {
      throw new Error("invalid test fingerprint");
    }
    return Object.freeze({
      correlationId: testUuid(14),
      deadline: new Date(clock.now().getTime() + 10_000),
      idempotencyKey: identity.value.idempotencyKey,
      providerConnectionId: testUuid(15),
      reconciliationTag: identity.value.reconciliationTag,
    });
  }

  function attempt(): ProviderEffectAttempt {
    return Object.freeze({
      fingerprint,
      perform: async () => provider.send(sendRequest, context()),
      reconcile: async () => provider.reconcile(context()),
      resourceType: "sequence_message",
    });
  }

  function run(): Promise<ExecuteProviderEffectResult> {
    return executeProviderEffect({ idempotency }, attempt(), {
      leaseSeconds: 300,
      now: clock.now(),
    });
  }

  it("contacts the person once and confirms the effect", async () => {
    const result = await run();

    expect(result).toEqual({
      externalId: "external-1",
      outcome: "confirmed",
      replayed: false,
      state: "confirmed",
    });
    expect(provider.deliveries).toHaveLength(1);
    expect(providerEffectFollowUp(result)).toBe("done");
  });

  it("never calls the provider from inside a database transaction", async () => {
    await run();
    expect(provider.observedTransactionOpen).toEqual([false]);
  });

  it("treats an empty success body as accepted but not confirmed", async () => {
    provider.behaveOnSend({ externalId: null, kind: "accept" });

    const result = await run();

    expect(result).toEqual({
      externalId: null,
      outcome: "accepted",
      replayed: false,
      state: "accepted",
    });
    expect(provider.deliveries).toHaveLength(1);
  });

  it("reconciles a lost response instead of resending", async () => {
    provider.behaveOnSend({ kind: "accept_then_lose_response" });

    const result = await run();

    expect(result.outcome).toBe("confirmed");
    expect(provider.deliveries).toHaveLength(1);

    // A second pass finds the completed record and makes no call at all.
    const replay = await run();
    expect(replay).toMatchObject({ outcome: "confirmed", replayed: true });
    expect(provider.deliveries).toHaveLength(1);
  });

  it("holds an unreconcilable effect ambiguous and never retries it", async () => {
    provider.behaveOnSend({ kind: "accept_then_lose_response" });
    provider.behaveOnReconcile({
      kind: "indeterminate",
      reasonCode: "provider_exposes_no_queryable_resource",
    });

    const result = await run();

    expect(result).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_exposes_no_queryable_resource",
      state: "ambiguous",
    });
    expect(providerEffectFollowUp(result)).toBe("alert_operator");
    expect(provider.deliveries).toHaveLength(1);

    // The store says why the claim is stuck, so an operator can list it.
    expect(
      idempotency.ambiguityOf(
        "provider_effect:instantly",
        `v1|send_sequence_step|${subjectId}`,
      ),
    ).toEqual({
      observedAt: start,
      reasonCode: "provider_exposes_no_queryable_resource",
    });

    // The follow-up an operator sees, composed the way a workflow function does.
    const alerts = new RecordingOperatorAlerts();
    if (providerEffectFollowUp(result) === "alert_operator") {
      await raiseProviderEffectAlert(
        { alerts },
        {
          effectName: fingerprint.effectName,
          reasonCode:
            result.outcome === "ambiguous" ? result.reasonCode : "unknown",
          subjectId,
        },
      );
    }
    expect(alerts.alerts).toHaveLength(1);
    expect(alerts.alerts[0]?.reasonCode).toBe(
      "provider_exposes_no_queryable_resource",
    );

    // The claim is still held, so nothing can send behind the operator's back.
    clock.advanceMs(1_000);
    const second = await run();
    expect(second.outcome).toBe("in_flight");
    expect(provider.deliveries).toHaveLength(1);
  });

  it("routes a stop through the same call context and probes without effect", async () => {
    const stopOutcome = await provider.stop({
      candidacyId: testUuid(12),
      personId: testUuid(13),
      reasonCode: "suppression_recorded",
    });
    const health = await provider.probe(context());

    expect(stopOutcome).toEqual({ externalId: null, outcome: "accepted" });
    expect(provider.stops).toHaveLength(1);
    expect(provider.deliveries).toHaveLength(0);
    expect(health.reachable).toBe(true);
  });

  it("reconciles before taking over an expired claim rather than resending blind", async () => {
    provider.behaveOnSend({ kind: "accept_then_lose_response" });
    provider.behaveOnReconcile({
      kind: "indeterminate",
      reasonCode: "provider_exposes_no_queryable_resource",
    });
    await run();
    expect(provider.deliveries).toHaveLength(1);
    const scope = "provider_effect:instantly";
    const idempotencyKey = `v1|send_sequence_step|${subjectId}`;
    expect(idempotency.ambiguityOf(scope, idempotencyKey)).not.toBeNull();

    // The lease lapses and the provider can answer again.
    clock.advanceMs(301_000);
    provider.behaveOnReconcile({ kind: "search_tagged_resources" });

    const takeover = await run();

    expect(takeover).toMatchObject({ outcome: "confirmed", replayed: true });
    expect(provider.deliveries).toHaveLength(1);
    // Taking the claim over cleared the stale ambiguity before reconciling.
    expect(idempotency.ambiguityOf(scope, idempotencyKey)).toBeNull();
  });

  it("clears a stale ambiguity on takeover even when the provider still cannot answer", async () => {
    provider.behaveOnSend({ kind: "accept_then_lose_response" });
    provider.behaveOnReconcile({
      kind: "indeterminate",
      reasonCode: "provider_exposes_no_queryable_resource",
    });
    await run();
    const scope = "provider_effect:instantly";
    const idempotencyKey = `v1|send_sequence_step|${subjectId}`;
    expect(idempotency.ambiguityOf(scope, idempotencyKey)?.observedAt).toEqual(
      start,
    );

    clock.advanceMs(301_000);
    provider.behaveOnReconcile({
      kind: "indeterminate",
      reasonCode: "provider_retention_window_elapsed",
    });

    const takeover = await run();

    expect(takeover).toMatchObject({
      outcome: "ambiguous",
      reasonCode: "provider_retention_window_elapsed",
    });
    // The mark is the takeover's own observation, not the first attempt's.
    expect(idempotency.ambiguityOf(scope, idempotencyKey)).toEqual({
      observedAt: clock.now(),
      reasonCode: "provider_retention_window_elapsed",
    });
    expect(provider.deliveries).toHaveLength(1);
  });

  it("reopens the effect only when reconciliation proves it absent", async () => {
    provider.behaveOnSend({ kind: "ambiguous_without_effect" });

    const result = await run();

    expect(result).toEqual({ outcome: "reconciled_absent", state: "pending" });
    expect(providerEffectFollowUp(result)).toBe("retry_through_outbox");
    expect(provider.deliveries).toHaveLength(0);

    provider.behaveOnSend({ externalId: "external-4", kind: "accept" });
    const retried = await run();

    expect(retried).toMatchObject({ outcome: "confirmed" });
    expect(provider.deliveries).toHaveLength(1);
  });

  it("sends once after a definite retryable rejection", async () => {
    provider.behaveOnSend({
      errorCode: "provider_503",
      kind: "reject",
      retryable: true,
    });
    const rejected = await run();
    expect(rejected).toMatchObject({ outcome: "failed", retryable: true });
    expect(provider.deliveries).toHaveLength(0);
    expect(providerEffectFollowUp(rejected)).toBe("retry_through_outbox");

    provider.behaveOnSend({ externalId: "external-2", kind: "accept" });
    const retried = await run();

    expect(retried).toMatchObject({ outcome: "confirmed" });
    expect(provider.deliveries).toHaveLength(1);
  });

  it("blocks every later attempt after a permanent rejection", async () => {
    provider.behaveOnSend({
      errorCode: "provider_422",
      kind: "reject",
      retryable: false,
    });

    const failed = await run();
    expect(failed).toMatchObject({ outcome: "failed", retryable: false });
    expect(providerEffectFollowUp(failed)).toBe("alert_operator");

    provider.behaveOnSend({ externalId: "external-3", kind: "accept" });
    const replay = await run();

    expect(replay).toMatchObject({ outcome: "failed", retryable: false });
    expect(provider.deliveries).toHaveLength(0);
  });

  it("performs exactly one effect under concurrent execution of one intent", async () => {
    const [first, second] = await Promise.all([run(), run()]);

    const outcomes = [first.outcome, second.outcome].sort();
    expect(outcomes).toEqual(["confirmed", "in_flight"]);
    expect(provider.deliveries).toHaveLength(1);
  });

  it("refuses to call when the stored request fingerprint does not match", async () => {
    await idempotency.claim({
      idempotencyKey: `v1|send_sequence_step|${subjectId}`,
      leaseSeconds: 300,
      now: clock.now(),
      requestFingerprint: "v1|something_else|" + subjectId,
      scope: "provider_effect:instantly",
    });

    const result = await run();

    expect(result).toEqual({
      outcome: "blocked",
      reason: "fingerprint_conflict",
      state: "pending",
    });
    expect(provider.deliveries).toHaveLength(0);
  });
});

describe("provider effect observability", () => {
  it("keeps the loggable send description free of address and body", () => {
    const description = describeOutreachSendRequest(sendRequest);

    expect(description).toEqual({
      bodyLength: syntheticPersonalData.messageBody.length,
      candidacyId: testUuid(12),
      channel: "email",
      personId: testUuid(13),
    });
    assertNoPersonalData("send description", description);
  });

  it("keeps effect telemetry free of personal data on every outcome", () => {
    const results: readonly ExecuteProviderEffectResult[] = [
      {
        externalId: "external-1",
        outcome: "confirmed",
        replayed: false,
        state: "confirmed",
      },
      {
        externalId: null,
        outcome: "accepted",
        replayed: true,
        state: "accepted",
      },
      { outcome: "in_flight", state: "pending" },
      { outcome: "reconciled_absent", state: "pending" },
      {
        outcome: "ambiguous",
        reasonCode: "provider_exposes_no_queryable_resource",
        state: "ambiguous",
      },
      {
        errorCode: "provider_422",
        kind: "permanent",
        outcome: "failed",
        retryable: false,
        state: "failed",
      },
      { outcome: "blocked", reason: "fingerprint_conflict", state: "pending" },
    ];

    for (const result of results) {
      assertNoPersonalData(
        `provider effect telemetry (${result.outcome})`,
        providerEffectTelemetry(fingerprint, result),
      );
    }
  });

  it("raises one deduplicated operator task for a stuck effect", async () => {
    const alerts = new RecordingOperatorAlerts();

    await raiseProviderEffectAlert(
      { alerts },
      {
        effectName: fingerprint.effectName,
        reasonCode: "provider_exposes_no_queryable_resource",
        subjectId,
      },
    );
    await raiseProviderEffectAlert(
      { alerts },
      {
        effectName: fingerprint.effectName,
        reasonCode: "provider_exposes_no_queryable_resource",
        subjectId,
      },
    );

    expect(alerts.openDedupeKeys).toEqual([
      `provider_effect:send_sequence_step:${subjectId}`,
    ]);
  });
});
