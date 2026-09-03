// @vitest-environment node

import { InngestTestEngine, mockCtx } from "@inngest/test";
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
  InMemoryProvisioningStore,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import {
  createProvisionRoleSending,
  provisionRoleSendingRetries,
  type ProvisionRoleSendingDatabase,
} from "./provision-role-sending";

const start = new Date("2026-09-10T12:00:00.000Z");
const companyId = testUuid(0x3600);
const roleId = testUuid(0x3601);
const correlationId = testUuid(0x3602);
const domainId = testUuid(0x3603);
const firstId = testUuid(0x3604);
const warmingDomainId = testUuid(0x3605);
const warmingFirstId = testUuid(0x3606);
const warmingSecondId = testUuid(0x3607);
const setupEventId = testUuid(0x3610);
const mailboxEventId = testUuid(0x3611);
const domainName = "provision-lane.example.invalid";
const warmingDomainName = "provision-warming.example.invalid";

/** The worker handle's flat members over the in-memory fakes. */
class FakeProvisionDatabase implements ProvisionRoleSendingDatabase {
  readonly alerts = new RecordingOperatorAlerts();
  readonly idempotency = new InMemoryProviderIdempotency();
  readonly store: InMemoryProvisioningStore;

  constructor(clock: TestClock) {
    this.store = new InMemoryProvisioningStore({
      domains: [
        { companyId, domainName, roleId, sendingDomainId: domainId },
        {
          companyId,
          domainName: warmingDomainName,
          roleId,
          sendingDomainId: warmingDomainId,
          status: "warming",
        },
      ],
      inboxes: [
        {
          localPart: "first",
          sendingDomainId: domainId,
          sendingInboxId: firstId,
        },
        {
          localPart: "first",
          sendingDomainId: warmingDomainId,
          sendingInboxId: warmingFirstId,
          warmupStatus: "warming",
        },
        {
          localPart: "second",
          sendingDomainId: warmingDomainId,
          sendingInboxId: warmingSecondId,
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

  loadRoleSendingIntent = (
    ...arguments_: Parameters<InMemoryProvisioningStore["loadIntent"]>
  ) => this.store.loadIntent(...arguments_);
  loadRoleSendingMailboxIntent = (
    ...arguments_: Parameters<InMemoryProvisioningStore["loadMailboxIntent"]>
  ) => this.store.loadMailboxIntent(...arguments_);
  recordSendingDomainOrdered = (
    ...arguments_: Parameters<InMemoryProvisioningStore["recordDomainOrdered"]>
  ) => this.store.recordDomainOrdered(...arguments_);
  recordSendingDomainFailed = (
    ...arguments_: Parameters<InMemoryProvisioningStore["recordDomainFailed"]>
  ) => this.store.recordDomainFailed(...arguments_);
  recordSendingInboxOrderFailed = (
    ...arguments_: Parameters<
      InMemoryProvisioningStore["recordInboxOrderFailed"]
    >
  ) => this.store.recordInboxOrderFailed(...arguments_);
}

function envelope(recordId: string, outboxEventId: string) {
  return {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId,
    outboxEventId,
    recordId,
    roleId,
    schemaVersion: 1,
  };
}

const setupEvent = Object.freeze({
  data: envelope(domainId, setupEventId),
  name: "provena/role-sending.setup.requested.v1",
});

const mailboxEvent = Object.freeze({
  data: envelope(warmingSecondId, mailboxEventId),
  name: "provena/role-sending.mailbox.requested.v1",
});

describe("provision role sending", () => {
  let clock: TestClock;
  let database: FakeProvisionDatabase;

  beforeEach(() => {
    logged.length = 0;
    clock = new TestClock(start);
    database = new FakeProvisionDatabase(clock);
  });

  function provisioner(
    provider: FakeSendingInfrastructureProvider | null,
    target: ProvisionRoleSendingDatabase = database,
  ) {
    return createProvisionRoleSending(
      new Inngest({ id: "provision-role-sending-test", isDev: true }),
      target,
      provider,
      { now: () => clock.now() },
    );
  }

  /** The errors step handlers threw, before the engine serializes them. */
  let stepErrors: unknown[];

  async function run(
    fn: ReturnType<typeof provisioner>,
    event: { data: unknown; name: string } = setupEvent,
    attempt = 0,
  ) {
    stepErrors = [];
    return new InngestTestEngine({ function: fn }).execute({
      events: [event],
      transformCtx: (ctx) => {
        const mocked = mockCtx(ctx);
        const original = mocked.step.run;
        const capturing: typeof original = Object.assign(
          (
            id: Parameters<typeof original>[0],
            handler: Parameters<typeof original>[1],
          ) =>
            original(id, async () => {
              try {
                return await handler();
              } catch (error) {
                stepErrors.push(error);
                throw error;
              }
            }),
          original,
        );
        return { ...mocked, attempt, step: { ...mocked.step, run: capturing } };
      },
    });
  }

  it("declares the ordering policy the contract names", () => {
    const fn = provisioner(null);

    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "provision-role-sending-v1",
      retries: 8,
      triggers: [
        { event: "provena/role-sending.setup.requested.v1" },
        { event: "provena/role-sending.mailbox.requested.v1" },
      ],
    });
    expect(provisionRoleSendingRetries).toBe(8);
  });

  it("fails the domain closed as provider_not_configured without a provider", async () => {
    const result = await run(provisioner(null));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: "provider_not_configured",
      mailboxCount: 1,
      orderKind: "domain",
      outcome: "failed",
      reasonCode: null,
    });
    expect(database.store.domains.get(domainId)).toMatchObject({
      failureCode: "provider_not_configured",
      status: "failed",
    });
    expect(database.store.inboxes.get(firstId)?.warmupStatus).toBe(
      "not_started",
    );
    expect(database.idempotency.records.size).toBe(0);
    expect(database.alerts.alerts).toEqual([]);
    expect(logged.map(({ message }) => message)).toEqual([
      "role_sending_provision_completed",
      "provision_role_sending_completed",
    ]);
    expect(logged.at(-1)?.fields).toEqual({
      failure_code: "provider_not_configured",
      mailbox_count: 1,
      order_kind: "domain",
      outcome: "failed",
      reason_code: null,
      record_id: domainId,
    });
    assertNoPersonalData("provision logs", logged);
    assertNoPersonalData("provision result", result.result);
  });

  it("orders the domain through the provider and persists only counts and codes", async () => {
    const provider = new FakeSendingInfrastructureProvider();

    const result = await run(provisioner(provider));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: null,
      mailboxCount: 1,
      orderKind: "domain",
      outcome: "ordered",
      reasonCode: null,
    });
    expect(provider.calls.map(({ method }) => method)).toEqual([
      "checkDomainAvailability",
      "simulateDomainOrder",
      "placeDomainOrder",
    ]);
    expect(database.store.domains.get(domainId)).toMatchObject({
      providerMappingId: expect.any(String),
      status: "provisioning",
    });
    assertNoPersonalData("provision logs", logged);
    assertNoPersonalData("provision result", result.result);
  });

  it("fails a mailbox order closed without a provider and leaves its domain alone", async () => {
    const result = await run(provisioner(null), mailboxEvent);

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: "provider_not_configured",
      mailboxCount: 1,
      orderKind: "mailbox",
      outcome: "failed",
      reasonCode: null,
    });
    expect(database.store.inboxes.get(warmingSecondId)).toMatchObject({
      healthStatus: "provider_not_configured",
      warmupStatus: "failed",
    });
    expect(database.store.domains.get(warmingDomainId)?.status).toBe("warming");
    assertNoPersonalData("provision logs", logged);
  });

  it("dead-letters a payload the registry schema rejects before any step", async () => {
    const result = await run(provisioner(null), {
      data: { ...envelope(domainId, setupEventId), roleId: null },
      name: "provena/role-sending.setup.requested.v1",
    });

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "role_sending_event_invalid",
      name: "NonRetriableError",
    });
    expect(database.store.domains.get(domainId)?.status).toBe("requested");
    expect(logged).toEqual([]);
  });

  it("dead-letters a domain that does not exist", async () => {
    const result = await run(provisioner(null), {
      data: envelope(testUuid(0x36ff), setupEventId),
      name: "provena/role-sending.setup.requested.v1",
    });

    expect(result.error).toMatchObject({
      message: "sending_domain_not_found",
      name: "NonRetriableError",
    });
    expect(logged).toEqual([]);
  });

  it("asks for a sixty-second retry when the provider is briefly unavailable", async () => {
    const provider = new FakeSendingInfrastructureProvider();
    provider.behaveOnSimulate({
      outcome: "accepted",
      value: {
        mailboxReasons: [],
        reason: "provider_unavailable",
        valid: false,
      },
    });

    const result = await run(provisioner(provider));

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "provision_role_sending_retry:provider_unavailable",
      name: "RetryAfterError",
    });
    // The engine serializes the error it reports; the backoff survives only
    // on the error the step tool itself rejected with, in whole seconds.
    expect(stepErrors).toEqual([
      expect.objectContaining({ name: "RetryAfterError", retryAfter: "60" }),
    ]);
    expect(database.store.domains.get(domainId)?.status).toBe("requested");
    expect(database.idempotency.records.size).toBe(0);
    assertNoPersonalData("provision logs", logged);
  });

  it("records provider_unavailable once the retry budget is spent", async () => {
    const provider = new FakeSendingInfrastructureProvider();
    provider.behaveOnSimulate({
      outcome: "accepted",
      value: {
        mailboxReasons: [],
        reason: "provider_unavailable",
        valid: false,
      },
    });

    const result = await run(
      provisioner(provider),
      setupEvent,
      provisionRoleSendingRetries,
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: "provider_unavailable",
      mailboxCount: 1,
      orderKind: "domain",
      outcome: "failed",
      reasonCode: "provider_unavailable",
    });
    expect(database.store.domains.get(domainId)).toMatchObject({
      failureCode: "provider_unavailable",
      status: "failed",
    });
    assertNoPersonalData("provision logs", logged);
  });

  it("fails the run without a retry when the order is blocked", async () => {
    const result = await run(provisioner(null), {
      data: envelope(firstId, mailboxEventId),
      name: "provena/role-sending.mailbox.requested.v1",
    });

    expect(result.error).toMatchObject({
      message: "provision_role_sending_blocked:domain_not_orderable",
      name: "NonRetriableError",
    });
    expect(database.alerts.alerts).toHaveLength(1);
    expect(database.store.inboxes.get(firstId)?.warmupStatus).toBe(
      "not_started",
    );
  });

  it("throws an opaque failure carrying the database cause so Inngest retries", async () => {
    const outage = new Error("connection refused at 127.0.0.1:54322");
    const failing: ProvisionRoleSendingDatabase = {
      ...database,
      recordSendingDomainFailed: vi.fn().mockRejectedValue(outage),
    };

    const result = await run(provisioner(null, failing));

    expect(result.result).toBeUndefined();
    // The test engine serializes the thrown error the way Inngest persists it,
    // so the cause survives as its message and name rather than by identity.
    expect(result.error).toMatchObject({
      cause: { message: outage.message, name: "Error" },
      message: "provision_role_sending_failed",
    });
  });
});
