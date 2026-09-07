// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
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
    );
  }

  async function run(fn: ReturnType<typeof reconciler>) {
    return new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "*/15 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
  }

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
      "enrichment_recovery_completed",
      "provider_reconcile_completed",
    ]);
    expect(logged[0]?.fields).toEqual({
      errorCode: "provider_not_configured",
      status: "disconnected",
    });
    assertNoPersonalData("reconcile logs", logged);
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
    expect(logged.at(-1)).toEqual({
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
    const result = await new InngestTestEngine({
      function: reconciler(null),
    }).execute();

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
});
