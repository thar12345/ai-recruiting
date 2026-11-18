import {
  mailboxConfigureEffectName,
  mailboxIdentityEffectName,
  syncSendingInfrastructure,
  type MailboxObservation,
  type SendingSyncCounts,
  type SendingSyncTelemetryEventName,
  type SendingSyncTelemetryPort,
  type SyncSendingInfrastructurePorts,
  type TelemetryRecord,
  type WarmupAnalytics,
} from "@provena/application";
import {
  deriveEffectSubject,
  identityHash,
  provenaEffectSubjectNamespace,
} from "@provena/domain";
import { createInstantlySendingInfrastructure } from "@provena/integrations/outreach/instantly";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertNoPersonalData,
  FakeSendingInfrastructureProvider,
  InMemoryProviderIdempotency,
  InMemorySendingSyncStore,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "../src/index.js";

const start = new Date("2026-09-10T12:00:00.000Z");
const correlationId = testUuid(0x3200);
const domainId = testUuid(0x3201);
const firstId = testUuid(0x3202);
const secondId = testUuid(0x3203);
const firstEmail = "first@sync-run.example.invalid";
const secondEmail = "second@sync-run.example.invalid";
const effectScope = "provider_effect:instantly";

type RecordedTelemetry = Readonly<{
  fields: TelemetryRecord;
  name: SendingSyncTelemetryEventName;
}>;

class RecordingTelemetry implements SendingSyncTelemetryPort {
  readonly events: RecordedTelemetry[] = [];

  record = (name: SendingSyncTelemetryEventName, fields: TelemetryRecord) => {
    this.events.push(Object.freeze({ fields, name }));
  };

  named(name: SendingSyncTelemetryEventName): readonly TelemetryRecord[] {
    return this.events
      .filter((event) => event.name === name)
      .map(({ fields }) => fields);
  }
}

function hoursBefore(hours: number): Date {
  return new Date(start.getTime() - hours * 3_600_000);
}

function observation(
  overrides: Partial<MailboxObservation> = {},
): MailboxObservation {
  return Object.freeze({
    accountStatus: "active",
    dailyLimit: 150,
    email: firstEmail,
    firstName: "Sample",
    lastName: "Mailbox",
    setupPending: false,
    slowRampEnabled: false,
    warmupScore: 80,
    warmupStartedAt: hoursBefore(10),
    warmupStatus: "active",
    ...overrides,
  });
}

function analytics(overrides: Partial<WarmupAnalytics> = {}): WarmupAnalytics {
  return Object.freeze({
    email: firstEmail,
    healthScore: 80,
    landedInbox: 19,
    landedSpam: 1,
    received: 21,
    sent: 20,
    ...overrides,
  });
}

function counts(overrides: Partial<SendingSyncCounts> = {}): SendingSyncCounts {
  return Object.freeze({
    ambiguous: 0,
    configured: 0,
    failed: 0,
    identityPatched: 0,
    listed: 0,
    observed: 0,
    probed: 0,
    skipped: 0,
    ...overrides,
  });
}

describe("syncSendingInfrastructure", () => {
  let clock: TestClock;
  let store: InMemorySendingSyncStore;
  let provider: FakeSendingInfrastructureProvider;
  let idempotency: InMemoryProviderIdempotency;
  let alerts: RecordingOperatorAlerts;
  let telemetry: RecordingTelemetry;
  let waits: number[];

  beforeEach(() => {
    clock = new TestClock(start);
    store = new InMemorySendingSyncStore({
      domains: [{ sendingDomainId: domainId }],
      inboxes: [
        {
          email: firstEmail,
          sendingDomainId: domainId,
          sendingInboxId: firstId,
        },
        {
          email: secondEmail,
          sendingDomainId: domainId,
          sendingInboxId: secondId,
        },
      ],
      now: () => clock.now(),
    });
    provider = new FakeSendingInfrastructureProvider();
    idempotency = new InMemoryProviderIdempotency();
    alerts = new RecordingOperatorAlerts();
    telemetry = new RecordingTelemetry();
    waits = [];
  });

  function ports(
    overrides: Partial<SyncSendingInfrastructurePorts> = {},
  ): SyncSendingInfrastructurePorts {
    return { alerts, idempotency, provider, store, telemetry, ...overrides };
  }

  function run(
    overrides: Partial<SyncSendingInfrastructurePorts> = {},
    deadlineMs = 200_000,
  ) {
    return syncSendingInfrastructure(ports(overrides), {
      batchSize: 100,
      correlationId,
      deadlineMs,
      now: () => clock.now(),
      wait: async (milliseconds) => {
        waits.push(milliseconds);
      },
    });
  }

  /** The provider reports both mailboxes; the second is scripted as given. */
  function report(
    first: Partial<MailboxObservation> = {},
    second: Partial<MailboxObservation> | null = { email: secondEmail },
    scores: readonly WarmupAnalytics[] = [
      analytics(),
      analytics({ email: secondEmail }),
    ],
  ) {
    provider.script(
      "readMailboxes",
      Object.freeze({
        outcome: "accepted",
        value: Object.freeze([
          observation(first),
          ...(second === null ? [] : [observation(second)]),
        ]),
      }),
    );
    provider.script(
      "readWarmupAnalytics",
      Object.freeze({ outcome: "accepted", value: Object.freeze(scores) }),
    );
  }

  /** Mark a mailbox as already configured so only its observation is in play. */
  async function provisioned(sendingInboxId: string, email: string) {
    await store.recordConnectionProbe({
      errorCode: null,
      provider: "instantly",
      status: "connected",
    });
    await store.recordProvisioned({ externalId: email, sendingInboxId });
  }

  function providerCalls(): readonly string[] {
    return provider.calls.map(({ method }) => method);
  }

  function assertTelemetryClean() {
    assertNoPersonalData("sync telemetry", telemetry.events);
  }

  function connectedClientStore() {
    return new InMemorySendingSyncStore({
      domains: [],
      inboxes: [
        {
          origin: "client_connected",
          email: firstEmail,
          sendingInboxId: firstId,
          sendingDomainId: null,
        },
      ],
      now: () => clock.now(),
    });
  }

  it("configures a client mailbox at 75 without warmup traffic or identity changes", async () => {
    store = connectedClientStore();
    const configure = vi.spyOn(provider, "configureMailbox");
    report(
      {
        dailyLimit: 30,
        warmupStartedAt: null,
        warmupStatus: "paused",
        firstName: "Existing",
        lastName: "Owner",
      },
      null,
    );
    const result = await run();
    expect(result).toMatchObject({
      configured: 1,
      observed: 1,
      identityPatched: 0,
    });
    expect(providerCalls()).toEqual([
      "probe",
      "readMailboxes",
      "configureMailbox",
    ]);
    expect(configure.mock.calls[0]?.[0]).toEqual({
      email: firstEmail,
      slowRamp: false,
      dailyLimit: 75,
    });
    expect(store.inboxes.get(firstId)).toMatchObject({
      warmupStatus: "ready",
      warmupStartedAt: null,
      warmupHealthScore: null,
      providerReportedDailyCap: 30,
    });
    expect(store.inboxes.get(firstId)?.providerMappingId).not.toBeNull();
    assertTelemetryClean();
  });

  it("aligns a mapped client mailbox while retaining observed capacity until a later read", async () => {
    store = connectedClientStore();
    await provisioned(firstId, firstEmail);
    report(
      {
        dailyLimit: 30,
        slowRampEnabled: true,
        warmupStartedAt: null,
        firstName: "Existing",
      },
      null,
    );
    await run();
    expect(providerCalls()).toEqual([
      "probe",
      "readMailboxes",
      "configureMailbox",
    ]);
    expect(store.inboxes.get(firstId)?.providerReportedDailyCap).toBe(30);
    report(
      {
        dailyLimit: 75,
        slowRampEnabled: false,
        warmupStartedAt: null,
        firstName: "Existing",
      },
      null,
    );
    await run();
    expect(store.inboxes.get(firstId)?.providerReportedDailyCap).toBe(75);
    expect(
      provider.calls.filter(({ method }) => method === "configureMailbox"),
    ).toHaveLength(1);
    expect(provider.calls.some(({ method }) => method === "enableWarmup")).toBe(
      false,
    );
  });

  it("keeps a client mailbox unavailable until a disabled ramp is explicitly observed", async () => {
    store = connectedClientStore();
    await provisioned(firstId, firstEmail);
    const configure = vi.spyOn(provider, "configureMailbox");
    report(
      { dailyLimit: 75, slowRampEnabled: null, warmupStartedAt: null },
      null,
    );
    await run();
    expect(configure.mock.calls[0]?.[0]).toEqual({
      email: firstEmail,
      dailyLimit: 75,
      slowRamp: false,
    });
    expect(store.inboxes.get(firstId)).toMatchObject({
      warmupStatus: "failed",
      slowRampEnabled: true,
      providerReportedDailyCap: 75,
    });
    expect(providerCalls()).toEqual([
      "probe",
      "readMailboxes",
      "configureMailbox",
    ]);
    report(
      { dailyLimit: 75, slowRampEnabled: false, warmupStartedAt: null },
      null,
    );
    await run();
    expect(store.inboxes.get(firstId)).toMatchObject({
      warmupStatus: "ready",
      slowRampEnabled: false,
      providerReportedDailyCap: 75,
    });
    expect(configure).toHaveBeenCalledTimes(1);
    assertTelemetryClean();
  });

  it("never confirms a lost client ramp change from an unknown readback", async () => {
    store = connectedClientStore();
    await provisioned(firstId, firstEmail);
    report(
      { dailyLimit: 75, slowRampEnabled: null, warmupStartedAt: null },
      null,
    );
    provider.script("configureMailbox", {
      outcome: "ambiguous",
      reasonCode: "provider_timeout",
    });
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [
        observation({
          dailyLimit: 75,
          slowRampEnabled: null,
          warmupStartedAt: null,
        }),
      ],
    });
    const first = await run();
    expect(first).toMatchObject({ ambiguous: 1, configured: 0 });
    const readEffect = () =>
      [...idempotency.records.values()].find((record) =>
        record.requestFingerprint.includes(
          "instantly_mailbox_align_sending_limits_v1",
        ),
      );
    expect(readEffect()).toBeDefined();
    expect(readEffect()?.status).not.toBe("completed");
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("failed");
    expect(alerts.alerts).toEqual([
      expect.objectContaining({
        reasonCode: "mailbox_sending_limits_unobserved",
      }),
    ]);

    clock.advanceMs(60_000);
    report(
      { dailyLimit: 75, slowRampEnabled: null, warmupStartedAt: null },
      null,
    );
    await run();
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("failed");
    // Ambiguous effects retain their claim for reconciliation rather than
    // issuing a second provider mutation without knowing the first outcome.
    expect(
      providerCalls().filter((method) => method === "configureMailbox"),
    ).toHaveLength(1);
    clock.advanceMs(60_000);
    report(
      { dailyLimit: 75, slowRampEnabled: false, warmupStartedAt: null },
      null,
    );
    await run();
    expect(store.inboxes.get(firstId)).toMatchObject({
      warmupStatus: "ready",
      slowRampEnabled: false,
    });
    expect(readEffect()?.status).not.toBe("completed");
    expect(
      providerCalls().filter((method) => method === "configureMailbox"),
    ).toHaveLength(1);
    assertTelemetryClean();
  });

  it.each([30, 75, 150, null])(
    "reconciles client configuration only with the 75 cap (%s)",
    async (dailyLimit) => {
      store = connectedClientStore();
      report(
        { dailyLimit: 30, warmupStartedAt: null, warmupStatus: "paused" },
        null,
      );
      provider.script("configureMailbox", {
        outcome: "ambiguous",
        reasonCode: "provider_timeout",
      });
      provider.script("readMailboxes", {
        outcome: "accepted",
        value: [
          observation({
            dailyLimit,
            warmupStartedAt: null,
            warmupStatus: "paused",
            firstName: "Existing",
          }),
        ],
      });
      await run();
      expect(store.inboxes.get(firstId)?.providerMappingId !== null).toBe(
        dailyLimit === 75,
      );
      expect(providerCalls()).toEqual([
        "probe",
        "readMailboxes",
        "configureMailbox",
        "readMailboxes",
      ]);
      expect(store.inboxes.get(firstId)?.providerReportedDailyCap).toBe(30);
    },
  );

  it("clears readiness when a connected mailbox disappears at the provider", async () => {
    store = connectedClientStore();
    await provisioned(firstId, firstEmail);
    report({ dailyLimit: 75, warmupStartedAt: null }, null);
    await run();
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("ready");
    provider.script("readMailboxes", { outcome: "accepted", value: [] });
    const result = await run();
    expect(result).toMatchObject({ observed: 1, configured: 0 });
    expect(store.inboxes.get(firstId)).toMatchObject({
      healthStatus: "connection_error",
      warmupStatus: "failed",
      providerReportedDailyCap: null,
    });
  });

  it("keeps client health independent of provisioned warmup analytics failures", async () => {
    store = new InMemorySendingSyncStore({
      domains: [{ sendingDomainId: domainId }],
      inboxes: [
        {
          origin: "client_connected",
          email: firstEmail,
          sendingInboxId: firstId,
          sendingDomainId: null,
        },
        {
          origin: "provisioned",
          email: secondEmail,
          sendingInboxId: secondId,
          sendingDomainId: domainId,
        },
      ],
      now: () => clock.now(),
    });
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [observation({ dailyLimit: 75, warmupStartedAt: null })],
    });
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [observation({ email: secondEmail })],
    });
    provider.script("readWarmupAnalytics", {
      outcome: "rejected",
      kind: "transient",
      errorCode: "provider_unavailable",
      retryable: true,
    });
    const result = await run({ observeOnly: true });
    expect(result).toMatchObject({ observed: 1, failed: 1 });
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("ready");
    expect(store.inboxes.get(secondId)?.lastHealthSyncAt).toBeNull();
  });

  it("observes client mailboxes without effects in observe-only mode", async () => {
    store = connectedClientStore();
    report(
      { dailyLimit: 150, warmupStartedAt: null, firstName: "Existing" },
      null,
    );
    await run({ observeOnly: true });
    expect(providerCalls()).toEqual(["probe", "readMailboxes"]);
    expect(store.inboxes.get(firstId)?.providerMappingId).toBeNull();
  });

  it("refreshes selected scoped health without configuring or changing any mailbox identity", async () => {
    report({ firstName: "Provider Name" });
    const untouched = structuredClone(store.inboxes.get(secondId));
    const scopedStore = {
      ...store,
      listMailboxesForSync: async (
        input: Parameters<typeof store.listMailboxesForSync>[0],
      ) =>
        (await store.listMailboxesForSync(input)).filter(
          (mailbox) => mailbox.sendingInboxId === firstId,
        ),
      loadConnectionStatus: store.loadConnectionStatus,
      recordConnectionProbe: store.recordConnectionProbe,
      recordObservation: store.recordObservation,
      recordProvisioned: store.recordProvisioned,
    };
    const result = await run({ observeOnly: true, store: scopedStore });
    expect(result).toMatchObject({
      probed: 1,
      listed: 1,
      observed: 1,
      configured: 0,
      identityPatched: 0,
    });
    expect(store.connection).toMatchObject({
      status: "connected",
      lastErrorCode: null,
    });
    expect(providerCalls()).toEqual([
      "probe",
      "readMailboxes",
      "readWarmupAnalytics",
    ]);
    expect(store.inboxes.get(firstId)?.lastHealthSyncAt).not.toBeNull();
    expect(store.inboxes.get(secondId)).toEqual(untouched);
  });

  it("records a not-configured disconnection and touches nothing without a provider", async () => {
    const result = await run({ provider: null });

    expect(result).toEqual(counts());
    expect(store.connection).toMatchObject({
      lastErrorCode: "provider_not_configured",
      lastHealthCheckAt: start,
      status: "disconnected",
    });
    expect(provider.calls).toEqual([]);
    expect(store.inboxes.get(firstId)?.lastHealthSyncAt).toBeNull();
    expect(idempotency.records.size).toBe(0);
    expect(telemetry.events.map(({ name }) => name)).toEqual([
      "sending_sync_probe",
      "sending_sync_completed",
    ]);
    assertTelemetryClean();
  });

  it("records a disconnection and reads no mailbox when the probe is refused", async () => {
    provider.script("probe", {
      errorCode: "provider_http_401",
      kind: "unauthorized",
      outcome: "rejected",
      retryable: false,
    });

    const result = await run();

    expect(result).toEqual(counts({ probed: 1 }));
    expect(store.connection).toMatchObject({
      lastErrorCode: "provider_http_401",
      status: "disconnected",
    });
    expect(providerCalls()).toEqual(["probe"]);
    expect(store.inboxes.get(firstId)?.lastHealthSyncAt).toBeNull();
    assertTelemetryClean();
  });

  it("records a degraded connection on a rate-limited probe and keeps going", async () => {
    provider.script("probe", {
      errorCode: "provider_http_429",
      kind: "rate_limited",
      outcome: "rejected",
      retryable: true,
    });
    report();

    const result = await run();

    expect(store.connection).toMatchObject({
      lastErrorCode: "provider_http_429",
      status: "degraded",
    });
    expect(result).toMatchObject({ listed: 2, observed: 2, probed: 1 });
    expect(providerCalls().slice(0, 3)).toEqual([
      "probe",
      "readMailboxes",
      "readWarmupAnalytics",
    ]);
    assertTelemetryClean();
  });

  it("leaves a mailbox the provider does not report untouched", async () => {
    await provisioned(firstId, firstEmail);
    report({}, null);

    const result = await run();

    expect(result).toMatchObject({ listed: 2, observed: 1, skipped: 1 });
    expect(store.inboxes.get(secondId)).toMatchObject({
      lastHealthSyncAt: null,
      warmupStatus: "not_started",
    });
    expect(store.connection?.status).toBe("connected");
    assertTelemetryClean();
  });

  it.each([firstEmail, secondEmail])(
    "refreshes health and sender identity while %s returns 404",
    async (missingEmail) => {
      const healthyEmail =
        missingEmail === firstEmail ? secondEmail : firstEmail;
      const healthyId = missingEmail === firstEmail ? secondId : firstId;
      const missingId = missingEmail === firstEmail ? firstId : secondId;
      await provisioned(healthyId, healthyEmail);
      const untouched = structuredClone(store.inboxes.get(missingId));
      const identityWrite = vi.spyOn(store, "recordIdentityObservation");
      const analyticsBodies: unknown[] = [];
      const adapter = createInstantlySendingInfrastructure({
        apiKey: "synthetic-instantly-key",
        now: () => clock.now().getTime(),
        telemetry: { record: vi.fn() },
        fetchApi: async (input, init) => {
          const url = new URL(
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.href
                : input.url,
          );
          const path = decodeURIComponent(url.pathname);
          if (path === `/api/v2/accounts/${missingEmail}`) {
            return Response.json(
              { message: "Account not found" },
              { status: 404 },
            );
          }
          if (path === `/api/v2/accounts/${healthyEmail}`) {
            return Response.json({
              email: healthyEmail,
              first_name: "Sample",
              last_name: "Mailbox",
              daily_limit: 30,
              status: 1,
              setup_pending: false,
              warmup_status: 1,
              timestamp_warmup_start: hoursBefore(200).toISOString(),
            });
          }
          if (path === "/api/v2/accounts/warmup-analytics") {
            analyticsBodies.push(
              typeof init?.body === "string" ? JSON.parse(init.body) : null,
            );
            return Response.json({
              aggregate_data: { [healthyEmail]: { health_score: 100 } },
            });
          }
          throw new Error("Unexpected provider request");
        },
      });

      const result = await run({
        provider: { ...adapter, probe: provider.probe },
        observeOnly: true,
      });

      expect(result).toEqual(
        counts({ listed: 2, observed: 1, skipped: 1, probed: 1 }),
      );
      expect(analyticsBodies).toEqual([{ emails: [healthyEmail] }]);
      expect(store.inboxes.get(healthyId)).toMatchObject({
        lastHealthSyncAt: start,
        warmupHealthScore: 100,
        warmupStatus: "ready",
      });
      expect(identityWrite).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          sendingInboxId: healthyId,
          observedAt: start,
        }),
      );
      await expect(identityWrite.mock.results[0]?.value).resolves.toBe(
        "verified",
      );
      expect(store.inboxes.get(missingId)).toEqual(untouched);
      expect(idempotency.records.size).toBe(0);
      assertTelemetryClean();
    },
  );

  it("skips analytics and preserves state when no mailbox is available", async () => {
    const untouched = structuredClone(store.inboxes);
    provider.script("readMailboxes", { outcome: "accepted", value: [] });

    expect(await run()).toEqual(counts({ listed: 2, skipped: 2, probed: 1 }));
    expect(providerCalls()).toEqual(["probe", "readMailboxes"]);
    expect(store.inboxes).toEqual(untouched);
    expect(idempotency.records.size).toBe(0);
  });

  it("stores warming, ready, and paused observations under the readiness gate", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    report(
      { warmupStartedAt: hoursBefore(10) },
      {
        email: secondEmail,
        warmupScore: 95,
        warmupStartedAt: hoursBefore(200),
      },
      [
        analytics({ healthScore: 50 }),
        analytics({ email: secondEmail, healthScore: 95 }),
      ],
    );

    const result = await run();

    expect(result).toEqual(counts({ listed: 2, observed: 2, probed: 1 }));
    expect(store.inboxes.get(firstId)).toMatchObject({
      healthStatus: "healthy",
      lastHealthSyncAt: start,
      providerReportedDailyCap: 150,
      slowRampEnabled: false,
      warmupHealthScore: 50,
      warmupInboxCount: 19,
      warmupSentCount: 20,
      warmupStartedAt: hoursBefore(10),
      warmupStatus: "warming",
    });
    expect(store.inboxes.get(secondId)).toMatchObject({
      warmupHealthScore: 95,
      warmupStatus: "ready",
    });
    expect(store.domains.get(domainId)?.status).toBe("ready");

    report({ accountStatus: "connection_error" });
    clock.advanceMs(60_000);
    await run();

    expect(store.inboxes.get(firstId)).toMatchObject({
      healthStatus: "connection_error",
      lastHealthSyncAt: clock.now(),
      warmupStatus: "paused",
    });
    expect(telemetry.named("sending_sync_observation")[0]).toEqual({
      domain_status: "warming",
      health_status: "healthy",
      inbox_status: "warming",
      observed_at: start.toISOString(),
      provider_reported_daily_cap: 150,
      sending_inbox_id: firstId,
      setup_pending: "false",
      slow_ramp_enabled: "false",
      warmup_health_score: 50,
      warmup_inbox_count: 19,
      warmup_sent_count: 20,
      warmup_started_at: hoursBefore(10).toISOString(),
      warmup_status: "warming",
    });
    assertTelemetryClean();
  });

  it("configures a newly set-up mailbox once across runs and records the mapping", async () => {
    await provisioned(secondId, secondEmail);
    report({ slowRampEnabled: null });
    const configure = vi.spyOn(provider, "configureMailbox");
    const recordProvisioned = vi
      .spyOn(store, "recordProvisioned")
      .mockRejectedValueOnce(new Error("connection reset"));

    // The provider accepts the whole configuration, then the process dies
    // before the mapping is written.
    await expect(run()).rejects.toThrow("connection reset");
    expect(configure).toHaveBeenCalledWith(
      expect.objectContaining({
        email: firstEmail,
        slowRamp: false,
        dailyLimit: 150,
      }),
      expect.anything(),
    );
    expect(providerCalls()).toEqual([
      "probe",
      "readMailboxes",
      "readWarmupAnalytics",
      "configureMailbox",
      "enableWarmup",
      "readBackgroundJob",
    ]);
    expect(provider.calls[3]?.description).toEqual({
      call: "configure_mailbox",
      domainNameLength: null,
      mailboxCount: 1,
    });
    expect(store.inboxes.get(firstId)?.providerMappingId).toBeNull();

    report({ slowRampEnabled: null });
    clock.advanceMs(60_000);
    const second = await run();

    expect(second).toMatchObject({ configured: 1, observed: 2 });
    expect(recordProvisioned).toHaveBeenCalledTimes(2);
    expect(store.inboxes.get(firstId)?.providerMappingId).not.toBeNull();
    expect(
      providerCalls().filter((call) => call === "configureMailbox"),
    ).toEqual(["configureMailbox"]);
    expect(telemetry.named("sending_sync_effect")).toEqual([
      expect.objectContaining({
        effect_name: mailboxConfigureEffectName,
        external_resource_id: null,
        outcome: "confirmed",
        replayed: "false",
        sending_inbox_id: firstId,
      }),
      expect.objectContaining({ outcome: "confirmed", replayed: "true" }),
    ]);

    report();
    clock.advanceMs(60_000);
    const third = await run();

    expect(third).toMatchObject({ configured: 0, observed: 2 });
    expect(
      providerCalls().filter((call) => call === "configureMailbox"),
    ).toEqual(["configureMailbox"]);
    expect(alerts.alerts).toEqual([]);
    assertTelemetryClean();
  });

  it("aligns existing mailbox capacity once without changing its identity or warmup", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    store.inboxes.get(firstId)!.hasSent = true;
    report({ slowRampEnabled: true, lastName: "Existing sender" });
    const configure = vi.spyOn(provider, "configureMailbox");

    expect(await run()).toMatchObject({ configured: 1 });
    expect(configure).toHaveBeenCalledExactlyOnceWith(
      { email: firstEmail, slowRamp: false, dailyLimit: 150 },
      expect.anything(),
    );
    expect(providerCalls()).not.toContain("enableWarmup");
    expect(store.inboxes.get(firstId)?.slowRampEnabled).toBe(true);

    report({ slowRampEnabled: true });
    clock.advanceMs(60_000);
    expect(await run()).toMatchObject({ configured: 0 });
    expect(configure).toHaveBeenCalledTimes(1);

    report({ slowRampEnabled: false });
    clock.advanceMs(60_000);
    await run();
    expect(store.inboxes.get(firstId)?.slowRampEnabled).toBe(false);
    assertTelemetryClean();
  });

  it("raises an existing 30-email mailbox to 150 without waiting for a ramp difference", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    report({ dailyLimit: 30, slowRampEnabled: false });
    const configure = vi.spyOn(provider, "configureMailbox");
    expect(await run()).toMatchObject({ configured: 1 });
    expect(configure).toHaveBeenCalledExactlyOnceWith(
      { email: firstEmail, dailyLimit: 150, slowRamp: false },
      expect.anything(),
    );
    expect(providerCalls()).not.toContain("enableWarmup");
    report({ dailyLimit: 150, slowRampEnabled: false });
    clock.advanceMs(60_000);
    await run();
    expect(configure).toHaveBeenCalledTimes(1);
    expect(store.inboxes.get(firstId)?.providerReportedDailyCap).toBe(150);
  });

  it.each([true, false, null])(
    "settles an ambiguous ramp change only from a confirmed disabled ramp (%s)",
    async (slowRampEnabled) => {
      await provisioned(firstId, firstEmail);
      await provisioned(secondId, secondEmail);
      report({ slowRampEnabled: true });
      provider.script("configureMailbox", {
        outcome: "ambiguous",
        reasonCode: "provider_timeout",
      });
      provider.script("readMailboxes", {
        outcome: "accepted",
        value: [observation({ slowRampEnabled })],
      });

      const result = await run();

      expect(result.configured).toBe(0);
      const effect = [...idempotency.records.values()].find((record) =>
        record.requestFingerprint.includes(
          "instantly_mailbox_align_sending_limits_v1",
        ),
      );
      expect(effect?.status === "completed").toBe(slowRampEnabled === false);
      expect(
        providerCalls().filter((call) => call === "configureMailbox"),
      ).toHaveLength(1);
      if (slowRampEnabled === null) expect(result.ambiguous).toBe(1);
      assertTelemetryClean();
    },
  );

  it("does not change the provider ramp in observe-only mode", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    report({ slowRampEnabled: true });

    expect(await run({ observeOnly: true })).toMatchObject({ configured: 0 });
    expect(providerCalls()).not.toContain("configureMailbox");
    expect(idempotency.records.size).toBe(0);
  });

  it("does not configure a mailbox whose setup is still pending", async () => {
    report(
      { setupPending: true, warmupStartedAt: null },
      { email: secondEmail, setupPending: true, warmupStartedAt: null },
    );

    const result = await run();

    expect(result).toMatchObject({ configured: 0, observed: 2 });
    expect(providerCalls()).not.toContain("configureMailbox");
    expect(store.inboxes.get(firstId)).toMatchObject({
      healthStatus: "setup_pending",
      warmupStatus: "not_started",
    });
    expect(store.domains.get(domainId)?.status).toBe("provisioning");
  });

  it("does not confirm ambiguous configuration from warm-up when the account identity still differs", async () => {
    await provisioned(secondId, secondEmail);
    report();
    provider.script("configureMailbox", {
      outcome: "ambiguous",
      reasonCode: "provider_timeout",
    });
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [observation({ lastName: "Different" })],
    });

    const result = await run();

    expect(result.configured).toBe(0);
    expect(store.inboxes.get(firstId)?.providerMappingId).toBeNull();
    expect(
      providerCalls().filter((call) => call === "configureMailbox"),
    ).toHaveLength(1);
    expect(telemetry.named("sending_sync_effect")).toEqual([
      expect.objectContaining({ outcome: "reconciled_absent" }),
    ]);
  });

  it("holds the claim, alerts once, and records nothing when warm-up stays pending", async () => {
    await provisioned(secondId, secondEmail);
    report();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      provider.script("readBackgroundJob", {
        outcome: "accepted",
        value: {
          jobId: "fake-warmup-job",
          progress: 40,
          status: "in_progress",
        },
      });
    }
    // The read-back after the lost outcome: configured, warm-up not active.
    provider.script("readMailboxes", {
      outcome: "accepted",
      value: [observation({ warmupStatus: "paused" })],
    });

    const result = await run();

    expect(result).toEqual(
      counts({ ambiguous: 1, listed: 2, observed: 2, probed: 1 }),
    );
    expect(waits).toEqual([2_000, 2_000, 2_000, 2_000]);
    expect(store.inboxes.get(firstId)?.providerMappingId).toBeNull();
    expect(
      idempotency.ambiguityOf(
        effectScope,
        `v1|${mailboxConfigureEffectName}|${firstId}`,
      ),
    ).toEqual({ observedAt: start, reasonCode: "warmup_enable_pending" });
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${mailboxConfigureEffectName}:${firstId}`,
        reasonCode: "warmup_enable_pending",
        subjectId: firstId,
        subjectType: "sending_inbox",
        type: "provider_failure",
      },
    ]);

    report();
    clock.advanceMs(60_000);
    const second = await run();

    // The held claim is honoured: no second configuration attempt.
    expect(second).toMatchObject({ ambiguous: 0, configured: 0, failed: 1 });
    expect(
      providerCalls().filter((call) => call === "configureMailbox"),
    ).toEqual(["configureMailbox"]);
    assertTelemetryClean();
  });

  it("fails the effect and alerts when the warm-up job fails", async () => {
    await provisioned(secondId, secondEmail);
    report();
    provider.script("readBackgroundJob", {
      outcome: "accepted",
      value: { jobId: "fake-warmup-job", progress: 100, status: "failed" },
    });

    const result = await run();

    expect(result).toEqual(
      counts({ failed: 1, listed: 2, observed: 2, probed: 1 }),
    );
    expect(store.inboxes.get(firstId)?.providerMappingId).toBeNull();
    expect(alerts.alerts).toMatchObject([
      { reasonCode: "warmup_enable_failed", subjectId: firstId },
    ]);
    expect(waits).toEqual([]);
    assertTelemetryClean();
  });

  it("carries a differing identity to the provider once for an unsent mailbox", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    report({ lastName: "Elsewhere" });

    const first = await run();

    expect(first).toMatchObject({ identityPatched: 1 });
    const patch = provider.calls.find(
      ({ method }) => method === "configureMailbox",
    );
    expect(patch?.description).toEqual({
      call: "configure_mailbox",
      domainNameLength: null,
      mailboxCount: 1,
    });
    const stored = store.inboxes.get(firstId);
    const subjectId = deriveEffectSubject(provenaEffectSubjectNamespace, [
      "mailbox-identity",
      firstId,
      identityHash({
        firstName: stored?.firstName ?? "",
        lastName: stored?.lastName ?? "",
        title: stored?.title ?? "",
      }),
    ]);
    expect(
      idempotency.records.get(
        `${effectScope} v1|${mailboxIdentityEffectName}|${subjectId}`,
      ),
    ).toMatchObject({ externalId: firstEmail, status: "completed" });

    // The provider still reports the old name on the next run: the effect
    // replays as completed and nothing is sent again.
    report({ lastName: "Elsewhere" });
    clock.advanceMs(60_000);
    const second = await run();

    expect(second).toMatchObject({ identityPatched: 0 });
    expect(
      providerCalls().filter((call) => call === "configureMailbox"),
    ).toEqual(["configureMailbox"]);
    assertTelemetryClean();
  });

  it("issues a new effect when the stored identity changes after a patch", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    report({ lastName: "Elsewhere" });
    await run();

    const stored = store.inboxes.get(firstId);
    if (stored === undefined) throw new Error("fixture lost");
    stored.lastName = "Renamed";
    report({ lastName: "Elsewhere" });
    clock.advanceMs(60_000);
    const second = await run();

    expect(second).toMatchObject({ identityPatched: 1 });
    expect(
      providerCalls().filter((call) => call === "configureMailbox"),
    ).toEqual(["configureMailbox", "configureMailbox"]);
  });

  it("never patches the identity of a mailbox that has sent", async () => {
    await provisioned(firstId, firstEmail);
    await provisioned(secondId, secondEmail);
    const stored = store.inboxes.get(firstId);
    if (stored === undefined) throw new Error("fixture lost");
    stored.hasSent = true;
    report({ lastName: "Elsewhere" });

    const result = await run();

    expect(result).toMatchObject({ identityPatched: 0, observed: 2 });
    expect(providerCalls()).not.toContain("configureMailbox");
    expect(idempotency.records.size).toBe(0);
  });

  it("counts a rate-limited read as failed and leaves every row alone", async () => {
    provider.script("readMailboxes", {
      errorCode: "provider_http_429",
      kind: "rate_limited",
      outcome: "rejected",
      retryable: true,
    });

    const result = await run();

    expect(result).toEqual(counts({ failed: 2, listed: 2, probed: 1 }));
    expect(store.inboxes.get(firstId)?.lastHealthSyncAt).toBeNull();
    expect(store.inboxes.get(secondId)?.lastHealthSyncAt).toBeNull();
    expect(store.connection?.status).toBe("connected");
    expect(telemetry.named("sending_sync_read_failed")).toEqual([
      {
        call: "read_mailboxes",
        error_code: "provider_http_429",
        error_kind: "rate_limited",
        mailbox_count: 2,
        outcome: "rejected",
      },
    ]);
    assertTelemetryClean();
  });

  it("records a disconnection and stops when a read is refused mid-run", async () => {
    provider.script("readMailboxes", {
      errorCode: "provider_http_401",
      kind: "unauthorized",
      outcome: "rejected",
      retryable: false,
    });

    const result = await run();

    expect(result).toEqual(counts({ failed: 2, listed: 2, probed: 1 }));
    expect(store.connection).toMatchObject({
      lastErrorCode: "unauthorized",
      status: "disconnected",
    });
  });

  it("returns its counts when the deadline is exhausted", async () => {
    report();

    const result = await run({}, 0);

    expect(result).toEqual(counts({ listed: 2, probed: 1 }));
    expect(providerCalls()).toEqual(["probe"]);
    expect(telemetry.named("sending_sync_completed")).toEqual([
      {
        ambiguous_count: 0,
        configured_count: 0,
        correlation_id: correlationId,
        failed_count: 0,
        identity_patched_count: 0,
        listed_count: 2,
        observed_count: 0,
        probed_count: 1,
        skipped_count: 0,
      },
    ]);
    assertTelemetryClean();
  });

  it("refuses a batch size the store would refuse", async () => {
    await expect(
      syncSendingInfrastructure(ports(), {
        batchSize: 101,
        correlationId,
        deadlineMs: 1_000,
        now: () => clock.now(),
        wait: async () => undefined,
      }),
    ).rejects.toThrow(RangeError);
  });
});
