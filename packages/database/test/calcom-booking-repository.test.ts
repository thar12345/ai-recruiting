import { describe, expect, it, vi } from "vitest";

import { createCalcomBookingRepository } from "../src/calcom-booking-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const envelope = `v1.1.${"A".repeat(16)}.${"B".repeat(22)}`;
const error = () => new Error("database_unavailable");
const value = (result: unknown) =>
  vi.fn().mockResolvedValue([{ value: result }]);
const booking = {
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

describe("cal.com booking database boundary", () => {
  it("reads the webhook secret envelope or nothing", async () => {
    await expect(
      createCalcomBookingRepository(
        value({ connectionId: id, secretEnvelope: envelope }),
        error,
      ).loadCalcomWebhookSecret(id),
    ).resolves.toBe(envelope);
    await expect(
      createCalcomBookingRepository(value(null), error).loadCalcomWebhookSecret(
        id,
      ),
    ).resolves.toBeNull();
    await expect(
      createCalcomBookingRepository(
        value({ connectionId: id, secretEnvelope: "plain" }),
        error,
      ).loadCalcomWebhookSecret(id),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads every intake outcome and refuses an unknown one", async () => {
    for (const outcome of [
      "accepted",
      "duplicate",
      "connection_not_found",
      "invalid_request",
    ]) {
      await expect(
        createCalcomBookingRepository(
          value({ outcome }),
          error,
        ).acceptCalcomWebhook({
          connectionPublicId: id,
          eventType: "BOOKING_CREATED",
          booking,
          payloadSha256: "a".repeat(64),
          dedupeKey: "b".repeat(64),
          authenticatedAt: new Date(),
          receivedAt: new Date(),
          correlationId: id,
        }),
      ).resolves.toBe(outcome);
    }
    await expect(
      createCalcomBookingRepository(
        value({ outcome: "stored" }),
        error,
      ).acceptCalcomWebhook({
        connectionPublicId: id,
        eventType: "BOOKING_CREATED",
        booking,
        payloadSha256: "a".repeat(64),
        dedupeKey: "b".repeat(64),
        authenticatedAt: new Date(),
        receivedAt: new Date(),
        correlationId: id,
      }),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads processing results with the inbox outcome", async () => {
    await expect(
      createCalcomBookingRepository(
        value({
          outcome: "matched",
          bookingId: id,
          candidacyId: id,
          matchState: "matched",
          inboxOutcome: "applied",
        }),
        error,
      ).processCalcomWebhook(id, id, new Date()),
    ).resolves.toEqual({
      outcome: "matched",
      bookingId: id,
      candidacyId: id,
      inboxOutcome: "applied",
    });
    await expect(
      createCalcomBookingRepository(
        value({ outcome: "dropped", inboxOutcome: "unmatched" }),
        error,
      ).processCalcomWebhook(id, id, new Date()),
    ).resolves.toEqual({
      outcome: "dropped",
      bookingId: null,
      candidacyId: null,
      inboxOutcome: "unmatched",
    });
    await expect(
      createCalcomBookingRepository(
        value({ outcome: "claim_lost" }),
        error,
      ).processCalcomWebhook(id, id, new Date()),
    ).resolves.toEqual({ outcome: "claim_lost" });
  });

  it("reads reconcile claims with envelopes only", async () => {
    const claim = {
      connectionId: id,
      authKind: "oauth",
      accessTokenEnvelope: envelope,
      refreshTokenEnvelope: envelope,
      accessTokenExpiresAt: "2026-11-25T01:00:00+00:00",
      cursor: "2026-11-24T00:00:00+00:00",
    };
    await expect(
      createCalcomBookingRepository(value([claim]), error).claimCalcomReconcile(
        id,
        5,
      ),
    ).resolves.toEqual([claim]);
    await expect(
      createCalcomBookingRepository(
        value([{ ...claim, accessTokenEnvelope: "token" }]),
        error,
      ).claimCalcomReconcile(id, 5),
    ).rejects.toThrow("database_unavailable");
    await expect(
      createCalcomBookingRepository(
        value(null),
        error,
      ).loadCalcomReconcileClaim(id, id),
    ).resolves.toBeNull();
  });
});
