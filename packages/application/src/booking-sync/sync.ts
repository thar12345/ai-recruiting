import { isMeetingBookingTombstone } from "@provena/contracts";

import type {
  BookingProviderRuntimes,
  BookingSyncClaim,
  BookingSyncContext,
  BookingSyncContextStore,
  BookingSyncResult,
  BookingSyncStore,
  BookingTokenLeaseStore,
} from "./ports.ts";
import { usableBookingAccessToken } from "./token-lease.ts";

export type BookingSyncDependencies = Readonly<{
  store: BookingSyncStore & BookingTokenLeaseStore;
  providers: BookingProviderRuntimes;
  /** Needed only by a provider whose runtime sets `needsCandidateEmails` or
   * whose adapter sets `setupRemovesSubscription`. */
  context: BookingSyncContextStore | null;
  newCorrelationId: () => string;
  newLeaseToken: () => string;
  now: () => Date;
}>;

/** At most this many pages of changes are read per connection per run. */
export const bookingSyncPageLimit = 5;

export type BookingSyncSummary = Readonly<{
  /** `busy`: another run held the token lease; the claim lapses and the
   * connection is due again next run, unchanged. */
  outcome: "reconciled" | "failed" | "claim_lost" | "busy";
  connectionId: string;
  kept: number;
  dropped: number;
  errorCode: string | null;
}>;

/**
 * Re-reads one connection's bookings changed since its stored position and
 * replays them through the same door as webhooks. The claim's time cursor is
 * the window start and its sync token the provider's own cursor; a provider
 * that refuses the cursor is read again from the window start. A token close
 * to expiry is refreshed under the token lease first; a rejected credential
 * settles the connection revoked. Nothing here runs inside a database
 * transaction.
 */
export async function syncBookingConnection(
  deps: BookingSyncDependencies,
  claim: BookingSyncClaim,
  claimToken: string,
): Promise<BookingSyncSummary> {
  const { provider } = claim;
  let kept = 0;
  let dropped = 0;
  const finish = async (
    result: BookingSyncResult,
  ): Promise<BookingSyncSummary> => {
    const settled = await deps.store.finishBookingSync(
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
  const failed = (errorCode: string, revoked = false) =>
    finish({ outcome: "failed", errorCode, revoked });
  const runtime = deps.providers[provider];
  if (runtime === undefined) return failed(`${provider}_not_configured`);
  const access = await usableBookingAccessToken(
    {
      store: deps.store,
      provider: runtime,
      newLeaseToken: deps.newLeaseToken,
      now: deps.now,
    },
    claim,
  );
  if (!access.ok) {
    if (access.reason === "busy")
      return {
        outcome: "busy",
        connectionId: claim.connectionId,
        kept,
        dropped,
        errorCode: null,
      };
    if (access.reason === "provider")
      return access.result.outcome === "unauthorized"
        ? failed(`${provider}_credential_rejected`, true)
        : failed(access.result.errorCode);
    if (access.reason === "conflict")
      return failed(`${provider}_token_refresh_conflict`);
    if (access.reason === "unavailable")
      return failed(`${provider}_token_unavailable`);
    return failed(`${provider}_token_unreadable`);
  }
  const checksSubscription = runtime.adapter.setupRemovesSubscription === true;
  let loaded: BookingSyncContext | null = null;
  if (runtime.needsCandidateEmails || checksSubscription) {
    loaded =
      (await deps.context?.loadBookingSyncContext(claim.connectionId)) ?? null;
    if (loaded === null) return failed(`${provider}_sync_context_unavailable`);
  }
  const context = {
    providerUserId:
      runtime.needsCandidateEmails && loaded !== null
        ? loaded.providerUserId
        : null,
    candidateEmails:
      runtime.needsCandidateEmails && loaded !== null
        ? loaded.candidateEmails
        : [],
  };
  let cursor = claim.cursor;
  let providerCursor = claim.syncToken;
  let nextCursor: string | null = null;
  let pageToken: string | null = null;
  for (let page = 0; page < bookingSyncPageLimit; page += 1) {
    // The window stays fixed while paging; only the stored cursor advances.
    const listed = await runtime.adapter.listChanges(access.token, {
      cursor: providerCursor,
      windowStart: claim.cursor,
      pageToken,
      ...context,
    });
    if (listed.outcome === "cursor_invalid") {
      if (providerCursor === null) return failed(`${provider}_cursor_invalid`);
      providerCursor = null;
      pageToken = null;
      continue;
    }
    if (listed.outcome === "unauthorized")
      return failed(`${provider}_credential_rejected`, true);
    if (listed.outcome === "failed") return failed(listed.errorCode);
    for (const change of listed.value.changes) {
      const applied = await deps.store.applyMeetingBooking(
        claim.connectionId,
        change,
        deps.newCorrelationId(),
      );
      if (applied.outcome === "dropped") dropped += 1;
      else if (["matched", "ambiguous", "updated"].includes(applied.outcome))
        kept += 1;
      if (
        !isMeetingBookingTombstone(change) &&
        change.providerUpdatedAt !== null &&
        Date.parse(change.providerUpdatedAt) > Date.parse(cursor)
      )
        cursor = change.providerUpdatedAt;
    }
    pageToken = listed.value.nextPageToken;
    if (pageToken === null) {
      nextCursor = listed.value.nextCursor;
      break;
    }
  }
  // A reconnect can remove the subscription and then fail, leaving it
  // degraded; a run that read bookings must not report it healthy while no
  // webhook arrives. Only a subscription the provider reports missing counts:
  // a refused or failed check is no evidence either way.
  if (checksSubscription && loaded !== null) {
    const checked = await runtime.adapter.checkSubscription(access.token, {
      authKind: claim.authKind,
      callbackUrl: runtime.webhookUrl(loaded.connectionPublicId),
      id: loaded.subscriptionId,
      creator: loaded.subscriptionCreator,
      resourceId: null,
    });
    if (checked.outcome === "ok" && checked.value === "missing")
      return finish({
        outcome: "failed",
        errorCode: `${provider}_subscription_missing`,
        revoked: false,
      });
  }
  return finish({ outcome: "reconciled", cursor, syncToken: nextCursor });
}
