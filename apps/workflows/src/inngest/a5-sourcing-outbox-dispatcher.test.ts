// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, expect, it, vi } from "vitest";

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

import { createA5SourcingOutboxDispatcher } from "./a5-sourcing-outbox-dispatcher";

const startedAt = new Date("2026-09-08T18:00:00.000Z");

function envelope(eventId: string, recordId: string) {
  return {
    candidacyId: null,
    causationId: null,
    companyId: testUuid(2),
    correlationId: testUuid(3),
    outboxEventId: eventId,
    recordId,
    roleId: testUuid(4),
    schemaVersion: 1,
  };
}

class FakeSourcingOutboxDatabase extends InMemoryOutbox {
  readonly alerts = new RecordingOperatorAlerts();
  raise = this.alerts.raise;
}

beforeEach(() => vi.restoreAllMocks());

it("claims only A5 sourcing events and leaves every earlier lane pending", async () => {
  const clock = new TestClock(startedAt);
  const database = new FakeSourcingOutboxDatabase();
  const publisher = new RecordingEventPublisher();
  const sourcing = database.append(
    {
      eventType: "provena/sourcing-run.execute.requested.v1",
      id: testUuid(11),
      payload: envelope(testUuid(11), testUuid(21)),
    },
    clock.now(),
  );
  const earlierEvents = [
    "provena/role-sending.setup.requested.v1",
    "provena/role-brain.generate.requested.v1",
    "provena/company-brain.generate.requested.v1",
    "provena/strategy.generate.requested.v1",
  ] as const;
  const earlier = earlierEvents.map((eventType, index) =>
    database.append(
      {
        eventType,
        id: testUuid(30 + index),
        payload: envelope(testUuid(30 + index), testUuid(40 + index)),
      },
      clock.now(),
    ),
  );
  const claim = vi.spyOn(database, "claim");
  const fn = createA5SourcingOutboxDispatcher(
    new Inngest({ id: "a5-sourcing-outbox-test", isDev: true }),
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
    claimedCount: 1,
    deadLetteredCount: 0,
    publishedCount: 1,
    retryScheduledCount: 0,
  });
  expect(claim).toHaveBeenCalledWith(
    expect.objectContaining({
      batchSize: 50,
      eventTypes: [
        "provena/candidate-import.execute.requested.v1",
        "provena/sourcing-run.enrich.requested.v1",
        "provena/sourcing-run.execute.requested.v1",
        "provena/strategy-expansion.generate.requested.v1",
        "provena/strategy-feedback-review.generate.requested.v1",
      ],
      leaseSeconds: 300,
    }),
  );
  expect(sourcing.status).toBe("succeeded");
  expect(earlier.every(({ status }) => status === "pending")).toBe(true);
  expect(publisher.published.map(({ eventName }) => eventName)).toEqual([
    "provena/sourcing-run.execute.requested.v1",
  ]);
});

it("keeps the checked singleton retry and schedule policy", () => {
  const fn = createA5SourcingOutboxDispatcher(
    new Inngest({ id: "a5-sourcing-policy-test", isDev: true }),
    new FakeSourcingOutboxDatabase(),
  );

  expect(fn.opts).toMatchObject({ concurrency: 1, retries: 8 });
  expect(fn.opts.triggers).toHaveLength(2);
});

it("keeps database failure detail out of durable Inngest errors", async () => {
  const database = new FakeSourcingOutboxDatabase();
  const privateSentinel = "private-sourcing-value-must-not-persist";
  vi.spyOn(database, "claim").mockRejectedValueOnce(new Error(privateSentinel));
  const fn = createA5SourcingOutboxDispatcher(
    new Inngest({ id: "a5-sourcing-private-error-test", isDev: true }),
    database,
    {
      claimToken: () => testUuid(90),
      now: () => startedAt,
      publisher: new RecordingEventPublisher(),
    },
  );

  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });

  expect(result.error).toMatchObject({
    message: "a5_sourcing_outbox_dispatch_failed",
  });
  expect(JSON.stringify(result.error)).not.toContain(privateSentinel);
});
