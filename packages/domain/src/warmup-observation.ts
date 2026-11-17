import type { SendingInboxOrigin } from "./sending-inbox-origin.ts";
import type { InboxWarmupStatus } from "./inbox-warmup.ts";
import {
  deriveEffectSubject,
  provenaEffectSubjectNamespace,
} from "./provider-effect.ts";

/**
 * The one place the provider's vocabulary for a mailbox becomes Provena's.
 * The sync reads an account and its warm-up analytics, hands both here, and
 * writes whatever comes back; the write function in PostgreSQL then applies
 * the readiness gate and the domain's forward-only lifecycle on top. Keeping
 * the mapping pure means every provider status combination is a table row in
 * a unit test rather than a branch discovered in the worker lane.
 *
 * The shapes are declared here rather than imported so the domain stays
 * framework- and package-free; the application's port types satisfy them
 * structurally.
 */

export type ObservedMailboxAccountStatus =
  | "active"
  | "connection_error"
  | "maintenance"
  | "paused"
  | "sending_error"
  | "soft_bounce_error";

export type ObservedMailboxWarmupStatus =
  "active" | "banned" | "paused" | "spam_folder_unknown" | "suspended";

/** The identity a mailbox sends as, as Provena stores it. */
export type StoredMailboxIdentity = Readonly<{
  firstName: string;
  lastName: string;
  title: string;
}>;

/**
 * The identity the provider reports. Only the two names: the provider composes
 * the From name from them and holds nothing else about the person. The title
 * lives on Provena's side alone, because the closing that uses it is composed
 * into the message rather than appended by the provider.
 */
export type ObservedMailboxIdentity = Readonly<{
  firstName: string;
  lastName: string;
}>;

export type ObservedMailbox = ObservedMailboxIdentity &
  Readonly<{
    accountStatus: ObservedMailboxAccountStatus;
    dailyLimit: number | null;
    setupPending: boolean;
    slowRampEnabled: boolean | null;
    warmupStartedAt: Date | null;
    warmupStatus: ObservedMailboxWarmupStatus;
  }>;

export type ObservedWarmupAnalytics = Readonly<{
  healthScore: number | null;
  landedInbox: number;
  sent: number;
}>;

export type InboxObservationCandidate = Readonly<{
  origin: SendingInboxOrigin;
  sendingInboxId: string;
  warmupStatus: InboxWarmupStatus;
}>;

export type ProjectedInboxWarmupStatus = Exclude<InboxWarmupStatus, "retired">;

/**
 * A mailbox health label. `healthy` is the provider reporting nothing wrong;
 * the rest name the provider's own error states so the card can say why a
 * mailbox is not sendable without re-reading the provider.
 */
export type InboxHealthStatus =
  | "maintenance"
  | "paused"
  | "banned"
  | "connection_error"
  | "healthy"
  | "sending_error"
  | "setup_pending"
  | "soft_bounce_error"
  | "spam_folder_unknown"
  | "suspended";

export type InboxObservationProjection = Readonly<{
  origin: SendingInboxOrigin;
  healthStatus: InboxHealthStatus;
  observedAt: Date;
  providerReportedDailyCap: number | null;
  sendingInboxId: string;
  setupPending: boolean;
  slowRampEnabled: boolean;
  warmupHealthScore: number | null;
  warmupInboxCount: number | null;
  warmupSentCount: number | null;
  warmupStartedAt: Date | null;
  warmupStatus: ProjectedInboxWarmupStatus;
}>;

export type ProjectInboxObservationInput = Readonly<{
  /** Null when the provider reports no account for the mailbox's address. */
  analytics: ObservedWarmupAnalytics | null;
  candidate: InboxObservationCandidate;
  now: Date;
  observation: ObservedMailbox | null;
}>;

const maximumProviderDailyCap = 32_767;
const maximumCount = 2_147_483_647;

function usableDate(value: Date | null): Date | null {
  return value !== null && !Number.isNaN(value.getTime()) ? value : null;
}

function boundedInteger(
  value: number | null | undefined,
  minimum: number,
  maximum: number,
): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

/** Whether a status may be stored without a warm-up clock. */
function needsClock(status: ProjectedInboxWarmupStatus): boolean {
  return status !== "not_started" && status !== "failed";
}

function accountErrorStatus(
  status: ObservedMailboxAccountStatus,
): Extract<
  InboxHealthStatus,
  "connection_error" | "sending_error" | "soft_bounce_error"
> | null {
  switch (status) {
    case "connection_error":
    case "sending_error":
    case "soft_bounce_error":
      return status;
    case "active":
    case "maintenance":
    case "paused":
      return null;
  }
}

/**
 * The provider's warm-up and account statuses, combined into one status and
 * one health label. A ban or suspension is terminal whatever the account
 * says; an account error pauses whatever the warm-up says; a warm-up in the
 * spam-folder-unknown state keeps warming but is labelled so the card can
 * show it.
 */
function mapStatuses(observation: ObservedMailbox): Readonly<{
  healthStatus: InboxHealthStatus;
  warmupStatus: ProjectedInboxWarmupStatus;
}> {
  switch (observation.warmupStatus) {
    case "banned":
      return { healthStatus: "banned", warmupStatus: "failed" };
    case "suspended":
      return { healthStatus: "suspended", warmupStatus: "failed" };
    case "active":
    case "paused":
    case "spam_folder_unknown":
      break;
  }

  const accountError = accountErrorStatus(observation.accountStatus);
  if (accountError !== null) {
    return { healthStatus: accountError, warmupStatus: "paused" };
  }

  switch (observation.warmupStatus) {
    case "active":
      return { healthStatus: "healthy", warmupStatus: "warming" };
    case "paused":
      return { healthStatus: "healthy", warmupStatus: "paused" };
    case "spam_folder_unknown":
      return { healthStatus: "spam_folder_unknown", warmupStatus: "warming" };
  }
}

/**
 * Translate one observation into the write the sync stores, or null when
 * nothing should be written.
 *
 * A missing provisioned account keeps its last observation. A missing connected
 * account is unavailable immediately, so a disconnected client mailbox cannot
 * retain a ready observation. `not_started` is
 * only ever written when the provider reports the account and it carries no
 * warm-up clock, which is what a freshly ordered account looks like.
 *
 * While the provider is still setting the account up the candidate's own
 * status is kept and `setupPending` marks the write, which holds the domain
 * at `provisioning`; the projection never advances a mailbox on a pending
 * setup. Provisioned inbox readiness is decided by the store from the clock
 * and score. Connected inboxes use operational account health instead.
 */
export function projectInboxObservation(
  input: ProjectInboxObservationInput,
): InboxObservationProjection | null {
  const { analytics, candidate, now, observation } = input;
  if (candidate.warmupStatus === "retired") return null;
  if (observation === null) {
    if (candidate.origin === "provisioned") return null;
    return Object.freeze({
      origin: candidate.origin,
      healthStatus: "connection_error",
      observedAt: now,
      providerReportedDailyCap: null,
      sendingInboxId: candidate.sendingInboxId,
      setupPending: false,
      slowRampEnabled: false,
      warmupHealthScore: null,
      warmupInboxCount: null,
      warmupSentCount: null,
      warmupStartedAt: null,
      warmupStatus: "paused",
    });
  }

  const warmupStartedAt = usableDate(observation.warmupStartedAt);
  let healthStatus: InboxHealthStatus;
  let warmupStatus: ProjectedInboxWarmupStatus;

  if (observation.setupPending) {
    healthStatus = "setup_pending";
    warmupStatus = candidate.warmupStatus;
  } else if (candidate.origin === "client_connected") {
    healthStatus =
      observation.accountStatus === "active"
        ? "healthy"
        : observation.accountStatus;
    warmupStatus =
      observation.accountStatus === "active" &&
      observation.slowRampEnabled === false
        ? "ready"
        : "paused";
  } else {
    ({ healthStatus, warmupStatus } = mapStatuses(observation));
  }

  // A status that needs the warm-up clock cannot be stored without one. The
  // provider reporting the account with no clock is exactly "warm-up not
  // started", so that is what is written, under the same health label.
  if (
    candidate.origin === "provisioned" &&
    needsClock(warmupStatus) &&
    warmupStartedAt === null
  ) {
    warmupStatus = "not_started";
  }

  return Object.freeze({
    origin: candidate.origin,
    healthStatus,
    observedAt: now,
    providerReportedDailyCap: boundedInteger(
      observation.dailyLimit,
      1,
      maximumProviderDailyCap,
    ),
    sendingInboxId: candidate.sendingInboxId,
    setupPending: observation.setupPending,
    // The stored flag is non-nullable. Connected inboxes must prove the
    // provider ramp is disabled; an absent reading keeps that gate closed.
    slowRampEnabled:
      observation.slowRampEnabled ?? candidate.origin === "client_connected",
    warmupHealthScore: boundedInteger(analytics?.healthScore, 0, 100),
    warmupInboxCount: boundedInteger(analytics?.landedInbox, 0, maximumCount),
    warmupSentCount: boundedInteger(analytics?.sent, 0, maximumCount),
    warmupStartedAt,
    warmupStatus,
  });
}

function normalizeName(value: string): string {
  return value.trim();
}

/**
 * Whether the provider's copy of the identity differs from Provena's. Only the
 * two names, because they are all the provider holds: a corrected title changes
 * nothing there and so is nothing to carry. Names are compared case-sensitively
 * after trimming, because a changed capitalization is a change the person asked
 * for.
 */
export function identityDiffers(
  stored: StoredMailboxIdentity,
  observed: ObservedMailboxIdentity,
): boolean {
  return (
    normalizeName(stored.firstName) !== normalizeName(observed.firstName) ||
    normalizeName(stored.lastName) !== normalizeName(observed.lastName)
  );
}

/**
 * A stable digest of the stored identity, so an effect that carries the
 * identity to the provider is keyed on what it carries: the same identity
 * hashes the same on every run, and an edit produces a new effect. It is the
 * hex of the version-5 UUID the effect-subject derivation produces, so the
 * domain has one digest and the hash contains no name.
 *
 * The title is part of the identity Provena stores even though only the names
 * reach the provider, so it is part of the digest: an effect subject says which
 * identity was carried, and two identities that differ are not the same one.
 */
export function identityHash(identity: StoredMailboxIdentity): string {
  return deriveEffectSubject(provenaEffectSubjectNamespace, [
    "mailbox-identity-v2",
    normalizeName(identity.firstName),
    normalizeName(identity.lastName),
    normalizeName(identity.title),
  ]).replaceAll("-", "");
}
