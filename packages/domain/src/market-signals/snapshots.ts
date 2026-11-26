/**
 * The vocabulary of the daily Exa snapshot of a tracked market company.
 *
 * Once a UTC day the market refresh asks Exa about each tracked company, once, and keeps
 * what came back: a headcount, a total of funding and the latest round when Exa knew the
 * company, or a miss when it did not. The provider has no idempotency key, so a snapshot
 * row is written before the paid call and fences it: a company has at most one snapshot
 * that was not left unsent for a day, and a row a crash left behind is never sent again.
 * The numbers (the day's cap, what one lookup holds against it) live in the autonomous
 * sourcing policy row and are never held here.
 *
 * Every tuple below is also a set of literals in
 * `supabase/migrations/*_market_company_snapshots.sql`.
 * `scripts/database/market-signals-snapshots-catalogue.test.ts` fails when a literal
 * differs from the values here.
 */

/**
 * Where one snapshot stands. Only `not_sent` leaves the company free to be asked again the
 * same day: the call never reached the provider.
 */
export const marketCompanySnapshotStatuses = Object.freeze([
  "dispatching",
  "observed",
  "not_sent",
  "uncertain",
  "failed",
] as const);
export type MarketCompanySnapshotStatus =
  (typeof marketCompanySnapshotStatuses)[number];

/** How the worker reports a lookup it dispatched, or one that never reached the provider. */
export const marketCompanySnapshotResults = Object.freeze([
  "observed",
  "uncertain",
  "failed",
  "not_sent",
] as const);
export type MarketCompanySnapshotResult =
  (typeof marketCompanySnapshotResults)[number];

/** The provider's answers that no later lookup can fix and that stop the day's lookups. */
export const marketCompanyRefreshProviderRefusalCodes = Object.freeze([
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
] as const);
export type MarketCompanyRefreshProviderRefusalCode =
  (typeof marketCompanyRefreshProviderRefusalCodes)[number];

/**
 * What a snapshot row may record as its error: a closed provider code, or a crash that left
 * it dispatching. No provider text is ever stored.
 */
export const marketCompanySnapshotErrorCodes = Object.freeze([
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
  "lookup_interrupted",
] as const);
export type MarketCompanySnapshotErrorCode =
  (typeof marketCompanySnapshotErrorCodes)[number];

/**
 * How one company's job for the day ended. `observed` and `not_matched` are the two
 * answers Exa gave; everything else ended the job without a snapshot, or with one that
 * holds no answer. A job a crash left behind is `lookup_interrupted`.
 */
export const marketCompanyRefreshResultCodes = Object.freeze([
  "observed",
  "not_matched",
  "uncertain",
  "provider_failed",
  "lookup_interrupted",
  "cap_reached",
  "expired",
  "configuration_unavailable",
  "query_refused",
  "gate_unavailable",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_refused_today",
  "retries_exhausted",
] as const);
export type MarketCompanyRefreshResultCode =
  (typeof marketCompanyRefreshResultCodes)[number];

/** The two result codes that end a job as succeeded. Every other code ends it failed. */
export const marketCompanyRefreshSucceededResultCodes = Object.freeze([
  "observed",
  "not_matched",
] as const);

/**
 * The codes a worker may end a job with when no lookup was sent: the begin door's own
 * refusals are named by its outcomes, and these are the ones the worker decides.
 */
export const marketCompanyRefreshFailResultCodes = Object.freeze([
  "configuration_unavailable",
  "query_refused",
  "gate_unavailable",
  "provider_rate_limited",
] as const);
export type MarketCompanyRefreshFailResultCode =
  (typeof marketCompanyRefreshFailResultCodes)[number];

/** What the daily door that queues the day's lookups answers. */
export const marketDataRefreshEnqueueOutcomes = Object.freeze([
  "queued",
  "already_enqueued",
  "invalid_request",
] as const);
export type MarketDataRefreshEnqueueOutcome =
  (typeof marketDataRefreshEnqueueOutcomes)[number];

/**
 * What claiming a company's job answers. `interrupted` ended a job whose lapsed claimant
 * left a lookup dispatching: it is never sent again.
 */
export const marketCompanyRefreshClaimOutcomes = Object.freeze([
  "claimed",
  "busy",
  "stale",
  "not_found",
  "interrupted",
] as const);
export type MarketCompanyRefreshClaimOutcome =
  (typeof marketCompanyRefreshClaimOutcomes)[number];

/**
 * What begin answers. `admitted` wrote the dispatching row and its reservation. The
 * outcomes after `already_dispatched` and before `stale` also ended the job, and none of
 * them wrote a row.
 */
export const marketCompanyRefreshBeginOutcomes = Object.freeze([
  "admitted",
  "already_dispatched",
  "cap_reached",
  "expired",
  "provider_refused_today",
  "stale",
  "invalid_request",
] as const);
export type MarketCompanyRefreshBeginOutcome =
  (typeof marketCompanyRefreshBeginOutcomes)[number];

/** What recording the answer of a lookup answers. */
export const marketCompanyRefreshCompleteOutcomes = Object.freeze([
  "recorded",
  "released",
  "unchanged",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type MarketCompanyRefreshCompleteOutcome =
  (typeof marketCompanyRefreshCompleteOutcomes)[number];

/** What ending a job that sent no lookup answers. */
export const marketCompanyRefreshFailOutcomes = Object.freeze([
  "ended",
  "released",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type MarketCompanyRefreshFailOutcome =
  (typeof marketCompanyRefreshFailOutcomes)[number];

/** What the retries-exhausted door answers. */
export const marketCompanyRefreshDeadLetterOutcomes = Object.freeze([
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const);
export type MarketCompanyRefreshDeadLetterOutcome =
  (typeof marketCompanyRefreshDeadLetterOutcomes)[number];
