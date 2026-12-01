/**
 * The vocabulary of direct and peer company tracking: a Member asks to track a company by name or
 * domain, or a job asks for a peer company, and the request is matched against stored identifiers
 * before a paid Exa lookup confirms it.
 *
 * Every tuple below is also a literal list in the migration that adds the tracking doors, and
 * `scripts/database/talent-intelligence-company-tracking-catalogue.test.ts` fails when they differ.
 */

/** Who asked: a Member, or a job on behalf of a role study. */
export const marketTrackingRequestEntryReasons = ["member", "peer"] as const;
export type MarketTrackingRequestEntryReason =
  (typeof marketTrackingRequestEntryReasons)[number];

/**
 * Where a request stands. `pending` waits for its job, `dispatching` holds a reservation for a lookup
 * that may have been sent, and every other status is final.
 */
export const marketTrackingRequestStatuses = [
  "pending",
  "dispatching",
  "tracked",
  "not_confirmed",
  "conflict",
  "failed",
  "not_sent",
] as const;
export type MarketTrackingRequestStatus =
  (typeof marketTrackingRequestStatuses)[number];

export const marketTrackingRequestResultCodes = [
  "identifier_match",
  "confirmed",
  "not_matched",
  "ambiguous",
  "identifier_conflict",
  "provider_failed",
  "lookup_interrupted",
  "retries_exhausted",
  "configuration_unavailable",
  "query_refused",
  "gate_unavailable",
  "gate_busy",
  "cap_reached",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
] as const;
export type MarketTrackingRequestResultCode =
  (typeof marketTrackingRequestResultCodes)[number];

/**
 * The result codes each status allows. `pending` and `dispatching` carry none. Every other code is a
 * request that was never sent, which includes the retries that ran out.
 */
export const marketTrackingRequestStatusResultCodes: Readonly<
  Record<
    MarketTrackingRequestStatus,
    readonly MarketTrackingRequestResultCode[]
  >
> = Object.freeze({
  pending: Object.freeze([]),
  dispatching: Object.freeze([]),
  tracked: Object.freeze(["identifier_match", "confirmed"] as const),
  not_confirmed: Object.freeze(["not_matched", "ambiguous"] as const),
  conflict: Object.freeze(["identifier_conflict"] as const),
  failed: Object.freeze(["provider_failed", "lookup_interrupted"] as const),
  not_sent: Object.freeze([
    "retries_exhausted",
    "configuration_unavailable",
    "query_refused",
    "gate_unavailable",
    "gate_busy",
    "cap_reached",
    "provider_rate_limited",
    "provider_unavailable",
    "provider_not_configured",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
  ] as const),
});

/** A request that ended is never worked on again. */
export function isMarketTrackingRequestFinal(
  status: MarketTrackingRequestStatus,
): boolean {
  return status !== "pending" && status !== "dispatching";
}

/** What a Member asking to track a company answers. */
export const marketCompanyTrackingRequestOutcomes = [
  "queued",
  "tracked",
  "already_tracked",
  "idempotency_conflict",
  "invalid_request",
  "actor_forbidden",
] as const;
export type MarketCompanyTrackingRequestOutcome =
  (typeof marketCompanyTrackingRequestOutcomes)[number];

/** What a job asking for a peer company answers. */
export const marketCompanyPeerTrackingOutcomes = [
  "queued",
  "tracked",
  "conflict",
  "limit_reached",
  "idempotency_conflict",
  "invalid_request",
] as const;
export type MarketCompanyPeerTrackingOutcome =
  (typeof marketCompanyPeerTrackingOutcomes)[number];

/** What a Member stopping a company's direct tracking answers. */
export const marketCompanyUntrackOutcomes = [
  "untracked",
  "unchanged",
  "conflict",
  "idempotency_conflict",
  "not_found",
  "invalid_request",
  "actor_forbidden",
] as const;
export type MarketCompanyUntrackOutcome =
  (typeof marketCompanyUntrackOutcomes)[number];

/** What a Member resolving an identifier conflict answers. */
export const marketCompanyConflictResolveOutcomes = [
  "resolved",
  "unchanged",
  "stale",
  "conflict",
  "not_found",
  "invalid_request",
  "actor_forbidden",
] as const;
export type MarketCompanyConflictResolveOutcome =
  (typeof marketCompanyConflictResolveOutcomes)[number];

export const marketCompanyTrackingRequestLoadOutcomes = [
  "loaded",
  "not_found",
  "actor_forbidden",
] as const;
export type MarketCompanyTrackingRequestLoadOutcome =
  (typeof marketCompanyTrackingRequestLoadOutcomes)[number];

export const marketCompanyIdentifierConflictLoadOutcomes = [
  "loaded",
  "actor_forbidden",
] as const;
export type MarketCompanyIdentifierConflictLoadOutcome =
  (typeof marketCompanyIdentifierConflictLoadOutcomes)[number];

export const marketCompanyIdentifierFindOutcomes = [
  "found",
  "not_found",
  "invalid_request",
] as const;
export type MarketCompanyIdentifierFindOutcome =
  (typeof marketCompanyIdentifierFindOutcomes)[number];

export const marketTrackingClaimOutcomes = [
  "claimed",
  "busy",
  "stale",
  "not_found",
  "interrupted",
] as const;
export type MarketTrackingClaimOutcome =
  (typeof marketTrackingClaimOutcomes)[number];

export const marketTrackingBeginOutcomes = [
  "admitted",
  "query_refused",
  "cap_reached",
  "stale",
  "invalid_request",
] as const;
export type MarketTrackingBeginOutcome =
  (typeof marketTrackingBeginOutcomes)[number];

export const marketTrackingRecordOutcomes = [
  "recorded",
  "released",
  "unchanged",
  "not_found",
  "invalid_request",
] as const;
export type MarketTrackingRecordOutcome =
  (typeof marketTrackingRecordOutcomes)[number];

export const marketTrackingFailOutcomes = [
  "ended",
  "released",
  "stale",
  "not_found",
  "invalid_request",
] as const;
export type MarketTrackingFailOutcome =
  (typeof marketTrackingFailOutcomes)[number];

export const marketTrackingDeadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;
export type MarketTrackingDeadLetterOutcome =
  (typeof marketTrackingDeadLetterOutcomes)[number];

/** The codes a job that sent no lookup may end with. */
export const marketTrackingFailResultCodes = [
  "configuration_unavailable",
  "query_refused",
  "gate_unavailable",
  "gate_busy",
  "provider_rate_limited",
] as const;
export type MarketTrackingFailResultCode =
  (typeof marketTrackingFailResultCodes)[number];

/** How many times a request's lookup may be tried before it ends unsent. */
export const marketTrackingMaximumRounds = 3;

/** The longest name a request may carry, as a market company's own name check allows. */
export const marketTrackingRequestNameMaximum = 300;
