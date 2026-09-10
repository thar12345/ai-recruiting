// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { genericOutboxEventNames } from "@provena/contracts";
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

import type { OutboxDispatchPort } from "@provena/application";
import {
  assertNoPersonalData,
  InMemoryOutbox,
  RecordingEventPublisher,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import { createOutboxDispatcher } from "./outbox-dispatcher";

const start = new Date("2026-09-02T12:00:00.000Z");
const claimToken = testUuid(90);
const companyId = testUuid(2);
const correlationId = testUuid(3);
const roleId = testUuid(4);

function envelope(outboxEventId: string) {
  return {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId,
    outboxEventId,
    recordId: outboxEventId,
    roleId,
    schemaVersion: 1,
  };
}

/** The outbox plus the alert port the route hands the dispatcher as one object. */
class FakeOutboxDatabase extends InMemoryOutbox {
  readonly alerts = new RecordingOperatorAlerts();
  raise = this.alerts.raise;
}

describe("outbox dispatcher", () => {
  let clock: TestClock;
  let database: FakeOutboxDatabase;
  let publisher: RecordingEventPublisher;

  beforeEach(() => {
    logged.length = 0;
    clock = new TestClock(start);
    database = new FakeOutboxDatabase();
    publisher = new RecordingEventPublisher();
  });

  function append(eventType: string, index: number) {
    const id = testUuid(index);
    return database.append(
      { eventType, id, payload: envelope(id) },
      clock.now(),
    );
  }

  function dispatcher(
    target: OutboxDispatchPort & { raise: FakeOutboxDatabase["raise"] },
    now: () => Date = () => clock.now(),
  ) {
    return createOutboxDispatcher(
      new Inngest({ id: "outbox-dispatcher-test", isDev: true }),
      target,
      { claimToken: () => claimToken, now, publisher },
    );
  }

  async function run(fn: ReturnType<typeof dispatcher>) {
    return new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
  }

  it("publishes its owned row while leaving A2 through A5 rows to their dispatchers", async () => {
    const setup = append("provena/role-sending.setup.requested.v1", 11);
    const brain = append("provena/role-brain.generate.requested.v1", 12);
    const company = append("provena/company-brain.generate.requested.v1", 13);
    const strategy = append("provena/strategy.generate.requested.v1", 17);
    const sourcing = append("provena/sourcing-run.execute.requested.v1", 18);

    const result = await run(dispatcher(database));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      claimLostCount: 0,
      claimedCount: 1,
      deadLetteredCount: 0,
      publishedCount: 1,
      retryScheduledCount: 0,
    });
    expect(setup.status).toBe("succeeded");
    expect(brain.status).toBe("pending");
    expect(company.status).toBe("pending");
    expect(strategy.status).toBe("pending");
    expect(sourcing.status).toBe("pending");
    expect(publisher.published.map(({ eventName }) => eventName)).toEqual([
      "provena/role-sending.setup.requested.v1",
    ]);
    expect(database.alerts.alerts).toEqual([]);
    expect(logged.map(({ message }) => message)).toEqual([
      "outbox_event_dispatched",
      "outbox_dispatch_completed",
    ]);
    expect(logged[0]?.fields).toEqual({
      error_code: null,
      event_name: "provena/role-sending.setup.requested.v1",
      outbox_event_id: setup.id,
      outcome: "published",
    });
    assertNoPersonalData("dispatcher logs", logged);
  });

  it("is the transport for an ownerless reply handoff generation", async () => {
    const id = testUuid(18);
    const reply = database.append(
      {
        eventType: "provena/reply.classify.requested.v1",
        id,
        payload: {
          ...envelope(id),
          candidacyId: null,
          companyId: null,
          dispatchGeneration: 3,
          roleId: null,
        },
      },
      clock.now(),
    );

    const result = await run(dispatcher(database));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      claimedCount: 1,
      publishedCount: 1,
    });
    expect(reply.status).toBe("succeeded");
    expect(publisher.published).toEqual([
      expect.objectContaining({
        eventName: "provena/reply.classify.requested.v1",
      }),
    ]);
  });

  it("dead-letters a row the registry rejects with one alert and still completes", async () => {
    const row = database.append(
      {
        eventType: "provena/role-sending.setup.requested.v1",
        id: testUuid(13),
        payload: envelope(testUuid(13)),
        payloadSchemaVersion: 2,
      },
      clock.now(),
    );

    const result = await run(dispatcher(database));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      claimedCount: 1,
      deadLetteredCount: 1,
      publishedCount: 0,
    });
    expect(row.status).toBe("dead_lettered");
    expect(publisher.published).toHaveLength(0);
    expect(database.alerts.openDedupeKeys).toEqual([`outbox_event:${row.id}`]);
    expect(logged[0]?.fields).toEqual({
      error_code: "outbox_permanent_failure",
      event_name: "provena/role-sending.setup.requested.v1",
      outbox_event_id: row.id,
      outcome: "dead_lettered",
    });
    assertNoPersonalData("dispatcher logs", logged);
  });

  it("never claims a row whose event name is outside the registry", async () => {
    const row = append("provena/not-registered.requested.v1", 16);

    const result = await run(dispatcher(database));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ claimedCount: 0 });
    expect(row.status).toBe("pending");
    expect(row.claimToken).toBeNull();
    expect(database.alerts.alerts).toEqual([]);
  });

  it("claims batches until one comes back empty", async () => {
    for (let index = 21; index <= 71; index += 1) {
      append("provena/role-sending.mailbox.requested.v1", index);
    }
    const claim = vi.spyOn(database, "claim");

    const result = await run(dispatcher(database));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      claimedCount: 51,
      publishedCount: 51,
    });
    expect(claim).toHaveBeenCalledTimes(3);
    expect(claim.mock.calls.map(([request]) => request.batchSize)).toEqual([
      50, 50, 50,
    ]);
    expect(claim).toHaveBeenCalledWith(
      expect.objectContaining({ leaseSeconds: 300 }),
    );
    // Reference identity, not deep equality. Which events belong to the generic
    // lane is already settled twice in @provena/contracts — against the registry
    // keys and against the union of the exclusive lanes — so a transcription of
    // that list here would add no cover while breaking on every unrelated
    // registration. What is worth proving is the wiring: that this dispatcher
    // claims the shared list itself rather than a private copy that happens to
    // equal it today. `toHaveBeenCalledWith` compares deeply and cannot tell
    // those apart; `toBe` can.
    expect(claim.mock.calls[0]?.[0].eventTypes).toBe(genericOutboxEventNames);
    expect(
      [...database.rows.values()].every(({ status }) => status === "succeeded"),
    ).toBe(true);
  });

  it("stops at the run budget with rows remaining and lets the next run take them", async () => {
    for (let index = 21; index <= 71; index += 1) {
      append("provena/role-sending.mailbox.requested.v1", index);
    }
    // First call reads the run's start, second the first batch's `now`, third
    // lands exactly on the budget so the loop yields with one row pending.
    const clockReads = [start, start, new Date(start.getTime() + 200_000)];
    const slowClock = () => clockReads.shift() ?? clock.now();

    const first = await run(dispatcher(database, slowClock));

    expect(first.error).toBeUndefined();
    expect(first.result).toMatchObject({
      claimedCount: 50,
      publishedCount: 50,
    });
    const pending = [...database.rows.values()].filter(
      ({ status }) => status === "pending",
    );
    expect(pending).toHaveLength(1);

    const second = await run(dispatcher(database));

    expect(second.error).toBeUndefined();
    expect(second.result).toMatchObject({ claimedCount: 1, publishedCount: 1 });
    expect(pending[0]?.status).toBe("succeeded");
  });

  it("leaves a row leased when the publication acknowledgment is lost and completes", async () => {
    const row = append("provena/role-sending.setup.requested.v1", 14);
    database.loseNextAcknowledgment();

    const result = await run(dispatcher(database));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      claimLostCount: 1,
      claimedCount: 1,
      publishedCount: 0,
    });
    expect(row.status).toBe("processing");
    expect(row.claimToken).toBe(claimToken);
    expect(row.leaseExpiresAt).toEqual(new Date(start.getTime() + 300_000));
    expect(publisher.published).toHaveLength(1);
    expect(logged[0]?.fields).toMatchObject({
      error_code: "publication_acknowledgment_lost",
      outcome: "claim_lost",
    });
  });

  it("throws an opaque failure carrying the database cause so Inngest retries", async () => {
    const outage = new Error("connection refused at 127.0.0.1:54322");
    const failing = {
      claim: vi.fn().mockRejectedValue(outage),
      markPublished: database.markPublished,
      raise: database.raise,
      recordFailure: database.recordFailure,
    };

    const result = await run(dispatcher(failing));

    expect(result.result).toBeUndefined();
    // The test engine serializes the thrown error the way Inngest persists it,
    // so the cause survives as its message and name rather than by identity.
    expect(result.error).toMatchObject({
      cause: { message: outage.message, name: "Error" },
      message: "outbox_dispatch_failed",
    });
    expect(logged).toEqual([]);
  });

  it("sends each event to Inngest under the outbox row's own id", async () => {
    const row = append("provena/role-sending.setup.requested.v1", 15);
    const inngest = new Inngest({ id: "outbox-dispatcher-test", isDev: true });
    const send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: [row.id] });
    const fn = createOutboxDispatcher(inngest, database, {
      claimToken: () => claimToken,
      now: () => clock.now(),
    });

    const result = await run(fn);

    expect(result.error).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      data: envelope(row.id),
      id: row.id,
      name: "provena/role-sending.setup.requested.v1",
    });
    expect(row.status).toBe("succeeded");
    expect(row.externalEventId).toBe(row.id);
  });

  it("runs from a bare invocation the way the runbook and the runtime lane call it", async () => {
    const result = await new InngestTestEngine({
      function: dispatcher(database),
    }).execute();

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ claimedCount: 0 });
  });
});
