import type { CalcomBookingProjection } from "@provena/contracts";

import type {
  CalcomApiPort,
  CalcomSecretCipher,
  CalcomTokens,
} from "./calcom-connection.ts";

export type CalcomInboxDelivery = Readonly<{
  id: string;
  providerConnectionId: string;
  attemptCount: number;
}>;

export type CalcomWebhookProcessResult =
  | Readonly<{ outcome: "claim_lost" }>
  | Readonly<{
      outcome:
        | "matched"
        | "ambiguous"
        | "updated"
        | "stale"
        | "dropped"
        | "connection_unavailable"
        | "invalid";
      inboxOutcome: "applied" | "informational" | "unmatched" | "unknown_event";
      bookingId: string | null;
      candidacyId: string | null;
    }>;

export interface CalcomInboxStore {
  claimCalcomWebhooks(
    input: Readonly<{
      batchSize: number;
      claimToken: string;
      leaseSeconds: number;
      now: Date;
      workerId: string;
    }>,
  ): Promise<readonly CalcomInboxDelivery[]>;
  processCalcomWebhook(
    id: string,
    claimToken: string,
    now: Date,
  ): Promise<CalcomWebhookProcessResult>;
  recordCalcomWebhookFailure(
    input: Readonly<{
      id: string;
      claimToken: string;
      errorCode: string;
      deadLetter: boolean;
      nextAttemptAt: Date | null;
      now: Date;
    }>,
  ): Promise<"recorded" | "claim_lost">;
}

export type CalcomApplyBookingResult = Readonly<{
  outcome:
    | "matched"
    | "ambiguous"
    | "updated"
    | "stale"
    | "dropped"
    | "connection_unavailable"
    | "invalid";
  bookingId: string | null;
  candidacyId: string | null;
}>;

export type CalcomReconcileClaim = Readonly<{
  connectionId: string;
  authKind: "api_key" | "oauth";
  accessTokenEnvelope: string;
  refreshTokenEnvelope: string | null;
  accessTokenExpiresAt: string | null;
  cursor: string;
}>;

export type CalcomReconcileResult =
  | Readonly<{
      outcome: "reconciled";
      cursor: string;
      accessTokenEnvelope?: string;
      refreshTokenEnvelope?: string | null;
      accessTokenExpiresAt?: string | null;
    }>
  | Readonly<{ outcome: "failed"; errorCode: string; revoked: boolean }>;

export interface CalcomReconcileStore {
  claimCalcomReconcile(
    claimToken: string,
    limit: number,
  ): Promise<readonly CalcomReconcileClaim[]>;
  loadCalcomReconcileClaim(
    connectionId: string,
    claimToken: string,
  ): Promise<CalcomReconcileClaim | null>;
  applyCalcomBooking(
    connectionId: string,
    booking: CalcomBookingProjection,
    correlationId: string,
  ): Promise<CalcomApplyBookingResult>;
  finishCalcomReconcile(
    connectionId: string,
    claimToken: string,
    result: CalcomReconcileResult,
  ): Promise<"settled" | "claim_lost">;
}

export type CalcomReconcileDependencies = Readonly<{
  store: CalcomReconcileStore;
  api: CalcomApiPort;
  cipher: CalcomSecretCipher;
  newCorrelationId: () => string;
  now: () => Date;
}>;

/** At most this many bookings are read per connection per run. */
export const calcomReconcilePageLimit = 5;

export type CalcomReconcileSummary = Readonly<{
  outcome: "reconciled" | "failed" | "claim_lost";
  connectionId: string;
  kept: number;
  dropped: number;
  errorCode: string | null;
}>;

function expired(expiresAt: string | null, now: Date): boolean {
  return expiresAt !== null && Date.parse(expiresAt) - now.getTime() < 60_000;
}

/**
 * Re-reads one connection's bookings updated since its cursor and replays them
 * through the same door as webhooks. An OAuth token close to expiry is
 * refreshed first and the new envelopes stored with the settlement; a rejected
 * credential settles the connection revoked. Nothing here runs inside a
 * database transaction.
 */
export async function reconcileCalcomConnection(
  deps: CalcomReconcileDependencies,
  claim: CalcomReconcileClaim,
  claimToken: string,
): Promise<CalcomReconcileSummary> {
  const now = deps.now();
  let kept = 0;
  let dropped = 0;
  const finish = async (
    result: CalcomReconcileResult,
  ): Promise<CalcomReconcileSummary> => {
    const settled = await deps.store.finishCalcomReconcile(
      claim.connectionId,
      claimToken,
      result,
    );
    return {
      outcome: settled === "claim_lost" ? "claim_lost" : result.outcome,
      connectionId: claim.connectionId,
      kept,
      dropped,
      errorCode: result.outcome === "failed" ? result.errorCode : null,
    };
  };
  let token = deps.cipher.decrypt("access_token", claim.accessTokenEnvelope);
  let refreshed: CalcomTokens | null = null;
  if (token === null)
    return finish({
      outcome: "failed",
      errorCode: "calcom_token_unreadable",
      revoked: false,
    });
  if (claim.authKind === "oauth" && expired(claim.accessTokenExpiresAt, now)) {
    const refresh =
      claim.refreshTokenEnvelope === null
        ? null
        : deps.cipher.decrypt("refresh_token", claim.refreshTokenEnvelope);
    if (refresh === null)
      return finish({
        outcome: "failed",
        errorCode: "calcom_token_unreadable",
        revoked: false,
      });
    const result = await deps.api.refreshAccessToken(refresh);
    if (result.outcome === "unauthorized")
      return finish({
        outcome: "failed",
        errorCode: "calcom_credential_rejected",
        revoked: true,
      });
    if (result.outcome === "failed")
      return finish({
        outcome: "failed",
        errorCode: result.errorCode,
        revoked: false,
      });
    refreshed = result.value;
    token = refreshed.accessToken;
  }
  let cursor = claim.cursor;
  for (let page = 0; page < calcomReconcilePageLimit; page += 1) {
    // The window stays fixed while paging; only the stored cursor advances.
    const listed = await deps.api.listBookings(token, {
      updatedSince: claim.cursor,
      page,
    });
    if (listed.outcome === "unauthorized")
      return finish({
        outcome: "failed",
        errorCode: "calcom_credential_rejected",
        revoked: true,
      });
    if (listed.outcome === "failed")
      return finish({
        outcome: "failed",
        errorCode: listed.errorCode,
        revoked: false,
      });
    for (const booking of listed.value.bookings) {
      const applied = await deps.store.applyCalcomBooking(
        claim.connectionId,
        booking,
        deps.newCorrelationId(),
      );
      if (applied.outcome === "dropped") dropped += 1;
      else if (["matched", "ambiguous", "updated"].includes(applied.outcome))
        kept += 1;
      if (
        booking.providerUpdatedAt !== null &&
        Date.parse(booking.providerUpdatedAt) > Date.parse(cursor)
      )
        cursor = booking.providerUpdatedAt;
    }
    if (!listed.value.hasMore) break;
  }
  return finish({
    outcome: "reconciled",
    cursor,
    ...(refreshed === null
      ? {}
      : {
          accessTokenEnvelope: deps.cipher.encrypt(
            "access_token",
            refreshed.accessToken,
          ),
          refreshTokenEnvelope:
            refreshed.refreshToken === null
              ? null
              : deps.cipher.encrypt("refresh_token", refreshed.refreshToken),
          accessTokenExpiresAt: refreshed.expiresAt?.toISOString() ?? null,
        }),
  });
}
