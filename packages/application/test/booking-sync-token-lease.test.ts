import { describe, expect, it, vi } from "vitest";

import { usableBookingAccessToken } from "../src/booking-sync/token-lease.ts";
import {
  adapter,
  connectionId,
  leaseStore,
  leaseToken,
  now,
  runtime,
} from "./booking-sync-fixtures.ts";

function use(
  store: ReturnType<typeof leaseStore>,
  port = adapter(),
  connection: Partial<{
    authKind: "api_key" | "oauth";
    accessTokenEnvelope: string;
    accessTokenExpiresAt: string | null;
  }> = {},
) {
  return usableBookingAccessToken(
    {
      store,
      provider: runtime(port),
      newLeaseToken: () => leaseToken,
      now: () => now,
    },
    {
      connectionId,
      authKind: "oauth",
      accessTokenEnvelope: "enc:access_token:old",
      accessTokenExpiresAt: "2026-11-24T23:00:00Z",
      ...connection,
    },
  );
}

describe("booking token lease", () => {
  it("uses a token that is not near expiry without taking the lease", async () => {
    const store = leaseStore();
    await expect(
      use(store, adapter(), { accessTokenExpiresAt: "2026-11-25T01:00:00Z" }),
    ).resolves.toEqual({ ok: true, token: "old" });
    await expect(
      use(store, adapter(), { authKind: "api_key" }),
    ).resolves.toEqual({ ok: true, token: "old" });
    expect(store.takeBookingTokenLease).not.toHaveBeenCalled();
  });

  it("refreshes under the lease, stores compare-and-set and releases", async () => {
    const store = leaseStore();
    const port = adapter();
    await expect(use(store, port)).resolves.toEqual({
      ok: true,
      token: "fresh",
      refreshTokenEnvelope: "enc:refresh_token:rt2",
    });
    expect(store.takeBookingTokenLease).toHaveBeenCalledWith(
      connectionId,
      leaseToken,
      60,
    );
    expect(port.refreshTokens).toHaveBeenCalledWith("rt");
    expect(store.storeBookingTokens).toHaveBeenCalledWith(
      connectionId,
      leaseToken,
      {
        previousRefreshTokenEnvelope: "enc:refresh_token:rt",
        accessTokenEnvelope: "enc:access_token:fresh",
        refreshTokenEnvelope: "enc:refresh_token:rt2",
        accessTokenExpiresAt: "2026-11-25T02:00:00.000Z",
      },
    );
    expect(store.releaseBookingTokenLease).toHaveBeenCalledWith(
      connectionId,
      leaseToken,
    );
  });

  it("keeps the stored refresh token when the provider does not rotate it", async () => {
    const store = leaseStore();
    const port = adapter({
      refreshTokens: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: { accessToken: "fresh", refreshToken: null, expiresAt: null },
      }),
    });
    // Teardown revokes this envelope, so it must be the kept one.
    await expect(use(store, port)).resolves.toEqual({
      ok: true,
      token: "fresh",
      refreshTokenEnvelope: "enc:refresh_token:rt",
    });
    expect(store.storeBookingTokens).toHaveBeenCalledWith(
      connectionId,
      leaseToken,
      {
        previousRefreshTokenEnvelope: "enc:refresh_token:rt",
        accessTokenEnvelope: "enc:access_token:fresh",
        refreshTokenEnvelope: "enc:refresh_token:rt",
        accessTokenExpiresAt: null,
      },
    );
  });

  it("reuses tokens another run already refreshed", async () => {
    const store = leaseStore({
      takeBookingTokenLease: vi.fn().mockResolvedValue({
        outcome: "taken",
        provider: "calcom",
        authKind: "oauth",
        accessTokenEnvelope: "enc:access_token:theirs",
        refreshTokenEnvelope: "enc:refresh_token:rt2",
        accessTokenExpiresAt: "2026-11-25T02:00:00Z",
      }),
    });
    const port = adapter();
    await expect(use(store, port)).resolves.toEqual({
      ok: true,
      token: "theirs",
      refreshTokenEnvelope: "enc:refresh_token:rt2",
    });
    expect(port.refreshTokens).not.toHaveBeenCalled();
    expect(store.releaseBookingTokenLease).toHaveBeenCalled();
  });

  it("spends nothing while another run holds the lease", async () => {
    const store = leaseStore({
      takeBookingTokenLease: vi.fn().mockResolvedValue({ outcome: "busy" }),
    });
    const port = adapter();
    await expect(use(store, port)).resolves.toEqual({
      ok: false,
      reason: "busy",
    });
    expect(port.refreshTokens).not.toHaveBeenCalled();
    expect(store.releaseBookingTokenLease).not.toHaveBeenCalled();
  });

  it("reports a refresh the provider refused and still releases", async () => {
    const store = leaseStore();
    const port = adapter({
      refreshTokens: vi
        .fn()
        .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
    });
    await expect(use(store, port)).resolves.toEqual({
      ok: false,
      reason: "provider",
      result: { outcome: "unauthorized", status: 401 },
    });
    expect(store.storeBookingTokens).not.toHaveBeenCalled();
    expect(store.releaseBookingTokenLease).toHaveBeenCalled();
  });

  it("refuses to use tokens it could not store", async () => {
    const store = leaseStore({
      storeBookingTokens: vi.fn().mockResolvedValue("refresh_changed"),
    });
    await expect(use(store)).resolves.toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(store.releaseBookingTokenLease).toHaveBeenCalled();
  });

  it("releases the lease when the refresh throws", async () => {
    const store = leaseStore();
    const port = adapter({
      refreshTokens: vi.fn().mockRejectedValue(new Error("network")),
    });
    await expect(use(store, port)).rejects.toThrow("network");
    expect(store.releaseBookingTokenLease).toHaveBeenCalled();
  });

  it("refuses an unreadable envelope", async () => {
    const store = leaseStore();
    await expect(
      use(store, adapter(), {
        authKind: "api_key",
        accessTokenEnvelope: "garbage",
      }),
    ).resolves.toEqual({ ok: false, reason: "unreadable" });
  });
});
