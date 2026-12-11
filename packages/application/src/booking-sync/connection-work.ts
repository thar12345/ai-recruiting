import type { BookingProvider } from "@provena/contracts";

import type {
  BookingConnectionSettlement,
  BookingConnectionWorkClaim,
  BookingConnectionWorkerPort,
  BookingCredential,
  BookingProviderResult,
  BookingProviderRuntime,
  BookingProviderRuntimes,
  BookingTokenLeaseStore,
} from "./ports.ts";
import { usableBookingAccessToken } from "./token-lease.ts";

export type BookingConnectionWorkDependencies = Readonly<{
  store: BookingConnectionWorkerPort & BookingTokenLeaseStore;
  /** Only providers this worker can reach; work for any other stays queued. */
  providers: BookingProviderRuntimes;
  newClaimToken: () => string;
  newLeaseToken: () => string;
  newWebhookSecret: () => string;
  now: () => Date;
}>;

export type BookingConnectionWorkResult = Readonly<{
  outcome:
    "idle" | "connected" | "torn_down" | "failed" | "retry" | "claim_lost";
  provider: BookingProvider | null;
  connectionId: string | null;
  errorCode: string | null;
}>;

function failure(
  errorCode: string,
  retryable: boolean,
  revoked = false,
  credentialConsumed = false,
): BookingConnectionSettlement {
  return {
    outcome: "failed",
    errorCode,
    retryable,
    revoked,
    credentialConsumed,
  };
}

/**
 * A refusal names the provider, and the call and its status when the adapter
 * names them, because a provider can accept a credential on one endpoint and
 * refuse it on another.
 */
function rejectedCode(
  provider: BookingProvider,
  result: Readonly<{ status: 401 | 403; step?: string }>,
  step: string | null,
): string {
  const named = result.step ?? step;
  return named === null
    ? `${provider}_credential_rejected`
    : `${provider}_credential_rejected_${named}_${result.status}`;
}

function fromProvider(
  provider: BookingProvider,
  result: Exclude<BookingProviderResult<unknown>, { outcome: "ok" }>,
  credentialConsumed: boolean,
  step: string | null = null,
): BookingConnectionSettlement {
  return result.outcome === "unauthorized"
    ? failure(
        rejectedCode(provider, result, step),
        false,
        true,
        credentialConsumed,
      )
    : failure(result.errorCode, result.retryable, false, credentialConsumed);
}

/** What a run learned besides its settlement. */
type WorkProgress = {
  /** createSubscription was called and has not answered, so whether it
   * removed the old subscription is unknown. */
  subscriptionUnanswered: boolean;
  /** createSubscription failed after sending a delete of the old one. */
  subscriptionRemoved: boolean;
};

async function setup(
  deps: BookingConnectionWorkDependencies,
  runtime: BookingProviderRuntime,
  claim: BookingConnectionWorkClaim,
  progress: WorkProgress,
): Promise<BookingConnectionSettlement> {
  const { provider } = claim;
  const { adapter, cipher } = runtime;
  if (claim.credentialEnvelope === null)
    return failure(`${provider}_credential_missing`, false);
  let credential: BookingCredential;
  if (claim.authKind === "api_key") {
    const key = cipher.decrypt("api_key", claim.credentialEnvelope);
    if (key === null)
      return failure(`${provider}_credential_unreadable`, false);
    credential = { kind: "api_key", apiKey: key };
  } else {
    const code = cipher.decrypt("authorization_code", claim.credentialEnvelope);
    const verifier =
      claim.verifierEnvelope === null
        ? null
        : cipher.decrypt("pkce_verifier", claim.verifierEnvelope);
    if (code === null || (claim.verifierEnvelope !== null && verifier === null))
      return failure(`${provider}_credential_unreadable`, false);
    credential = { kind: "authorization_code", code, verifier };
  }
  // From the exchange on, a one-time code may be spent, so a failure is never
  // retried.
  const consumed = credential.kind === "authorization_code";
  const tokens = await adapter.obtainTokens(credential);
  if (tokens.outcome !== "ok")
    return consumed
      ? tokens.outcome === "unauthorized"
        ? failure(`${provider}_oauth_rejected`, false, false, true)
        : failure(tokens.errorCode, false, false, true)
      : fromProvider(provider, tokens, false);
  const accessToken = tokens.value.accessToken;
  const profile = await adapter.readProfile(accessToken);
  if (profile.outcome !== "ok")
    return profile.outcome === "unauthorized"
      ? failure(
          rejectedCode(provider, profile, "profile"),
          false,
          false,
          consumed,
        )
      : failure(profile.errorCode, profile.retryable, false, consumed);
  const secret = deps.newWebhookSecret();
  progress.subscriptionUnanswered = true;
  const subscription = await adapter.createSubscription(accessToken, {
    authKind: claim.authKind,
    callbackUrl: runtime.webhookUrl(claim.publicId),
    secret,
    profile: profile.value,
  });
  progress.subscriptionUnanswered = false;
  if (subscription.outcome !== "ok") {
    progress.subscriptionRemoved = subscription.subscriptionRemoved === true;
    return fromProvider(provider, subscription, consumed);
  }
  return {
    outcome: "connected",
    accessTokenEnvelope: cipher.encrypt("access_token", accessToken),
    refreshTokenEnvelope:
      tokens.value.refreshToken === null
        ? null
        : cipher.encrypt("refresh_token", tokens.value.refreshToken),
    accessTokenExpiresAt: tokens.value.expiresAt?.toISOString() ?? null,
    providerUserId: profile.value.id,
    providerEmail: profile.value.email,
    providerSchedulingUrl: profile.value.schedulingUrl ?? null,
    subscriptionId: subscription.value.id,
    webhookSecretEnvelope: cipher.encrypt("webhook_secret", secret),
    subscriptionCreator: subscription.value.creator,
    subscriptionResourceId: subscription.value.resourceId,
    subscriptionExpiresAt: subscription.value.expiresAt?.toISOString() ?? null,
    syncToken: null,
  };
}

async function teardown(
  deps: BookingConnectionWorkDependencies,
  runtime: BookingProviderRuntime,
  claim: BookingConnectionWorkClaim,
): Promise<BookingConnectionSettlement> {
  const { provider } = claim;
  if (claim.accessTokenEnvelope === null)
    return failure(`${provider}_token_missing`, false);
  const access = await usableBookingAccessToken(
    {
      store: deps.store,
      provider: runtime,
      newLeaseToken: deps.newLeaseToken,
      now: deps.now,
    },
    {
      connectionId: claim.connectionId,
      authKind: claim.authKind,
      accessTokenEnvelope: claim.accessTokenEnvelope,
      accessTokenExpiresAt: claim.accessTokenExpiresAt,
    },
  );
  if (!access.ok) {
    // A credential the provider already rejects has no subscription left.
    if (access.reason === "provider")
      return access.result.outcome === "unauthorized"
        ? { outcome: "torn_down" }
        : fromProvider(provider, access.result, false);
    if (access.reason === "busy")
      return failure(`${provider}_token_lease_busy`, true);
    if (access.reason === "conflict")
      return failure(`${provider}_token_refresh_conflict`, true);
    return failure(`${provider}_token_unreadable`, false);
  }
  // A refresh just now rotated the refresh token the claim carried. Read
  // before deleting, so an unreadable envelope changes nothing.
  const refreshEnvelope =
    access.refreshTokenEnvelope === undefined
      ? claim.refreshTokenEnvelope
      : access.refreshTokenEnvelope;
  const refreshToken =
    refreshEnvelope === null
      ? null
      : runtime.cipher.decrypt("refresh_token", refreshEnvelope);
  if (refreshEnvelope !== null && refreshToken === null)
    return failure(`${provider}_token_unreadable`, false);
  const deleted = await runtime.adapter.deleteSubscription(access.token, {
    authKind: claim.authKind,
    callbackUrl: runtime.webhookUrl(claim.publicId),
    id: claim.subscriptionId,
    creator: claim.subscriptionCreator,
    resourceId: claim.subscriptionResourceId,
  });
  if (deleted.outcome === "failed")
    return fromProvider(provider, deleted, false);
  if (runtime.adapter.revokeTokens === undefined)
    return { outcome: "torn_down" };
  // A retry deletes the already-missing subscription again, which counts as
  // removed, and then revokes again.
  const revoked = await runtime.adapter.revokeTokens({
    accessToken: access.token,
    refreshToken,
  });
  return revoked.outcome === "failed"
    ? fromProvider(provider, revoked, false)
    : { outcome: "torn_down" };
}

/**
 * A provider that removes the old subscription before creating one can leave
 * a live connection naming a subscription that is gone: when its setup fails
 * after sending that delete, when the create call never answers, or when an
 * OAuth setup is retried after an interruption, since its code is spent and
 * the earlier attempt may have got that far. A failure before any delete
 * leaves the old subscription as it was.
 */
function subscriptionAtRisk(
  runtime: BookingProviderRuntime,
  claim: BookingConnectionWorkClaim,
  progress: WorkProgress,
): boolean {
  return (
    claim.operation === "setup" &&
    runtime.adapter.setupRemovesSubscription === true &&
    (progress.subscriptionRemoved ||
      progress.subscriptionUnanswered ||
      (claim.authKind === "oauth" && claim.attempt > 1))
  );
}

async function claimDue(
  deps: BookingConnectionWorkDependencies,
  connectionId: string | null,
  claimToken: string,
): Promise<Readonly<{
  claim: BookingConnectionWorkClaim;
  runtime: BookingProviderRuntime;
}> | null> {
  for (const [provider, runtime] of Object.entries(deps.providers) as [
    BookingProvider,
    BookingProviderRuntime | undefined,
  ][]) {
    if (runtime === undefined) continue;
    const claim = await deps.store.claimBookingConnectionWork(
      provider,
      connectionId,
      claimToken,
    );
    if (claim !== null) return { claim, runtime };
  }
  return null;
}

/**
 * Claims one due setup or teardown of a provider this worker can reach, calls
 * that provider outside any transaction and settles the result through the
 * claim fence. A thrown provider call settles as a retryable failure for an
 * API key and a terminal one for a possibly consumed OAuth code.
 */
export async function processBookingConnectionWork(
  deps: BookingConnectionWorkDependencies,
  connectionId: string | null,
): Promise<BookingConnectionWorkResult> {
  const claimToken = deps.newClaimToken();
  const due = await claimDue(deps, connectionId, claimToken);
  if (due === null)
    return {
      outcome: "idle",
      provider: null,
      connectionId: null,
      errorCode: null,
    };
  const { claim, runtime } = due;
  const progress: WorkProgress = {
    subscriptionUnanswered: false,
    subscriptionRemoved: false,
  };
  let settlement: BookingConnectionSettlement;
  try {
    settlement =
      claim.operation === "setup"
        ? await setup(deps, runtime, claim, progress)
        : await teardown(deps, runtime, claim);
  } catch {
    settlement = failure(
      `${claim.provider}_call_failed`,
      true,
      false,
      claim.operation === "setup" && claim.authKind === "oauth",
    );
  }
  if (
    settlement.outcome === "failed" &&
    subscriptionAtRisk(runtime, claim, progress)
  )
    settlement = { ...settlement, subscriptionAtRisk: true };
  const settled = await deps.store.settleBookingConnectionWork(
    claim.connectionId,
    claimToken,
    settlement,
  );
  const base = { provider: claim.provider, connectionId: claim.connectionId };
  if (settled === "claim_lost")
    return { ...base, outcome: "claim_lost", errorCode: null };
  if (settlement.outcome === "failed")
    return {
      ...base,
      outcome:
        settlement.retryable && !settlement.credentialConsumed
          ? "retry"
          : "failed",
      errorCode: settlement.errorCode,
    };
  return { ...base, outcome: settlement.outcome, errorCode: null };
}
