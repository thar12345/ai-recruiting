import type { CalcomBookingProjection } from "@provena/contracts";

import type { OutreachActor } from "./outreach-sending.ts";

/** What a cal.com secret is for. Each purpose is bound into its envelope, so a
 * ciphertext stored in one column cannot be decrypted as another. */
export type CalcomSecretPurpose =
  | "api_key"
  | "authorization_code"
  | "pkce_verifier"
  | "access_token"
  | "refresh_token"
  | "webhook_secret";

/** App-side AES-256-GCM. The database only ever holds the envelope. */
export interface CalcomSecretCipher {
  encrypt(purpose: CalcomSecretPurpose, plaintext: string): string;
  /** Null for a malformed, tampered or wrong-purpose envelope, or an unknown key. */
  decrypt(purpose: CalcomSecretPurpose, envelope: string): string | null;
}

export type CalcomConnectionStatus =
  "pending" | "connected" | "degraded" | "disconnected" | "revoked";

export type CalcomInvitationStatus =
  "pending" | "connecting" | "connected" | "failed" | "expired";

export type CalcomHiringManager = Readonly<{
  email: string;
  roleTitles: readonly string[];
  connection: Readonly<{
    id: string;
    status: CalcomConnectionStatus;
    workOperation: "setup" | "teardown" | null;
    lastErrorCode: string | null;
    connectedAt: string | null;
    emailMismatch: boolean;
  }> | null;
  invitation: Readonly<{
    id: string;
    status: CalcomInvitationStatus;
    expiresAt: string;
  }> | null;
}>;

export type CalcomConnectionList =
  | Readonly<{
      outcome: "loaded";
      companyId: string;
      hiringManagers: readonly CalcomHiringManager[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type CalcomInvitationCommandResult =
  | Readonly<{ outcome: "accepted"; invitationId: string; expiresAt: string }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "idempotency_conflict";
    }>;

export type CalcomDisconnectResult =
  | Readonly<{ outcome: "accepted"; outboxEventId: string | null }>
  | Readonly<{
      outcome:
        | "already_disconnected"
        | "actor_forbidden"
        | "invalid_request"
        | "not_found";
    }>;

export type PublicCalcomInvitation =
  | Readonly<{
      outcome: "loaded";
      invitationId: string;
      companyName: string;
      email: string;
      expiresAt: string;
      status:
        "pending" | "connecting" | "connected" | "failed" | "disconnected";
      errorCode: string | null;
    }>
  | Readonly<{ outcome: "unavailable" }>;

export type PublicCalcomCommandResult =
  | Readonly<{
      outcome: "accepted";
      outboxEventId: string | null;
      correlationId: string | null;
    }>
  | Readonly<{ outcome: "pending" | "unavailable" }>;

/** Web doors. Member doors take the actor pair; public doors take only the
 * SHA-256 of the private link token or OAuth state. */
export interface CalcomConnectionPort {
  createCalcomInvitation(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      email: string;
      tokenHash: string;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ): Promise<CalcomInvitationCommandResult>;
  loadCalcomConnections(
    actor: OutreachActor,
    companyId: string,
  ): Promise<CalcomConnectionList>;
  disconnectCalcomConnection(
    actor: OutreachActor,
    command: Readonly<{ connectionId: string; correlationId: string }>,
  ): Promise<CalcomDisconnectResult>;
  loadCalcomInvitation(tokenHash: string): Promise<PublicCalcomInvitation>;
  submitCalcomApiKey(
    tokenHash: string,
    keyEnvelope: string,
  ): Promise<PublicCalcomCommandResult>;
  beginCalcomOAuth(
    tokenHash: string,
    stateHash: string,
    verifierEnvelope: string,
  ): Promise<Readonly<{ outcome: "accepted" | "unavailable" }>>;
  completeCalcomOAuth(
    stateHash: string,
    codeEnvelope: string,
  ): Promise<PublicCalcomCommandResult>;
  disconnectCalcomByInvitation(
    tokenHash: string,
  ): Promise<PublicCalcomCommandResult>;
}

export type CalcomConnectionWorkClaim = Readonly<{
  connectionId: string;
  publicId: string;
  operation: "setup" | "teardown";
  authKind: "api_key" | "oauth";
  attempt: number;
  credentialEnvelope: string | null;
  verifierEnvelope: string | null;
  accessTokenEnvelope: string | null;
  refreshTokenEnvelope: string | null;
  accessTokenExpiresAt: string | null;
  webhookId: string | null;
}>;

export type CalcomConnectionSettlement =
  | Readonly<{
      outcome: "connected";
      accessTokenEnvelope: string;
      refreshTokenEnvelope: string | null;
      accessTokenExpiresAt: string | null;
      calcomUserId: number;
      calcomEmail: string | null;
      webhookId: string;
      webhookSecretEnvelope: string;
    }>
  | Readonly<{ outcome: "torn_down" }>
  | Readonly<{
      outcome: "failed";
      errorCode: string;
      retryable: boolean;
      revoked: boolean;
      credentialConsumed: boolean;
    }>;

export interface CalcomConnectionWorkerPort {
  claimCalcomConnectionWork(
    connectionId: string | null,
    claimToken: string,
  ): Promise<CalcomConnectionWorkClaim | null>;
  settleCalcomConnectionWork(
    connectionId: string,
    claimToken: string,
    settlement: CalcomConnectionSettlement,
  ): Promise<"settled" | "claim_lost">;
}

/** A cal.com call either answers, refuses the credential, or fails. */
export type CalcomApiResult<T> =
  | Readonly<{ outcome: "ok"; value: T }>
  | Readonly<{ outcome: "unauthorized"; status: 401 | 403 }>
  | Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }>;

export type CalcomTokens = Readonly<{
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
}>;

export type CalcomProfile = Readonly<{ id: number; email: string | null }>;

export type CalcomWebhook = Readonly<{
  id: string;
  subscriberUrl: string;
}>;

export type CalcomBookingPage = Readonly<{
  bookings: readonly CalcomBookingProjection[];
  hasMore: boolean;
}>;

/** The booking events Provena subscribes to. */
export const calcomWebhookTriggers = Object.freeze([
  "BOOKING_CREATED",
  "BOOKING_RESCHEDULED",
  "BOOKING_CANCELLED",
] as const);

export interface CalcomApiPort {
  exchangeAuthorizationCode(
    code: string,
    verifier: string | null,
  ): Promise<CalcomApiResult<CalcomTokens>>;
  refreshAccessToken(
    refreshToken: string,
  ): Promise<CalcomApiResult<CalcomTokens>>;
  getProfile(accessToken: string): Promise<CalcomApiResult<CalcomProfile>>;
  listWebhooks(
    accessToken: string,
  ): Promise<CalcomApiResult<readonly CalcomWebhook[]>>;
  createWebhook(
    accessToken: string,
    webhook: Readonly<{ subscriberUrl: string; secret: string }>,
  ): Promise<CalcomApiResult<Readonly<{ id: string }>>>;
  deleteWebhook(
    accessToken: string,
    webhookId: string,
  ): Promise<CalcomApiResult<null>>;
  /** Bookings updated at or after `updatedSince`, oldest update first. */
  listBookings(
    accessToken: string,
    query: Readonly<{ updatedSince: string; page: number }>,
  ): Promise<CalcomApiResult<CalcomBookingPage>>;
}

export type CalcomConnectionWorkDependencies = Readonly<{
  store: CalcomConnectionWorkerPort;
  api: CalcomApiPort;
  cipher: CalcomSecretCipher;
  webhookUrl: (publicId: string) => string;
  newClaimToken: () => string;
  newWebhookSecret: () => string;
  now: () => Date;
}>;

export type CalcomConnectionWorkResult = Readonly<{
  outcome:
    "idle" | "connected" | "torn_down" | "failed" | "retry" | "claim_lost";
  connectionId: string | null;
  errorCode: string | null;
}>;

function failure(
  errorCode: string,
  retryable: boolean,
  revoked = false,
  credentialConsumed = false,
): CalcomConnectionSettlement {
  return {
    outcome: "failed",
    errorCode,
    retryable,
    revoked,
    credentialConsumed,
  };
}

type SetupStep =
  "profile" | "webhook_list" | "webhook_delete" | "webhook_create";

/**
 * A refusal during setup names the call and its status, because cal.com can
 * accept a credential on one endpoint and refuse it on another.
 */
function rejectedCode(
  result: Readonly<{ status: 401 | 403 }>,
  step: SetupStep | null,
): string {
  return step === null
    ? "calcom_credential_rejected"
    : `calcom_credential_rejected_${step}_${result.status}`;
}

function fromApi(
  result: Exclude<CalcomApiResult<unknown>, { outcome: "ok" }>,
  credentialConsumed: boolean,
  step: SetupStep | null = null,
): CalcomConnectionSettlement {
  return result.outcome === "unauthorized"
    ? failure(rejectedCode(result, step), false, true, credentialConsumed)
    : failure(result.errorCode, result.retryable, false, credentialConsumed);
}

/** Expired or within a minute of expiry, so a call does not race the clock. */
function tokenExpired(expiresAt: string | null, now: Date): boolean {
  return expiresAt !== null && Date.parse(expiresAt) - now.getTime() < 60_000;
}

async function usableAccessToken(
  deps: CalcomConnectionWorkDependencies,
  claim: CalcomConnectionWorkClaim,
): Promise<
  | Readonly<{ ok: true; token: string; refreshed: CalcomTokens | null }>
  | Readonly<{ ok: false; settlement: CalcomConnectionSettlement }>
> {
  if (claim.accessTokenEnvelope === null)
    return { ok: false, settlement: failure("calcom_token_missing", false) };
  const token = deps.cipher.decrypt("access_token", claim.accessTokenEnvelope);
  if (token === null)
    return { ok: false, settlement: failure("calcom_token_unreadable", false) };
  if (
    claim.authKind !== "oauth" ||
    !tokenExpired(claim.accessTokenExpiresAt, deps.now())
  )
    return { ok: true, token, refreshed: null };
  const refresh =
    claim.refreshTokenEnvelope === null
      ? null
      : deps.cipher.decrypt("refresh_token", claim.refreshTokenEnvelope);
  if (refresh === null)
    return { ok: false, settlement: failure("calcom_token_unreadable", false) };
  const refreshed = await deps.api.refreshAccessToken(refresh);
  if (refreshed.outcome !== "ok")
    return { ok: false, settlement: fromApi(refreshed, false) };
  return {
    ok: true,
    token: refreshed.value.accessToken,
    refreshed: refreshed.value,
  };
}

async function replaceWebhook(
  deps: CalcomConnectionWorkDependencies,
  claim: CalcomConnectionWorkClaim,
  accessToken: string,
  subscriberUrl: string,
  credentialConsumed: boolean,
): Promise<
  | Readonly<{ ok: true; id: string; secret: string }>
  | Readonly<{ ok: false; settlement: CalcomConnectionSettlement }>
> {
  // An interrupted earlier API-key attempt may have created a webhook already;
  // every webhook at Provena's URL for this connection is replaced, never
  // doubled. OAuth setup skips the list: the Provena OAuth client is not
  // registered for WEBHOOK_READ, and a spent code is never retried, so no
  // earlier attempt with this grant can have left a webhook behind.
  if (claim.authKind === "api_key") {
    const existing = await deps.api.listWebhooks(accessToken);
    if (existing.outcome !== "ok")
      return {
        ok: false,
        settlement: fromApi(existing, credentialConsumed, "webhook_list"),
      };
    for (const webhook of existing.value) {
      if (webhook.subscriberUrl !== subscriberUrl) continue;
      const deleted = await deps.api.deleteWebhook(accessToken, webhook.id);
      if (deleted.outcome !== "ok")
        return {
          ok: false,
          settlement: fromApi(deleted, credentialConsumed, "webhook_delete"),
        };
    }
  }
  const secret = deps.newWebhookSecret();
  const created = await deps.api.createWebhook(accessToken, {
    subscriberUrl,
    secret,
  });
  if (created.outcome !== "ok")
    return {
      ok: false,
      settlement: fromApi(created, credentialConsumed, "webhook_create"),
    };
  return { ok: true, id: created.value.id, secret };
}

async function setup(
  deps: CalcomConnectionWorkDependencies,
  claim: CalcomConnectionWorkClaim,
): Promise<CalcomConnectionSettlement> {
  if (claim.credentialEnvelope === null)
    return failure("calcom_credential_missing", false);
  let tokens: CalcomTokens;
  let consumed = false;
  if (claim.authKind === "api_key") {
    const key = deps.cipher.decrypt("api_key", claim.credentialEnvelope);
    if (key === null) return failure("calcom_credential_unreadable", false);
    tokens = { accessToken: key, refreshToken: null, expiresAt: null };
  } else {
    const code = deps.cipher.decrypt(
      "authorization_code",
      claim.credentialEnvelope,
    );
    const verifier =
      claim.verifierEnvelope === null
        ? null
        : deps.cipher.decrypt("pkce_verifier", claim.verifierEnvelope);
    if (code === null || (claim.verifierEnvelope !== null && verifier === null))
      return failure("calcom_credential_unreadable", false);
    // From here the one-time code may be spent, so a failure is never retried.
    consumed = true;
    const exchanged = await deps.api.exchangeAuthorizationCode(code, verifier);
    if (exchanged.outcome !== "ok")
      return exchanged.outcome === "unauthorized"
        ? failure("calcom_oauth_rejected", false, false, true)
        : failure(exchanged.errorCode, false, false, true);
    tokens = exchanged.value;
  }
  const profile = await deps.api.getProfile(tokens.accessToken);
  if (profile.outcome !== "ok")
    return profile.outcome === "unauthorized"
      ? failure(rejectedCode(profile, "profile"), false, false, consumed)
      : failure(profile.errorCode, profile.retryable, false, consumed);
  const webhook = await replaceWebhook(
    deps,
    claim,
    tokens.accessToken,
    deps.webhookUrl(claim.publicId),
    consumed,
  );
  if (!webhook.ok) return webhook.settlement;
  return {
    outcome: "connected",
    accessTokenEnvelope: deps.cipher.encrypt(
      "access_token",
      tokens.accessToken,
    ),
    refreshTokenEnvelope:
      tokens.refreshToken === null
        ? null
        : deps.cipher.encrypt("refresh_token", tokens.refreshToken),
    accessTokenExpiresAt: tokens.expiresAt?.toISOString() ?? null,
    calcomUserId: profile.value.id,
    calcomEmail: profile.value.email,
    webhookId: webhook.id,
    webhookSecretEnvelope: deps.cipher.encrypt(
      "webhook_secret",
      webhook.secret,
    ),
  };
}

async function teardown(
  deps: CalcomConnectionWorkDependencies,
  claim: CalcomConnectionWorkClaim,
): Promise<CalcomConnectionSettlement> {
  const access = await usableAccessToken(deps, claim);
  // A credential cal.com already rejects has no webhook left to remove.
  if (!access.ok)
    return access.settlement.outcome === "failed" && access.settlement.revoked
      ? { outcome: "torn_down" }
      : access.settlement;
  // An OAuth grant cannot list webhooks (no WEBHOOK_READ), so it removes the
  // one webhook setup recorded; WEBHOOK_WRITE covers the delete.
  if (claim.authKind === "oauth") {
    if (claim.webhookId === null) return { outcome: "torn_down" };
    const deleted = await deps.api.deleteWebhook(access.token, claim.webhookId);
    return deleted.outcome === "failed"
      ? fromApi(deleted, false)
      : { outcome: "torn_down" };
  }
  const subscriberUrl = deps.webhookUrl(claim.publicId);
  const existing = await deps.api.listWebhooks(access.token);
  if (existing.outcome === "unauthorized") return { outcome: "torn_down" };
  if (existing.outcome !== "ok") return fromApi(existing, false);
  for (const webhook of existing.value) {
    if (
      webhook.subscriberUrl !== subscriberUrl &&
      webhook.id !== claim.webhookId
    )
      continue;
    const deleted = await deps.api.deleteWebhook(access.token, webhook.id);
    if (deleted.outcome === "failed") return fromApi(deleted, false);
  }
  return { outcome: "torn_down" };
}

/**
 * Claims one due setup or teardown, calls cal.com outside any transaction and
 * settles the result through the claim fence. A thrown provider call settles
 * as a retryable failure for an API key and a terminal one for a possibly
 * consumed OAuth code.
 */
export async function processCalcomConnectionWork(
  deps: CalcomConnectionWorkDependencies,
  connectionId: string | null,
): Promise<CalcomConnectionWorkResult> {
  const claimToken = deps.newClaimToken();
  const claim = await deps.store.claimCalcomConnectionWork(
    connectionId,
    claimToken,
  );
  if (claim === null)
    return { outcome: "idle", connectionId: null, errorCode: null };
  let settlement: CalcomConnectionSettlement;
  try {
    settlement =
      claim.operation === "setup"
        ? await setup(deps, claim)
        : await teardown(deps, claim);
  } catch {
    settlement = failure(
      "calcom_call_failed",
      true,
      false,
      claim.operation === "setup" && claim.authKind === "oauth",
    );
  }
  const settled = await deps.store.settleCalcomConnectionWork(
    claim.connectionId,
    claimToken,
    settlement,
  );
  if (settled === "claim_lost")
    return {
      outcome: "claim_lost",
      connectionId: claim.connectionId,
      errorCode: null,
    };
  if (settlement.outcome === "failed")
    return {
      outcome:
        settlement.retryable && !settlement.credentialConsumed
          ? "retry"
          : "failed",
      connectionId: claim.connectionId,
      errorCode: settlement.errorCode,
    };
  return {
    outcome: settlement.outcome,
    connectionId: claim.connectionId,
    errorCode: null,
  };
}
