import {
  acceptWebhookDelivery,
  processWebhookDelivery,
  webhookDeliveryTelemetry,
  type AcceptWebhookDeliveryCommand,
  type ClaimedWebhookDelivery,
} from "@provena/application";
import { beforeEach, describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  FakeContactEnrichmentProvider,
  FakeReplySyncProvider,
  FakeWebhookRouter,
  InMemoryWebhookInbox,
  RecordingOperatorAlerts,
  syntheticPersonalData,
  TestClock,
  testUuid,
} from "../src/index.js";

const start = new Date("2026-08-31T12:00:00.000Z");
const providerConnectionId = testUuid(21);
const knownEventTypes = new Set(["reply.received"]);

type ReplyPayload = {
  conversationId: string;
  occurredAt: string;
  /** Present on purpose: a raw provider payload is exactly where PII lives. */
  body: string;
};

function payload(overrides: Partial<ReplyPayload> = {}): ReplyPayload {
  return {
    body: syntheticPersonalData.messageBody,
    conversationId: "conv-1",
    occurredAt: start.toISOString(),
    ...overrides,
  };
}

function parse(
  value: unknown,
): { observedAt: Date; resourceId: string } | "invalid_payload" {
  if (typeof value !== "object" || value === null) {
    return "invalid_payload";
  }
  const candidate = value as Partial<ReplyPayload>;
  if (
    typeof candidate.conversationId !== "string" ||
    typeof candidate.occurredAt !== "string"
  ) {
    return "invalid_payload";
  }
  return {
    observedAt: new Date(candidate.occurredAt),
    resourceId: candidate.conversationId,
  };
}

function command(
  overrides: Partial<AcceptWebhookDeliveryCommand> = {},
): AcceptWebhookDeliveryCommand {
  return Object.freeze({
    correlationId: testUuid(22),
    dedupeKey: null,
    eventType: "reply.received",
    externalEventId: "delivery-1",
    payload: payload(),
    payloadSha256: "a".repeat(64),
    provider: "instantly",
    providerConnectionId,
    receivedAt: start,
    retentionExpiresAt: new Date(start.getTime() + 30 * 86_400_000),
    signatureVerifiedAt: start,
    ...overrides,
  });
}

describe("acceptWebhookDelivery", () => {
  let inbox: InMemoryWebhookInbox;

  beforeEach(() => {
    inbox = new InMemoryWebhookInbox();
  });

  it("lands the delivery and its outbox wake before anything is processed", async () => {
    const result = await acceptWebhookDelivery({ inbox }, command());

    expect(result).toMatchObject({ outcome: "accepted" });
    expect(inbox.enqueuedOutboxEventIds).toHaveLength(1);
    expect([...inbox.rows.values()][0]?.status).toBe("pending");
  });

  it("collapses a duplicate delivery onto the original acceptance", async () => {
    const first = await acceptWebhookDelivery({ inbox }, command());
    const second = await acceptWebhookDelivery({ inbox }, command());

    expect(first.outcome).toBe("accepted");
    expect(second.outcome).toBe("duplicate");
    if (first.outcome !== "rejected" && second.outcome !== "rejected") {
      expect(second.webhookInboxId).toBe(first.webhookInboxId);
    }
    expect(inbox.rows.size).toBe(1);
    expect(inbox.enqueuedOutboxEventIds).toHaveLength(1);
  });

  it("refuses an unauthenticated delivery before it can reach the inbox", async () => {
    const result = await acceptWebhookDelivery(
      { inbox },
      command({ signatureVerifiedAt: null }),
    );

    expect(result).toEqual({
      outcome: "rejected",
      reasonCode: "webhook_delivery_unauthenticated",
    });
    expect(inbox.rows.size).toBe(0);
  });

  it("refuses a delivery that carries neither or both identities", async () => {
    for (const identity of [
      { dedupeKey: null, externalEventId: null },
      { dedupeKey: "derived-1", externalEventId: "delivery-1" },
    ]) {
      const result = await acceptWebhookDelivery({ inbox }, command(identity));
      expect(result).toEqual({
        outcome: "rejected",
        reasonCode: "webhook_delivery_identity_ambiguous",
      });
    }
    expect(inbox.rows.size).toBe(0);
  });

  it("accepts a signed provider that supplies no delivery ID through a derived key", async () => {
    const result = await acceptWebhookDelivery(
      { inbox },
      command({ dedupeKey: "derived-1", externalEventId: null }),
    );

    expect(result.outcome).toBe("accepted");
  });
});

describe("processWebhookDelivery", () => {
  let alerts: RecordingOperatorAlerts;
  let clock: TestClock;
  let inbox: InMemoryWebhookInbox;
  let router: FakeWebhookRouter;

  beforeEach(() => {
    alerts = new RecordingOperatorAlerts();
    clock = new TestClock(start);
    inbox = new InMemoryWebhookInbox();
    router = new FakeWebhookRouter(knownEventTypes, parse);
  });

  async function claimOne(
    overrides: Partial<AcceptWebhookDeliveryCommand> = {},
  ): Promise<ClaimedWebhookDelivery> {
    await acceptWebhookDelivery({ inbox }, command(overrides));
    const [claimed] = await inbox.claim({
      batchSize: 1,
      claimToken: testUuid(30),
      leaseSeconds: 300,
      now: clock.now(),
      workerId: "worker-a",
    });
    if (claimed === undefined) {
      throw new Error("nothing to claim");
    }
    return claimed;
  }

  function ports() {
    return { alerts, inbox, router };
  }

  it("applies a known delivery once", async () => {
    const delivery = await claimOne();

    const result = await processWebhookDelivery(ports(), delivery, clock.now());

    expect(result.outcome).toBe("applied");
    expect(router.applied).toHaveLength(1);
  });

  it("accepts an unknown event type without state change and alerts once", async () => {
    const delivery = await claimOne({
      eventType: "lead.exported",
      externalEventId: "delivery-unknown",
    });

    const result = await processWebhookDelivery(ports(), delivery, clock.now());

    expect(result).toMatchObject({
      outcome: "accepted_without_state_change",
      reasonCode: "webhook_unknown_event_type",
    });
    expect(router.applied).toHaveLength(0);
    expect(alerts.openDedupeKeys).toEqual([
      `webhook_unknown_event_type:${providerConnectionId}:lead.exported`,
    ]);
  });

  it("skips a delivery that arrives after a newer observation was applied", async () => {
    const newer = await claimOne({
      externalEventId: "delivery-newer",
      payload: payload({
        occurredAt: new Date(start.getTime() + 60_000).toISOString(),
      }),
    });
    await processWebhookDelivery(ports(), newer, clock.now());

    const older = await claimOne({
      externalEventId: "delivery-older",
      payload: payload({ occurredAt: start.toISOString() }),
    });
    const result = await processWebhookDelivery(ports(), older, clock.now());

    expect(result.outcome).toBe("skipped_superseded");
    expect(router.applied).toHaveLength(1);
    expect(router.applied[0]?.observedAt).toEqual(
      new Date(start.getTime() + 60_000),
    );
  });

  it("dead-letters an unparseable payload immediately and alerts", async () => {
    const delivery = await claimOne({
      externalEventId: "delivery-broken",
      payload: { conversationId: 7 },
    });

    const result = await processWebhookDelivery(ports(), delivery, clock.now());

    expect(result).toMatchObject({
      outcome: "dead_lettered",
      reasonCode: "webhook_permanent_failure",
    });
    expect(alerts.openDedupeKeys).toEqual([`webhook_inbox:${delivery.id}`]);
  });

  it("dead-letters a poison delivery once its attempt budget is spent", async () => {
    router.throwOnApply();
    let outcome = "";

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const [claimed] =
        attempt === 0
          ? [await claimOne({ externalEventId: "delivery-poison" })]
          : await inbox.claim({
              batchSize: 1,
              claimToken: testUuid(40 + attempt),
              leaseSeconds: 300,
              now: clock.advanceMs(60_000),
              workerId: "worker-a",
            });
      if (claimed === undefined) {
        break;
      }
      const result = await processWebhookDelivery(
        ports(),
        claimed,
        clock.now(),
      );
      outcome = result.outcome;
    }

    expect(outcome).toBe("dead_lettered");
    expect(alerts.alerts.at(-1)?.reasonCode).toBe(
      "webhook_attempt_budget_exhausted",
    );
  });

  it("reschedules a handler rejection the provider may recover from", async () => {
    const delivery = await claimOne();
    router.failApplyWith({
      errorCode: "downstream_unavailable",
      outcome: "rejected",
      permanent: false,
    });

    const result = await processWebhookDelivery(ports(), delivery, clock.now());

    expect(result).toMatchObject({
      outcome: "retry_scheduled",
      reasonCode: "downstream_unavailable",
    });
    expect(alerts.alerts).toEqual([]);
    expect(router.applied).toHaveLength(0);
  });

  it("refuses to finalize a delivery whose claim was taken over", async () => {
    const delivery = await claimOne();
    await inbox.claim({
      batchSize: 1,
      claimToken: testUuid(50),
      leaseSeconds: 300,
      now: clock.advanceMs(301_000),
      workerId: "worker-b",
    });

    const result = await processWebhookDelivery(ports(), delivery, clock.now());

    expect(result.outcome).toBe("claim_lost");
  });

  it("keeps delivery telemetry free of the raw payload", async () => {
    const delivery = await claimOne();
    const result = await processWebhookDelivery(ports(), delivery, clock.now());

    assertNoPersonalData(
      "webhook delivery telemetry",
      webhookDeliveryTelemetry(delivery, result),
    );
  });
});

describe("reconciliation repairs a delivery gap", () => {
  it("returns an observation the webhook stream never delivered", async () => {
    const inbox = new InMemoryWebhookInbox();
    const replies = new FakeReplySyncProvider("instantly");

    const missed = Object.freeze({
      body: syntheticPersonalData.messageBody,
      direction: "inbound" as const,
      externalConversationId: "conv-2",
      externalMessageId: "message-2",
      occurredAt: new Date(start.getTime() + 5_000),
    });
    replies.record(missed);

    // The provider never delivered it; the inbox has nothing to process.
    expect(inbox.rows.size).toBe(0);

    const page = await replies.fetchPage({
      cursor: null,
      limit: 50,
      overlapFrom: new Date(start.getTime() - 15 * 60_000),
    });

    expect(page.observations).toEqual([missed]);
    expect(page.watermarkAt).toEqual(missed.occurredAt);
  });

  it("leaves the cursor where it was when a page is not fully normalized", async () => {
    const replies = new FakeReplySyncProvider("heyreach");

    const page = await replies.fetchPage({
      cursor: null,
      limit: 50,
      overlapFrom: new Date(start.getTime() - 30 * 60_000),
    });

    expect(page.observations).toEqual([]);
    expect(page.watermarkAt).toBeNull();
    expect(page.nextCursor).toBeNull();
  });
});

describe("contact enrichment port", () => {
  it("keeps address type, verification, and identity match as separate claims", async () => {
    const enrichment = new FakeContactEnrichmentProvider("crust");
    enrichment.respondWith({
      evidence: [
        {
          addressType: "personal",
          emailAddress: syntheticPersonalData.emailAddress,
          observedAt: start,
          providerStatus: "catch_all",
          verification: "risky",
        },
      ],
      identityMatch: "uncertain",
      outcome: "enriched",
    });

    const result = await enrichment.enrich(
      {
        canonicalProfileUrl: syntheticPersonalData.linkedInUrl,
        personId: testUuid(70),
        providerPersonId: null,
      },
      {
        correlationId: testUuid(71),
        deadline: new Date(start.getTime() + 30_000),
        idempotencyKey: "v1|enrich_contact|" + testUuid(72),
        providerConnectionId: testUuid(73),
        reconciliationTag: "pvna1.enrich-contact.deadbeef",
      },
    );

    expect(result).toMatchObject({ identityMatch: "uncertain" });
    if (result.outcome === "enriched") {
      // A found address is not an email-eligible address: the evidence is
      // personal but only `risky`, and the identity match is not certain.
      expect(result.evidence[0]?.addressType).toBe("personal");
      expect(result.evidence[0]?.verification).toBe("risky");
    }
    expect(enrichment.requests).toHaveLength(1);
  });

  it("can report that the capability is not entitled at all", async () => {
    const enrichment = new FakeContactEnrichmentProvider("clay");
    enrichment.respondWith({
      outcome: "not_entitled",
      reasonCode: "plan_does_not_include_contact_enrich",
    });

    const result = await enrichment.enrich(
      {
        canonicalProfileUrl: syntheticPersonalData.linkedInUrl,
        personId: testUuid(74),
        providerPersonId: null,
      },
      {
        correlationId: testUuid(75),
        deadline: new Date(start.getTime() + 30_000),
        idempotencyKey: "v1|enrich_contact|" + testUuid(76),
        providerConnectionId: testUuid(77),
        reconciliationTag: "pvna1.enrich-contact.cafebabe",
      },
    );

    expect(result).toEqual({
      outcome: "not_entitled",
      reasonCode: "plan_does_not_include_contact_enrich",
    });
  });
});
