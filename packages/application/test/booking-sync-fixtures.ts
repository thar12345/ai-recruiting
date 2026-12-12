import { vi, type Mock } from "vitest";

import type {
  BookingProviderAdapter,
  BookingProviderRuntime,
  BookingSecretCipher,
  BookingTokenLeaseStore,
} from "../src/booking-sync/ports.ts";

export const connectionId = "10000000-0000-4000-8000-000000000001";
export const publicId = "10000000-0000-4000-8000-000000000002";
export const claimToken = "10000000-0000-4000-8000-000000000003";
export const leaseToken = "10000000-0000-4000-8000-000000000004";
export const now = new Date("2026-11-25T00:00:00Z");

export const cipher: BookingSecretCipher = {
  provider: "calcom",
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

export function adapter(
  overrides: Partial<BookingProviderAdapter> = {},
): BookingProviderAdapter {
  return {
    provider: "calcom",
    obtainTokens: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: {
        accessToken: "at",
        refreshToken: "rt",
        expiresAt: new Date("2026-11-25T01:00:00Z"),
      },
    }),
    refreshTokens: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: {
        accessToken: "fresh",
        refreshToken: "rt2",
        expiresAt: new Date("2026-11-25T02:00:00Z"),
      },
    }),
    readProfile: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: { id: "9", email: "lee@example.com" },
    }),
    createSubscription: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: { id: "new", creator: null, resourceId: null, expiresAt: null },
    }),
    checkSubscription: vi
      .fn()
      .mockResolvedValue({ outcome: "ok", value: "unknown" }),
    deleteSubscription: vi
      .fn()
      .mockResolvedValue({ outcome: "ok", value: null }),
    listChanges: vi.fn().mockResolvedValue({
      outcome: "ok",
      value: { changes: [], nextPageToken: null, nextCursor: null },
    }),
    projectPayload: vi.fn().mockReturnValue(null),
    ...overrides,
  };
}

export function runtime(port: BookingProviderAdapter): BookingProviderRuntime {
  return {
    adapter: port,
    cipher,
    webhookUrl: (id) => `https://w.example/api/webhooks/calcom/${id}`,
    needsCandidateEmails: false,
    catchUp: true,
    repairsSubscription: false,
  };
}

export function leaseStore(
  overrides: Partial<Record<keyof BookingTokenLeaseStore, Mock>> = {},
) {
  return {
    takeBookingTokenLease: vi.fn().mockResolvedValue({
      outcome: "taken",
      provider: "calcom",
      authKind: "oauth",
      accessTokenEnvelope: "enc:access_token:old",
      refreshTokenEnvelope: "enc:refresh_token:rt",
      accessTokenExpiresAt: "2026-11-24T23:00:00Z",
    }),
    storeBookingTokens: vi.fn().mockResolvedValue("stored"),
    releaseBookingTokenLease: vi.fn().mockResolvedValue("released"),
    ...overrides,
  };
}
