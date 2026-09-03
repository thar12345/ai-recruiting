import {
  describeOutreachSendRequest,
  executeProviderEffect,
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
  runProviderEffectConformance,
  syntheticPersonalData,
  TestClock,
  testUuid,
  type ProviderEffectConformanceBackend,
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

/**
 * The in-memory backend the conformance suite drives. A lapsed lease is the
 * clock moving past it, and the recorded ambiguity is read straight off the
 * fake.
 */
function inMemoryBackend(clock: TestClock): ProviderEffectConformanceBackend {
  const idempotency = new InMemoryProviderIdempotency();
  return Object.freeze({
    idempotency,
    lapseLease: async () => {
      clock.advanceMs(301_000);
    },
    readAmbiguity: async (identity) => {
      const ambiguity = idempotency.ambiguityOf(
        identity.scope,
        identity.idempotencyKey,
      );
      return ambiguity === null
        ? null
        : Object.freeze({ reasonCode: ambiguity.reasonCode });
    },
  });
}

describe("executeProviderEffect conformance", () => {
  it("passes every scenario against the in-memory idempotency fake", async () => {
    const clock = new TestClock(start);
    let seed = 20;

    const results = await runProviderEffectConformance({
      createBackend: () => inMemoryBackend(clock),
      createSubjectId: () => testUuid(seed++),
      now: () => clock.now(),
    });

    expect(results.length).toBeGreaterThanOrEqual(11);
    expect(
      results
        .filter(({ passed }) => !passed)
        .map(({ detail, name }) => `${name}: ${detail ?? ""}`),
    ).toEqual([]);
    expect(
      new Set(results.map(({ identity }) => identity.idempotencyKey)).size,
    ).toBe(results.length);
  });

  it("reports a failing scenario instead of throwing", async () => {
    const clock = new TestClock(start);
    let seed = 40;
    // A store that answers every claim with a live claim held elsewhere can
    // never perform, so the first scenario must report that rather than pass.
    const results = await runProviderEffectConformance({
      createBackend: () => {
        const backend = inMemoryBackend(clock);
        return Object.freeze({
          ...backend,
          idempotency: Object.freeze({
            ...backend.idempotency,
            claim: async () => Object.freeze({ outcome: "in_flight" as const }),
          }),
        });
      },
      createSubjectId: () => testUuid(seed++),
      now: () => clock.now(),
    });

    expect(results[0]).toMatchObject({
      detail: expect.stringContaining("expected"),
      passed: false,
    });
  });
});

describe("executeProviderEffect over the in-memory fake", () => {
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

  it("never calls the provider from inside a database transaction", async () => {
    await run();
    expect(provider.observedTransactionOpen).toEqual([false]);
  });

  it("stamps an ambiguity with the observing attempt's own time", async () => {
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
    await run();

    expect(idempotency.ambiguityOf(scope, idempotencyKey)).toEqual({
      observedAt: clock.now(),
      reasonCode: "provider_retention_window_elapsed",
    });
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
    expect(alerts.alerts[0]?.reasonCode).toBe(
      "provider_exposes_no_queryable_resource",
    );
  });
});
