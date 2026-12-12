import type {
  BookingAuthKind,
  BookingProviderAdapter,
  BookingProviderResult,
  BookingProviderRuntime,
  BookingTokenLeaseStore,
} from "./ports.ts";

/** Long enough for one refresh call; the lease is released as soon as the
 * rotated tokens are stored. */
export const bookingTokenLeaseSeconds = 60;

/** Expired or within a minute of expiry, so a call does not race the clock. */
export function bookingTokenExpired(
  expiresAt: string | null,
  now: Date,
): boolean {
  return expiresAt !== null && Date.parse(expiresAt) - now.getTime() < 60_000;
}

export type UsableAccessToken =
  | Readonly<{
      ok: true;
      token: string;
      /** The connection's current refresh envelope when the call went through
       * the lease, which may differ from the caller's after a refresh; absent
       * when the caller's own envelopes are current. */
      refreshTokenEnvelope?: string | null;
    }>
  | Readonly<{
      ok: false;
      /** Another run holds the lease; nothing was spent, so try again later. */
      reason: "busy" | "unreadable" | "unavailable" | "conflict";
    }>
  | Readonly<{
      ok: false;
      reason: "provider";
      result: Exclude<BookingProviderResult<unknown>, { outcome: "ok" }>;
    }>;

/**
 * Returns an access token that is not about to expire. An OAuth token close to
 * expiry is refreshed only under the connection's token lease: the lease
 * returns the stored envelopes, so a refresh another run already saved is
 * reused rather than refreshed again, and the rotated tokens are stored
 * compare-and-set on the refresh envelope they came from before the lease is
 * released.
 */
export async function usableBookingAccessToken(
  deps: Readonly<{
    store: BookingTokenLeaseStore;
    provider: Pick<BookingProviderRuntime, "cipher"> &
      Readonly<{ adapter: Pick<BookingProviderAdapter, "refreshTokens"> }>;
    newLeaseToken: () => string;
    now: () => Date;
  }>,
  connection: Readonly<{
    connectionId: string;
    authKind: BookingAuthKind;
    accessTokenEnvelope: string;
    accessTokenExpiresAt: string | null;
  }>,
): Promise<UsableAccessToken> {
  const { cipher, adapter } = deps.provider;
  if (
    connection.authKind !== "oauth" ||
    !bookingTokenExpired(connection.accessTokenExpiresAt, deps.now())
  ) {
    const token = cipher.decrypt(
      "access_token",
      connection.accessTokenEnvelope,
    );
    return token === null
      ? { ok: false, reason: "unreadable" }
      : { ok: true, token };
  }
  const leaseToken = deps.newLeaseToken();
  const lease = await deps.store.takeBookingTokenLease(
    connection.connectionId,
    leaseToken,
    bookingTokenLeaseSeconds,
  );
  if (lease.outcome !== "taken") return { ok: false, reason: lease.outcome };
  try {
    if (!bookingTokenExpired(lease.accessTokenExpiresAt, deps.now())) {
      const token = cipher.decrypt("access_token", lease.accessTokenEnvelope);
      return token === null
        ? { ok: false, reason: "unreadable" }
        : { ok: true, token, refreshTokenEnvelope: lease.refreshTokenEnvelope };
    }
    const refresh =
      lease.refreshTokenEnvelope === null
        ? null
        : cipher.decrypt("refresh_token", lease.refreshTokenEnvelope);
    if (refresh === null) return { ok: false, reason: "unreadable" };
    const refreshed = await adapter.refreshTokens(refresh);
    if (refreshed.outcome !== "ok")
      return { ok: false, reason: "provider", result: refreshed };
    // A provider that does not rotate the refresh token omits it; the stored
    // one stays valid and must not be erased.
    const refreshTokenEnvelope =
      refreshed.value.refreshToken === null
        ? lease.refreshTokenEnvelope
        : cipher.encrypt("refresh_token", refreshed.value.refreshToken);
    const stored = await deps.store.storeBookingTokens(
      connection.connectionId,
      leaseToken,
      {
        previousRefreshTokenEnvelope: lease.refreshTokenEnvelope,
        accessTokenEnvelope: cipher.encrypt(
          "access_token",
          refreshed.value.accessToken,
        ),
        refreshTokenEnvelope,
        accessTokenExpiresAt: refreshed.value.expiresAt?.toISOString() ?? null,
      },
    );
    if (stored !== "stored") return { ok: false, reason: "conflict" };
    return {
      ok: true,
      token: refreshed.value.accessToken,
      refreshTokenEnvelope,
    };
  } finally {
    await deps.store
      .releaseBookingTokenLease(connection.connectionId, leaseToken)
      .catch(() => undefined);
  }
}
