// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import {
  InMemoryOutbox,
  RecordingEventPublisher,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import { createA2OutboxDispatcher } from "./a2-outbox-dispatcher";

class FakeOutboxDatabase extends InMemoryOutbox {
  readonly alerts = new RecordingOperatorAlerts();
  raise = this.alerts.raise;
}

const startedAt = new Date("2026-09-03T12:00:00.000Z");

function envelope(eventId: string) {
  return {
    candidacyId: null,
    causationId: null,
    companyId: testUuid(2),
    correlationId: testUuid(3),
    outboxEventId: eventId,
    recordId: eventId,
    roleId: testUuid(4),
    schemaVersion: 1,
  };
}

it("claims only the exact A2 pair beside generic and Company rows", async () => {
  const clock = new TestClock(startedAt);
  const database = new FakeOutboxDatabase();
  const publisher = new RecordingEventPublisher();
  const generation = database.append(
    {
      eventType: "provena/role-brain.generate.requested.v1",
      id: testUuid(11),
      payload: envelope(testUuid(11)),
    },
    clock.now(),
  );
  const diff = database.append(
    {
      eventType: "provena/role-brain.diff.requested.v1",
      id: testUuid(12),
      payload: envelope(testUuid(12)),
    },
    clock.now(),
  );
  const sending = database.append(
    {
      eventType: "provena/role-sending.setup.requested.v1",
      id: testUuid(13),
      payload: envelope(testUuid(13)),
    },
    clock.now(),
  );
  const company = database.append(
    {
      eventType: "provena/company-brain.generate.requested.v1",
      id: testUuid(14),
      payload: { ...envelope(testUuid(14)), roleId: null },
    },
    clock.now(),
  );
  const sourcing = database.append(
    {
      eventType: "provena/sourcing-run.execute.requested.v1",
      id: testUuid(15),
      payload: envelope(testUuid(15)),
    },
    clock.now(),
  );
  const claim = vi.spyOn(database, "claim");
  const fn = createA2OutboxDispatcher(
    new Inngest({ id: "a2-outbox-dispatcher-test", isDev: true }),
    database,
    {
      claimToken: () => testUuid(90),
      now: () => clock.now(),
      publisher,
    },
  );

  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });

  expect(result.error).toBeUndefined();
  expect(result.result).toEqual({
    claimLostCount: 0,
    claimedCount: 2,
    deadLetteredCount: 0,
    publishedCount: 2,
    retryScheduledCount: 0,
  });
  expect(claim).toHaveBeenCalledWith(
    expect.objectContaining({
      eventTypes: [
        "provena/role-brain.diff.requested.v1",
        "provena/role-brain.generate.requested.v1",
      ],
    }),
  );
  expect(generation.status).toBe("succeeded");
  expect(diff.status).toBe("succeeded");
  expect(sending.status).toBe("pending");
  expect(company.status).toBe("pending");
  expect(sourcing.status).toBe("pending");
  expect(publisher.published.map(({ eventName }) => eventName).sort()).toEqual([
    "provena/role-brain.diff.requested.v1",
    "provena/role-brain.generate.requested.v1",
  ]);
});
