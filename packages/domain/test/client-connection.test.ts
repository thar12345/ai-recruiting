import { describe, expect, it } from "vitest";

import {
  clientConnectionDisconnectReasons,
  clientConnectionQuietMilliseconds,
  clientConnectionQuietWithOpenRequestMilliseconds,
  clientConnectionStoredEndReasons,
  deriveClientConnectionHealth,
  isClientConnectionDisconnectReason,
  isClientConnectionStoredEndReason,
  type ClientConnectionFacts,
} from "../src/index.js";

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const now = new Date("2026-12-01T12:00:00.000Z");
const connectedAt = new Date(now.getTime() - 30 * day);

function ago(milliseconds: number): Date {
  return new Date(now.getTime() - milliseconds);
}

function active(
  overrides: Partial<Extract<ClientConnectionFacts, { status: "active" }>> = {},
): ClientConnectionFacts {
  return {
    status: "active",
    connectedAt,
    lastSeenAt: ago(hour),
    refreshExpiresAt: new Date(now.getTime() + 30 * day),
    pendingCodeExpiresAt: null,
    openRequest: false,
    ...overrides,
  };
}

describe("client connection vocabulary", () => {
  it("pins the thresholds", () => {
    expect(clientConnectionQuietWithOpenRequestMilliseconds).toBe(48 * hour);
    expect(clientConnectionQuietMilliseconds).toBe(14 * day);
  });

  it("pins the five stored end reasons the database checks", () => {
    expect(clientConnectionStoredEndReasons).toStrictEqual([
      "member_disconnect",
      "client_revocation",
      "authorization_code_reuse",
      "refresh_token_reuse",
      "refresh_token_expired",
    ]);
    expect(Object.isFrozen(clientConnectionStoredEndReasons)).toBe(true);
    expect(isClientConnectionStoredEndReason("client_revocation")).toBe(true);
    expect(isClientConnectionStoredEndReason("authorization_expired")).toBe(
      false,
    );
    expect(isClientConnectionStoredEndReason(null)).toBe(false);
  });

  it("pins the six disconnect reasons the database checks", () => {
    expect(clientConnectionDisconnectReasons).toStrictEqual([
      "client_request",
      "person_left",
      "wrong_person",
      "security_concern",
      "engagement_ended",
      "other",
    ]);
    expect(Object.isFrozen(clientConnectionDisconnectReasons)).toBe(true);
    for (const reason of clientConnectionDisconnectReasons) {
      expect(isClientConnectionDisconnectReason(reason)).toBe(true);
    }
    for (const value of ["Other", "", " other", "member_disconnect", null, 1]) {
      expect(isClientConnectionDisconnectReason(value)).toBe(false);
    }
  });
});

describe("deriveClientConnectionHealth", () => {
  describe("stored inactive", () => {
    it.each(clientConnectionStoredEndReasons)(
      "stays inactive for %s and keeps its reason and time",
      (endReason) => {
        const endedAt = ago(day);
        expect(
          deriveClientConnectionHealth(
            { status: "inactive", endedAt, endReason },
            now,
          ),
        ).toStrictEqual({
          state: "inactive",
          endReason,
          endedAt,
          revocationReceived: endReason === "client_revocation",
        });
      },
    );

    it("is final: a live token does not bring it back", () => {
      expect(
        deriveClientConnectionHealth(
          {
            status: "inactive",
            endedAt: ago(day),
            endReason: "member_disconnect",
          },
          now,
        ).state,
      ).toBe("inactive");
    });
  });

  describe("derived expiry", () => {
    it("is inactive when the refresh token expires exactly now", () => {
      expect(
        deriveClientConnectionHealth(active({ refreshExpiresAt: now }), now),
      ).toStrictEqual({
        state: "inactive",
        endReason: "refresh_token_expired",
        endedAt: now,
        revocationReceived: false,
      });
    });

    it("is active while the refresh token has a millisecond left", () => {
      expect(
        deriveClientConnectionHealth(
          active({ refreshExpiresAt: new Date(now.getTime() + 1) }),
          now,
        ).state,
      ).toBe("active");
    });

    it("reports the refresh expiry as the end time", () => {
      const expired = ago(3 * day);
      expect(
        deriveClientConnectionHealth(
          active({ refreshExpiresAt: expired }),
          now,
        ),
      ).toMatchObject({
        state: "inactive",
        endReason: "refresh_token_expired",
        endedAt: expired,
      });
    });

    it("keeps an unexchanged live code active", () => {
      expect(
        deriveClientConnectionHealth(
          active({
            lastSeenAt: null,
            connectedAt: ago(hour),
            refreshExpiresAt: null,
            pendingCodeExpiresAt: new Date(now.getTime() + 60_000),
          }),
          now,
        ).state,
      ).toBe("active");
    });

    it("ends a code that expired without ever being exchanged", () => {
      const expired = ago(10 * 60_000);
      expect(
        deriveClientConnectionHealth(
          active({
            refreshExpiresAt: null,
            pendingCodeExpiresAt: expired,
          }),
          now,
        ),
      ).toStrictEqual({
        state: "inactive",
        endReason: "authorization_expired",
        endedAt: expired,
        revocationReceived: false,
      });
    });

    it("ends a connection with no grant facts at all, with no end time", () => {
      expect(
        deriveClientConnectionHealth(
          active({ refreshExpiresAt: null, pendingCodeExpiresAt: null }),
          now,
        ),
      ).toStrictEqual({
        state: "inactive",
        endReason: "authorization_expired",
        endedAt: null,
        revocationReceived: false,
      });
    });

    it("stays active when only the refresh token has expired but a code is still live", () => {
      expect(
        deriveClientConnectionHealth(
          active({
            refreshExpiresAt: ago(day),
            pendingCodeExpiresAt: new Date(now.getTime() + 60_000),
          }),
          now,
        ).state,
      ).toBe("active");
    });

    it("never reports a revocation for an expiry", () => {
      const health = deriveClientConnectionHealth(
        active({ refreshExpiresAt: ago(day) }),
        now,
      );
      expect(health).toMatchObject({ revocationReceived: false });
    });
  });

  describe("quiet", () => {
    it.each([
      ["48 hours less a millisecond", 48 * hour - 1, true, false],
      ["exactly 48 hours", 48 * hour, true, true],
      ["14 days less a millisecond", 14 * day - 1, true, true],
      ["exactly 14 days", 14 * day, true, true],
      [
        "14 days less a millisecond, no request open",
        14 * day - 1,
        false,
        false,
      ],
      ["exactly 14 days, no request open", 14 * day, false, true],
      ["48 hours, no request open", 48 * hour, false, false],
      ["just now", 0, true, false],
    ])("is judged at %s", (_label, silentFor, openRequest, quiet) => {
      expect(
        deriveClientConnectionHealth(
          active({ lastSeenAt: ago(silentFor), openRequest }),
          now,
        ),
      ).toStrictEqual({
        state: "active",
        quiet,
        silentSince: ago(silentFor),
      });
    });

    it("counts from the connection date when it has never been heard from", () => {
      const recent = ago(2 * day);
      expect(
        deriveClientConnectionHealth(
          active({ lastSeenAt: null, connectedAt: recent, openRequest: true }),
          now,
        ),
      ).toStrictEqual({ state: "active", quiet: true, silentSince: recent });
      expect(
        deriveClientConnectionHealth(
          active({ lastSeenAt: null, connectedAt: recent, openRequest: false }),
          now,
        ),
      ).toStrictEqual({ state: "active", quiet: false, silentSince: recent });
    });

    it("is quiet when a never-heard-from connection is 14 days old", () => {
      expect(
        deriveClientConnectionHealth(
          active({ lastSeenAt: null, connectedAt: ago(14 * day) }),
          now,
        ),
      ).toMatchObject({ state: "active", quiet: true });
    });

    it("is not quiet when the last call is later than the clock", () => {
      expect(
        deriveClientConnectionHealth(
          active({
            lastSeenAt: new Date(now.getTime() + hour),
            openRequest: true,
          }),
          now,
        ),
      ).toMatchObject({ state: "active", quiet: false });
    });

    it("prefers the last call over the connection date", () => {
      expect(
        deriveClientConnectionHealth(
          active({ lastSeenAt: ago(hour), connectedAt: ago(100 * day) }),
          now,
        ),
      ).toMatchObject({
        state: "active",
        quiet: false,
        silentSince: ago(hour),
      });
    });
  });
});
