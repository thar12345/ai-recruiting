import {
  executeProviderEffect,
  providerEffectFollowUp,
  type ExecuteProviderEffectResult,
  type OutreachSendRequest,
  type ProviderCallContext,
  type ProviderEffectAttempt,
  type ProviderIdempotencyPort,
} from "@provena/application";
import {
  deriveProviderEffectIdentity,
  type ProviderEffectFingerprint,
  type ProviderEffectIdentity,
} from "@provena/domain";

import { testUuid } from "./clock.ts";
import { syntheticPersonalData } from "./personal-data-canary.ts";
import { FakeOutreachSendProvider } from "./provider-fakes.ts";

/**
 * The behaviour every `ProviderIdempotencyPort` implementation must show under
 * `executeProviderEffect`, written without a test runner so the in-memory fake
 * (under vitest) and the worker database adapter (under the live lane) answer
 * the same questions. Each scenario drives the executor with the fake sending
 * provider, whose delivery ledger is the count of real side effects.
 */

export type ProviderEffectConformanceBackend = Readonly<{
  idempotency: ProviderIdempotencyPort;
  /**
   * Let the held claim's lease lapse the way elapsed time would. The fake
   * advances its clock; the database backend moves the row's lease anchor
   * back, because the store anchors leases on its own transaction time.
   */
  lapseLease: (identity: ProviderEffectIdentity) => Promise<void>;
  /** The ambiguity recorded on one held claim, or null when there is none. */
  readAmbiguity: (
    identity: ProviderEffectIdentity,
  ) => Promise<Readonly<{ reasonCode: string }> | null>;
}>;

export type ProviderEffectConformanceOptions = Readonly<{
  /** A backend per scenario; nothing is shared between scenarios. */
  createBackend: () =>
    | Promise<ProviderEffectConformanceBackend>
    | ProviderEffectConformanceBackend;
  /**
   * A fresh subject per scenario. A durable store keeps rows between
   * scenarios, so reusing a subject would replay the previous scenario.
   */
  createSubjectId: () => string;
  now: () => Date;
}>;

export type ProviderEffectConformanceResult = Readonly<{
  detail: string | null;
  /** The effect the scenario claimed, so a durable backend can remove it. */
  identity: ProviderEffectIdentity;
  name: string;
  passed: boolean;
}>;

const leaseSeconds = 300;
const effectName = "send_sequence_step";
const scope = "provider_effect:instantly";

class ConformanceFailure extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "ConformanceFailure";
  }
}

function check(condition: boolean, detail: string): asserts condition {
  if (!condition) {
    throw new ConformanceFailure(detail);
  }
}

function describe(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

function checkEqual(actual: unknown, expected: unknown, label: string): void {
  check(
    describe(actual) === describe(expected),
    `${label}: expected ${describe(expected)}, got ${describe(actual)}`,
  );
}

function checkDeliveries(
  provider: FakeOutreachSendProvider,
  expected: number,
): void {
  checkEqual(provider.deliveries.length, expected, "deliveries");
}

type Scenario = Readonly<{
  name: string;
  run: (harness: Harness) => Promise<void>;
}>;

class Harness {
  readonly identity: ProviderEffectIdentity;
  readonly provider: FakeOutreachSendProvider;
  readonly #backend: ProviderEffectConformanceBackend;
  readonly #fingerprint: ProviderEffectFingerprint;
  readonly #now: () => Date;
  readonly #sendRequest: OutreachSendRequest;

  constructor(
    backend: ProviderEffectConformanceBackend,
    subjectId: string,
    now: () => Date,
  ) {
    this.#backend = backend;
    this.#now = now;
    this.#fingerprint = Object.freeze({
      effectName,
      provider: "instantly",
      subjectId,
    });
    const identity = deriveProviderEffectIdentity(this.#fingerprint);
    if (!identity.ok) {
      throw new ConformanceFailure(
        `subject id is not a valid effect subject: ${identity.error.code}`,
      );
    }
    this.identity = identity.value;
    this.provider = new FakeOutreachSendProvider("instantly");
    // Values that would trip every personal-data detector, so a backend that
    // stored the request itself would be caught by the lane's canaries.
    this.#sendRequest = Object.freeze({
      body: syntheticPersonalData.messageBody,
      candidacyId: testUuid(12),
      personId: testUuid(13),
      recipient: Object.freeze({
        emailAddress: syntheticPersonalData.emailAddress,
        kind: "email",
      }),
      subject: "A staff engineering role",
    });
  }

  get idempotency(): ProviderIdempotencyPort {
    return this.#backend.idempotency;
  }

  context(): ProviderCallContext {
    return Object.freeze({
      correlationId: testUuid(14),
      deadline: new Date(this.#now().getTime() + 10_000),
      idempotencyKey: this.identity.idempotencyKey,
      providerConnectionId: testUuid(15),
      reconciliationTag: this.identity.reconciliationTag,
    });
  }

  attempt(): ProviderEffectAttempt {
    return Object.freeze({
      fingerprint: this.#fingerprint,
      perform: async () =>
        this.provider.send(this.#sendRequest, this.context()),
      reconcile: async () => this.provider.reconcile(this.context()),
      resourceType: "sequence_message",
    });
  }

  run(): Promise<ExecuteProviderEffectResult> {
    return executeProviderEffect(
      { idempotency: this.#backend.idempotency },
      this.attempt(),
      { leaseSeconds, now: this.#now() },
    );
  }

  lapseLease(): Promise<void> {
    return this.#backend.lapseLease(this.identity);
  }

  readAmbiguity(): Promise<Readonly<{ reasonCode: string }> | null> {
    return this.#backend.readAmbiguity(this.identity);
  }
}

const scenarios: readonly Scenario[] = Object.freeze([
  {
    name: "contacts the person once and confirms the effect",
    run: async (harness) => {
      const result = await harness.run();

      checkEqual(
        result,
        {
          externalId: "external-1",
          outcome: "confirmed",
          replayed: false,
          state: "confirmed",
        },
        "result",
      );
      checkDeliveries(harness.provider, 1);
      checkEqual(providerEffectFollowUp(result), "done", "follow-up");
    },
  },
  {
    name: "treats an empty success body as accepted but not confirmed",
    run: async (harness) => {
      harness.provider.behaveOnSend({ externalId: null, kind: "accept" });

      const result = await harness.run();

      checkEqual(
        result,
        {
          externalId: null,
          outcome: "accepted",
          replayed: false,
          state: "accepted",
        },
        "result",
      );
      checkDeliveries(harness.provider, 1);
    },
  },
  {
    name: "reconciles a lost response instead of resending",
    run: async (harness) => {
      harness.provider.behaveOnSend({ kind: "accept_then_lose_response" });

      const result = await harness.run();
      checkEqual(result.outcome, "confirmed", "first outcome");
      checkDeliveries(harness.provider, 1);

      // A second pass finds the completed record and makes no call at all.
      const replay = await harness.run();
      checkEqual(replay.outcome, "confirmed", "replay outcome");
      check("replayed" in replay && replay.replayed, "replay was not replayed");
      checkDeliveries(harness.provider, 1);
    },
  },
  {
    name: "holds an unreconcilable effect ambiguous and never retries it",
    run: async (harness) => {
      harness.provider.behaveOnSend({ kind: "accept_then_lose_response" });
      harness.provider.behaveOnReconcile({
        kind: "indeterminate",
        reasonCode: "provider_exposes_no_queryable_resource",
      });

      const result = await harness.run();

      checkEqual(
        result,
        {
          outcome: "ambiguous",
          reasonCode: "provider_exposes_no_queryable_resource",
          state: "ambiguous",
        },
        "result",
      );
      checkEqual(providerEffectFollowUp(result), "alert_operator", "follow-up");
      checkDeliveries(harness.provider, 1);

      // The store says why the claim is stuck, so an operator can list it.
      checkEqual(
        await harness.readAmbiguity(),
        { reasonCode: "provider_exposes_no_queryable_resource" },
        "recorded ambiguity",
      );

      // The claim is still held, so nothing can send behind the operator's back.
      const second = await harness.run();
      checkEqual(second.outcome, "in_flight", "second outcome");
      checkDeliveries(harness.provider, 1);
    },
  },
  {
    name: "reconciles before taking over an expired claim rather than resending blind",
    run: async (harness) => {
      harness.provider.behaveOnSend({ kind: "accept_then_lose_response" });
      harness.provider.behaveOnReconcile({
        kind: "indeterminate",
        reasonCode: "provider_exposes_no_queryable_resource",
      });
      await harness.run();
      checkDeliveries(harness.provider, 1);
      check(
        (await harness.readAmbiguity()) !== null,
        "ambiguity was not recorded before the takeover",
      );

      // The lease lapses and the provider can answer again.
      await harness.lapseLease();
      harness.provider.behaveOnReconcile({ kind: "search_tagged_resources" });

      const takeover = await harness.run();

      checkEqual(takeover.outcome, "confirmed", "takeover outcome");
      check(
        "replayed" in takeover && takeover.replayed,
        "takeover was not replayed",
      );
      checkDeliveries(harness.provider, 1);
      // Taking the claim over cleared the stale ambiguity before reconciling.
      checkEqual(
        await harness.readAmbiguity(),
        null,
        "ambiguity after takeover",
      );
    },
  },
  {
    name: "clears a stale ambiguity on takeover even when the provider still cannot answer",
    run: async (harness) => {
      harness.provider.behaveOnSend({ kind: "accept_then_lose_response" });
      harness.provider.behaveOnReconcile({
        kind: "indeterminate",
        reasonCode: "provider_exposes_no_queryable_resource",
      });
      await harness.run();
      checkEqual(
        await harness.readAmbiguity(),
        { reasonCode: "provider_exposes_no_queryable_resource" },
        "first ambiguity",
      );

      await harness.lapseLease();
      harness.provider.behaveOnReconcile({
        kind: "indeterminate",
        reasonCode: "provider_retention_window_elapsed",
      });

      const takeover = await harness.run();

      checkEqual(
        takeover,
        {
          outcome: "ambiguous",
          reasonCode: "provider_retention_window_elapsed",
          state: "ambiguous",
        },
        "takeover result",
      );
      // The mark is the takeover's own observation, not the first attempt's.
      checkEqual(
        await harness.readAmbiguity(),
        { reasonCode: "provider_retention_window_elapsed" },
        "ambiguity after takeover",
      );
      checkDeliveries(harness.provider, 1);
    },
  },
  {
    name: "reopens the effect only when reconciliation proves it absent",
    run: async (harness) => {
      harness.provider.behaveOnSend({ kind: "ambiguous_without_effect" });

      const result = await harness.run();

      checkEqual(
        result,
        { outcome: "reconciled_absent", state: "pending" },
        "result",
      );
      checkEqual(
        providerEffectFollowUp(result),
        "retry_through_outbox",
        "follow-up",
      );
      checkDeliveries(harness.provider, 0);

      harness.provider.behaveOnSend({
        externalId: "external-4",
        kind: "accept",
      });
      const retried = await harness.run();

      checkEqual(retried.outcome, "confirmed", "retried outcome");
      checkDeliveries(harness.provider, 1);
    },
  },
  {
    name: "sends once after a definite retryable rejection",
    run: async (harness) => {
      harness.provider.behaveOnSend({
        errorCode: "provider_503",
        kind: "reject",
        retryable: true,
      });
      const rejected = await harness.run();
      checkEqual(
        rejected,
        {
          errorCode: "provider_503",
          kind: "transient",
          outcome: "failed",
          retryable: true,
          state: "pending",
        },
        "rejected result",
      );
      checkDeliveries(harness.provider, 0);
      checkEqual(
        providerEffectFollowUp(rejected),
        "retry_through_outbox",
        "follow-up",
      );

      harness.provider.behaveOnSend({
        externalId: "external-2",
        kind: "accept",
      });
      const retried = await harness.run();

      checkEqual(retried.outcome, "confirmed", "retried outcome");
      checkDeliveries(harness.provider, 1);
    },
  },
  {
    name: "blocks every later attempt after a permanent rejection",
    run: async (harness) => {
      harness.provider.behaveOnSend({
        errorCode: "provider_422",
        kind: "reject",
        retryable: false,
      });

      const failed = await harness.run();
      checkEqual(
        failed,
        {
          errorCode: "provider_422",
          kind: "permanent",
          outcome: "failed",
          retryable: false,
          state: "failed",
        },
        "failed result",
      );
      checkEqual(providerEffectFollowUp(failed), "alert_operator", "follow-up");

      harness.provider.behaveOnSend({
        externalId: "external-3",
        kind: "accept",
      });
      const replay = await harness.run();

      checkEqual(
        replay,
        {
          errorCode: "provider_422",
          kind: "permanent",
          outcome: "failed",
          retryable: false,
          state: "failed",
        },
        "replayed failure",
      );
      checkDeliveries(harness.provider, 0);
    },
  },
  {
    name: "performs exactly one effect under concurrent execution of one intent",
    run: async (harness) => {
      const results = await Promise.all([harness.run(), harness.run()]);

      checkDeliveries(harness.provider, 1);
      const performed = results.filter(
        (result) => "replayed" in result && !result.replayed,
      );
      checkEqual(performed.length, 1, "attempts that performed");
      // The loser either found the claim held or arrived after completion;
      // under a real store the winner may have finished before the loser's
      // claim landed, and both readings are the same guarantee.
      const others = results.filter((result) => !performed.includes(result));
      check(
        others.every(
          (result) =>
            result.outcome === "in_flight" ||
            (result.outcome === "confirmed" && result.replayed),
        ),
        `losing attempt made a call or failed: ${describe(others)}`,
      );
    },
  },
  {
    name: "refuses to call when the stored request fingerprint does not match",
    run: async (harness) => {
      await harness.idempotency.claim({
        idempotencyKey: harness.identity.idempotencyKey,
        leaseSeconds,
        now: new Date(),
        requestFingerprint: `v1|something_else|${harness.identity.idempotencyKey.slice(-36)}`,
        scope: harness.identity.scope,
      });

      const result = await harness.run();

      checkEqual(
        result,
        {
          outcome: "blocked",
          reason: "fingerprint_conflict",
          state: "pending",
        },
        "result",
      );
      checkDeliveries(harness.provider, 0);
    },
  },
]);

/** The scope every conformance effect is claimed under. */
export const providerEffectConformanceScope = scope;

export async function runProviderEffectConformance(
  options: ProviderEffectConformanceOptions,
): Promise<readonly ProviderEffectConformanceResult[]> {
  const results: ProviderEffectConformanceResult[] = [];
  for (const scenario of scenarios) {
    const harness = new Harness(
      await options.createBackend(),
      options.createSubjectId(),
      options.now,
    );
    try {
      await scenario.run(harness);
      results.push(
        Object.freeze({
          detail: null,
          identity: harness.identity,
          name: scenario.name,
          passed: true,
        }),
      );
    } catch (error) {
      results.push(
        Object.freeze({
          detail:
            error instanceof ConformanceFailure
              ? error.message
              : `threw ${error instanceof Error ? error.name : "a non-error"}`,
          identity: harness.identity,
          name: scenario.name,
          passed: false,
        }),
      );
    }
  }
  return Object.freeze(results);
}
