import { describe, expect, it, vi } from "vitest";

import type { CalcomBookingProjection } from "@provena/contracts";

import {
  reconcileCalcomConnection,
  type CalcomReconcileClaim,
  type CalcomReconcileStore,
} from "../src/calcom-bookings.ts";
import type {
  CalcomApiPort,
  CalcomSecretCipher,
} from "../src/calcom-connection.ts";

const connectionId = "10000000-0000-4000-8000-000000000001";
const claimToken = "10000000-0000-4000-8000-000000000002";
const cipher: CalcomSecretCipher = {
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

function booking(uid: string, updated: string): CalcomBookingProjection {
  return {
    uid,
    previousUid: null,
    status: "accepted",
    startAt: "2026-12-01T15:00:00.000Z",
    endAt: "2026-12-01T15:30:00.000Z",
    eventTypeId: 7,
    attendeeEmails: ["ada@example.test"],
    provenaRef: null,
    providerUpdatedAt: updated,
  };
}

function claim(
  overrides: Partial<CalcomReconcileClaim> = {},
): CalcomReconcileClaim {
  return {
    connectionId,
    authKind: "api_key",
    accessTokenEnvelope: "enc:access_token:key",
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    cursor: "2026-11-24T00:00:00+00:00",
    ...overrides,
  };
}

function rig(
  listBookings: CalcomApiPort["listBookings"],
  outcomes = ["matched", "dropped"],
) {
  const store: CalcomReconcileStore = {
    claimCalcomReconcile: vi.fn(),
    loadCalcomReconcileClaim: vi.fn(),
    applyCalcomBooking: vi.fn().mockImplementation(async () => ({
      outcome: outcomes.shift() ?? "dropped",
      bookingId: null,
      candidacyId: null,
    })),
    finishCalcomReconcile: vi.fn().mockResolvedValue("settled"),
  };
  const api = {
    refreshAccessToken: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: {
        accessToken: "fresh",
        refreshToken: "rt2",
        expiresAt: new Date("2026-11-25T02:00:00Z"),
      },
    }),
    listBookings: vi.fn(listBookings),
  } as unknown as CalcomApiPort;
  const deps = {
    store,
    api,
    cipher,
    newCorrelationId: () => "10000000-0000-4000-8000-000000000003",
    now: () => new Date("2026-11-25T01:00:00Z"),
  };
  return { store, api, deps };
}

describe("cal.com reconciliation", () => {
  it("replays every page through the booking door and advances the cursor", async () => {
    const pages = [
      { bookings: [booking("a", "2026-11-24T10:00:00.000Z")], hasMore: true },
      { bookings: [booking("b", "2026-11-24T12:00:00.000Z")], hasMore: false },
    ];
    const r = rig(async (_token, query) => ({
      outcome: "ok",
      value: pages[query.page]!,
    }));
    const summary = await reconcileCalcomConnection(
      r.deps,
      claim(),
      claimToken,
    );
    expect(summary).toEqual({
      outcome: "reconciled",
      connectionId,
      kept: 1,
      dropped: 1,
      errorCode: null,
    });
    expect(r.store.applyCalcomBooking).toHaveBeenCalledTimes(2);
    expect(r.api.listBookings).toHaveBeenNthCalledWith(2, "key", {
      updatedSince: "2026-11-24T00:00:00+00:00",
      page: 1,
    });
    expect(r.store.finishCalcomReconcile).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "reconciled",
        cursor: "2026-11-24T12:00:00.000Z",
      },
    );
  });

  it("refreshes an expiring OAuth token and stores the new envelopes", async () => {
    const r = rig(async () => ({
      outcome: "ok",
      value: { bookings: [], hasMore: false },
    }));
    await reconcileCalcomConnection(
      r.deps,
      claim({
        authKind: "oauth",
        accessTokenExpiresAt: "2026-11-25T01:00:30.000Z",
        refreshTokenEnvelope: "enc:refresh_token:rt",
      }),
      claimToken,
    );
    expect(r.api.refreshAccessToken).toHaveBeenCalledWith("rt");
    expect(r.api.listBookings).toHaveBeenCalledWith("fresh", expect.anything());
    expect(r.store.finishCalcomReconcile).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "reconciled",
        cursor: "2026-11-24T00:00:00+00:00",
        accessTokenEnvelope: "enc:access_token:fresh",
        refreshTokenEnvelope: "enc:refresh_token:rt2",
        accessTokenExpiresAt: "2026-11-25T02:00:00.000Z",
      },
    );
  });

  it("marks a rejected credential revoked and an outage as a plain failure", async () => {
    const revoked = rig(async () => ({ outcome: "unauthorized", status: 401 }));
    await expect(
      reconcileCalcomConnection(revoked.deps, claim(), claimToken),
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_credential_rejected",
    });
    expect(revoked.store.finishCalcomReconcile).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "failed",
        errorCode: "calcom_credential_rejected",
        revoked: true,
      },
    );
    const outage = rig(async () => ({
      outcome: "failed",
      errorCode: "calcom_unavailable",
      retryable: true,
    }));
    await reconcileCalcomConnection(outage.deps, claim(), claimToken);
    expect(outage.store.finishCalcomReconcile).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "failed",
        errorCode: "calcom_unavailable",
        revoked: false,
      },
    );
  });

  it("refuses an unreadable token without calling cal.com", async () => {
    const r = rig(async () => ({
      outcome: "ok",
      value: { bookings: [], hasMore: false },
    }));
    await reconcileCalcomConnection(
      r.deps,
      claim({ accessTokenEnvelope: "enc:other:x" }),
      claimToken,
    );
    expect(r.api.listBookings).not.toHaveBeenCalled();
  });

  it("stops after the page limit even when cal.com reports more", async () => {
    const r = rig(
      async () => ({ outcome: "ok", value: { bookings: [], hasMore: true } }),
      [],
    );
    await reconcileCalcomConnection(r.deps, claim(), claimToken);
    expect(r.api.listBookings).toHaveBeenCalledTimes(5);
  });
});
