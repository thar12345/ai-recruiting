// @vitest-environment node

import { bindScopedSendingDatabase } from "../lib/scoped-sending-database";
import { inngestCheckpoints } from "../test/inngest-checkpoints";
import { Inngest } from "inngest";
import {
  crustKnownResponseFields,
  type CrustCapabilityDiscoveryPort,
} from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged: { fields: unknown; message: string }[] = [];

vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: unknown, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import {
  assertNoPersonalData,
  FakeSendingInfrastructureProvider,
  InMemoryProviderIdempotency,
  InMemorySendingSyncStore,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import {
  createReconcileProvider,
  type ReconcileProviderDatabase,
} from "./reconcile-provider";

const start = new Date("2026-09-10T12:00:00.000Z");
const correlationId = testUuid(0x3300);
const domainId = testUuid(0x3301);
const inboxId = testUuid(0x3302);

/** The worker handle's flat members over the in-memory fakes. */
class FakeReconcileDatabase implements ReconcileProviderDatabase {
  listMailboxHealthEvaluationCandidates = vi
    .fn<ReconcileProviderDatabase["listMailboxHealthEvaluationCandidates"]>()
    .mockResolvedValue([]);
  evaluateMailboxHealth = vi
    .fn<ReconcileProviderDatabase["evaluateMailboxHealth"]>()
    .mockImplementation(async (sendingInboxId) => ({
      outcome: "healthy",
      sendingInboxId,
    }));
  reserveCrustCapabilityProbe = vi
    .fn<ReconcileProviderDatabase["reserveCrustCapabilityProbe"]>()
    .mockResolvedValue({ outcome: "unavailable" });
  settleCrustCapabilityProbe = vi
    .fn<ReconcileProviderDatabase["settleCrustCapabilityProbe"]>()
    .mockResolvedValue({ outcome: "unavailable" });
  latchEnrichmentDiscoveryBilling = vi
    .fn<ReconcileProviderDatabase["latchEnrichmentDiscoveryBilling"]>()
    .mockResolvedValue({ outcome: "unavailable" });
  recoverEnrichmentWork = vi
    .fn<ReconcileProviderDatabase["recoverEnrichmentWork"]>()
    .mockResolvedValue({
      batchesExamined: 0,
      workItemsExamined: 0,
      parentDeliveries: [],
      childDeliveries: [],
    });
  reserveEnrichmentDelivery = vi
    .fn<ReconcileProviderDatabase["reserveEnrichmentDelivery"]>()
    .mockResolvedValue({ outcome: "unavailable" });
  acknowledgeEnrichmentDelivery = vi
    .fn<ReconcileProviderDatabase["acknowledgeEnrichmentDelivery"]>()
    .mockResolvedValue({ outcome: "stale" });
  loadEnrichmentIntent = vi
    .fn<ReconcileProviderDatabase["loadEnrichmentIntent"]>()
    .mockResolvedValue({ outcome: "unavailable" });
  readonly alerts = new RecordingOperatorAlerts();
  readonly idempotency = new InMemoryProviderIdempotency();
  readonly store: InMemorySendingSyncStore;

  constructor(clock: TestClock) {
    this.store = new InMemorySendingSyncStore({
      domains: [{ sendingDomainId: domainId }],
      inboxes: [
        {
          email: "first@reconcile-lane.example.invalid",
          sendingDomainId: domainId,
          sendingInboxId: inboxId,
        },
      ],
      now: () => clock.now(),
    });
  }

  raise = (...arguments_: Parameters<RecordingOperatorAlerts["raise"]>) =>
    this.alerts.raise(...arguments_);

  claimProviderEffect = (
    ...arguments_: Parameters<InMemoryProviderIdempotency["claim"]>
  ) => this.idempotency.claim(...arguments_);
  completeProviderEffect = (
    ...arguments_: Parameters<InMemoryProviderIdempotency["complete"]>
  ) => this.idempotency.complete(...arguments_);
  failProviderEffect = (
    ...arguments_: Parameters<InMemoryProviderIdempotency["fail"]>
  ) => this.idempotency.fail(...arguments_);
  markProviderEffectAmbiguous = (
    ...arguments_: Parameters<InMemoryProviderIdempotency["markAmbiguous"]>
  ) => this.idempotency.markAmbiguous(...arguments_);
  releaseProviderEffect = (
    ...arguments_: Parameters<InMemoryProviderIdempotency["release"]>
  ) => this.idempotency.release(...arguments_);

  listMailboxesForSync = (
    ...arguments_: Parameters<InMemorySendingSyncStore["listMailboxesForSync"]>
  ) => this.store.listMailboxesForSync(...arguments_);
  loadProviderConnectionStatus = (
    ...arguments_: Parameters<InMemorySendingSyncStore["loadConnectionStatus"]>
  ) => this.store.loadConnectionStatus(...arguments_);
  recordProviderConnectionProbe = (
    ...arguments_: Parameters<InMemorySendingSyncStore["recordConnectionProbe"]>
  ) => this.store.recordConnectionProbe(...arguments_);
  recordSendingMailboxIdentityObservation = (
    ...arguments_: Parameters<
      InMemorySendingSyncStore["recordIdentityObservation"]
    >
  ) => this.store.recordIdentityObservation(...arguments_);
  recordSendingInboxObservation = (
    ...arguments_: Parameters<InMemorySendingSyncStore["recordObservation"]>
  ) => this.store.recordObservation(...arguments_);
  recordSendingInboxProvisioned = (
    ...arguments_: Parameters<InMemorySendingSyncStore["recordProvisioned"]>
  ) => this.store.recordProvisioned(...arguments_);
}

describe("reconcile provider", () => {
  let clock: TestClock;
  let database: FakeReconcileDatabase;
  let waits: number[];

  beforeEach(() => {
    logged.length = 0;
    clock = new TestClock(start);
    database = new FakeReconcileDatabase(clock);
    waits = [];
  });

  function reconciler(
    provider: FakeSendingInfrastructureProvider | null,
    target: ReconcileProviderDatabase = database,
    discovery?: CrustCapabilityDiscoveryPort,
    observeSendingOnly = false,
    linkedInHealth?: NonNullable<
      Parameters<typeof createReconcileProvider>[5]
    >["linkedInHealth"],
  ) {
    return createReconcileProvider(
      new Inngest({ id: "reconcile-provider-test", isDev: true }),
      target,
      provider,
      {
        correlationId: () => correlationId,
        now: () => clock.now(),
        wait: async (milliseconds) => {
          waits.push(milliseconds);
        },
      },
      discovery,
      {
        observeSendingOnly,
        ...(linkedInHealth === undefined ? {} : { linkedInHealth }),
      },
    );
  }

  async function run(fn: ReturnType<typeof reconciler>) {
    return inngestCheckpoints({
      function: fn,
      events: [
        { data: { cron: "*/15 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    }).run();
  }

  it("observes LinkedIn independently when email execution is unavailable", async () => {
    const repository = {
      claimLinkedInAccountHealth: vi.fn(async () => []),
      settleLinkedInAccountHealth: vi.fn(async () => "settled" as const),
    };
    const provider = {
      observe: vi.fn(async () => ({
        outcome: "unavailable" as const,
        errorCode: "provider_unavailable" as const,
      })),
    };
    const result = await run(
      reconciler(null, database, undefined, false, {
        repository,
        provider,
        workspaceId: "12",
      }),
    );
    expect(result.error).toBeUndefined();
    expect(repository.claimLinkedInAccountHealth).toHaveBeenCalledWith({
      providerWorkspaceId: "12",
      limit: 10,
    });
    expect(provider.observe).not.toHaveBeenCalled();
    assertNoPersonalData("LinkedIn health logs", logged);
  });

  it("scoped composition refreshes health while bypassing global mailbox selection and all configuration effects", async () => {
    const selected = await database.store.listMailboxesForSync({ limit: 1 });
    const globalList = vi.fn(async () => {
      throw new Error("unrelated selection must not run");
    });
    const scopedList = vi.fn(async () => selected);
    const original = Object.assign(database, {
      listMailboxesForSync: globalList,
      listScopedSendingSyncMailboxes: scopedList,
    });
    const scoped = bindScopedSendingDatabase(
      original as unknown as Parameters<typeof bindScopedSendingDatabase>[0] &
        ReconcileProviderDatabase,
      {
        instantlyApiKey: "synthetic",
        sendingScopedAcceptance: { grantId: testUuid(0x3390) },
      },
    );
    const provider = new FakeSendingInfrastructureProvider();
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [
        {
          email: selected[0]!.email,
          accountStatus: "active",
          dailyLimit: 30,
          firstName: "Different",
          lastName: "Provider",
          setupPending: false,
          slowRampEnabled: true,
          warmupScore: 100,
          warmupStartedAt: start,
          warmupStatus: "active",
        },
      ],
    });
    provider.script("readWarmupAnalytics", {
      outcome: "accepted",
      value: [
        {
          email: selected[0]!.email,
          healthScore: 100,
          landedInbox: 1,
          landedSpam: 0,
          received: 1,
          sent: 1,
        },
      ],
    });
    const result = await run(reconciler(provider, scoped, undefined, true));
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      probed: 1,
      listed: 1,
      observed: 1,
      configured: 0,
      identityPatched: 0,
    });
    expect(database.store.connection).toMatchObject({
      status: "connected",
      lastErrorCode: null,
      lastHealthCheckAt: start,
    });
    expect(globalList).not.toHaveBeenCalled();
    expect(
      database.listMailboxHealthEvaluationCandidates,
    ).not.toHaveBeenCalled();
    expect(database.evaluateMailboxHealth).toHaveBeenCalledWith(inboxId, start);
    expect(provider.calls.map((c) => c.method)).toEqual([
      "probe",
      "readMailboxes",
      "readWarmupAnalytics",
    ]);
    expect(database.idempotency.records.size).toBe(0);
  });

  it("records the connection as not configured and touches nothing without a provider", async () => {
    const result = await run(reconciler(null));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      ambiguous: 0,
      configured: 0,
      failed: 0,
      identityPatched: 0,
      listed: 0,
      observed: 0,
      probed: 0,
      skipped: 0,
    });
    expect(database.store.connection).toMatchObject({
      lastErrorCode: "provider_not_configured",
      lastHealthCheckAt: start,
      status: "disconnected",
    });
    expect(database.store.inboxes.get(inboxId)?.lastHealthSyncAt).toBeNull();
    expect(database.idempotency.records.size).toBe(0);
    expect(database.alerts.alerts).toEqual([]);
    expect(logged.map(({ message }) => message)).toEqual([
      "sending_sync_probe",
      "sending_sync_completed",
      "enrichment_discovery_completed",
      "enrichment_recovery_completed",
      "provider_reconcile_completed",
      "mailbox_health_evaluation_completed",
    ]);
    expect(logged[0]?.fields).toEqual({
      errorCode: "provider_not_configured",
      status: "disconnected",
    });
    assertNoPersonalData("reconcile logs", logged);
  });

  it("evaluates complete mailbox-health windows in its own scheduled checkpoint", async () => {
    database.listMailboxHealthEvaluationCandidates.mockResolvedValue([inboxId]);
    database.evaluateMailboxHealth.mockResolvedValue({
      outcome: "halted",
      sendingInboxId: inboxId,
    });

    const result = await run(reconciler(null));

    expect(result.error).toBeUndefined();
    expect(database.listMailboxHealthEvaluationCandidates).toHaveBeenCalledWith(
      100,
    );
    expect(database.evaluateMailboxHealth).toHaveBeenCalledWith(inboxId, start);
    expect(logged.at(-1)).toEqual({
      fields: {
        already_halted_count: 0,
        evaluated_count: 1,
        halted_count: 1,
        unknown_count: 0,
      },
      message: "mailbox_health_evaluation_completed",
    });
    assertNoPersonalData("mailbox health logs", logged);
  });

  it("retries a failed mailbox-health checkpoint without hiding the cause", async () => {
    const outage = new Error("synthetic health database outage");
    database.listMailboxHealthEvaluationCandidates.mockRejectedValue(outage);

    const result = await run(reconciler(null));

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      cause: { message: outage.message, name: "Error" },
      message: "mailbox_health_evaluation_failed",
    });
  });

  it("observes a live mailbox through the provider and configures it once", async () => {
    const provider = new FakeSendingInfrastructureProvider();
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [
        {
          accountStatus: "active",
          dailyLimit: 30,
          email: "first@reconcile-lane.example.invalid",
          firstName: "Sample",
          lastName: "Mailbox",
          setupPending: false,
          slowRampEnabled: null,
          warmupScore: 60,
          warmupStartedAt: new Date(start.getTime() - 3_600_000),
          warmupStatus: "active",
        },
      ],
    });

    const result = await run(reconciler(provider));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      configured: 1,
      listed: 1,
      observed: 1,
      probed: 1,
    });
    expect(database.store.connection?.status).toBe("connected");
    expect(database.store.inboxes.get(inboxId)).toMatchObject({
      providerMappingId: expect.any(String),
      warmupStatus: "warming",
    });
    expect(waits).toEqual([]);
    expect(
      logged.find(({ message }) => message === "provider_reconcile_completed"),
    ).toEqual({
      fields: {
        ambiguous_count: 0,
        configured_count: 1,
        failed_count: 0,
        identity_patched_count: 0,
        listed_count: 1,
        observed_count: 1,
        probed_count: 1,
        skipped_count: 0,
      },
      message: "provider_reconcile_completed",
    });
    assertNoPersonalData("reconcile logs", logged);
  });

  it("throws an opaque failure carrying the database cause so Inngest retries", async () => {
    const outage = new Error("connection refused at 127.0.0.1:54322");
    const failing: ReconcileProviderDatabase = {
      ...database,
      recordProviderConnectionProbe: vi.fn().mockRejectedValue(outage),
    };

    const result = await run(reconciler(null, failing));

    expect(result.result).toBeUndefined();
    // The test engine serializes the thrown error the way Inngest persists it,
    // so the cause survives as its message and name rather than by identity.
    expect(result.error).toMatchObject({
      cause: { message: outage.message, name: "Error" },
      message: "provider_reconcile_failed",
    });
    expect(logged).toEqual([]);
  });

  it("runs from a bare invocation the way the runtime lane calls it", async () => {
    const result = await inngestCheckpoints({
      function: reconciler(null),
    }).run();

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ probed: 0 });
  });

  it("contains enrichment recovery failure without retrying Instantly", async () => {
    database.recoverEnrichmentWork.mockRejectedValue(
      new Error("synthetic private driver detail"),
    );
    const probe = vi.spyOn(database, "recordProviderConnectionProbe");
    const result = await run(reconciler(null));
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ probed: 0 });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(
      logged.find((entry) => entry.message === "enrichment_recovery_completed")
        ?.fields,
    ).toMatchObject({ outcome: "unavailable", unavailable_count: 1 });
    expect(JSON.stringify(logged)).not.toContain("private driver");
  });

  it("runs the independent recovery scan even when Instantly fails", async () => {
    const failing = {
      ...database,
      recordProviderConnectionProbe: vi
        .fn()
        .mockRejectedValue(new Error("offline")),
    };
    const result = await run(reconciler(null, failing));
    expect(result.error).toMatchObject({
      message: "provider_reconcile_failed",
    });
    expect(database.recoverEnrichmentWork).toHaveBeenCalledTimes(1);
    expect(database.recoverEnrichmentWork).toHaveBeenCalledWith({
      batchLimit: 100,
      workItemLimit: 100,
      correlationId,
    });
  });
  function discovery(billing = false): CrustCapabilityDiscoveryPort {
    const metadata = {
      creditsUsed: billing ? 1.25 : null,
      requestId: "synthetic-private-diagnostic",
      retryAfterMs: null,
      rateRemaining: null,
    };
    return {
      provider: "crust",
      discover: vi.fn().mockResolvedValue({
        outcome: "available",
        value: {
          inventory: {
            apiVersion: "2025-11-01",
            tokenLimitRpm: null,
            endpoints: {
              search: {
                capability: "search",
                path: "/person/search",
                access: "granted",
                effectiveRateLimitRpm: 30,
                fields: crustKnownResponseFields.map((field) => ({
                  field,
                  availability: "enabled",
                })),
              },
              profileEnrich: {
                capability: "profile_enrich",
                path: "/person/enrich",
                access: "granted",
                effectiveRateLimitRpm: 15,
                fields: crustKnownResponseFields.map((field) => ({
                  field,
                  availability: "enabled",
                })),
              },
              contactEnrichment: {
                capability: "contact_enrichment",
                path: "/person/contact/enrich",
                access: "granted",
                effectiveRateLimitRpm: 15,
                fields: crustKnownResponseFields.map((field) => ({
                  field,
                  availability: "enabled",
                })),
              },
            },
          },
          creditsRemaining: null,
        },
        receipts: [
          { endpoint: "permissions", httpStatus: 200, metadata },
          {
            endpoint: "credits",
            httpStatus: 200,
            metadata: { ...metadata, creditsUsed: null },
          },
        ],
      }),
    };
  }
  function admitDiscovery() {
    database.reserveCrustCapabilityProbe.mockImplementation(
      async (command) => ({
        outcome: "admitted",
        lease: {
          connectionId: testUuid(0x3399),
          probeToken: command.probeToken,
          startedAt: start.toISOString(),
          expiresAt: new Date(start.valueOf() + 30_000).toISOString(),
          tokenLimitRpm: null,
        },
      }),
    );
    database.settleCrustCapabilityProbe.mockResolvedValue({
      outcome: "recorded",
    });
    database.latchEnrichmentDiscoveryBilling.mockResolvedValue({
      outcome: "latched",
    });
  }
  async function scheduled(
    run: ReturnType<typeof inngestCheckpoints>,
    name: string,
  ) {
    for (let n = 0; n < 20; n++) {
      const pending = await run.discover();
      if (pending.kind !== "planned")
        throw new Error("Expected synthetic scheduled steps.");
      const target = pending.steps.find((step) => step.name === name);
      if (target) return { pending, target };
      const next = pending.steps.find(
        (step) => step.name !== "sync-sending-infrastructure",
      );
      if (!next) throw new Error("Expected synthetic Crust progression.");
      const executed = await run.execute(next.id);
      if (executed.kind !== "step" || executed.error)
        throw new Error("Unexpected synthetic intermediate failure.");
    }
    throw new Error("Synthetic step was not reached.");
  }
  it.each([false, true])(
    "Instantly checkpoints while Crust %s settlement fails, then retries only retained evidence",
    async (billing) => {
      admitDiscovery();
      const provider = discovery(billing);
      const sending = vi.spyOn(database, "recordProviderConnectionProbe");
      const mutation = billing
        ? database.latchEnrichmentDiscoveryBilling
        : database.settleCrustCapabilityProbe;
      mutation.mockRejectedValueOnce(new Error("synthetic-private-db-error"));
      const run = inngestCheckpoints({
        function: reconciler(null, database, provider),
      });
      const name = billing
        ? "latch-crust-discovery-billing"
        : "settle-crust-discovery-observation";
      const before = await scheduled(run, name);
      expect(before.pending.steps.map((step) => step.name)).toContain(
        "sync-sending-infrastructure",
      );
      const failure = await run.execute(before.target.id);
      expect(failure).toMatchObject({
        kind: "step",
        error: expect.objectContaining({
          message: billing
            ? "enrichment_discovery_billing_unavailable"
            : "enrichment_discovery_settlement_unavailable",
        }),
      });
      const independent = await scheduled(run, "sync-sending-infrastructure");
      expect(independent.pending.steps.map((step) => step.name)).toContain(
        name,
      );
      expect(await run.execute(independent.target.id)).toMatchObject({
        kind: "step",
        error: undefined,
      });
      expect(sending).toHaveBeenCalledTimes(1);
      expect((await run.run()).error).toBeUndefined();
      expect(provider.discover).toHaveBeenCalledTimes(1);
      expect(database.reserveCrustCapabilityProbe).toHaveBeenCalledTimes(1);
      expect(mutation).toHaveBeenCalledTimes(2);
      expect(mutation.mock.calls[1]).toEqual(mutation.mock.calls[0]);
      expect(sending).toHaveBeenCalledTimes(1);
    },
  );
  it("Crust checkpoints while Instantly fails and its retry reuses the observed Crust proof", async () => {
    admitDiscovery();
    const provider = discovery();
    const sending = vi
      .spyOn(database, "recordProviderConnectionProbe")
      .mockRejectedValueOnce(new Error("synthetic-database-failure"));
    const run = inngestCheckpoints({
      function: reconciler(null, database, provider),
    });
    const first = await scheduled(run, "sync-sending-infrastructure");
    expect(first.pending.steps.map((step) => step.name)).toContain(
      "checkpoint-crust-probe-correlation",
    );
    expect(await run.execute(first.target.id)).toMatchObject({
      kind: "step",
      error: expect.objectContaining({ message: "provider_reconcile_failed" }),
    });
    const crust = await scheduled(run, "settle-crust-discovery-observation");
    expect(crust.pending.steps.map((step) => step.name)).toContain(
      "sync-sending-infrastructure",
    );
    expect(await run.execute(crust.target.id)).toMatchObject({
      kind: "step",
      error: undefined,
    });
    expect(database.settleCrustCapabilityProbe).toHaveBeenCalledTimes(1);
    expect((await run.run()).error).toBeUndefined();
    expect(provider.discover).toHaveBeenCalledTimes(1);
    expect(database.settleCrustCapabilityProbe).toHaveBeenCalledTimes(1);
    expect(sending).toHaveBeenCalledTimes(2);
  });
});
