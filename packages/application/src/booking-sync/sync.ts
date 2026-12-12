import { isMeetingBookingTombstone } from "@provena/contracts";

import type {
  BookingProviderResult,
  BookingProviderRuntime,
  BookingProviderRuntimes,
  BookingSyncClaim,
  BookingSyncContext,
  BookingSyncContextStore,
  BookingSyncResult,
  BookingSyncStore,
  BookingTokenLeaseStore,
  StoredBookingSubscription,
} from "./ports.ts";
import { usableBookingAccessToken } from "./token-lease.ts";

export type BookingSyncDependencies = Readonly<{
  store: BookingSyncStore & BookingTokenLeaseStore;
  providers: BookingProviderRuntimes;
  /** Needed only by a provider whose runtime sets `needsCandidateEmails` or
   * `repairsSubscription`. */
  context: BookingSyncContextStore | null;
  newCorrelationId: () => string;
  newLeaseToken: () => string;
  /** The signing secret for a re-created subscription. */
  newWebhookSecret: () => string;
  now: () => Date;
}>;

/** At most this many pages of changes are read per connection per run. */
export const bookingSyncPageLimit = 5;

export type BookingSyncSummary = Readonly<{
  /** `busy`: another run held the token lease; the claim lapses and the
   * connection is due again next run, unchanged. `deferred`: the provider
   * refused the subscription check for rate, so the run never verified the
   * subscription; what the catch-up read is kept, with its position, and the
   * connection's health left as it was. */
  outcome: "reconciled" | "deferred" | "failed" | "claim_lost" | "busy";
  connectionId: string;
  kept: number;
  dropped: number;
  errorCode: string | null;
  /** A missing or disabled subscription was re-created and stored. */
  subscriptionRepaired: boolean;
  /** A subscription created for a claim lost before it was stored could not
   * be deleted again. Its deliveries fail the signature check until the next
   * re-create at that callback URL deletes it. */
  subscriptionCleanupFailed: boolean;
  /** Candidates the catch-up skipped for a fault in their own data. */
  skippedCandidates: number;
}>;

type ProviderFailure = Exclude<
  BookingProviderResult<unknown>,
  { outcome: "ok" }
>;

/** What createSubscription is counted as against the run's request budget:
 * a list, a delete of the stale subscription and a create, sent again on a
 * 409. */
const subscriptionCreateRequests = 6;

/** `confirmed`: the stored subscription read active; `skipped`: refused for
 * rate before the subscription was known missing; `deferred`: known missing,
 * but the re-create was refused for rate. */
type SubscriptionRepair =
  | Readonly<{
      outcome: "confirmed" | "healthy" | "repaired" | "skipped" | "deferred";
    }>
  | Readonly<{ outcome: "claim_lost"; cleanupFailed: boolean }>
  | Readonly<{ outcome: "failed"; failure: ProviderFailure }>;

/**
 * Reads the stored subscription and, when the provider reports it missing (a
 * disabled Calendly subscription included), creates a new one with a new
 * secret and stores both through the claim fence. A refusal for rate, with or
 * without telling when to retry, leaves the repair to the next run: refusing
 * the check itself is `skipped`, and the run then settles `deferred`, leaving
 * the connection's health as it was, while refusing the profile read or the create of a subscription
 * already known missing is `deferred`, and the run then settles degraded as
 * `<provider>_subscription_missing`, since no webhooks are arriving. A
 * subscription created for a claim that was lost meanwhile is deleted again,
 * so nothing is left delivering with a secret Provena did not keep; a delete
 * that fails is reported in the run's summary.
 *
 * Creating replaces every Provena subscription at the callback URL, so a
 * reconnect whose setup creates its own subscription at the same moment can
 * lose it. Just before the create the worker asks whether its claim is still
 * live: a disconnect or a reconnect requested or settled meanwhile makes it
 * not, and the run ends there as `claim_lost`, before the catch-up would read
 * with a credential being replaced or revoked. What remains is a reconnect
 * requested between that question and the create; the replace door then
 * refuses, this run deletes its own subscription, and the next hourly check
 * finds the setup's stored subscription missing and re-creates it.
 */
async function repairSubscription(
  deps: BookingSyncDependencies,
  runtime: BookingProviderRuntime,
  claim: BookingSyncClaim,
  claimToken: string,
  accessToken: string,
  context: BookingSyncContext,
  spend: (requests: number) => void,
): Promise<SubscriptionRepair> {
  const { adapter, cipher } = runtime;
  const stored: StoredBookingSubscription = {
    authKind: claim.authKind,
    callbackUrl: runtime.webhookUrl(context.connectionPublicId),
    id: context.subscriptionId,
    creator: context.subscriptionCreator,
    resourceId: null,
  };
  const failure = (
    result: ProviderFailure,
    missing: boolean,
  ): SubscriptionRepair =>
    result.outcome === "failed" &&
    result.errorCode === `${claim.provider}_rate_limited`
      ? { outcome: missing ? "deferred" : "skipped" }
      : { outcome: "failed", failure: result };

  spend(1);
  const checked = await adapter.checkSubscription(accessToken, stored);
  if (checked.outcome !== "ok") return failure(checked, false);
  if (checked.value === "active") return { outcome: "confirmed" };
  if (checked.value !== "missing") return { outcome: "healthy" };
  spend(1);
  const profile = await adapter.readProfile(accessToken, {
    verifyAccess: false,
  });
  if (profile.outcome !== "ok") return failure(profile, true);
  // Fails closed before the provider side effect: a hiring manager who
  // disconnected mid-run, or a reconnect that took over, must not be handed a
  // new subscription this run could neither store nor, once the tokens are
  // revoked, delete.
  const live = await deps.store.bookingSyncClaimIsLive(
    claim.connectionId,
    claimToken,
  );
  if (!live) return { outcome: "claim_lost", cleanupFailed: false };
  const secret = deps.newWebhookSecret();
  spend(subscriptionCreateRequests);
  const created = await adapter.createSubscription(accessToken, {
    authKind: claim.authKind,
    callbackUrl: stored.callbackUrl,
    secret,
    profile: profile.value,
  });
  if (created.outcome !== "ok") return failure(created, true);
  const replaced = await deps.store.replaceBookingSubscription(
    claim.connectionId,
    claimToken,
    {
      subscriptionId: created.value.id,
      subscriptionCreator: created.value.creator,
      webhookSecretEnvelope: cipher.encrypt("webhook_secret", secret),
    },
  );
  if (replaced === "replaced") return { outcome: "repaired" };
  const deleted = await adapter
    .deleteSubscription(accessToken, {
      ...stored,
      id: created.value.id,
      creator: created.value.creator,
    })
    .catch(() => null);
  return { outcome: "claim_lost", cleanupFailed: deleted?.outcome !== "ok" };
}

/**
 * Re-reads one connection's bookings changed since its stored position and
 * replays them through the same door as webhooks. The claim's time cursor is
 * the window start and its sync token the provider's own cursor; a provider
 * that refuses the cursor is read again from the window start. A provider
 * whose runtime sets `repairsSubscription` first has its subscription checked
 * and re-created when missing, while the minute's allowance is still fresh, so
 * a catch-up that spends its whole budget every run cannot hold the repair
 * back; the catch-up then paces on whatever allowance is left. A failed repair
 * does not stop the catch-up, and a catch-up page can end on a failure after
 * keeping what it read: either way the run replays what was read and settles
 * failed with the position the catch-up reached.
 * A token close to expiry is refreshed under the token lease first; a rejected
 * credential settles the connection revoked and any other provider failure
 * degraded. Nothing here runs inside a database transaction.
 */
export async function syncBookingConnection(
  deps: BookingSyncDependencies,
  claim: BookingSyncClaim,
  claimToken: string,
): Promise<BookingSyncSummary> {
  const { provider } = claim;
  let kept = 0;
  let dropped = 0;
  let subscriptionRepaired = false;
  let subscriptionCleanupFailed = false;
  let skippedCandidates = 0;
  const summary = (
    outcome: BookingSyncSummary["outcome"],
    errorCode: string | null,
  ): BookingSyncSummary => ({
    outcome,
    connectionId: claim.connectionId,
    kept,
    dropped,
    errorCode,
    subscriptionRepaired,
    subscriptionCleanupFailed,
    skippedCandidates,
  });
  const finish = async (
    result: BookingSyncResult,
  ): Promise<BookingSyncSummary> => {
    const settled = await deps.store.finishBookingSync(
      claim.connectionId,
      claimToken,
      result,
    );
    return summary(
      settled === "claim_lost" ? "claim_lost" : result.outcome,
      result.outcome === "failed" ? result.errorCode : null,
    );
  };
  const failed = (errorCode: string, revoked = false) =>
    finish({ outcome: "failed", errorCode, revoked });
  const rejected = (result: ProviderFailure) =>
    result.outcome === "unauthorized"
      ? failed(`${provider}_credential_rejected`, true)
      : failed(result.errorCode);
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
    if (access.reason === "busy") return summary("busy", null);
    if (access.reason === "provider") return rejected(access.result);
    if (access.reason === "conflict")
      return failed(`${provider}_token_refresh_conflict`);
    if (access.reason === "unavailable")
      return failed(`${provider}_token_unavailable`);
    return failed(`${provider}_token_unreadable`);
  }
  let context: BookingSyncContext | null = null;
  if (runtime.needsCandidateEmails || runtime.repairsSubscription) {
    context =
      (await deps.context?.loadBookingSyncContext(claim.connectionId)) ?? null;
    if (context === null) return failed(`${provider}_sync_context_unavailable`);
  }
  const candidates =
    runtime.needsCandidateEmails && context !== null
      ? {
          providerUserId: context.providerUserId,
          candidateEmails: context.candidateEmails,
        }
      : { providerUserId: null, candidateEmails: [] };
  let repairFailure: ProviderFailure | null = null;
  let subscriptionMissing = false;
  // The subscription check was refused for rate, so it said nothing about
  // the connection's health.
  let checkUnanswered = false;
  let subscriptionConfirmed = false;
  let requestsSpent = 0;
  if (runtime.repairsSubscription && context !== null) {
    const repair = await repairSubscription(
      deps,
      runtime,
      claim,
      claimToken,
      access.token,
      context,
      (requests) => {
        requestsSpent += requests;
      },
    );
    if (repair.outcome === "claim_lost") {
      subscriptionCleanupFailed = repair.cleanupFailed;
      return summary("claim_lost", null);
    }
    if (repair.outcome === "failed") repairFailure = repair.failure;
    subscriptionMissing = repair.outcome === "deferred";
    subscriptionRepaired = repair.outcome === "repaired";
    subscriptionConfirmed = repair.outcome === "confirmed";
    checkUnanswered = repair.outcome === "skipped";
  }
  let cursor = claim.cursor;
  let providerCursor = claim.syncToken;
  let nextCursor: string | null = null;
  let pageToken: string | null = null;
  let catchUpFailure: Readonly<{ errorCode: string }> | null = null;
  for (let page = 0; page < bookingSyncPageLimit; page += 1) {
    // The window stays fixed while paging; only the stored cursor advances.
    const listed = await runtime.adapter.listChanges(access.token, {
      cursor: providerCursor,
      windowStart: claim.cursor,
      pageToken,
      ...candidates,
      ...(requestsSpent > 0 ? { requestsSpent } : {}),
    });
    if (listed.outcome === "cursor_invalid") {
      if (providerCursor === null) return failed(`${provider}_cursor_invalid`);
      providerCursor = null;
      pageToken = null;
      continue;
    }
    if (listed.outcome !== "ok") return rejected(listed);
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
    skippedCandidates += listed.value.skippedCandidates ?? 0;
    pageToken = listed.value.nextPageToken;
    catchUpFailure = listed.value.failure ?? null;
    if (pageToken === null || catchUpFailure !== null) {
      nextCursor = listed.value.nextCursor;
      break;
    }
  }
  // What was read is kept and the position stored even when the run ends
  // unhealthy: a refused credential during the repair revokes, and otherwise
  // the catch-up's own failure, then the repair's, degrades.
  if (repairFailure?.outcome === "unauthorized")
    return finish({
      outcome: "failed",
      errorCode: `${provider}_credential_rejected`,
      revoked: true,
      syncToken: nextCursor,
    });
  // A subscription known to be missing means webhooks are not arriving, so a
  // re-create left to the next run for rate still marks the connection
  // unhealthy rather than reporting it healthy until then.
  const failureCode =
    catchUpFailure?.errorCode ??
    (repairFailure?.outcome === "failed" ? repairFailure.errorCode : null) ??
    (subscriptionMissing ? `${provider}_subscription_missing` : null);
  if (failureCode !== null)
    return finish({
      outcome: "failed",
      errorCode: failureCode,
      revoked: false,
      syncToken: nextCursor,
    });
  // A run whose subscription check was refused for rate never verified the
  // subscription, whatever the catch-up read: marking it healthy would close
  // an unhealthy task raised for a reason that may still hold, such as a dead
  // subscription. A provider without the check keeps today's settlement.
  if (runtime.repairsSubscription && checkUnanswered)
    return finish({ outcome: "deferred", cursor, syncToken: nextCursor });
  return finish({
    outcome: "reconciled",
    cursor,
    syncToken: nextCursor,
    ...(subscriptionConfirmed ? { subscriptionConfirmed } : {}),
  });
}
