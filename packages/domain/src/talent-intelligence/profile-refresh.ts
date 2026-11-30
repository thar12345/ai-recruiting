/**
 * PRO-765. When a stored profile is looked at again, and what a look shows. A profile is a photograph: it
 * is stored when a search finds a person and is never looked at again unless a later search happens to
 * return them. A refresh asks Crustdata for one person by LinkedIn URL at three moments: when the talent
 * pool is about to match the person to a Role (`pool_match`), when they wait in a Role's Ready pool and
 * their profile is older than the policy's stale age (`ready_pool`), and when a Member asks (`member`).
 *
 * Every refresh asks Crustdata, including for a person Exa found: Exa has no lookup of one person by
 * identifier, only a free-text search, so the Crustdata person enrich by URL is the one single-person
 * lookup the repository has. The answer is stored with the identity, duplicate and suppression rules the
 * sourcing save path applies to a Crustdata row, and an identical profile stores nothing new.
 *
 * This module holds the vocabularies the database and the workflow share, the rule that decides when a
 * person may be asked again, and the rule that decides whether a new profile shows a change of employer.
 * `private.person_profile_refresh_next_eligible_at` applies the first in SQL, and shared vectors hold the
 * two equal. The money, the days and the daily share are talent intelligence policy settings and are never
 * written here.
 *
 * Every tuple below is also a set of literals in
 * `supabase/migrations/*_talent_intelligence_profile_refresh.sql`.
 * `scripts/database/talent-intelligence-profile-refresh-catalogue.test.ts` fails when a literal differs
 * from the values here.
 */

import {
  buildPersonCareerFacts,
  type CareerHistoryInput,
  type CareerStintDraft,
} from "./career-facts.ts";
import type { TalentIntelligencePolicyValues } from "./policy.ts";

/** Who asked. A Member's request may name a Role; the other two always do. */
export const personProfileRefreshRequestedFor = Object.freeze([
  "member",
  "pool_match",
  "ready_pool",
] as const);
export type PersonProfileRefreshRequestedFor =
  (typeof personProfileRefreshRequestedFor)[number];

/** Where a refresh stands. `pending` and `dispatching` are the open states: a person has at most one. */
export const personProfileRefreshStatuses = Object.freeze([
  "pending",
  "dispatching",
  "completed",
  "failed",
  "ambiguous",
  "interrupted",
  "not_sent",
] as const);
export type PersonProfileRefreshStatus =
  (typeof personProfileRefreshStatuses)[number];

/** What a completed refresh found. */
export const personProfileRefreshOutcomes = Object.freeze([
  "changed",
  "unchanged",
  "moved",
  "not_found",
] as const);
export type PersonProfileRefreshOutcome =
  (typeof personProfileRefreshOutcomes)[number];

/** A closed code for a refresh that did not complete, or for a `not_found` the provider redacted. */
export const personProfileRefreshResultCodes = Object.freeze([
  "provider_redacted",
  "payload_refused",
  "identity_conflict",
  "identity_ambiguous",
  "suppressed",
  "snapshot_redacted",
  "provider_failed",
  "provider_timeout",
  "provider_unavailable",
  "lookup_interrupted",
  "merged",
  "not_refreshable",
  "no_linkedin_url",
  "role_unavailable",
  "no_longer_due",
  "connection_unavailable",
  "expired",
  "retries_exhausted",
] as const);
export type PersonProfileRefreshResultCode =
  (typeof personProfileRefreshResultCodes)[number];

/** Why a person cannot be refreshed at all. */
export const personProfileRefreshNotRefreshableReasons = Object.freeze([
  "merged",
  "no_profile",
  "unsupported_source",
  "no_linkedin_url",
] as const);
export type PersonProfileRefreshNotRefreshableReason =
  (typeof personProfileRefreshNotRefreshableReasons)[number];

/** The outcomes of the two request doors. */
export const personProfileRefreshRequestOutcomes = Object.freeze([
  "requested",
  "already_requested",
  "recently_checked",
  "not_found_recently",
  "suppressed",
  "not_refreshable",
  "person_not_found",
  "role_not_found",
  "idempotency_conflict",
  "invalid_request",
  "actor_forbidden",
] as const);
export type PersonProfileRefreshRequestOutcome =
  (typeof personProfileRefreshRequestOutcomes)[number];

export const personProfileRefreshQueueOutcomes = Object.freeze([
  "queued",
  "empty",
  "invalid_request",
] as const);
export type PersonProfileRefreshQueueOutcome =
  (typeof personProfileRefreshQueueOutcomes)[number];

export const personProfileRefreshClaimOutcomes = Object.freeze([
  "claimed",
  "empty",
  "invalid_request",
] as const);
export type PersonProfileRefreshClaimOutcome =
  (typeof personProfileRefreshClaimOutcomes)[number];

export const personProfileRefreshBeginOutcomes = Object.freeze([
  "admitted",
  "waiting",
  "cap_reached",
  "daily_limit_reached",
  "not_eligible",
  "ended",
  "not_found",
  "invalid_request",
] as const);
export type PersonProfileRefreshBeginOutcome =
  (typeof personProfileRefreshBeginOutcomes)[number];

export const personProfileRefreshRecordOutcomes = Object.freeze([
  "recorded",
  "released",
  "unchanged",
  "not_found",
  "invalid_request",
] as const);
export type PersonProfileRefreshRecordOutcome =
  (typeof personProfileRefreshRecordOutcomes)[number];

export const personProfileRefreshHistoryOutcomes = Object.freeze([
  "read",
  "invalid_request",
] as const);
export type PersonProfileRefreshHistoryOutcome =
  (typeof personProfileRefreshHistoryOutcomes)[number];

export const personProfileRefreshLoadOutcomes = Object.freeze([
  "loaded",
  "person_not_found",
  "actor_forbidden",
] as const);
export type PersonProfileRefreshLoadOutcome =
  (typeof personProfileRefreshLoadOutcomes)[number];

/** How the worker reports one call to the record door. */
export const personProfileRefreshAnswers = Object.freeze([
  "matched",
  "not_found",
  "redacted",
  "failed",
  "ambiguous",
  "refused",
] as const);
export type PersonProfileRefreshAnswer =
  (typeof personProfileRefreshAnswers)[number];

/**
 * The error codes the record door accepts: the adapter's closed list and `payload_refused`, the code the
 * worker gives an answer whose profile the sourcing normaliser refuses.
 */
export const personProfileRefreshErrorCodes = Object.freeze([
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
  "provider_identity_ambiguous",
  "payload_refused",
] as const);
export type PersonProfileRefreshErrorCode =
  (typeof personProfileRefreshErrorCodes)[number];

/** Why a run ended before the requests ran out. */
export const personProfileRefreshStopReasons = Object.freeze([
  "cap_reached",
  "daily_limit_reached",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "nothing_left",
  "round_limit",
  "configuration_unavailable",
] as const);
export type PersonProfileRefreshStopReason =
  (typeof personProfileRefreshStopReasons)[number];

/** The most requests one claim returns, and the most ids a claim is asked to leave out. */
export const personProfileRefreshClaimLimitMaximum = 20;
export const personProfileRefreshClaimExcludedMaximum = 500;
/** The longest idempotency key a request door takes, in characters; each door namespaces it into a longer stored key. */
export const personProfileRefreshIdempotencyKeyMaximum = 128;
/** The most open Ready pool requests the hourly queue tops up to. */
export const personProfileRefreshQueueLimitMaximum = 200;
/** A request nobody worked in this many days ends `not_sent` / `expired`. */
export const personProfileRefreshPendingExpiryDays = 14;
/** A refresh dispatching this long was left by a crash and ends `interrupted`, charged its reserve. */
export const personProfileRefreshInterruptAfterMinutes = 15;
/** A provider that refuses before any charge is tried this many times, then ends `retries_exhausted`. */
export const personProfileRefreshMaximumAttempts = 3;
/** Calls a minute the shared Crustdata pacing admits for a profile lookup. */
export const personProfileRefreshPacingPerMinute = 15;
/** `person-profile-refresh:<refresh id>:<attempt>` is the reservation key of one paid attempt. */
export const personProfileRefreshReservationKeyPrefix =
  "person-profile-refresh:";

/** The settings of a refresh, read from the policy version a decision pinned. */
export type PersonProfileRefreshSettings = Readonly<{
  staleAfterDays: number;
  minIntervalDays: number;
  notFoundRetryDays: number;
  reserveMicroUsd: number;
  dailyLimitMicroUsd: number;
}>;

const policyKeys = {
  staleAfterDays: "profile_refresh_stale_after_days",
  minIntervalDays: "profile_refresh_min_interval_days",
  notFoundRetryDays: "profile_refresh_not_found_retry_days",
  reserveMicroUsd: "profile_refresh_reserve_micro_usd",
  dailyLimitMicroUsd: "profile_refresh_daily_limit_micro_usd",
} as const;

/** The five settings out of a policy version's values. A missing or non-integer one is a defect, not a default. */
export function personProfileRefreshSettingsFromPolicy(
  values: TalentIntelligencePolicyValues,
): PersonProfileRefreshSettings {
  const read = (key: string): number => {
    const value = values[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new RangeError(`The policy setting ${key} is not an integer.`);
    }
    return value;
  };
  return Object.freeze({
    staleAfterDays: read(policyKeys.staleAfterDays),
    minIntervalDays: read(policyKeys.minIntervalDays),
    notFoundRetryDays: read(policyKeys.notFoundRetryDays),
    reserveMicroUsd: read(policyKeys.reserveMicroUsd),
    dailyLimitMicroUsd: read(policyKeys.dailyLimitMicroUsd),
  });
}

const millisecondsPerDay = 86_400_000;

function afterDays(at: Date, days: number): Date {
  return new Date(at.getTime() + days * millisecondsPerDay);
}

export type PersonProfileRefreshHistory = Readonly<{
  /**
   * The later of the current snapshot's own date and the last completed check that found a profile. Null
   * when the person has no current snapshot.
   */
  freshAt: Date | null;
  /** When a paid attempt that ended failed, ambiguous or interrupted was dispatched, latest first. */
  lastFailedDispatchAt: Date | null;
  /** When the latest check that did not find the person was recorded. */
  lastNotFoundAt: Date | null;
}>;

/**
 * The first moment a person may be asked about again: the latest of the fresh date and the last failed
 * dispatch, each plus the minimum interval, and the last not-found check plus the not-found wait. Null
 * when nothing holds the person back. Days are 24 hours. `private.person_profile_refresh_next_eligible_at`
 * is the same rule.
 */
export function personProfileRefreshNextEligibleAt(
  history: PersonProfileRefreshHistory,
  settings: Pick<
    PersonProfileRefreshSettings,
    "minIntervalDays" | "notFoundRetryDays"
  >,
): Date | null {
  const candidates: Date[] = [];
  if (history.freshAt !== null) {
    candidates.push(afterDays(history.freshAt, settings.minIntervalDays));
  }
  if (history.lastFailedDispatchAt !== null) {
    candidates.push(
      afterDays(history.lastFailedDispatchAt, settings.minIntervalDays),
    );
  }
  if (history.lastNotFoundAt !== null) {
    candidates.push(
      afterDays(history.lastNotFoundAt, settings.notFoundRetryDays),
    );
  }
  if (candidates.length === 0) return null;
  return new Date(Math.max(...candidates.map((at) => at.getTime())));
}

/**
 * A profile is stale from the day it is as old as the setting says. A person with no profile date is not
 * stale: there is nothing to refresh.
 */
export function isPersonProfileStale(
  freshAt: Date | null,
  now: Date,
  settings: Pick<PersonProfileRefreshSettings, "staleAfterDays">,
): boolean {
  if (freshAt === null) return false;
  return (
    freshAt.getTime() <=
    now.getTime() - settings.staleAfterDays * millisecondsPerDay
  );
}

/** The employer on one side of a move, as TI-10 read it from the profile. */
export type PersonProfileMoveEmployer = Readonly<{
  name: string | null;
  provider: CareerHistoryInput["provider"];
  providerCompanyId: string | null;
  domain: string | null;
}>;

export const personProfileMoveReasons = Object.freeze([
  "current_employer_unknown",
  "no_previous_history",
  "same_employer",
] as const);
export type PersonProfileMoveReason = (typeof personProfileMoveReasons)[number];

export type PersonProfileMove =
  | Readonly<{
      kind: "moved";
      from: PersonProfileMoveEmployer;
      to: PersonProfileMoveEmployer;
      /** The first of the month the new job started, only when the profile gives the month and it is one the database accepts. */
      movedMonth: string | null;
    }>
  | Readonly<{ kind: "not_moved"; reason: PersonProfileMoveReason }>;

function employerNameKey(name: string | null): string | null {
  if (name === null) return null;
  const key = name.trim().replace(/\s+/gu, " ").toLowerCase();
  return key === "" ? null : key;
}

function employerOf(
  stint: CareerStintDraft,
  provider: CareerHistoryInput["provider"],
): PersonProfileMoveEmployer {
  return Object.freeze({
    name: stint.employerName,
    provider,
    providerCompanyId: stint.providerCompanyId,
    domain: stint.employerDomain,
  });
}

/**
 * Two stints are the same employer when both are held under one provider's id for the company, when they
 * share a canonical domain, or when their names are equal after lower-casing, trimming and collapsing
 * whitespace (the grouping key career facts uses).
 */
function sameEmployer(
  left: PersonProfileMoveEmployer,
  right: PersonProfileMoveEmployer,
): boolean {
  if (
    left.provider === right.provider &&
    left.providerCompanyId !== null &&
    left.providerCompanyId === right.providerCompanyId
  ) {
    return true;
  }
  if (left.domain !== null && left.domain === right.domain) return true;
  const leftName = employerNameKey(left.name);
  return leftName !== null && leftName === employerNameKey(right.name);
}

function hasIdentity(employer: PersonProfileMoveEmployer): boolean {
  return (
    employerNameKey(employer.name) !== null ||
    employer.providerCompanyId !== null ||
    employer.domain !== null
  );
}

const earliestMovedMonth = "1900-01-01";
const movedMonthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])-01$/u;

/**
 * Whether a month a new job started is one a move may carry: the first day of a month from 1900-01-01 to
 * the first day of the month after the one `now` is in, in UTC. A profile can give a start in the far
 * future or before 1900, and the database refuses a move carrying it, which would throw away a paid, valid
 * profile, so the move is kept and the month dropped.
 * `private.person_profile_refresh_moved_month_is_valid` is the same rule, and shared vectors hold the two
 * equal.
 */
export function personProfileMovedMonthIsInRange(
  month: string,
  now: Date,
): boolean {
  if (!movedMonthPattern.test(month)) return false;
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const latest = `${String(next.getUTCFullYear()).padStart(4, "0")}-${String(
    next.getUTCMonth() + 1,
  ).padStart(2, "0")}-01`;
  return month >= earliestMovedMonth && month <= latest;
}

/**
 * Whether a new profile shows a change of current employer. Both histories are read as career facts at
 * `figuresAsOf`, and the current stint of each is compared. No previous history (the profile was redacted
 * or cannot be read) or no current job on either side is not a move, and neither is a new profile that
 * still lists the previous employer among its current jobs. Losing a current job without a new one is a
 * change, not a move.
 */
export function detectPersonProfileMove(
  previous: CareerHistoryInput | null,
  next: CareerHistoryInput,
  figuresAsOf: string,
): PersonProfileMove {
  const notMoved = (reason: PersonProfileMoveReason): PersonProfileMove =>
    Object.freeze({ kind: "not_moved" as const, reason });
  if (previous === null) return notMoved("no_previous_history");

  const previousFacts = buildPersonCareerFacts(previous, figuresAsOf);
  const nextFacts = buildPersonCareerFacts(next, figuresAsOf);
  const previousCurrent = previousFacts.stints.find(
    (stint) => stint.ordinal === previousFacts.currentStintOrdinal,
  );
  const nextCurrent = nextFacts.stints.find(
    (stint) => stint.ordinal === nextFacts.currentStintOrdinal,
  );
  if (previousCurrent === undefined || nextCurrent === undefined) {
    return notMoved("current_employer_unknown");
  }
  const from = employerOf(previousCurrent, previous.provider);
  const to = employerOf(nextCurrent, next.provider);
  if (!hasIdentity(from) || !hasIdentity(to)) {
    return notMoved("current_employer_unknown");
  }
  const stillThere = nextFacts.stints.some(
    (stint) =>
      stint.isCurrent && sameEmployer(from, employerOf(stint, next.provider)),
  );
  if (stillThere) return notMoved("same_employer");
  const startMonth =
    nextCurrent.startPrecision === "month" ? nextCurrent.startMonth : null;
  return Object.freeze({
    kind: "moved" as const,
    from,
    to,
    movedMonth:
      startMonth !== null &&
      personProfileMovedMonthIsInRange(
        startMonth,
        new Date(`${figuresAsOf}T00:00:00.000Z`),
      )
        ? startMonth
        : null,
  });
}
