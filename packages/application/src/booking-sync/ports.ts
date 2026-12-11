import type {
  BookingLinkTool,
  BookingProvider,
  MeetingBookingChange,
} from "@provena/contracts";

import type { OutreachActor } from "../outreach-sending.ts";

/** What a secret is for. Each purpose is bound into its envelope, so a
 * ciphertext stored in one column cannot be decrypted as another. */
export type BookingSecretPurpose =
  | "api_key"
  | "authorization_code"
  | "pkce_verifier"
  | "access_token"
  | "refresh_token"
  | "webhook_secret";

/** App-side AES-256-GCM under one provider's key. The database only ever
 * holds the envelope. */
export interface BookingSecretCipher {
  readonly provider: BookingProvider;
  encrypt(purpose: BookingSecretPurpose, plaintext: string): string;
  /** Null for a malformed, tampered or wrong-purpose envelope, or an unknown key. */
  decrypt(purpose: BookingSecretPurpose, envelope: string): string | null;
}

export type BookingAuthKind = "api_key" | "oauth";

export type BookingConnectionStatus =
  "pending" | "connected" | "degraded" | "disconnected" | "revoked";

export type BookingInvitationStatus =
  "pending" | "connecting" | "connected" | "failed" | "expired";

export type BookingRole = Readonly<{
  roleId: string;
  title: string;
  linkTool: BookingLinkTool | null;
  /** The Role's booking link as stored. */
  schedulingUrl: string | null;
}>;

export type BookingHiringManager = Readonly<{
  email: string;
  roles: readonly BookingRole[];
  connection: Readonly<{
    id: string;
    provider: BookingProvider;
    status: BookingConnectionStatus;
    workOperation: "setup" | "teardown" | null;
    lastErrorCode: string | null;
    connectedAt: string | null;
    emailMismatch: boolean;
    /** The connected user's own scheduling page where the provider has one
     * (Calendly) and setup recorded it. */
    schedulingUrl: string | null;
  }> | null;
  invitation: Readonly<{
    id: string;
    status: BookingInvitationStatus;
    expiresAt: string;
  }> | null;
}>;

export type BookingConnectionList =
  | Readonly<{
      outcome: "loaded";
      companyId: string;
      hiringManagers: readonly BookingHiringManager[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type BookingInvitationCommandResult =
  | Readonly<{ outcome: "accepted"; invitationId: string; expiresAt: string }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "idempotency_conflict";
    }>;

export type BookingDisconnectResult =
  | Readonly<{ outcome: "accepted"; outboxEventId: string | null }>
  | Readonly<{
      outcome:
        | "already_disconnected"
        | "actor_forbidden"
        | "invalid_request"
        | "not_found";
    }>;

export type PublicBookingInvitation =
  | Readonly<{
      outcome: "loaded";
      invitationId: string;
      companyName: string;
      email: string;
      expiresAt: string;
      status:
        "pending" | "connecting" | "connected" | "failed" | "disconnected";
      errorCode: string | null;
      /** The provider this link connected, once it has. */
      provider: BookingProvider | null;
      /** The provider live for this hiring manager at the Company, if any. */
      liveProvider: BookingProvider | null;
    }>
  | Readonly<{ outcome: "unavailable" }>;

export type PublicBookingCommandResult =
  | Readonly<{
      outcome: "accepted";
      outboxEventId: string | null;
      correlationId: string | null;
    }>
  | Readonly<{
      outcome: "pending" | "unavailable" | "already_connected_other_provider";
    }>;

/** Web doors. Member doors take the actor pair; public doors take only the
 * SHA-256 of the private link token or OAuth state. */
export interface BookingConnectionPort {
  createBookingInvitation(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      email: string;
      tokenHash: string;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ): Promise<BookingInvitationCommandResult>;
  loadBookingConnections(
    actor: OutreachActor,
    companyId: string,
  ): Promise<BookingConnectionList>;
  disconnectBookingConnection(
    actor: OutreachActor,
    command: Readonly<{ connectionId: string; correlationId: string }>,
  ): Promise<BookingDisconnectResult>;
  loadBookingInvitation(tokenHash: string): Promise<PublicBookingInvitation>;
  /** The provider of the link's latest sign-in when it expired without
   * coming back, else null. Google can stop on its own error page when a
   * Workspace admin blocks the app, so this is the only sign of it. */
  loadAbandonedBookingOAuth(tokenHash: string): Promise<BookingProvider | null>;
  /** Closes a sign-in the provider refused, so it neither completes later
   * nor reads as abandoned. */
  closeBookingOAuth(
    provider: BookingProvider,
    stateHash: string,
  ): Promise<"closed" | "unavailable">;
  /** cal.com only: no other provider takes a pasted key. While another
   * provider is live the door answers `unavailable`. */
  submitCalcomApiKey(
    tokenHash: string,
    keyEnvelope: string,
  ): Promise<
    Exclude<
      PublicBookingCommandResult,
      { outcome: "already_connected_other_provider" }
    >
  >;
  beginBookingOAuth(
    provider: BookingProvider,
    command: Readonly<{
      tokenHash: string;
      stateHash: string;
      verifierEnvelope: string;
    }>,
  ): Promise<
    Readonly<{
      outcome: "accepted" | "unavailable" | "already_connected_other_provider";
    }>
  >;
  completeBookingOAuth(
    provider: BookingProvider,
    command: Readonly<{ stateHash: string; codeEnvelope: string }>,
  ): Promise<PublicBookingCommandResult>;
  disconnectBookingByInvitation(
    tokenHash: string,
  ): Promise<
    Exclude<
      PublicBookingCommandResult,
      { outcome: "already_connected_other_provider" }
    >
  >;
}

export type BookingConnectionWorkClaim = Readonly<{
  connectionId: string;
  publicId: string;
  provider: BookingProvider;
  operation: "setup" | "teardown";
  authKind: BookingAuthKind;
  attempt: number;
  credentialEnvelope: string | null;
  verifierEnvelope: string | null;
  accessTokenEnvelope: string | null;
  refreshTokenEnvelope: string | null;
  accessTokenExpiresAt: string | null;
  subscriptionId: string | null;
  subscriptionCreator: string | null;
  subscriptionResourceId: string | null;
}>;

export type BookingConnectionSettlement =
  | Readonly<{
      outcome: "connected";
      accessTokenEnvelope: string;
      refreshTokenEnvelope: string | null;
      accessTokenExpiresAt: string | null;
      providerUserId: string;
      providerEmail: string | null;
      /** Calendly only: the connected user's own scheduling page. */
      providerSchedulingUrl: string | null;
      subscriptionId: string;
      webhookSecretEnvelope: string;
      subscriptionCreator: string | null;
      subscriptionResourceId: string | null;
      subscriptionExpiresAt: string | null;
      syncToken: string | null;
    }>
  | Readonly<{ outcome: "torn_down" }>
  | Readonly<{
      outcome: "failed";
      errorCode: string;
      retryable: boolean;
      revoked: boolean;
      credentialConsumed: boolean;
      /** A reconnect may have removed the subscription the live connection
       * still names, so the connection is no longer known to be receiving. */
      subscriptionAtRisk?: true;
    }>;

export interface BookingConnectionWorkerPort {
  /** Claims one due setup or teardown of this provider. */
  claimBookingConnectionWork(
    provider: BookingProvider,
    connectionId: string | null,
    claimToken: string,
  ): Promise<BookingConnectionWorkClaim | null>;
  settleBookingConnectionWork(
    connectionId: string,
    claimToken: string,
    settlement: BookingConnectionSettlement,
  ): Promise<"settled" | "claim_lost">;
}

export type BookingTokenLease =
  | Readonly<{
      outcome: "taken";
      provider: BookingProvider;
      authKind: BookingAuthKind;
      accessTokenEnvelope: string;
      refreshTokenEnvelope: string | null;
      accessTokenExpiresAt: string | null;
    }>
  | Readonly<{ outcome: "busy" | "unavailable" }>;

/**
 * The per-connection token refresh lease. Every refresh takes it first, saves
 * the rotated tokens compare-and-set on the refresh envelope it started from,
 * and releases it, so two runs never spend one refresh token.
 */
export interface BookingTokenLeaseStore {
  takeBookingTokenLease(
    connectionId: string,
    leaseToken: string,
    leaseSeconds: number,
  ): Promise<BookingTokenLease>;
  storeBookingTokens(
    connectionId: string,
    leaseToken: string,
    tokens: Readonly<{
      previousRefreshTokenEnvelope: string | null;
      accessTokenEnvelope: string;
      refreshTokenEnvelope: string | null;
      accessTokenExpiresAt: string | null;
    }>,
  ): Promise<"stored" | "lease_lost" | "refresh_changed" | "not_found">;
  releaseBookingTokenLease(
    connectionId: string,
    leaseToken: string,
  ): Promise<"released" | "not_held">;
}

/** The provider's last reported request allowance: requests left in the
 * current window and when it resets, each null when the provider did not say. */
export type BookingRateLimit = Readonly<{
  remaining: number | null;
  resetAt: string | null;
}>;

/** A provider call either answers, refuses the credential, or fails. A
 * refusal names the step when the provider can accept a credential on one
 * endpoint and refuse it on another. A failure carries `rateLimit` when the
 * provider refused for rate, so the caller can wait for the reset. */
export type BookingProviderResult<T> =
  | Readonly<{ outcome: "ok"; value: T }>
  | Readonly<{
      outcome: "unauthorized";
      status: 401 | 403;
      step?: string;
      /** createSubscription only: it sent a delete of Provena's earlier
       * subscription before failing, so that subscription may be gone. */
      subscriptionRemoved?: true;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: string;
      retryable: boolean;
      rateLimit?: BookingRateLimit | null;
      /** As on `unauthorized`. */
      subscriptionRemoved?: true;
    }>;

export type BookingTokens = Readonly<{
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
}>;

/** The connected account: a cal.com user id, a Calendly user URI or Google's
 * `sub`, with its organization and own scheduling page where the provider
 * has them (Calendly). */
export type BookingProviderProfile = Readonly<{
  id: string;
  email: string | null;
  organizationId?: string | null;
  schedulingUrl?: string | null;
}>;

/** What setup gives the provider to know where and how to deliver changes. */
export type BookingSubscriptionRequest = Readonly<{
  authKind: BookingAuthKind;
  callbackUrl: string;
  /** The signing secret or channel token Provena generated for this connection. */
  secret: string;
  /** The profile setup just read with the same token. */
  profile: BookingProviderProfile;
}>;

/** The subscription a provider created, as the settlement stores it. */
export type BookingSubscription = Readonly<{
  id: string;
  creator: string | null;
  resourceId: string | null;
  expiresAt: Date | null;
}>;

export type StoredBookingSubscription = Readonly<{
  authKind: BookingAuthKind;
  callbackUrl: string;
  id: string | null;
  creator: string | null;
  resourceId: string | null;
}>;

/**
 * What a catch-up reads from. `cursor` is the provider's own sync position
 * (Google's sync token, or where Calendly's paced catch-up stopped), null
 * before the first sync or for a provider that has none; `windowStart` is the
 * earliest change or start time to read without one. `providerUserId` and
 * `candidateEmails` are filled only for a provider whose runtime sets
 * `needsCandidateEmails`.
 */
export type BookingChangeQuery = Readonly<{
  cursor: string | null;
  windowStart: string;
  pageToken: string | null;
  providerUserId: string | null;
  candidateEmails: readonly string[];
  /** Requests this run already sent the provider for this connection (the
   * subscription check and repair), which the catch-up counts against its
   * own cap and, without rate-limit headers, against the assumed allowance. */
  requestsSpent?: number;
}>;

export type BookingChangePage = Readonly<{
  changes: readonly MeetingBookingChange[];
  /** Null on the last page. */
  nextPageToken: string | null;
  /** The sync position to store after the last page, or null to keep none. */
  nextCursor: string | null;
  /** The allowance after this page, for a provider that paces on one. */
  rateLimit?: BookingRateLimit | null;
  /** Candidates the catch-up skipped for a fault in their own data. */
  skippedCandidates?: number;
  /** The catch-up stopped on this failure after keeping what it read: the run
   * replays `changes`, then settles degraded with this code, storing
   * `nextCursor` so the next run resumes there. */
  failure?: Readonly<{ errorCode: string }> | null;
}>;

/** The provider no longer accepts the stored cursor (Google's 410): the
 * catch-up drops it and reads again from `windowStart`. */
export type BookingCursorInvalid = Readonly<{ outcome: "cursor_invalid" }>;

/** The credential a hiring manager handed over, decrypted inside the worker. */
export type BookingCredential =
  | Readonly<{ kind: "api_key"; apiKey: string }>
  | Readonly<{
      kind: "authorization_code";
      code: string;
      verifier: string | null;
    }>;

/**
 * One booking provider. Every call takes plaintext tokens the worker
 * decrypted; nothing here touches the database, and a result carries codes,
 * never bodies.
 */
export interface BookingProviderAdapter {
  readonly provider: BookingProvider;
  /** Exchange a one-time code, or check a pasted key and use it as the token. */
  obtainTokens(
    credential: BookingCredential,
  ): Promise<BookingProviderResult<BookingTokens>>;
  refreshTokens(
    refreshToken: string,
  ): Promise<BookingProviderResult<BookingTokens>>;
  /** At setup it also checks the credential can use what Provena needs;
   * `verifyAccess: false` reads only the connected account, for a repair. */
  readProfile(
    accessToken: string,
    options?: Readonly<{ verifyAccess?: boolean }>,
  ): Promise<BookingProviderResult<BookingProviderProfile>>;
  /** True when createSubscription removes Provena's earlier subscription
   * before it creates the new one, so a setup that fails there after sending
   * a delete (it says so with `subscriptionRemoved`), or is interrupted after
   * its one-time code was spent, can leave a live connection naming a
   * subscription that is gone. */
  readonly setupRemovesSubscription?: true;
  /** Creates Provena's subscription, replacing any earlier one of Provena's
   * that the credential can see, never doubling it. */
  createSubscription(
    accessToken: string,
    request: BookingSubscriptionRequest,
  ): Promise<BookingProviderResult<BookingSubscription>>;
  /** `unknown` when the credential cannot read subscriptions, or the read
   * cannot be matched to the stored one (Calendly: no creator to compare);
   * `missing` also covers one that no longer matches it. The hourly catch-up
   * reads it for a provider whose runtime sets `repairsSubscription`. */
  checkSubscription(
    accessToken: string,
    subscription: StoredBookingSubscription,
  ): Promise<BookingProviderResult<"active" | "missing" | "unknown">>;
  /** Removes Provena's subscription. A missing one counts as removed. */
  deleteSubscription(
    accessToken: string,
    subscription: StoredBookingSubscription,
  ): Promise<BookingProviderResult<null>>;
  /** Revokes the connection's tokens once its subscription is removed, for a
   * provider that offers revocation. A token already refused counts as
   * revoked. A refusal a retry cannot change is not retryable: the disconnect
   * then finishes, recorded as incomplete. */
  revokeTokens?(
    tokens: Readonly<{ accessToken: string; refreshToken: string | null }>,
  ): Promise<BookingProviderResult<null>>;
  /** Bookings changed since the cursor or window start, one page at a time. */
  listChanges(
    accessToken: string,
    query: BookingChangeQuery,
  ): Promise<BookingProviderResult<BookingChangePage> | BookingCursorInvalid>;
  /** A provider booking or delivery body in the common shape, or null when it
   * carries no booking Provena reads. */
  projectPayload(payload: unknown): MeetingBookingChange | null;
}

/** Everything a worker needs for one provider it can reach. */
export type BookingProviderRuntime = Readonly<{
  adapter: BookingProviderAdapter;
  cipher: BookingSecretCipher;
  webhookUrl: (publicId: string) => string;
  /** The catch-up queries per candidate (Calendly), so it needs the
   * connected user and the Company's candidate emails. */
  needsCandidateEmails: boolean;
  /** Whether the shared hourly catch-up claims this provider's connections.
   * Google Calendar syncs in its own function, page by page, and sets it
   * false. */
  catchUp: boolean;
  /** The provider can stop delivering without telling Provena (Calendly
   * disables a subscription after a day of failed deliveries), so the hourly
   * catch-up reads the subscription and re-creates a missing one. */
  repairsSubscription: boolean;
}>;

export type BookingProviderRuntimes = Readonly<
  Partial<Record<BookingProvider, BookingProviderRuntime>>
>;

export type BookingApplyResult = Readonly<{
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

export type BookingSyncClaim = Readonly<{
  connectionId: string;
  provider: BookingProvider;
  authKind: BookingAuthKind;
  accessTokenEnvelope: string;
  refreshTokenEnvelope: string | null;
  accessTokenExpiresAt: string | null;
  cursor: string;
  syncToken: string | null;
}>;

export type BookingSyncResult =
  | Readonly<{
      outcome: "reconciled";
      cursor: string;
      syncToken: string | null;
      /** The run read the stored subscription active, which clears a mark
       * that a failed reconnect may have removed it. */
      subscriptionConfirmed?: boolean;
    }>
  /** The provider refused the subscription check for rate, so the run never
   * verified the subscription: what the catch-up read and its position are
   * kept, and the connection's health is left as it was. */
  | Readonly<{
      outcome: "deferred";
      cursor: string;
      syncToken: string | null;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: string;
      revoked: boolean;
      /** The position a catch-up that finished before a later step failed
       * reached, so a failing subscription repair cannot pin the next run to
       * the same candidates. */
      syncToken?: string | null;
    }>;

export interface BookingSyncStore {
  claimBookingSync(
    provider: BookingProvider,
    claimToken: string,
    limit: number,
  ): Promise<readonly BookingSyncClaim[]>;
  loadBookingSyncClaim(
    connectionId: string,
    claimToken: string,
  ): Promise<BookingSyncClaim | null>;
  applyMeetingBooking(
    connectionId: string,
    booking: MeetingBookingChange,
    correlationId: string,
  ): Promise<BookingApplyResult>;
  finishBookingSync(
    connectionId: string,
    claimToken: string,
    result: BookingSyncResult,
  ): Promise<"settled" | "claim_lost">;
  /** Stores a re-created subscription and its new signing secret, fenced on
   * the catch-up claim; `claim_lost` also when the connection is no longer
   * live or a setup or teardown now owns it. */
  replaceBookingSubscription(
    connectionId: string,
    claimToken: string,
    replacement: BookingSubscriptionReplacement,
  ): Promise<"replaced" | "claim_lost">;
  /** Whether the catch-up claim is still held and fresh on a live connection
   * with no setup or teardown pending: the test the replacement door applies,
   * asked before a subscription is created at the provider. */
  bookingSyncClaimIsLive(
    connectionId: string,
    claimToken: string,
  ): Promise<boolean>;
}

export type BookingSubscriptionReplacement = Readonly<{
  subscriptionId: string;
  subscriptionCreator: string | null;
  webhookSecretEnvelope: string;
}>;

/** A live connection as the catch-up needs it beyond its claim: the connected
 * user, the connection's public id and stored subscription for the webhook
 * check, and the email addresses of the Company's candidacies introduced or
 * later for a provider whose catch-up queries per candidate. Read inside the
 * sync step and never returned from it. */
export type BookingSyncContext = Readonly<{
  providerUserId: string;
  connectionPublicId: string;
  subscriptionId: string | null;
  subscriptionCreator: string | null;
  candidateEmails: readonly string[];
}>;

export interface BookingSyncContextStore {
  loadBookingSyncContext(
    connectionId: string,
  ): Promise<BookingSyncContext | null>;
}

export type BookingInboxDelivery = Readonly<{
  id: string;
  providerConnectionId: string;
  attemptCount: number;
}>;

export type BookingWebhookProcessResult =
  | Readonly<{ outcome: "claim_lost" }>
  | Readonly<{
      outcome: BookingApplyResult["outcome"];
      inboxOutcome: "applied" | "informational" | "unmatched" | "unknown_event";
      bookingId: string | null;
      candidacyId: string | null;
    }>;

export interface BookingInboxStore {
  claimBookingWebhooks(
    input: Readonly<{
      provider: BookingProvider;
      batchSize: number;
      claimToken: string;
      leaseSeconds: number;
      now: Date;
      workerId: string;
    }>,
  ): Promise<readonly BookingInboxDelivery[]>;
  processBookingWebhook(
    id: string,
    claimToken: string,
    now: Date,
  ): Promise<BookingWebhookProcessResult>;
  recordBookingWebhookFailure(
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

export type MeetingBookingStatus =
  "accepted" | "pending" | "cancelled" | "rejected" | "rescheduled";

export type RoleMeetingBooking = Readonly<{
  candidacyId: string;
  provider: BookingProvider;
  startAt: string;
  endAt: string;
  status: MeetingBookingStatus;
}>;

export type RoleMeetingBookings =
  | Readonly<{
      outcome: "loaded";
      roleId: string;
      bookings: readonly RoleMeetingBooking[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type AmbiguousMeetingBooking = Readonly<{
  id: string;
  provider: BookingProvider;
  startAt: string;
  status: MeetingBookingStatus;
  attendeeEmail: string | null;
  options: readonly Readonly<{
    candidacyId: string;
    candidateName: string;
    roleTitle: string;
    pipelineState: string;
  }>[];
}>;

export type AmbiguousMeetingBookings =
  | Readonly<{
      outcome: "loaded";
      bookings: readonly AmbiguousMeetingBooking[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type ResolveMeetingBookingResult = Readonly<{
  outcome:
    | "accepted"
    | "actor_forbidden"
    | "invalid_request"
    | "not_found"
    | "state_conflict";
}>;

/** Member reads and the one Member decision on an ambiguous booking. */
export interface BookingReviewPort {
  loadRoleMeetingBookings(
    actor: OutreachActor,
    roleId: string,
  ): Promise<RoleMeetingBookings>;
  loadAmbiguousMeetingBookings(
    actor: OutreachActor,
    companyId: string,
  ): Promise<AmbiguousMeetingBookings>;
  resolveMeetingBooking(
    actor: OutreachActor,
    command: Readonly<{
      bookingId: string;
      action: "link" | "dismiss";
      candidacyId: string | null;
      correlationId: string;
    }>,
  ): Promise<ResolveMeetingBookingResult>;
}

/** Worker retention for dismissed ambiguous bookings. */
export interface MeetingBookingRetentionStore {
  redactDismissedMeetingBookings(): Promise<number>;
}
