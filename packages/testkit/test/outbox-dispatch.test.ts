import {
  dispatchOutboxBatch,
  outboxDispatchTelemetry,
} from "@provena/application";
import { outboxRetryDelayMs } from "@provena/domain";
import { beforeEach, describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  InMemoryOutbox,
  RecordingEventPublisher,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "../src/index.js";

const start = new Date("2026-08-31T12:00:00.000Z");
const eventId = testUuid(1);
const dispatchableEventTypes = Object.freeze([
  "provena/not-registered.requested.v1",
  "provena/provider-command.execute.requested.v1",
]);

function envelope() {
  return {
    candidacyId: null,
    causationId: null,
    companyId: testUuid(2),
    correlationId: testUuid(3),
    outboxEventId: eventId,
    recordId: eventId,
    roleId: null,
    schemaVersion: 1,
  };
}

describe("dispatchOutboxBatch", () => {
  let clock: TestClock;
  let outbox: InMemoryOutbox;
  let publisher: RecordingEventPublisher;
  let alerts: RecordingOperatorAlerts;

  beforeEach(() => {
    clock = new TestClock(start);
    outbox = new InMemoryOutbox();
    publisher = new RecordingEventPublisher();
    alerts = new RecordingOperatorAlerts();
  });

  function ports() {
    return { alerts, dispatch: outbox, publisher };
  }

  function command(claimToken = testUuid(90), workerId = "worker-a") {
    return {
      batchSize: 50,
      claimToken,
      eventTypes: dispatchableEventTypes,
      leaseSeconds: 300,
      now: clock.now(),
      workerId,
    };
  }

  function appendCommand(overrides: { eventType?: string } = {}) {
    return outbox.append(
      {
        eventType:
          overrides.eventType ??
          "provena/provider-command.execute.requested.v1",
        id: eventId,
        payload: envelope(),
      },
      clock.now(),
    );
  }

  it("publishes a claimed row under its own UUID and marks it published", async () => {
    const row = appendCommand();
    const result = await dispatchOutboxBatch(ports(), command());

    expect(result.outcomes).toEqual([
      {
        eventId,
        eventType: "provena/provider-command.execute.requested.v1",
        outcome: "published",
        reasonCode: null,
      },
    ]);
    expect(publisher.published).toHaveLength(1);
    expect(publisher.published[0]?.externalEventId).toBe(eventId);
    expect(row.status).toBe("succeeded");
    expect(row.publishedAt).toEqual(start);
  });

  it("sends nothing but the PII-free envelope", async () => {
    appendCommand();
    await dispatchOutboxBatch(ports(), command());
    assertNoPersonalData("published event", publisher.published[0]?.envelope);
  });

  it("leaves the row eligible and re-sends when the publication mark is lost", async () => {
    const row = appendCommand();
    outbox.loseNextAcknowledgment();

    const first = await dispatchOutboxBatch(ports(), command());
    expect(first.outcomes[0]?.outcome).toBe("claim_lost");
    expect(row.status).toBe("processing");

    clock.advanceMs(301_000);
    const second = await dispatchOutboxBatch(
      ports(),
      command(testUuid(91), "worker-b"),
    );

    expect(second.outcomes[0]?.outcome).toBe("published");
    expect(publisher.published).toHaveLength(2);
    // Both sends carry the same external event ID, so the platform and the
    // consumer's own idempotency record both collapse the duplicate.
    expect(
      new Set(publisher.published.map((sent) => sent.externalEventId)),
    ).toEqual(new Set([eventId]));
  });

  it("dead-letters an unregistered event type and raises one operator task", async () => {
    const row = appendCommand({
      eventType: "provena/not-registered.requested.v1",
    });

    const result = await dispatchOutboxBatch(ports(), command());

    expect(result.outcomes).toEqual([
      {
        eventId,
        eventType: "provena/not-registered.requested.v1",
        outcome: "dead_lettered",
        reasonCode: "outbox_permanent_failure",
      },
    ]);
    expect(publisher.published).toHaveLength(0);
    expect(row.status).toBe("dead_lettered");
    expect(alerts.alerts).toEqual([
      {
        dedupeKey: `outbox_event:${eventId}`,
        reasonCode: "outbox_permanent_failure",
        subjectId: eventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
  });

  it("reschedules a transient rejection on the domain's own delay", async () => {
    const row = appendCommand();
    publisher.behave({
      errorCode: "publisher_5xx",
      kind: "reject",
      permanent: false,
    });

    const result = await dispatchOutboxBatch(ports(), command());

    expect(result.outcomes[0]?.outcome).toBe("retry_scheduled");
    expect(row.status).toBe("pending");
    expect(row.attemptCount).toBe(1);
    expect(row.availableAt.getTime()).toBe(
      start.getTime() + (outboxRetryDelayMs(eventId, 1) ?? 0),
    );
  });

  it("turns a thrown publisher into an opaque retryable class", async () => {
    const row = appendCommand();
    publisher.behave({ kind: "throw" });

    const result = await dispatchOutboxBatch(ports(), command());

    expect(result.outcomes[0]).toEqual({
      eventId,
      eventType: "provena/provider-command.execute.requested.v1",
      outcome: "retry_scheduled",
      reasonCode: "publisher_unavailable",
    });
    expect(row.lastErrorCode).toBe("publisher_unavailable");
  });

  it("dead-letters after the eighth failed attempt", async () => {
    const row = appendCommand();
    publisher.behave({
      errorCode: "publisher_5xx",
      kind: "reject",
      permanent: false,
    });

    for (let attempt = 1; attempt <= 8; attempt += 1) {
      clock.advanceMs(1_000);
      row.availableAt = clock.now();
      await dispatchOutboxBatch(ports(), command(testUuid(100 + attempt)));
    }

    expect(row.status).toBe("dead_lettered");
    expect(row.attemptCount).toBe(8);
    expect(alerts.openDedupeKeys).toEqual([`outbox_event:${eventId}`]);
  });

  it("leaves a row outside the caller's event types unclaimed", async () => {
    const row = appendCommand({
      eventType: "provena/role-sending.setup.requested.v1",
    });

    const result = await dispatchOutboxBatch(ports(), command());

    expect(result.outcomes).toEqual([]);
    expect(publisher.published).toHaveLength(0);
    expect(row.status).toBe("pending");
    expect(row.claimToken).toBeNull();
  });

  it("lets only one dispatcher claim a row, so one intent publishes once", async () => {
    appendCommand();

    const [first, second] = await Promise.all([
      dispatchOutboxBatch(ports(), command(testUuid(90), "worker-a")),
      dispatchOutboxBatch(ports(), command(testUuid(91), "worker-b")),
    ]);

    const published = [...first.outcomes, ...second.outcomes].filter(
      ({ outcome }) => outcome === "published",
    );
    expect(published).toHaveLength(1);
    expect(publisher.published).toHaveLength(1);
  });

  it("refuses to finalize on a claim another worker has taken over", async () => {
    const row = appendCommand();
    await outbox.claim({
      batchSize: 1,
      claimToken: testUuid(92),
      eventTypes: dispatchableEventTypes,
      leaseSeconds: 300,
      now: clock.now(),
      workerId: "worker-b",
    });

    const finalization = await outbox.markPublished({
      claimToken: testUuid(93),
      externalEventId: eventId,
      id: eventId,
      now: clock.now(),
    });

    expect(finalization).toBe("claim_lost");
    expect(row.status).toBe("processing");
  });

  it("emits telemetry with identifiers only", async () => {
    const row = appendCommand();
    const result = await dispatchOutboxBatch(ports(), command());
    const outcome = result.outcomes[0];
    expect(outcome).toBeDefined();

    const record = outboxDispatchTelemetry(
      {
        attemptCount: row.attemptCount,
        claimToken: testUuid(90),
        eventType: row.eventType,
        firstEligibleAt: row.firstEligibleAt,
        id: row.id,
        leaseExpiresAt: start,
        payload: row.payload,
        payloadSchemaVersion: row.payloadSchemaVersion,
      },
      outcome ?? {
        eventId,
        eventType: row.eventType,
        outcome: "published",
        reasonCode: null,
      },
    );

    assertNoPersonalData("outbox dispatch telemetry", record);
  });
});
