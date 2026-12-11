import { describe, expect, it, vi } from "vitest";

import { createBookingSyncRepository } from "../src/booking-sync-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const envelope = `v1.1.${"A".repeat(16)}.${"B".repeat(22)}`;
const error = () => new Error("database_unavailable");
const value = (result: unknown) =>
  vi.fn().mockResolvedValue([{ value: result }]);
function call(execute: ReturnType<typeof vi.fn>) {
  const [strings, ...values] = execute.mock.calls[0] as [
    TemplateStringsArray,
    ...unknown[],
  ];
  return { text: strings.join("$"), values };
}
const calcomProjection = {
  uid: "b1",
  previousUid: null,
  status: "accepted" as const,
  startAt: "2026-12-01T15:00:00.000Z",
  endAt: "2026-12-01T15:30:00.000Z",
  eventTypeId: 7,
  attendeeEmails: ["ada@example.test"],
  provenaRef: null,
  providerUpdatedAt: null,
};
const booking = {
  uid: "b1",
  previousUid: null,
  status: "accepted" as const,
  startAt: "2026-12-01T15:00:00.000Z",
  endAt: "2026-12-01T15:30:00.000Z",
  eventTypeRef: "7",
  attendeeEmails: ["ada@example.test"],
  declinedAttendeeEmails: [],
  provenaRef: null,
  providerUpdatedAt: null,
};
const intake = {
  connectionPublicId: id,
  eventType: "BOOKING_CREATED",
  booking: calcomProjection,
  payloadSha256: "a".repeat(64),
  dedupeKey: "b".repeat(64),
  authenticatedAt: new Date("2026-12-01T15:00:01.000Z"),
  receivedAt: new Date("2026-12-01T15:00:00.000Z"),
  correlationId: id,
};

describe("booking webhook intake database boundary", () => {
  it("reads the webhook secret envelope of one provider's connection or nothing", async () => {
    const execute = value({ connectionId: id, secretEnvelope: envelope });
    await expect(
      createBookingSyncRepository(execute, error).loadBookingWebhookSecret(
        "calcom",
        id,
      ),
    ).resolves.toBe(envelope);
    expect(call(execute).text).toContain(
      "private.load_booking_webhook_secret(",
    );
    expect(call(execute).values).toEqual(["calcom", id]);
    await expect(
      createBookingSyncRepository(value(null), error).loadBookingWebhookSecret(
        "calendly",
        id,
      ),
    ).resolves.toBeNull();
    await expect(
      createBookingSyncRepository(
        value({ connectionId: id, secretEnvelope: "plain" }),
        error,
      ).loadBookingWebhookSecret("calcom", id),
    ).rejects.toThrow("database_unavailable");
  });

  it("stores a common-shape booking unchanged", async () => {
    const execute = value({ outcome: "accepted" });
    await createBookingSyncRepository(execute, error).acceptBookingWebhook(
      "calcom",
      { ...intake, booking },
    );
    expect(JSON.parse(String(call(execute).values[3]))).toEqual(booking);
  });

  it("stores the cal.com projection unchanged and reads every intake outcome", async () => {
    const execute = value({ outcome: "accepted" });
    await expect(
      createBookingSyncRepository(execute, error).acceptBookingWebhook(
        "calcom",
        intake,
      ),
    ).resolves.toBe("accepted");
    expect(call(execute).text).toContain("private.accept_booking_webhook(");
    const values = call(execute).values;
    expect(values[0]).toBe("calcom");
    expect(values[1]).toBe(id);
    expect(JSON.parse(String(values[3]))).toEqual(calcomProjection);
    for (const outcome of [
      "duplicate",
      "connection_not_found",
      "invalid_request",
    ])
      await expect(
        createBookingSyncRepository(
          value({ outcome }),
          error,
        ).acceptBookingWebhook("calcom", intake),
      ).resolves.toBe(outcome);
    await expect(
      createBookingSyncRepository(
        value({ outcome: "stored" }),
        error,
      ).acceptBookingWebhook("calcom", intake),
    ).rejects.toThrow("database_unavailable");
  });
});

describe("booking inbox database boundary", () => {
  it("claims one provider's deliveries", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        webhook_inbox_id: id,
        provider_connection_id: id,
        attempt_count: 1,
      },
    ]);
    const now = new Date("2026-12-01T15:00:00.000Z");
    await expect(
      createBookingSyncRepository(execute, error).claimBookingWebhooks({
        provider: "calendly",
        batchSize: 10,
        claimToken: id,
        leaseSeconds: 60,
        now,
        workerId: "worker-1",
      }),
    ).resolves.toEqual([{ id, providerConnectionId: id, attemptCount: 1 }]);
    expect(call(execute).text).toContain("private.claim_webhook_deliveries(");
    // The worker never reads a stored body: rows in cal.com's earlier
    // projection and in the common shape are applied by SQL alone, whichever
    // build claims them.
    expect(call(execute).text).toContain(
      "select webhook_inbox_id, provider_connection_id, attempt_count from",
    );
    expect(call(execute).text).not.toContain("payload_json");
    expect(call(execute).values).toEqual([
      "calendly",
      "worker-1",
      10,
      60,
      id,
      now,
    ]);
  });

  it("reads processing results with the inbox outcome", async () => {
    const execute = value({
      outcome: "updated",
      bookingId: id,
      candidacyId: id,
      transitioned: true,
      inboxOutcome: "applied",
    });
    await expect(
      createBookingSyncRepository(execute, error).processBookingWebhook(
        id,
        id,
        new Date(),
      ),
    ).resolves.toEqual({
      outcome: "updated",
      bookingId: id,
      candidacyId: id,
      inboxOutcome: "applied",
    });
    expect(call(execute).text).toContain("private.process_booking_webhook(");
    await expect(
      createBookingSyncRepository(
        value({ outcome: "dropped", inboxOutcome: "unmatched" }),
        error,
      ).processBookingWebhook(id, id, new Date()),
    ).resolves.toEqual({
      outcome: "dropped",
      bookingId: null,
      candidacyId: null,
      inboxOutcome: "unmatched",
    });
    await expect(
      createBookingSyncRepository(
        value({ outcome: "claim_lost" }),
        error,
      ).processBookingWebhook(id, id, new Date()),
    ).resolves.toEqual({ outcome: "claim_lost" });
  });
});

describe("booking sync database boundary", () => {
  const claim = {
    connectionId: id,
    provider: "calcom",
    authKind: "oauth",
    accessTokenEnvelope: envelope,
    refreshTokenEnvelope: envelope,
    accessTokenExpiresAt: "2026-11-25T01:00:00+00:00",
    cursor: "2026-11-24T00:00:00+00:00",
    syncToken: null,
  };

  it("claims one provider's catch-ups with envelopes only", async () => {
    const execute = value([claim]);
    await expect(
      createBookingSyncRepository(execute, error).claimBookingSync(
        "calcom",
        id,
        5,
      ),
    ).resolves.toEqual([claim]);
    expect(call(execute).text).toContain("private.claim_booking_sync(");
    expect(call(execute).values).toEqual(["calcom", id, 5]);
    for (const malformed of [
      { ...claim, accessTokenEnvelope: "token" },
      { ...claim, provider: "google_calendar" },
      { ...claim, syncToken: undefined },
    ])
      await expect(
        createBookingSyncRepository(value([malformed]), error).claimBookingSync(
          "calcom",
          id,
          5,
        ),
      ).rejects.toThrow("database_unavailable");
    const reload = value(null);
    await expect(
      createBookingSyncRepository(reload, error).loadBookingSyncClaim(id, id),
    ).resolves.toBeNull();
    expect(call(reload).text).toContain("private.load_booking_sync_claim(");
  });

  it("applies a booking or a tombstone in the common shape", async () => {
    const execute = value({
      outcome: "matched",
      bookingId: id,
      candidacyId: id,
      transitioned: false,
    });
    await expect(
      createBookingSyncRepository(execute, error).applyMeetingBooking(
        id,
        booking,
        id,
      ),
    ).resolves.toEqual({ outcome: "matched", bookingId: id, candidacyId: id });
    expect(call(execute).text).toContain("private.apply_meeting_booking(");
    expect(JSON.parse(String(call(execute).values[1]))).toEqual(booking);
    const tombstone = value({ outcome: "stale", bookingId: id });
    await expect(
      createBookingSyncRepository(tombstone, error).applyMeetingBooking(
        id,
        { uid: "b1", status: "cancelled" },
        id,
      ),
    ).resolves.toEqual({ outcome: "stale", bookingId: id, candidacyId: null });
    expect(JSON.parse(String(call(tombstone).values[1]))).toEqual({
      uid: "b1",
      status: "cancelled",
    });
  });

  it("finishes a catch-up without sending a token", async () => {
    const execute = value("settled");
    await expect(
      createBookingSyncRepository(execute, error).finishBookingSync(id, id, {
        outcome: "reconciled",
        cursor: "2026-12-01T15:00:00.000Z",
        syncToken: null,
      }),
    ).resolves.toBe("settled");
    expect(call(execute).text).toContain("private.finish_booking_sync(");
    expect(JSON.parse(String(call(execute).values[2]))).toEqual({
      outcome: "reconciled",
      cursor: "2026-12-01T15:00:00.000Z",
      syncToken: null,
    });
    const failed = value("claim_lost");
    await expect(
      createBookingSyncRepository(failed, error).finishBookingSync(id, id, {
        outcome: "failed",
        errorCode: "calcom_unauthorized",
        revoked: true,
      }),
    ).resolves.toBe("claim_lost");
    expect(JSON.parse(String(call(failed).values[2]))).toEqual({
      outcome: "failed",
      errorCode: "calcom_unauthorized",
      revoked: true,
    });
  });
});
