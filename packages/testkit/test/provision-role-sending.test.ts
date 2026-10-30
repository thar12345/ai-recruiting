import {
  domainOrderEffectName,
  mailboxCeilingReasonCode,
  mailboxOrderEffectName,
  roleArchivedReasonCode,
  provisionRoleSending,
  provisionRoleSendingMailbox,
  type DomainOrderRequest,
  type OrderRejection,
  type ProvisionRoleSendingPorts,
  type RoleSendingProvisionTelemetryEventName,
  type RoleSendingProvisionTelemetryPort,
  type SendingInfrastructureCallFailure,
  type SendingOrderFailureCode,
  type TelemetryRecord,
} from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertNoPersonalData,
  FakeSendingInfrastructureProvider,
  InMemoryProviderIdempotency,
  InMemoryProvisioningStore,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "../src/index.js";

const start = new Date("2026-09-10T12:00:00.000Z");
const correlationId = testUuid(0x3400);
const domainId = testUuid(0x3401);
const firstId = testUuid(0x3402);
const secondId = testUuid(0x3403);
const thirdId = testUuid(0x3404);
const fourthId = testUuid(0x3405);
const warmingDomainId = testUuid(0x3406);
const warmingFirstId = testUuid(0x3407);
const warmingSecondId = testUuid(0x3408);
const setupEventId = testUuid(0x3410);
const mailboxEventId = testUuid(0x3411);
const domainName = "setup-lane.example.invalid";
const warmingDomainName = "warming-lane.example.invalid";
const effectScope = "provider_effect:instantly";
const domainEffectKey = `v1|${domainOrderEffectName}|${setupEventId}`;
const mailboxEffectKey = `v1|${mailboxOrderEffectName}|${mailboxEventId}`;

type RecordedTelemetry = Readonly<{
  fields: TelemetryRecord;
  name: RoleSendingProvisionTelemetryEventName;
}>;

class RecordingTelemetry implements RoleSendingProvisionTelemetryPort {
  readonly events: RecordedTelemetry[] = [];

  record = (
    name: RoleSendingProvisionTelemetryEventName,
    fields: TelemetryRecord,
  ) => {
    this.events.push(Object.freeze({ fields, name }));
  };

  named(
    name: RoleSendingProvisionTelemetryEventName,
  ): readonly TelemetryRecord[] {
    return this.events
      .filter((event) => event.name === name)
      .map(({ fields }) => fields);
  }
}

function rejected(reason: OrderRejection) {
  return Object.freeze({
    mailboxReasons: Object.freeze([]),
    reason,
  });
}

const rateLimited: SendingInfrastructureCallFailure = Object.freeze({
  errorCode: "provider_http_429",
  kind: "rate_limited",
  outcome: "rejected",
  retryable: true,
});

const unauthorized: SendingInfrastructureCallFailure = Object.freeze({
  errorCode: "provider_http_401",
  kind: "unauthorized",
  outcome: "rejected",
  retryable: false,
});

const timedOut: SendingInfrastructureCallFailure = Object.freeze({
  outcome: "ambiguous",
  reasonCode: "provider_call_deadline_exceeded",
});

describe("provisionRoleSending", () => {
  let clock: TestClock;
  let store: InMemoryProvisioningStore;
  let provider: FakeSendingInfrastructureProvider;
  let idempotency: InMemoryProviderIdempotency;
  let alerts: RecordingOperatorAlerts;
  let telemetry: RecordingTelemetry;

  beforeEach(() => {
    clock = new TestClock(start);
    store = new InMemoryProvisioningStore({
      domains: [
        { domainName, sendingDomainId: domainId },
        {
          domainName: warmingDomainName,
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
          localPart: "second",
          sendingDomainId: domainId,
          sendingInboxId: secondId,
        },
        {
          localPart: "third",
          sendingDomainId: domainId,
          sendingInboxId: thirdId,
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
    provider = new FakeSendingInfrastructureProvider();
    idempotency = new InMemoryProviderIdempotency();
    alerts = new RecordingOperatorAlerts();
    telemetry = new RecordingTelemetry();
  });

  function ports(
    overrides: Partial<ProvisionRoleSendingPorts> = {},
  ): ProvisionRoleSendingPorts {
    return { alerts, idempotency, provider, store, telemetry, ...overrides };
  }

  function setup(
    overrides: Partial<ProvisionRoleSendingPorts> = {},
    sendingDomainId = domainId,
  ) {
    return provisionRoleSending(ports(overrides), {
      correlationId,
      now: () => clock.now(),
      outboxEventId: setupEventId,
      sendingDomainId,
    });
  }

  function addMailbox(
    overrides: Partial<ProvisionRoleSendingPorts> = {},
    sendingInboxId = warmingSecondId,
  ) {
    return provisionRoleSendingMailbox(ports(overrides), {
      correlationId,
      now: () => clock.now(),
      outboxEventId: mailboxEventId,
      sendingInboxId,
    });
  }

  function providerCalls(): readonly string[] {
    return provider.calls.map(({ method }) => method);
  }

  function placements(): number {
    return providerCalls().filter((call) => call === "placeDomainOrder").length;
  }

  function assertTelemetryClean() {
    assertNoPersonalData("provisioning telemetry", telemetry.events);
  }

  it("orders a simulated-valid domain, records the mapping, and moves it to provisioning", async () => {
    const result = await setup();

    expect(result).toEqual({
      mailboxCount: 3,
      outcome: "ordered",
      providerMappingId: expect.any(String),
      replayed: false,
    });
    expect(providerCalls()).toEqual([
      "checkDomainAvailability",
      "simulateDomainOrder",
      "placeDomainOrder",
    ]);
    expect(provider.calls[2]?.description).toEqual({
      call: "place_domain_order",
      domainNameLength: domainName.length,
      mailboxCount: 3,
    });
    expect(store.domains.get(domainId)).toMatchObject({
      providerConnectionId: expect.any(String),
      providerMappingId:
        result.outcome === "ordered" ? result.providerMappingId : null,
      provisioningStartedAt: start,
      status: "provisioning",
    });
    expect(store.mappings.get(domainName)).toMatchObject({
      externalId: domainName,
      sendingDomainId: domainId,
    });
    for (const id of [firstId, secondId, thirdId]) {
      expect(store.inboxes.get(id)).toMatchObject({
        providerConnectionId: expect.any(String),
        warmupStatus: "not_started",
      });
    }
    expect(
      idempotency.records.get(`${effectScope} ${domainEffectKey}`),
    ).toMatchObject({ externalId: domainName, status: "completed" });
    expect(alerts.alerts).toEqual([]);
    expect(telemetry.events.map(({ name }) => name)).toEqual([
      "role_sending_provision_effect",
      "role_sending_provision_completed",
    ]);
    expect(telemetry.named("role_sending_provision_effect")[0]).toMatchObject({
      effect_name: domainOrderEffectName,
      external_resource_id: null,
      outcome: "confirmed",
      sending_domain_id: domainId,
      subject_id: setupEventId,
    });
    expect(telemetry.named("role_sending_provision_completed")[0]).toEqual({
      correlation_id: correlationId,
      failure_code: null,
      mailbox_count: 3,
      order_kind: "domain",
      outbox_event_id: setupEventId,
      outcome: "ordered",
      reason_code: null,
      sending_domain_id: domainId,
      sending_inbox_id: null,
    });
    assertTelemetryClean();
  });

  it("uses the captured forwarding destination for simulation and purchase", async () => {
    const forwardingDomain =
      "https://jobs.example.test:8443/Careers?Team=Sales#Openings";
    const domain = store.domains.get(domainId);
    if (domain === undefined) throw new Error("domain lost");
    domain.forwardingDomain = forwardingDomain;
    const simulation = vi.spyOn(provider, "simulateDomainOrder");
    const placement = vi.spyOn(provider, "placeDomainOrder");
    await setup();
    expect(simulation.mock.calls[0]?.[0]).toMatchObject({
      orderType: "dfy",
      forwardingDomain,
    });
    expect(placement.mock.calls[0]?.[0]).toEqual(simulation.mock.calls[0]?.[0]);
    expect(JSON.stringify(telemetry.events)).not.toContain(forwardingDomain);
  });

  it.each([
    null,
    "",
    "https://company.example.test",
    "127.0.0.1",
    domainName,
    `https://${domainName}/Careers?team=x#Openings`,
  ])(
    "refuses untrusted or missing captured forwarding target %s before provider calls",
    async (forwardingDomain) => {
      const domain = store.domains.get(domainId);
      if (domain === undefined) throw new Error("domain lost");
      domain.forwardingDomain = forwardingDomain;
      expect(await setup()).toMatchObject({
        outcome: "blocked",
        reasonCode: "forwarding_domain_invalid",
      });
      expect(provider.calls).toEqual([]);
      expect(domain.status).toBe("requested");
    },
  );

  it.each(["provisioning", "warming", "ready"] as const)(
    "reconciles a %s domain promoted by sync without buying it again",
    async (status) => {
      const domain = store.domains.get(domainId);
      if (domain === undefined) throw new Error("domain lost");
      domain.status = status;
      provider.script("listOrderedDomains", {
        outcome: "accepted",
        value: [
          {
            cancelledAt: null,
            createdAt: start,
            domainName,
            forwardingDomain: "https://company.example.test/",
            preWarmedUp: false,
          },
        ],
      });
      expect(await setup()).toMatchObject({ outcome: "ordered" });
      expect(providerCalls()).toEqual(["listOrderedDomains"]);
      expect(domain.status).toBe(status);
      expect(domain.providerMappingId).not.toBeNull();
    },
  );

  it.each(["requested", "provisioning", "warming", "ready"] as const)(
    "keeps a %s order unresolved when forwarding readback disagrees",
    async (status) => {
      const domain = store.domains.get(domainId);
      if (domain === undefined) throw new Error("domain lost");
      domain.status = status;
      provider.behaveOnPlaceOrder(timedOut);
      const mismatched = {
        outcome: "accepted" as const,
        value: [
          {
            cancelledAt: null,
            createdAt: start,
            domainName,
            forwardingDomain: "different.example.test",
            preWarmedUp: false,
          },
        ],
      };
      provider.script("listOrderedDomains", mismatched);
      provider.script("listOrderedDomains", mismatched);
      expect(await setup()).toMatchObject({
        outcome: "ambiguous",
        reasonCode: "forwarding_domain_mismatch",
      });
      expect(placements()).toBe(status === "requested" ? 1 : 0);
      expect(domain.providerMappingId).toBeNull();
      expect(alerts.alerts[0]).toMatchObject({
        reasonCode: "forwarding_domain_mismatch",
      });
      await setup();
      expect(placements()).toBe(status === "requested" ? 1 : 0);
    },
  );

  it.each([
    "jobs.example.test",
    "https://jobs.example.test/",
    "https://jobs.example.test/Jobs?Team=Sales#Openings",
    "https://jobs.example.test/careers?Team=Sales#Openings",
    "https://jobs.example.test/Careers?Team=Engineering#Openings",
    "https://jobs.example.test/Careers?Team=Sales#Closed",
    "http://jobs.example.test/Careers?Team=Sales#Openings",
    "https://jobs.example.test:8443/Careers?Team=Sales#Openings",
  ])(
    "does not reconcile a changed full destination %s",
    async (observedDestination) => {
      const domain = store.domains.get(domainId);
      if (domain === undefined) throw new Error("domain lost");
      domain.forwardingDomain =
        "https://jobs.example.test/Careers?Team=Sales#Openings";
      provider.behaveOnPlaceOrder(timedOut);
      provider.script("listOrderedDomains", {
        outcome: "accepted",
        value: [
          {
            cancelledAt: null,
            createdAt: start,
            domainName,
            forwardingDomain: observedDestination,
            preWarmedUp: false,
          },
        ],
      });
      expect(await setup()).toMatchObject({
        outcome: "ambiguous",
        reasonCode: "forwarding_domain_mismatch",
      });
      await setup();
      expect(placements()).toBe(1);
      expect(domain.providerMappingId).toBeNull();
    },
  );

  it("places one order when the same event is dispatched twice", async () => {
    const first = await setup();
    const second = await setup();

    expect(first).toMatchObject({ outcome: "ordered", replayed: false });
    expect(second).toMatchObject({
      outcome: "ordered",
      replayed: true,
    });
    expect(placements()).toBe(1);
    expect(store.mappings.size).toBe(1);
    assertTelemetryClean();
  });

  it("replays a completed effect without a provider call when the record was lost", async () => {
    await setup();
    // The record was lost after the provider accepted, as after a restore to
    // a point between the two; the effect store still says it was accepted.
    const domain = store.domains.get(domainId);
    if (domain === undefined) throw new Error("domain lost");
    domain.status = "requested";
    domain.providerMappingId = null;
    domain.providerConnectionId = null;
    store.mappings.clear();
    provider.calls.length = 0;

    const result = await setup();

    expect(result).toMatchObject({ outcome: "ordered", replayed: true });
    expect(providerCalls()).toEqual([]);
    expect(store.domains.get(domainId)?.status).toBe("provisioning");
    assertTelemetryClean();
  });

  it.each<[SendingOrderFailureCode, () => void, readonly string[]]>([
    [
      "domain_unavailable",
      () =>
        provider.script("checkDomainAvailability", {
          outcome: "accepted",
          value: { available: false, domainName, reason: "taken" },
        }),
      ["checkDomainAvailability"],
    ],
    [
      "domain_restricted",
      () =>
        provider.script("checkDomainAvailability", {
          outcome: "accepted",
          value: { available: false, domainName, reason: "restricted" },
        }),
      ["checkDomainAvailability"],
    ],
    [
      "domain_invalid",
      () =>
        provider.behaveOnSimulate({
          outcome: "accepted",
          value: { ...rejected("domain_invalid"), valid: false },
        }),
      ["checkDomainAvailability", "simulateDomainOrder"],
    ],
    [
      "mailbox_invalid",
      () =>
        provider.behaveOnSimulate({
          outcome: "accepted",
          value: { ...rejected("mailbox_invalid"), valid: false },
        }),
      ["checkDomainAvailability", "simulateDomainOrder"],
    ],
    [
      "payment_failed",
      () =>
        provider.behaveOnPlaceOrder({
          outcome: "accepted",
          value: { ...rejected("payment_failed"), placed: false },
        }),
      ["checkDomainAvailability", "simulateDomainOrder", "placeDomainOrder"],
    ],
  ])(
    "records %s as the terminal failure and fails the effect for good",
    async (failureCode, script, calls) => {
      script();

      const result = await setup();

      expect(result).toEqual({
        failureCode,
        mailboxCount: 3,
        outcome: "failed",
      });
      expect(providerCalls()).toEqual(calls);
      expect(store.domains.get(domainId)).toMatchObject({
        failureCode,
        providerMappingId: null,
        status: "failed",
      });
      expect(store.inboxes.get(firstId)?.warmupStatus).toBe("not_started");
      expect(
        idempotency.records.get(`${effectScope} ${domainEffectKey}`),
      ).toMatchObject({ errorCode: failureCode, status: "failed" });
      expect(alerts.alerts).toEqual([]);

      const again = await setup();
      expect(again).toEqual({
        domainStatus: "failed",
        mailboxCount: 3,
        outcome: "already_handled",
      });
      assertTelemetryClean();
    },
  );

  it("stores provider_unavailable and raises a task for a rejection outside the closed list", async () => {
    provider.behaveOnPlaceOrder({
      outcome: "accepted",
      value: { ...rejected("unsupported"), placed: false },
    });

    const result = await setup();

    expect(result).toEqual({
      failureCode: "provider_unavailable",
      mailboxCount: 3,
      outcome: "failed",
    });
    expect(store.domains.get(domainId)).toMatchObject({
      failureCode: "provider_unavailable",
      status: "failed",
    });
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${domainOrderEffectName}:${setupEventId}`,
        reasonCode: "unsupported",
        subjectId: setupEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
    assertTelemetryClean();
  });

  it("fails closed under a refused credential without an order", async () => {
    provider.failNextWith(unauthorized);

    const result = await setup();

    expect(result).toMatchObject({
      failureCode: "provider_unavailable",
      outcome: "failed",
    });
    expect(placements()).toBe(0);
    expect(alerts.alerts[0]).toMatchObject({ reasonCode: "provider_http_401" });
    assertTelemetryClean();
  });

  it.each<[string, () => void, string]>([
    [
      "an unavailable provider at simulation",
      () =>
        provider.behaveOnSimulate({
          outcome: "accepted",
          value: { ...rejected("provider_unavailable"), valid: false },
        }),
      "provider_unavailable",
    ],
    [
      "an unavailable provider at placement",
      () =>
        provider.behaveOnPlaceOrder({
          outcome: "accepted",
          value: { ...rejected("provider_unavailable"), placed: false },
        }),
      "provider_unavailable",
    ],
    [
      "a rate limit on the availability check",
      () => provider.failNextWith(rateLimited),
      "provider_http_429",
    ],
    [
      "a timed-out simulation",
      () => provider.script("simulateDomainOrder", timedOut),
      "provider_call_deadline_exceeded",
    ],
  ])(
    "returns retry and releases the claim on %s",
    async (_label, script, reasonCode) => {
      script();

      const result = await setup();

      expect(result).toEqual({ mailboxCount: 3, outcome: "retry", reasonCode });
      expect(store.domains.get(domainId)?.status).toBe("requested");
      expect(idempotency.records.size).toBe(0);
      expect(alerts.alerts).toEqual([]);
      assertTelemetryClean();
    },
  );

  it("never places an order after a timed-out simulation", async () => {
    provider.script("simulateDomainOrder", timedOut);

    await setup();

    expect(placements()).toBe(0);
  });

  it.each([
    "company.example.test",
    "https://jobs.example.test:8443/Careers?Team=Sales#Openings",
  ])(
    "completes an ambiguous placement with the exact destination %s",
    async (forwardingDomain) => {
      const domain = store.domains.get(domainId);
      if (domain === undefined) throw new Error("domain lost");
      domain.forwardingDomain = forwardingDomain;
      provider.behaveOnPlaceOrder(timedOut);
      provider.script("listOrderedDomains", {
        outcome: "accepted",
        value: [
          {
            cancelledAt: null,
            createdAt: start,
            domainName: domainName.toUpperCase(),
            forwardingDomain,
            preWarmedUp: false,
          },
        ],
      });

      const result = await setup();

      expect(result).toEqual({
        mailboxCount: 3,
        outcome: "ordered",
        providerMappingId: expect.any(String),
        replayed: true,
      });
      expect(providerCalls()).toEqual([
        "checkDomainAvailability",
        "simulateDomainOrder",
        "placeDomainOrder",
        "listOrderedDomains",
      ]);
      expect(store.domains.get(domainId)?.status).toBe("provisioning");
      expect(
        idempotency.records.get(`${effectScope} ${domainEffectKey}`),
      ).toMatchObject({ externalId: domainName, status: "completed" });
      expect(alerts.alerts).toEqual([]);
      assertTelemetryClean();
    },
  );

  it("releases an ambiguous placement the provider does not list and retries", async () => {
    provider.behaveOnPlaceOrder(timedOut);
    provider.script("listOrderedDomains", {
      outcome: "accepted",
      value: [
        {
          cancelledAt: start,
          createdAt: start,
          domainName,
          forwardingDomain: "company.example.test",
          preWarmedUp: false,
        },
      ],
    });

    const result = await setup();

    expect(result).toEqual({
      mailboxCount: 3,
      outcome: "retry",
      reasonCode: "effect_reconciled_absent",
    });
    expect(store.domains.get(domainId)?.status).toBe("requested");
    expect(idempotency.records.size).toBe(0);
    expect(alerts.alerts).toEqual([]);
    assertTelemetryClean();
  });

  it("holds the claim and raises a task when neither the order nor the list can be read", async () => {
    provider.behaveOnPlaceOrder(timedOut);
    provider.script("listOrderedDomains", rateLimited);

    const result = await setup();

    expect(result).toEqual({
      mailboxCount: 3,
      outcome: "ambiguous",
      reasonCode: "provider_http_429",
    });
    expect(store.domains.get(domainId)?.status).toBe("requested");
    expect(idempotency.ambiguityOf(effectScope, domainEffectKey)).toEqual({
      observedAt: start,
      reasonCode: "provider_http_429",
    });
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${domainOrderEffectName}:${setupEventId}`,
        reasonCode: "provider_http_429",
        subjectId: setupEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);

    // The claim is still held: a redispatch inside the lease calls nothing.
    provider.calls.length = 0;
    const again = await setup();
    expect(again).toEqual({
      mailboxCount: 3,
      outcome: "retry",
      reasonCode: "effect_in_flight",
    });
    expect(providerCalls()).toEqual([]);
    assertTelemetryClean();
  });

  it("reconciles before performing when it takes over a lapsed claim", async () => {
    provider.behaveOnPlaceOrder(timedOut);
    provider.script("listOrderedDomains", rateLimited);
    await setup();
    clock.advanceMs(301_000);
    provider.calls.length = 0;
    provider.script("listOrderedDomains", {
      outcome: "accepted",
      value: [
        {
          cancelledAt: null,
          createdAt: start,
          domainName,
          forwardingDomain: "company.example.test",
          preWarmedUp: false,
        },
      ],
    });

    const result = await setup();

    expect(result).toMatchObject({ outcome: "ordered", replayed: true });
    expect(providerCalls()).toEqual(["listOrderedDomains"]);
    expect(store.domains.get(domainId)?.status).toBe("provisioning");
    assertTelemetryClean();
  });

  it("refuses a fourth mailbox before any provider call", async () => {
    store.inboxes.set(fourthId, {
      email: `fourth@${domainName}`,
      firstName: "Sample",
      healthStatus: "unknown",
      lastName: "Mailbox",
      localPart: "fourth",
      providerConnectionId: null,
      released: false,
      retiredAt: null,
      sendingDomainId: domainId,
      sendingInboxId: fourthId,
      warmupStatus: "not_started",
    });

    const result = await setup();

    expect(result).toEqual({
      mailboxCount: 4,
      outcome: "blocked",
      reasonCode: mailboxCeilingReasonCode,
    });
    expect(provider.calls).toEqual([]);
    expect(idempotency.records.size).toBe(0);
    expect(store.domains.get(domainId)?.status).toBe("requested");
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${domainOrderEffectName}:${setupEventId}`,
        reasonCode: mailboxCeilingReasonCode,
        subjectId: setupEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
    assertTelemetryClean();
  });

  it("places no domain order for a Role archived after the order was queued", async () => {
    const domain = store.domains.get(domainId);
    if (domain !== undefined) domain.roleArchived = true;

    const result = await setup();

    expect(result).toEqual({
      mailboxCount: 3,
      outcome: "blocked",
      reasonCode: roleArchivedReasonCode,
    });
    expect(provider.calls).toEqual([]);
    expect(idempotency.records.size).toBe(0);
    expect(store.domains.get(domainId)?.status).toBe("requested");
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${domainOrderEffectName}:${setupEventId}`,
        reasonCode: roleArchivedReasonCode,
        subjectId: setupEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
    assertTelemetryClean();
  });

  it("places no domain order when one of its mailboxes was released", async () => {
    Object.assign(store.inboxes.get(secondId) ?? {}, { released: true });

    const result = await setup();

    expect(result).toMatchObject({
      outcome: "blocked",
      reasonCode: roleArchivedReasonCode,
    });
    expect(provider.calls).toEqual([]);
    expect(idempotency.records.size).toBe(0);
  });

  it("refuses a domain with no live mailbox before any provider call", async () => {
    for (const id of [firstId, secondId, thirdId]) {
      const inbox = store.inboxes.get(id);
      if (inbox !== undefined) inbox.retiredAt = start;
    }

    const result = await setup();

    expect(result).toMatchObject({ mailboxCount: 0, outcome: "blocked" });
    expect(provider.calls).toEqual([]);
  });

  it.each([
    ["first", { firstName: " " }],
    ["last", { lastName: "" }],
  ])(
    "fails a blank %s name as mailbox_invalid before any provider call",
    async (_label, blank) => {
      Object.assign(store.inboxes.get(secondId) ?? {}, blank);

      const result = await setup();

      expect(result).toEqual({
        failureCode: "mailbox_invalid",
        mailboxCount: 3,
        outcome: "failed",
      });
      expect(provider.calls).toEqual([]);
      expect(idempotency.records.size).toBe(0);
      expect(store.domains.get(domainId)).toMatchObject({
        failureCode: "mailbox_invalid",
        status: "failed",
      });
      assertTelemetryClean();
    },
  );

  it("fails as provider_not_configured without a provider", async () => {
    const result = await setup({ provider: null });

    expect(result).toEqual({
      failureCode: "provider_not_configured",
      mailboxCount: 3,
      outcome: "failed",
    });
    expect(provider.calls).toEqual([]);
    expect(store.domains.get(domainId)).toMatchObject({
      failureCode: "provider_not_configured",
      status: "failed",
    });
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("not_started");
    expect(alerts.alerts).toEqual([]);
    expect(
      telemetry.named("role_sending_provision_completed")[0],
    ).toMatchObject({
      failure_code: "provider_not_configured",
      outcome: "failed",
    });
    assertTelemetryClean();
  });

  it("records a provisioning domain the sync moved forward instead of ordering it", async () => {
    const domain = store.domains.get(domainId);
    if (domain === undefined) throw new Error("domain lost");
    domain.status = "provisioning";
    domain.forwardingDomain = null;
    domain.provisioningStartedAt = start;

    const result = await setup();

    expect(result).toEqual({
      domainStatus: "provisioning",
      mailboxCount: 3,
      outcome: "already_handled",
    });
    expect(provider.calls).toEqual([]);
    expect(store.domains.get(domainId)).toMatchObject({
      providerMappingId: expect.any(String),
      provisioningStartedAt: start,
      status: "provisioning",
    });
    expect(store.mappings.get(domainName)?.sendingDomainId).toBe(domainId);
    assertTelemetryClean();
  });

  it.each(["warming", "ready", "failed", "retired"] as const)(
    "leaves a %s domain alone",
    async (status) => {
      const domain = store.domains.get(domainId);
      if (domain === undefined) throw new Error("domain lost");
      domain.status = status;
      domain.forwardingDomain = null;

      const result = await setup();

      expect(result).toEqual({
        domainStatus: status,
        mailboxCount: 3,
        outcome: "already_handled",
      });
      expect(provider.calls).toEqual([]);
      expect(store.mappings.size).toBe(0);
    },
  );

  it("reports a domain that does not exist", async () => {
    const result = await setup({}, testUuid(0x34ff));

    expect(result).toEqual({ mailboxCount: 0, outcome: "not_found" });
    expect(provider.calls).toEqual([]);
    expect(
      telemetry.named("role_sending_provision_completed")[0],
    ).toMatchObject({
      outcome: "not_found",
      sending_domain_id: testUuid(0x34ff),
    });
    assertTelemetryClean();
  });

  it("places one extra-accounts order for a mailbox on a warming domain", async () => {
    const requests: DomainOrderRequest[] = [];
    const placeDomainOrder = provider.placeDomainOrder;
    provider.placeDomainOrder = vi.fn((input, context) => {
      requests.push(input);
      return placeDomainOrder(input, context);
    });

    const result = await addMailbox();

    expect(result).toEqual({
      mailboxCount: 1,
      outcome: "ordered",
      providerMappingId: null,
      replayed: false,
    });
    expect(providerCalls()).toEqual([
      "simulateDomainOrder",
      "placeDomainOrder",
    ]);
    expect(requests).toEqual([
      {
        domainName: warmingDomainName,
        mailboxes: [
          { firstName: "Sample", lastName: "Mailbox", localPart: "second" },
        ],
        orderType: "extra_accounts",
        product: "google",
      },
    ]);
    expect(store.domains.get(warmingDomainId)).toMatchObject({
      providerMappingId: null,
      status: "warming",
    });
    expect(store.inboxes.get(warmingFirstId)?.warmupStatus).toBe("warming");
    expect(store.inboxes.get(warmingSecondId)?.warmupStatus).toBe(
      "not_started",
    );
    expect(
      idempotency.records.get(`${effectScope} ${mailboxEffectKey}`),
    ).toMatchObject({ status: "completed" });
    expect(alerts.alerts).toEqual([]);
    expect(telemetry.named("role_sending_provision_completed")[0]).toEqual({
      correlation_id: correlationId,
      failure_code: null,
      mailbox_count: 1,
      order_kind: "mailbox",
      outbox_event_id: mailboxEventId,
      outcome: "ordered",
      reason_code: null,
      sending_domain_id: warmingDomainId,
      sending_inbox_id: warmingSecondId,
    });
    assertTelemetryClean();

    const again = await addMailbox();
    expect(again).toMatchObject({ outcome: "ordered", replayed: true });
    expect(placements()).toBe(1);
  });

  it("fails only the mailbox when its extra-accounts order is rejected", async () => {
    provider.behaveOnSimulate({
      outcome: "accepted",
      value: { ...rejected("mailbox_invalid"), valid: false },
    });

    const result = await addMailbox();

    expect(result).toEqual({
      failureCode: "mailbox_invalid",
      mailboxCount: 1,
      outcome: "failed",
    });
    expect(placements()).toBe(0);
    expect(store.inboxes.get(warmingSecondId)).toMatchObject({
      healthStatus: "mailbox_invalid",
      warmupStatus: "failed",
    });
    expect(store.inboxes.get(warmingFirstId)?.warmupStatus).toBe("warming");
    expect(store.domains.get(warmingDomainId)).toMatchObject({
      failureCode: null,
      status: "warming",
    });

    const again = await addMailbox();
    expect(again).toEqual({
      domainStatus: "warming",
      mailboxCount: 1,
      outcome: "already_handled",
    });
    assertTelemetryClean();
  });

  it("completes an ambiguous extra-accounts order the provider lists", async () => {
    provider.behaveOnPlaceOrder(timedOut);
    provider.script("listOrderedAccounts", {
      outcome: "accepted",
      value: [
        {
          cancelledAt: null,
          createdAt: start,
          domainName: warmingDomainName,
          email: `second@${warmingDomainName}`,
          firstName: "Sample",
          lastName: "Mailbox",
          preWarmedUp: false,
          product: "google",
        },
      ],
    });

    const result = await addMailbox();

    expect(result).toMatchObject({ outcome: "ordered", replayed: true });
    expect(providerCalls()).toEqual([
      "simulateDomainOrder",
      "placeDomainOrder",
      "listOrderedAccounts",
    ]);
    assertTelemetryClean();
  });

  it("fails a mailbox as provider_not_configured without a provider", async () => {
    const result = await addMailbox({ provider: null });

    expect(result).toEqual({
      failureCode: "provider_not_configured",
      mailboxCount: 1,
      outcome: "failed",
    });
    expect(store.inboxes.get(warmingSecondId)).toMatchObject({
      healthStatus: "provider_not_configured",
      warmupStatus: "failed",
    });
    expect(store.domains.get(warmingDomainId)?.status).toBe("warming");
    assertTelemetryClean();
  });

  it("fails a mailbox with a blank name before any provider call", async () => {
    Object.assign(store.inboxes.get(warmingSecondId) ?? {}, { lastName: " " });

    const result = await addMailbox();

    expect(result).toMatchObject({
      failureCode: "mailbox_invalid",
      outcome: "failed",
    });
    expect(provider.calls).toEqual([]);
  });

  it("blocks a mailbox whose domain is still waiting for its own order", async () => {
    const result = await addMailbox({}, secondId);

    expect(result).toEqual({
      mailboxCount: 1,
      outcome: "blocked",
      reasonCode: "domain_not_orderable",
    });
    expect(provider.calls).toEqual([]);
    expect(store.inboxes.get(secondId)?.warmupStatus).toBe("not_started");
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${mailboxOrderEffectName}:${mailboxEventId}`,
        reasonCode: "domain_not_orderable",
        subjectId: mailboxEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
    assertTelemetryClean();
  });

  it.each([
    ["a Role archived after the order was queued", "roleArchived"],
    ["a mailbox released from its Role", "released"],
  ])("places no mailbox order for %s", async (_label, fence) => {
    if (fence === "roleArchived") {
      const domain = store.domains.get(warmingDomainId);
      if (domain !== undefined) domain.roleArchived = true;
    } else {
      Object.assign(store.inboxes.get(warmingSecondId) ?? {}, {
        released: true,
      });
    }

    const result = await addMailbox({}, warmingSecondId);

    expect(result).toEqual({
      mailboxCount: 1,
      outcome: "blocked",
      reasonCode: roleArchivedReasonCode,
    });
    expect(provider.calls).toEqual([]);
    expect(idempotency.records.size).toBe(0);
    expect(store.inboxes.get(warmingSecondId)?.warmupStatus).toBe(
      "not_started",
    );
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:${mailboxOrderEffectName}:${mailboxEventId}`,
        reasonCode: roleArchivedReasonCode,
        subjectId: mailboxEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
    assertTelemetryClean();
  });

  it("leaves a mailbox that has already started alone", async () => {
    const result = await addMailbox({}, warmingFirstId);

    expect(result).toEqual({
      domainStatus: "warming",
      mailboxCount: 1,
      outcome: "already_handled",
    });
    expect(provider.calls).toEqual([]);
  });

  it("reports a mailbox that does not exist", async () => {
    const result = await addMailbox({}, testUuid(0x34fe));

    expect(result).toEqual({ mailboxCount: 0, outcome: "not_found" });
    expect(
      telemetry.named("role_sending_provision_completed")[0],
    ).toMatchObject({
      sending_domain_id: null,
      sending_inbox_id: testUuid(0x34fe),
    });
    assertTelemetryClean();
  });
});
