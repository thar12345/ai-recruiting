import { describe, expect, it, vi } from "vitest";

import {
  createOperatorAlertRepository,
  createOutboxRepository,
  OutboxRepositoryError,
  type OutboxQueryExecutor,
} from "../src/outbox-repository.js";

const now = new Date("2026-09-02T12:00:00.000Z");
const leaseExpiresAt = new Date("2026-09-02T12:05:00.000Z");
const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherEventId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const claimToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const taskId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const eventTypes = Object.freeze([
  "provena/company-brain.generate.requested.v1",
  "provena/role-sending.setup.requested.v1",
]);

function claimedRow(overrides: Record<string, unknown> = {}) {
  return {
    attemptCount: 0,
    claimToken,
    eventType: eventTypes[0],
    firstEligibleAt: now,
    id: eventId,
    leaseExpiresAt,
    payload: { schemaVersion: 1 },
    payloadSchemaVersion: 1,
    ...overrides,
  };
}

function claimInput(overrides: Record<string, unknown> = {}) {
  return {
    batchSize: 50,
    claimToken,
    eventTypes,
    leaseSeconds: 300,
    now,
    workerId: "inngest:synthetic-run",
    ...overrides,
  } as Parameters<ReturnType<typeof createOutboxRepository>["claim"]>[0];
}

async function expectRepositoryError(
  promise: Promise<unknown>,
  code: OutboxRepositoryError["code"],
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(OutboxRepositoryError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("outbox repository claim", () => {
  it("passes the caller's event types to SQL and returns the claimed rows", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockResolvedValue([
        claimedRow(),
        claimedRow({ eventType: eventTypes[1], id: otherEventId }),
      ]);

    const claimed = await createOutboxRepository(execute).claim(claimInput());

    expect(claimed.map(({ eventType, id }) => ({ eventType, id }))).toEqual([
      { eventType: eventTypes[0], id: eventId },
      { eventType: eventTypes[1], id: otherEventId },
    ]);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      50,
      300,
      "inngest:synthetic-run",
      claimToken,
      [...eventTypes],
    ]);
  });

  it.each([
    ["an empty list", []],
    ["a duplicated name", [eventTypes[0], eventTypes[0]]],
    ["a bare legacy name", ["role_sending.setup_requested"]],
    ["an unversioned name", ["provena/role-sending.setup.requested"]],
    ["a non-string entry", [eventTypes[0], 42]],
  ])("refuses %s before querying", async (_label, invalidEventTypes) => {
    const execute = vi.fn<OutboxQueryExecutor>();

    await expectRepositoryError(
      createOutboxRepository(execute).claim(
        claimInput({ eventTypes: invalidEventTypes }),
      ),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a batch above the SQL cap", { batchSize: 51 }],
    ["a lease other than five minutes", { leaseSeconds: 60 }],
    ["a claim token that is not a UUID", { claimToken: "worker-token" }],
    ["a worker id with spaces", { workerId: "worker one" }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<OutboxQueryExecutor>();

    await expectRepositoryError(
      createOutboxRepository(execute).claim(claimInput(overrides)),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra column", claimedRow({ correlationId: eventId })],
    [
      "a missing column",
      Object.fromEntries(
        Object.entries(claimedRow()).filter(([key]) => key !== "payload"),
      ),
    ],
    ["a non-integer attempt count", claimedRow({ attemptCount: "0" })],
    ["a lease that already expired", claimedRow({ leaseExpiresAt: now })],
    ["another worker's claim token", claimedRow({ claimToken: taskId })],
    [
      "an event type outside the caller's list",
      claimedRow({ eventType: "provena/role-brain.generate.requested.v1" }),
    ],
  ])("rejects a returned row with %s", async (_label, row) => {
    const execute = vi.fn<OutboxQueryExecutor>().mockResolvedValue([row]);

    await expectRepositoryError(
      createOutboxRepository(execute).claim(claimInput()),
      "invalid_result",
    );
  });

  it("rejects more rows than the batch asked for", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockResolvedValue([claimedRow(), claimedRow({ id: otherEventId })]);

    await expectRepositoryError(
      createOutboxRepository(execute).claim(claimInput({ batchSize: 1 })),
      "invalid_result",
    );
  });

  it("reports a failing query as an outage rather than a bad input", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));

    await expectRepositoryError(
      createOutboxRepository(execute).claim(claimInput()),
      "query_failed",
    );
  });

  it("throws the caller's error class when one is supplied", async () => {
    class LaneError extends Error {}
    const execute = vi.fn<OutboxQueryExecutor>();

    await expect(
      createOutboxRepository(execute, () => new LaneError()).claim(
        claimInput({ eventTypes: [] }),
      ),
    ).rejects.toBeInstanceOf(LaneError);
  });
});

describe("outbox repository finalization", () => {
  it("maps the publication outcome and keeps the external id equal to the row id", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockResolvedValue([{ outcome: "finalized" }]);

    await expect(
      createOutboxRepository(execute).markPublished({
        claimToken,
        externalEventId: eventId,
        id: eventId,
        now,
      }),
    ).resolves.toBe("finalized");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      eventId,
      claimToken,
      eventId,
      now,
    ]);
  });

  it("refuses a publication whose external id is not the row id", async () => {
    const execute = vi.fn<OutboxQueryExecutor>();

    await expectRepositoryError(
      createOutboxRepository(execute).markPublished({
        claimToken,
        externalEventId: otherEventId,
        id: eventId,
        now,
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes the domain's dead-letter plan through and maps the outcome", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockResolvedValue([{ outcome: "claim_lost" }]);

    await expect(
      createOutboxRepository(execute).recordFailure({
        claimToken,
        errorCode: "publisher_unavailable",
        id: eventId,
        now,
        plan: {
          attemptCount: 8,
          decision: "dead_letter",
          reason: "outbox_attempt_budget_exhausted",
        },
      }),
    ).resolves.toBe("claim_lost");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      eventId,
      claimToken,
      "publisher_unavailable",
      now,
      8,
      "dead_letter",
      null,
      "outbox_attempt_budget_exhausted",
    ]);
  });

  it.each([
    ["an unknown outcome", [{ outcome: "not_found" }]],
    ["an extra column", [{ outcome: "finalized", rowId: eventId }]],
    ["no rows", []],
  ])("rejects a finalization result with %s", async (_label, rows) => {
    const execute = vi.fn<OutboxQueryExecutor>().mockResolvedValue(rows);
    const repository = createOutboxRepository(execute);

    await expectRepositoryError(
      repository.markPublished({
        claimToken,
        externalEventId: eventId,
        id: eventId,
        now,
      }),
      "invalid_result",
    );
    await expectRepositoryError(
      repository.recordFailure({
        claimToken,
        errorCode: "publisher_unavailable",
        id: eventId,
        now,
        plan: {
          attemptCount: 1,
          availableAt: new Date(now.getTime() + 60_000),
          decision: "retry",
        },
      }),
      "invalid_result",
    );
  });
});

describe("operator alert repository", () => {
  const alert = Object.freeze({
    dedupeKey: `outbox_event:${eventId}`,
    reasonCode: "outbox_permanent_failure",
    subjectId: eventId,
    subjectType: "outbox_event" as const,
    type: "provider_failure" as const,
  });

  it.each([
    "outbox_event",
    "provider_connection",
    "provider_effect",
    "sending_domain",
    "sending_inbox",
    "webhook_inbox",
  ] as const)(
    "raises a %s task through the general task function",
    async (subjectType) => {
      const execute = vi
        .fn<OutboxQueryExecutor>()
        .mockResolvedValue([{ taskId }]);

      await expect(
        createOperatorAlertRepository(execute).raise({
          ...alert,
          dedupeKey: `${subjectType}:warm-up:${eventId}`,
          subjectType,
          type: "manual_triage",
        }),
      ).resolves.toBeUndefined();
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        "manual_triage",
        `${subjectType}:warm-up:${eventId}`,
        subjectType,
        eventId,
        "outbox_permanent_failure",
      ]);
    },
  );

  it("raises a sending attention task for the Settings operator count", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockResolvedValue([{ taskId }]);

    await expect(
      createOperatorAlertRepository(execute).raise({
        dedupeKey: `sending_completion_evidence_stalled:${eventId}`,
        reasonCode: "sending_completion_evidence_stalled",
        subjectId: eventId,
        subjectType: "webhook_inbox",
        type: "sending_attention",
      }),
    ).resolves.toBeUndefined();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      "sending_attention",
      `sending_completion_evidence_stalled:${eventId}`,
      "webhook_inbox",
      eventId,
      "sending_completion_evidence_stalled",
    ]);
  });

  it.each([
    ["a fleet-wide alert with no subject", { subjectId: null }],
    ["a subject the function does not know", { subjectType: "campaign" }],
    ["a task type that needs a Role request", { type: "role_request_alert" }],
    ["a blank dedupe key", { dedupeKey: "   " }],
    ["a dedupe key over the column limit", { dedupeKey: "k".repeat(201) }],
    ["a free-text reason", { reasonCode: "Mailbox bounced: see thread" }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<OutboxQueryExecutor>();

    await expectRepositoryError(
      createOperatorAlertRepository(execute).raise({
        ...alert,
        ...overrides,
      } as typeof alert),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no task id", [{}]],
    ["a task id that is not a UUID", [{ taskId: "task-one" }]],
    ["an extra column", [{ outcome: "recorded", taskId }]],
  ])("rejects a task result with %s", async (_label, rows) => {
    const execute = vi.fn<OutboxQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createOperatorAlertRepository(execute).raise(alert),
      "invalid_result",
    );
  });

  it("reports a failing query as an outage", async () => {
    const execute = vi
      .fn<OutboxQueryExecutor>()
      .mockRejectedValue(new Error("permission denied"));

    await expectRepositoryError(
      createOperatorAlertRepository(execute).raise(alert),
      "query_failed",
    );
  });
});
