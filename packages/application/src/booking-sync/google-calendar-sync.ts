import {
  isMeetingBookingTombstone,
  type MeetingBookingChange,
} from "@provena/contracts";

import type {
  BookingProviderAdapter,
  BookingSecretCipher,
  BookingSyncStore,
  BookingTokenLeaseStore,
} from "./ports.ts";
import { usableBookingAccessToken } from "./token-lease.ts";

/**
 * F3: a sync longer than this many pages stops with a clear error, and the
 * connection then waits for a reconnect instead of failing there again.
 */
export const googleCalendarFirstSyncPageCap = 40;
/** F11: a first sync reads events from this many days back. */
export const googleCalendarFirstSyncDays = 30;

/** Lower-cased candidate emails and stored event ids for one connection. */
export type GoogleCalendarSyncFilter = Readonly<{
  candidateEmails: readonly string[];
  storedUids: readonly string[];
}>;

export interface GoogleCalendarSyncStore extends Pick<
  BookingSyncStore,
  "loadBookingSyncClaim" | "applyMeetingBooking" | "finishBookingSync"
> {
  /** One connection by id; empty when it is not claimable. Identifiers only. */
  claimGoogleCalendarSync(
    connectionId: string,
    claimToken: string,
  ): Promise<readonly Readonly<{ connectionId: string }>[]>;
  /** Requests a sync for up to `limit` due connections; how many it requested. */
  requestDueGoogleCalendarSyncs(limit: number): Promise<number>;
  /** Null when the claim is no longer held. */
  loadGoogleCalendarSyncFilter(
    connectionId: string,
    claimToken: string,
  ): Promise<GoogleCalendarSyncFilter | null>;
  resetGoogleCalendarSyncToken(
    connectionId: string,
    claimToken: string,
  ): Promise<"reset" | "claim_lost">;
  requestBookingSync(
    connectionPublicId: string,
    channelId: string,
  ): Promise<"requested" | "already_pending" | "unknown">;
}

/** The two provider calls a sync page makes. */
export type GoogleCalendarSyncProvider = Pick<
  BookingProviderAdapter,
  "refreshTokens" | "listChanges"
>;

export type GoogleCalendarTokenDependencies = Readonly<{
  store: BookingTokenLeaseStore;
  provider: Pick<GoogleCalendarSyncProvider, "refreshTokens">;
  cipher: BookingSecretCipher;
  newLeaseToken: () => string;
  now: () => Date;
}>;

export type GoogleCalendarSyncDependencies = Readonly<{
  store: GoogleCalendarSyncStore & BookingTokenLeaseStore;
  provider: GoogleCalendarSyncProvider;
  cipher: BookingSecretCipher;
  newLeaseToken: () => string;
  newCorrelationId: () => string;
  now: () => Date;
}>;

export type GoogleCalendarAccessToken =
  | Readonly<{ outcome: "ok"; accessToken: string }>
  /** The refresh token was refused: the connection is revoked. */
  | Readonly<{ outcome: "credential_rejected" }>
  | Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }>
  /** Another run holds the lease or rotated the tokens: read again shortly. */
  | Readonly<{ outcome: "retry"; errorCode: string }>
  /** The connection is no longer live. */
  | Readonly<{ outcome: "unavailable" }>;

const errorCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;

/**
 * A usable Google access token for one connection, through the shared token
 * lease helper: a token close to expiry is refreshed only under the
 * connection's lease and saved compare-and-set on the refresh envelope it
 * came from. With no envelope in hand (`stored` null) the token is read under
 * the lease, which returns the stored envelopes.
 */
export async function googleCalendarUsableAccessToken(
  deps: GoogleCalendarTokenDependencies,
  connectionId: string,
  stored: Readonly<{
    accessTokenEnvelope: string;
    accessTokenExpiresAt: string | null;
  }> | null,
): Promise<GoogleCalendarAccessToken> {
  const usable = await usableBookingAccessToken(
    {
      store: deps.store,
      provider: { cipher: deps.cipher, adapter: deps.provider },
      newLeaseToken: deps.newLeaseToken,
      now: deps.now,
    },
    {
      connectionId,
      authKind: "oauth",
      accessTokenEnvelope: stored?.accessTokenEnvelope ?? "",
      // An expiry in the past sends the read through the lease.
      accessTokenExpiresAt:
        stored === null
          ? new Date(0).toISOString()
          : stored.accessTokenExpiresAt,
    },
  );
  if (usable.ok) return { outcome: "ok", accessToken: usable.token };
  switch (usable.reason) {
    case "busy":
      return { outcome: "retry", errorCode: "google_calendar_token_busy" };
    case "conflict":
      return {
        outcome: "retry",
        errorCode: "google_calendar_refresh_changed",
      };
    case "unavailable":
      return { outcome: "unavailable" };
    case "unreadable":
      return {
        outcome: "failed",
        errorCode: "google_calendar_token_unreadable",
        retryable: false,
      };
    case "provider":
      return usable.result.outcome === "unauthorized"
        ? { outcome: "credential_rejected" }
        : {
            outcome: "failed",
            errorCode: errorCodePattern.test(usable.result.errorCode)
              ? usable.result.errorCode
              : "google_calendar_refresh_failed",
            retryable: usable.result.retryable,
          };
  }
}

export type GoogleCalendarSyncPageInput = Readonly<{
  connectionId: string;
  claimToken: string;
  /** Null on the first page of a pass. */
  pageToken: string | null;
  /** 1-based within one pass. */
  pageNumber: number;
  /** When the run started: the 30-day window stays fixed across its pages. */
  startedAt: string;
  /** A retryable failure on the last attempt settles the connection degraded. */
  lastAttempt: boolean;
}>;

/**
 * Identifiers, flags and counts only: the step that runs this persists it in
 * run history.
 */
export type GoogleCalendarSyncPageResult = Readonly<{
  outcome:
    | "page"
    | "reconciled"
    | "restart_full"
    | "failed"
    | "claim_lost"
    | "unavailable"
    | "retry";
  nextPageToken: string | null;
  done: boolean;
  restartFull: boolean;
  applied: number;
  dropped: number;
  errorCode: string | null;
}>;

/**
 * A tombstone or a candidate-less booking changes nothing unless Provena
 * already stores that event, so it is dropped here instead of written.
 */
function changesNothing(
  change: MeetingBookingChange,
  storedUids: ReadonlySet<string>,
): boolean {
  if (storedUids.has(change.uid)) return false;
  return (
    isMeetingBookingTombstone(change) || change.attendeeEmails.length === 0
  );
}

/**
 * One page of a Google Calendar sync. The claim is re-read, the candidate
 * filter is loaded and every event stays inside this call: what it returns
 * is the next page token and counts. Without a stored sync token it is a
 * first sync from 30 days back, capped at 40 pages; a refused sync token is
 * cleared and the caller restarts with a first sync. The last page stores the
 * new sync token. Nothing here runs inside a database transaction.
 */
export async function syncGoogleCalendarPage(
  deps: GoogleCalendarSyncDependencies,
  input: GoogleCalendarSyncPageInput,
): Promise<GoogleCalendarSyncPageResult> {
  const { connectionId, claimToken } = input;
  let applied = 0;
  let dropped = 0;
  const result = (
    outcome: GoogleCalendarSyncPageResult["outcome"],
    rest: Partial<
      Pick<
        GoogleCalendarSyncPageResult,
        "nextPageToken" | "restartFull" | "errorCode"
      >
    > = {},
  ): GoogleCalendarSyncPageResult => ({
    outcome,
    nextPageToken: rest.nextPageToken ?? null,
    done: outcome !== "page" && outcome !== "retry",
    restartFull: rest.restartFull ?? false,
    applied,
    dropped,
    errorCode: rest.errorCode ?? null,
  });
  const fail = async (
    errorCode: string,
    revoked: boolean,
  ): Promise<GoogleCalendarSyncPageResult> => {
    const settled = await deps.store.finishBookingSync(
      connectionId,
      claimToken,
      { outcome: "failed", errorCode, revoked },
    );
    return result(settled === "claim_lost" ? "claim_lost" : "failed", {
      errorCode,
    });
  };
  const retryOrFail = (errorCode: string) =>
    input.lastAttempt
      ? fail(errorCode, false)
      : Promise.resolve(result("retry", { errorCode }));

  const claim = await deps.store.loadBookingSyncClaim(connectionId, claimToken);
  if (claim === null || claim.provider !== "google_calendar")
    return result("claim_lost");
  const token = await googleCalendarUsableAccessToken(
    deps,
    connectionId,
    claim,
  );
  if (token.outcome === "unavailable") return result("unavailable");
  if (token.outcome === "retry")
    return result("retry", { errorCode: token.errorCode });
  if (token.outcome === "credential_rejected")
    return fail("google_calendar_credential_rejected", true);
  if (token.outcome === "failed")
    return token.retryable
      ? retryOrFail(token.errorCode)
      : fail(token.errorCode, false);

  const filterRows = await deps.store.loadGoogleCalendarSyncFilter(
    connectionId,
    claimToken,
  );
  if (filterRows === null) return result("claim_lost");
  const fullSync = claim.syncToken === null;
  const windowStart = new Date(
    Date.parse(input.startedAt) - googleCalendarFirstSyncDays * 86_400_000,
  ).toISOString();
  const listed = await deps.provider.listChanges(token.accessToken, {
    cursor: claim.syncToken,
    windowStart,
    pageToken: input.pageToken,
    providerUserId: null,
    candidateEmails: filterRows.candidateEmails,
  });
  if (listed.outcome === "cursor_invalid") {
    if (fullSync) return fail("google_calendar_sync_failed", false);
    const reset = await deps.store.resetGoogleCalendarSyncToken(
      connectionId,
      claimToken,
    );
    return reset === "claim_lost"
      ? result("claim_lost")
      : result("restart_full", { restartFull: true });
  }
  if (listed.outcome === "unauthorized")
    return fail("google_calendar_credential_rejected", true);
  if (listed.outcome === "failed") {
    const errorCode = errorCodePattern.test(listed.errorCode)
      ? listed.errorCode
      : "google_calendar_sync_failed";
    return listed.retryable ? retryOrFail(errorCode) : fail(errorCode, false);
  }

  const storedUids = new Set(filterRows.storedUids);
  for (const change of listed.value.changes) {
    if (changesNothing(change, storedUids)) {
      dropped += 1;
      continue;
    }
    const outcome = await deps.store.applyMeetingBooking(
      connectionId,
      change,
      deps.newCorrelationId(),
    );
    if (["matched", "ambiguous", "updated"].includes(outcome.outcome))
      applied += 1;
    else if (outcome.outcome === "dropped") dropped += 1;
  }

  const nextPageToken = listed.value.nextPageToken;
  if (nextPageToken !== null) {
    // The cap also bounds an incremental pass, so the caller's page loop
    // always ends. The connection then waits for a reconnect: the claim and
    // the due sweep both skip it until then.
    if (input.pageNumber >= googleCalendarFirstSyncPageCap)
      return fail("google_calendar_too_many_events", false);
    return result("page", { nextPageToken });
  }
  const settled = await deps.store.finishBookingSync(connectionId, claimToken, {
    outcome: "reconciled",
    cursor: deps.now().toISOString(),
    syncToken: listed.value.nextCursor,
  });
  return result(settled === "claim_lost" ? "claim_lost" : "reconciled");
}
